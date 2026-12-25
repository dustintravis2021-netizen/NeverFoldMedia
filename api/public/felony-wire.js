import { Redis } from '@upstash/redis';
import { TRANSPARENCY_DIRECTORY, CHARGE_CATEGORIES } from '../agents/oaoa-weekly-publisher.js';

/**
 * UNREPRESENTED // Never Fold Media
 * Edge-cached Public Felony Wire, Official Watch, Time-Series & Transparency Breakdown Endpoint
 */

const REDIS_KEYS = {
  WEEKLY_ROLLS: 'unrepresented:ector:weekly_rolls',
  DOSSIERS: 'unrepresented:high_profile:dossiers',
  OFFICIAL_WATCH: 'unrepresented:official_watch',
  COMMS_FEED: 'unrepresented:comms_feed',
  TIMESERIES: 'unrepresented:stats:timeseries',
  META_LAST_RUN: 'unrepresented:ector:last_run',
  META_WATCH_RUN: 'unrepresented:official_watch:last_run'
};

function getRedisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function emptyChargeCategoryMap() {
  const out = {};
  for (const cat of CHARGE_CATEGORIES) {
    out[cat] = {
      total: 0,
      dismissed: 0,
      deferred: 0,
      probation: 0,
      tdcj_prison: 0,
      plea_down: 0,
      dismissed_pct: 0,
      deferred_probation_pct: 0,
      tdcj_prison_pct: 0,
      plea_down_pct: 0,
      avg_prison_yrs: 0
    };
  }
  return out;
}

function aggregateChargeCategories(points) {
  const acc = {};
  for (const cat of CHARGE_CATEGORIES) {
    acc[cat] = { total: 0, dismissed: 0, deferred: 0, probation: 0, tdcj_prison: 0, plea_down: 0, prison_n: 0, prison_sum: 0 };
  }
  for (const pt of points) {
    const bc = pt?.by_charge_category;
    if (!bc || typeof bc !== 'object') continue;
    for (const cat of CHARGE_CATEGORIES) {
      const src = bc[cat];
      if (!src) continue;
      acc[cat].total += Number(src.total || 0);
      acc[cat].dismissed += Number(src.dismissed || 0);
      acc[cat].deferred += Number(src.deferred || 0);
      acc[cat].probation += Number(src.probation || 0);
      acc[cat].tdcj_prison += Number(src.tdcj_prison || 0);
      acc[cat].plea_down += Number(src.plea_down || 0);
      const n = Number(src.prison_yrs_n || 0);
      const sum = Number(src.prison_yrs_sum || 0);
      if (n > 0) {
        acc[cat].prison_n += n;
        acc[cat].prison_sum += sum;
      } else if (src.avg_prison_yrs > 0 && src.tdcj_prison > 0) {
        acc[cat].prison_n += Number(src.tdcj_prison);
        acc[cat].prison_sum += Number(src.avg_prison_yrs) * Number(src.tdcj_prison);
      }
    }
  }
  const out = {};
  for (const cat of CHARGE_CATEGORIES) {
    const v = acc[cat];
    const t = v.total;
    out[cat] = {
      total: t,
      dismissed: v.dismissed,
      deferred: v.deferred,
      probation: v.probation,
      tdcj_prison: v.tdcj_prison,
      plea_down: v.plea_down,
      dismissed_pct: t ? Number(((v.dismissed / t) * 100).toFixed(1)) : 0,
      deferred_probation_pct: t ? Number((((v.deferred + v.probation) / t) * 100).toFixed(1)) : 0,
      tdcj_prison_pct: t ? Number(((v.tdcj_prison / t) * 100).toFixed(1)) : 0,
      plea_down_pct: t ? Number(((v.plea_down / t) * 100).toFixed(1)) : 0,
      avg_prison_yrs: v.prison_n ? Number((v.prison_sum / v.prison_n).toFixed(1)) : 0
    };
  }
  return out;
}

function aggregateAssetsSummary(points) {
  let ytdForf = 0;
  let seizureCount = 0;
  const recentItems = [];
  const latestRollUsd = points.length > 0 ? Number(points[0]?.forfeiture_total_usd || 0) : 0;

  for (const pt of points) {
    ytdForf += Number(pt?.forfeiture_total_usd || 0);
    seizureCount += Number(pt?.seizure_count || 0);
    if (Array.isArray(pt?.recent_assets)) {
      for (const item of pt.recent_assets) {
        if (recentItems.length < 15) {
          recentItems.push({
            description: String(item?.description || 'Ch. 59 Seized Asset'),
            amount_usd: Number(item?.amount_usd || 0),
            edition_date: String(item?.edition_date || pt?.edition_date || ''),
            statute_tag: 'Tex. Code Crim. Proc. Ch. 59',
            location: String(item?.location || 'Not Listed in Roll')
          });
        }
      }
    }
  }

  return {
    ytd_forfeiture_usd: Math.round(ytdForf),
    latest_roll_usd: Math.round(latestRollUsd),
    seizure_count: seizureCount,
    recent_items: recentItems
  };
}

function aggregateLocations(points, officialWatch) {
  const map = {};
  for (const pt of points) {
    const bl = pt?.by_location;
    if (!bl || typeof bl !== 'object') continue;
    for (const [loc, v] of Object.entries(bl)) {
      const key = String(loc || '').trim() || 'Not Listed in Roll';
      if (!map[key]) {
        map[key] = {
          indictments: 0,
          dispositions: 0,
          dismissals: 0,
          forfeiture_usd: 0,
          complaints_or_pia_filed: 0
        };
      }
      map[key].indictments += Number(v?.indictments || 0);
      map[key].dispositions += Number(v?.dispositions || 0);
      map[key].dismissals += Number(v?.dismissals || 0);
      map[key].forfeiture_usd += Number(v?.forfeiture_usd || 0);
      map[key].complaints_or_pia_filed += Number(v?.complaints_or_pia_filed || 0);
    }
  }
  if (Array.isArray(officialWatch)) {
    for (const item of officialWatch) {
      if (!item?.pia_filed && !item?.complaint_filed) continue;
      const key = String(item?.agency || item?.county || 'Not Listed in Roll').trim() || 'Not Listed in Roll';
      if (!map[key]) {
        map[key] = {
          indictments: 0,
          dispositions: 0,
          dismissals: 0,
          forfeiture_usd: 0,
          complaints_or_pia_filed: 0
        };
      }
      map[key].complaints_or_pia_filed += 1;
    }
  }
  return map;
}

function buildEmptyResponse(mode, extra = {}) {
  return {
    ok: mode !== 'ERROR',
    mode,
    data_source: 'STANDBY_STATUTORY_BASELINE',
    updated_at: null,
    official_watch_updated_at: null,
    weekly_rolls: [],
    high_profile_cases: [],
    official_watch: [],
    comms_feed: [],
    graph_data: [],
    by_charge_category: {
      ytd: emptyChargeCategoryMap(),
      latest_roll: emptyChargeCategoryMap()
    },
    assets_summary: {
      ytd_forfeiture_usd: 0,
      latest_roll_usd: 0,
      seizure_count: 0,
      recent_items: []
    },
    by_location: {},
    transparency_directory: TRANSPARENCY_DIRECTORY,
    ...extra
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const redis = getRedisClient();
  if (!redis) {
    return res.status(200).json(buildEmptyResponse('OFFLINE_NO_REDIS'));
  }

  try {
    const [weeklyRolls, highProfileCases, officialWatch, commsFeed, graphData, lastRun, watchRun] = await Promise.all([
      redis.get(REDIS_KEYS.WEEKLY_ROLLS),
      redis.get(REDIS_KEYS.DOSSIERS),
      redis.get(REDIS_KEYS.OFFICIAL_WATCH),
      redis.get(REDIS_KEYS.COMMS_FEED),
      redis.get(REDIS_KEYS.TIMESERIES),
      redis.get(REDIS_KEYS.META_LAST_RUN),
      redis.get(REDIS_KEYS.META_WATCH_RUN)
    ]);

    const cleanGraph = (Array.isArray(graphData) ? graphData : []).filter((p) => p && typeof p.edition_date === 'string').sort((a, b) => b.edition_date.localeCompare(a.edition_date));
    const year = new Date().getUTCFullYear().toString();
    const ytdGraph = cleanGraph.filter((p) => p.edition_date.slice(0, 4) === year);
    const cleanWatch = Array.isArray(officialWatch) ? officialWatch : [];
    const latestSlice = cleanGraph.length > 0 ? [cleanGraph[0]] : [];

    return res.status(200).json({
      ok: true,
      mode: 'LIVE_REDIS',
      data_source: cleanGraph.length > 0 ? 'LIVE_REDIS' : 'STANDBY_STATUTORY_BASELINE',
      updated_at: lastRun?.at || null,
      official_watch_updated_at: watchRun?.checked_at || null,
      weekly_rolls: Array.isArray(weeklyRolls) ? weeklyRolls : [],
      high_profile_cases: Array.isArray(highProfileCases) ? highProfileCases : [],
      official_watch: cleanWatch,
      comms_feed: Array.isArray(commsFeed) ? commsFeed : [],
      graph_data: cleanGraph,
      by_charge_category: {
        ytd: aggregateChargeCategories(ytdGraph),
        latest_roll: aggregateChargeCategories(latestSlice)
      },
      assets_summary: { ...aggregateAssetsSummary(ytdGraph), latest_roll_usd: Number(cleanGraph[0]?.forfeiture_total_usd || 0) },
      by_location: aggregateLocations(cleanGraph, cleanWatch),
      transparency_directory: TRANSPARENCY_DIRECTORY
    });
  } catch (err) {
    return res.status(500).json(buildEmptyResponse('ERROR', { error: err?.message || 'Unable to read felony wire' }));
  }
}
