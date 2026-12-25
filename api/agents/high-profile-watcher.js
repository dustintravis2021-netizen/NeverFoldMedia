import { Redis } from '@upstash/redis';
import { isSexOffenseBlocked } from './oaoa-weekly-publisher.js';

/**
 * UNREPRESENTED // Never Fold Media
 * High-Profile Case Operations Desk Watcher
 *
 * Schedule (UTC via vercel.json):
 *  - Daily 13:00 UTC (7:00 AM CST / 8:00 AM CDT)
 *
 * Ensures Vercel crons never 404, re-runs deterministic sex-offense
 * blocklist across candidates, and reports items ready for promotion
 * into `unrepresented:high_profile:dossiers`.
 */

const REDIS_KEYS = {
  CANDIDATES: 'unrepresented:high_profile:candidates',
  DOSSIERS: 'unrepresented:high_profile:dossiers',
  LAST_WATCH: 'unrepresented:high_profile:last_watch'
};

function getRedisClient() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL);
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function isAuthorized(req) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return { ok: false, status: 500, reason: 'CRON_SECRET not configured' };
  }
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (authHeader === `Bearer ${cronSecret}`) {
    return { ok: true };
  }
  return { ok: false, status: 401, reason: 'Unauthorized' };
}

export default async function handler(req, res) {
  const auth = isAuthorized(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.reason });
  }

  const redis = getRedisClient();
  if (!redis) {
    return res.status(200).json({
      ok: true,
      status: 'REDIS_NOT_CONFIGURED',
      ready_for_promotion: [],
      blocked_purged: 0,
      checked_at: new Date().toISOString()
    });
  }

  try {
    const rawCandidates = (await redis.get(REDIS_KEYS.CANDIDATES)) || [];
    const candidates = Array.isArray(rawCandidates) ? rawCandidates : [];
    const rawDossiers = (await redis.get(REDIS_KEYS.DOSSIERS)) || [];
    const dossiers = Array.isArray(rawDossiers) ? rawDossiers : [];

    const existingIds = new Set(dossiers.map((d) => d?.cause_number || d?.id).filter(Boolean));
    const cleanCandidates = [];
    const readyForPromotion = [];
    let blockedPurged = 0;

    for (const c of candidates) {
      const gate = isSexOffenseBlocked(c);
      if (gate.blocked) {
        blockedPurged += 1;
        continue;
      }
      cleanCandidates.push(c);

      const dedupeKey = c?.cause_number || c?.id;
      if (!existingIds.has(dedupeKey)) {
        readyForPromotion.push({
          id: c.id,
          county: c.county || 'Ector County',
          defendant: c.defendant || '',
          cause_number: c.cause_number || '',
          charge: c.charge || '',
          status: c.status || 'PENDING',
          ch59_forfeiture: Boolean(c.ch59_forfeiture),
          source_url: c.source_url || '',
          flagged_at: c.flagged_at || null
        });
      }
    }

    // Persist scrubbed candidate list if any blocked records were purged
    if (blockedPurged > 0) {
      await redis.set(REDIS_KEYS.CANDIDATES, cleanCandidates);
    }

    const report = {
      ok: true,
      status: readyForPromotion.length > 0 ? 'PROMOTION_READY' : 'IDLE',
      target_key: REDIS_KEYS.DOSSIERS,
      total_candidates: cleanCandidates.length,
      active_dossiers: dossiers.length,
      blocked_purged: blockedPurged,
      ready_count: readyForPromotion.length,
      ready_for_promotion: readyForPromotion.slice(0, 25),
      checked_at: new Date().toISOString()
    };

    await redis.set(REDIS_KEYS.LAST_WATCH, {
      checked_at: report.checked_at,
      status: report.status,
      ready_count: report.ready_count,
      blocked_purged
    });

    return res.status(200).json(report);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'High-profile watcher failed'
    });
  }
}
