import { Redis } from '@upstash/redis';

/**
 * UNREPRESENTED // Never Fold Media
 * Edge-cached Public Felony Wire & Official Accountability Read Endpoint
 */

const REDIS_KEYS = {
  WEEKLY_ROLLS: 'unrepresented:ector:weekly_rolls',
  DOSSIERS: 'unrepresented:high_profile:dossiers',
  OFFICIAL_WATCH: 'unrepresented:official_watch',
  COMMS_FEED: 'unrepresented:comms_feed',
  META_LAST_RUN: 'unrepresented:ector:last_run',
  META_WATCH_RUN: 'unrepresented:official_watch:last_run'
};

function getRedisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const redis = getRedisClient();
  if (!redis) {
    return res.status(200).json({
      ok: true,
      mode: 'OFFLINE_NO_REDIS',
      updated_at: null,
      official_watch_updated_at: null,
      weekly_rolls: [],
      high_profile_cases: [],
      official_watch: [],
      comms_feed: []
    });
  }

  try {
    const [weeklyRolls, highProfileCases, officialWatch, commsFeed, lastRun, watchRun] = await Promise.all([
      redis.get(REDIS_KEYS.WEEKLY_ROLLS),
      redis.get(REDIS_KEYS.DOSSIERS),
      redis.get(REDIS_KEYS.OFFICIAL_WATCH),
      redis.get(REDIS_KEYS.COMMS_FEED),
      redis.get(REDIS_KEYS.META_LAST_RUN),
      redis.get(REDIS_KEYS.META_WATCH_RUN)
    ]);

    return res.status(200).json({
      ok: true,
      mode: 'LIVE_REDIS',
      updated_at: lastRun?.at || null,
      official_watch_updated_at: watchRun?.checked_at || null,
      weekly_rolls: Array.isArray(weeklyRolls) ? weeklyRolls : [],
      high_profile_cases: Array.isArray(highProfileCases) ? highProfileCases : [],
      official_watch: Array.isArray(officialWatch) ? officialWatch : [],
      comms_feed: Array.isArray(commsFeed) ? commsFeed : []
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      mode: 'ERROR',
      error: err?.message || 'Unable to read felony wire',
      weekly_rolls: [],
      high_profile_cases: [],
      official_watch: [],
      comms_feed: []
    });
  }
}
