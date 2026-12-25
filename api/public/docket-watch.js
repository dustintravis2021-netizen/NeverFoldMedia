import crypto from 'node:crypto';
import { checkRateLimit, readJsonBody, sendJson, getPolicyMode } from '../_lib/auth.js';
import { isRedisConfigured, redisCmd, redisReadJsonList, redisPushJson } from '../_lib/redis.js';

const WATCHLIST_KEY = 'docket:watchlist';
const MOVES_PREFIX = 'docket:moves:';
const ALERTS_QUEUE_KEY = 'docket:alerts:queue';
const SUBS_KEY = 'docket:subscriptions';

const SAMPLE_TIMELINES = [
  {
    id: 'SAMPLE-MV-01',
    case_key: 'tx-ector:26-1410-CR',
    case_number: '26-1410-CR',
    court: 'Ector County 358th District Court',
    detected_at: '2026-12-23T14:15:00Z',
    movement_types: ['CONTINUANCE', 'HEARING_DATE_CHANGE'],
    summary: '[SAMPLE PREVIEW] Pre-trial reset entered; announcement hearing moved from 2027-01-08 to 2027-02-05.',
    content_hash: 'sample-sha256-9a3f1c7e',
    quarantined: false,
    is_sample: true
  },
  {
    id: 'SAMPLE-MV-02',
    case_key: 'tx-ector:26-1288-CR',
    case_number: '26-1288-CR',
    court: 'Ector County 161st District Court',
    detected_at: '2026-12-22T18:40:00Z',
    movement_types: ['BOND_CHANGE', 'NEW_FILING'],
    summary: '[SAMPLE PREVIEW] Surety bond condition amended after defense motion; order filed on docket.',
    content_hash: 'sample-sha256-4d82b10c',
    quarantined: false,
    is_sample: true
  },
  {
    id: 'SAMPLE-MV-03',
    case_key: 'txwd:7-26-BK-70114',
    case_number: '7:26-bk-70114',
    court: 'W.D. Tex. Bankruptcy (Midland-Odessa)',
    detected_at: '2026-12-21T11:05:00Z',
    movement_types: ['NEW_FILING'],
    summary: '[SAMPLE PREVIEW] Chapter 13 voluntary petition docketed; 11 U.S.C. § 362 automatic stay triggered.',
    content_hash: 'sample-sha256-71e0c9b4',
    quarantined: false,
    is_sample: true
  }
];

function makeCaseKey(court = 'tx-ector', caseNumber = '') {
  const cleanCourt = String(court).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'tx-ector';
  const cleanNum = String(caseNumber).toUpperCase().replace(/[^A-Z0-9:-]+/g, '').trim();
  return `${cleanCourt}:${cleanNum}`;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const requestedCase = String(req.query?.case || '').trim();
    const requestedCourt = String(req.query?.court || 'tx-ector').trim();

    if (!isRedisConfigured()) {
      return sendJson(res, 200, {
        ok: true,
        mode: 'SAMPLE_PREVIEW',
        policy_mode: getPolicyMode(),
        notice: 'Connect UPSTASH_REDIS_REST_URL/TOKEN and feed adapters for live diffs. Zero subscriber emails exposed.',
        timelines: SAMPLE_TIMELINES
      });
    }

    try {
      if (requestedCase) {
        const key = makeCaseKey(requestedCourt, requestedCase);
        const moves = await redisReadJsonList(`${MOVES_PREFIX}${key}`, 0, 29);
        return sendJson(res, 200, {
          ok: true,
          mode: moves.length ? 'LIVE' : 'EMPTY_WATCH_TIMELINE',
          policy_mode: getPolicyMode(),
          case_key: key,
          timelines: moves
        });
      }

      const recentAlerts = await redisReadJsonList(ALERTS_QUEUE_KEY, 0, 24);
      const timelines = recentAlerts.length > 0 ? recentAlerts : SAMPLE_TIMELINES;
      return sendJson(res, 200, {
        ok: true,
        mode: recentAlerts.length > 0 ? 'LIVE' : 'SAMPLE_PREVIEW',
        policy_mode: getPolicyMode(),
        timelines
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST') {
    const limit = await checkRateLimit(req, 'docket_watch_sub', 10, 600);
    if (!limit.allowed) {
      return sendJson(res, 429, { ok: false, error: 'Rate limit exceeded. Try again in a few minutes.' });
    }

    const body = await readJsonBody(req);
    // Honeypot anti-bot field
    if (body.website) {
      return sendJson(res, 200, { ok: true, watch_id: 'NFM-DW-OK', status: 'RECEIVED' });
    }

    const caseNumber = String(body.case_number || '').trim().toUpperCase();
    const court = String(body.court || 'Ector County').trim().slice(0, 80);
    const emailRaw = String(body.email || '').trim().toLowerCase();
    const adapter = /w\.d\.\s*tex|federal|bankruptcy|bk/i.test(court) ? 'courtlistener' : 'ector_public_feed';

    if (!/^[A-Z0-9][A-Z0-9:/._-]{3,31}$/.test(caseNumber)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Enter a valid case or docket number (4–32 alphanumeric characters, e.g., 26-1410-CR).'
      });
    }

    if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      return sendJson(res, 400, { ok: false, error: 'Provide a valid email address or leave email blank.' });
    }

    const caseKey = makeCaseKey(adapter === 'courtlistener' ? 'txwd' : 'tx-ector', caseNumber);
    const watchId = `NFM-DW-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString();

    const targetEntry = {
      case_key: caseKey,
      case_number: caseNumber,
      court,
      adapter,
      added_at: createdAt
    };

    const emailHash = emailRaw
      ? crypto.createHash('sha256').update(emailRaw).digest('hex')
      : null;

    if (isRedisConfigured()) {
      try {
        await redisCmd(['SADD', WATCHLIST_KEY, JSON.stringify(targetEntry)]);
        if (emailHash) {
          await redisPushJson(
            SUBS_KEY,
            {
              watch_id: watchId,
              case_key: caseKey,
              case_number: caseNumber,
              court,
              email_hash: emailHash,
              created_at: createdAt
            },
            500
          );
        }
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: `Watchlist save failed: ${err.message}` });
      }
    }

    return sendJson(res, 201, {
      ok: true,
      watch_id: watchId,
      case_key: caseKey,
      case_number: caseNumber,
      court,
      adapter,
      stored_live: isRedisConfigured(),
      message: isRedisConfigured()
        ? `Watching ${caseNumber} (${court}). Diff alerts queue only when real docket movement posts.`
        : `Validated ${caseNumber} (${court}). Connect Upstash Redis env vars to persist live watches.`
    });
  }

  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
}
