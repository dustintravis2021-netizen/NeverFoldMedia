import { isLiveRecord } from '../_lib/live-data.js';
import { verifyCronAuth, sendJson, getPolicyMode } from '../_lib/auth.js';
import { isRedisConfigured, redisSetJson } from '../_lib/redis.js';
import {
  CHARGE_CATEGORIES,
  DISPOSITIONS,
  classifyCharge,
  classifyDisposition,
  applySexOffenseQuarantine
} from '../_lib/classifier.js';

const ROLL_KEY = 'unrepresented:weekly_felony_roll';

/**
 * Aggregates felony records with PR #6 Bug Fixes strictly enforced:
 *  - Firearms/weapons -> WEAPONS_FIREARM (never DRUG_OFFENSE)
 *  - Stolen property/theft -> PROPERTY_THEFT (never DRUG_OFFENSE)
 *  - ACQUITTED / NOT GUILTY separated from DISMISSED in all stats & rollups
 *  - SEX_OFFENSE_POLICY_MODE=QUARANTINE applied to sex-offense rows
 */
export function buildRollup(rawRecords = []) {
  const byCategory = {};
  for (const cat of Object.values(CHARGE_CATEGORIES)) {
    byCategory[cat] = {
      count: 0,
      convicted: 0,
      deferred: 0,
      dismissed: 0,
      acquitted: 0,
      pending: 0,
      avg_sentence_years: null,
      _yearsSum: 0,
      _yearsCount: 0
    };
  }

  const dispositionTotals = {
    [DISPOSITIONS.CONVICTED]: 0,
    [DISPOSITIONS.DEFERRED]: 0,
    [DISPOSITIONS.DISMISSED]: 0,
    [DISPOSITIONS.ACQUITTED]: 0,
    [DISPOSITIONS.PENDING]: 0
  };

  const sanitized = rawRecords.filter(isLiveRecord).map((row) => {
    const chargeCategory = classifyCharge(row.charge || '');
    const disposition = classifyDisposition(row.disposition_text || row.disposition || '');

    const bucket = byCategory[chargeCategory];
    bucket.count += 1;
    if (disposition === DISPOSITIONS.ACQUITTED) {
      bucket.acquitted += 1;
      dispositionTotals.ACQUITTED += 1;
    } else if (disposition === DISPOSITIONS.DISMISSED) {
      bucket.dismissed += 1;
      dispositionTotals.DISMISSED += 1;
    } else if (disposition === DISPOSITIONS.DEFERRED) {
      bucket.deferred += 1;
      dispositionTotals.DEFERRED += 1;
    } else if (disposition === DISPOSITIONS.CONVICTED) {
      bucket.convicted += 1;
      dispositionTotals.CONVICTED += 1;
    } else {
      bucket.pending += 1;
      dispositionTotals.PENDING += 1;
    }

    if (typeof row.sentence_years === 'number' && Number.isFinite(row.sentence_years)) {
      bucket._yearsSum += row.sentence_years;
      bucket._yearsCount += 1;
    }

    return applySexOffenseQuarantine({
      ...row,
      charge_category: chargeCategory,
      disposition
    });
  });

  for (const cat of Object.keys(byCategory)) {
    const b = byCategory[cat];
    if (b._yearsCount > 0) {
      b.avg_sentence_years = Number((b._yearsSum / b._yearsCount).toFixed(1));
    }
    delete b._yearsSum;
    delete b._yearsCount;
  }

  return {
    generated_at: new Date().toISOString(),
    policy_mode: getPolicyMode(),
    auto_publish: String(process.env.AUTO_PUBLISH || 'false').toLowerCase() === 'true',
    total_records: sanitized.length,
    disposition_totals: dispositionTotals,
    categories: byCategory,
    records: sanitized
  };
}

export default async function handler(req, res) {
  const auth = verifyCronAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

  const autoPublish = String(process.env.AUTO_PUBLISH || 'false').toLowerCase() === 'true';
  const feedUrl = process.env.ECTOR_DOCKET_FEED_URL || '';

  if (!feedUrl) {
    return sendJson(res, 200, {
      ok: true,
      mode: 'STANDBY_AWAITING_FEED',
      auto_publish: autoPublish,
      policy_mode: getPolicyMode(),
      note: 'Set ECTOR_DOCKET_FEED_URL to ingest live weekly county JSON records. Zero fabricated records published.'
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const feedRes = await fetch(feedUrl, {
      headers: { 'User-Agent': 'NeverFoldMedia-OAOAWeeklyPublisher/2.6' },
      signal: controller.signal
    });
    if (!feedRes.ok) {
      return sendJson(res, 502, { ok: false, error: `Upstream feed HTTP ${feedRes.status}` });
    }
    const data = await feedRes.json();
    const rawRecords = Array.isArray(data) ? data : Array.isArray(data.records) ? data.records : Array.isArray(data.dockets) ? data.dockets : null;
    if (!rawRecords) return sendJson(res, 502, { ok: false, error: 'Expected a JSON array, records array, or dockets array.' });
    const rollup = buildRollup(rawRecords);

    if (isRedisConfigured() && autoPublish) {
      await redisSetJson(ROLL_KEY, rollup);
    }

    return sendJson(res, 200, {
      ok: true,
      mode: autoPublish && isRedisConfigured() ? 'PUBLISHED' : autoPublish ? 'STANDBY_NO_REDIS' : 'STAGED_DRY_RUN',
      policy_mode: rollup.policy_mode,
      total_records: rollup.total_records,
      disposition_totals: rollup.disposition_totals,
      categories: rollup.categories
    });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message });
  } finally {
    clearTimeout(timer);
  }
}
