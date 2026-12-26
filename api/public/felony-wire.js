import { isLiveRecord } from '../_lib/live-data.js';
import { getPolicyMode, sendJson } from '../_lib/auth.js';
import { isRedisConfigured, redisGetJson, redisReadJsonList } from '../_lib/redis.js';
import { applySexOffenseQuarantine, classifyCharge, classifyDisposition } from '../_lib/classifier.js';

const ROLL_KEY = 'unrepresented:weekly_felony_roll';
const CIVIL_KEY = 'unrepresented:civil_distress';
const ALERTS_QUEUE_KEY = 'docket:alerts:queue';

const DEFAULT_CIVIL_FALLBACK = {
  status: 'STANDBY_AWAITING_FEED',
  fcra_notice: 'B2B property/docket-level public record research only. Prohibited for tenant, employment, or credit screening.',
  counts: { FORECLOSURE: 0, BANKRUPTCY: 0, EVICTION: 0 },
  rows: [],
  official_portals: [
    { label: 'Ector County Clerk Foreclosures', url: 'https://www.co.ector.tx.us/' },
    { label: 'Midland County Clerk', url: 'https://www.co.midland.tx.us/' },
    { label: 'W.D. Tex. Bankruptcy (CourtListener / RECAP)', url: 'https://www.courtlistener.com/?q=&type=r&court=txwb' },
    { label: 'Texas Justice Court Rules (TRCP 510)', url: 'https://www.txcourts.gov/' }
  ]
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const policyMode = getPolicyMode();

  if (!isRedisConfigured()) {
    return sendJson(res, 200, {
      ok: true,
      mode: 'STANDBY_NO_REDIS',
      policy_mode: policyMode,
      felony_roll: {
        status: 'STANDBY_AWAITING_FEED',
        disposition_totals: { CONVICTED: 0, DEFERRED: 0, DISMISSED: 0, ACQUITTED: 0, PENDING: 0 },
        records: []
      },
      civil_distress: DEFAULT_CIVIL_FALLBACK,
      docket_watch_recent: []
    });
  }

  try {
    const [roll, civil, recentMoves] = await Promise.all([
      redisGetJson(ROLL_KEY),
      redisGetJson(CIVIL_KEY),
      redisReadJsonList(ALERTS_QUEUE_KEY, 0, 9)
    ]);

    const safeRecords = Array.isArray(roll?.records)
      ? roll.records.filter(isLiveRecord).map((r) =>
          applySexOffenseQuarantine({
            ...r,
            charge_category: r.charge_category || classifyCharge(r.charge || ''),
            disposition: r.disposition || classifyDisposition(r.disposition_text || r.disposition || '')
          })
        )
      : [];

    return sendJson(res, 200, {
      ok: true,
      mode: roll?.generated_at || civil?.updated_at ? 'STORED_FEED_DATA' : 'STANDBY_AWAITING_FEED',
      policy_mode: policyMode,
      felony_roll: roll
        ? { ...roll, records: safeRecords }
        : {
            status: 'STANDBY_AWAITING_FEED',
            disposition_totals: { CONVICTED: 0, DEFERRED: 0, DISMISSED: 0, ACQUITTED: 0, PENDING: 0 },
            records: []
          },
      civil_distress: civil ? { ...civil, rows: (civil.rows || []).filter(isLiveRecord) } : DEFAULT_CIVIL_FALLBACK,
      docket_watch_recent: (recentMoves || []).filter(isLiveRecord)
    });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}
