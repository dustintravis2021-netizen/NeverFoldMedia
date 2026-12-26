import { isLiveRecord } from '../_lib/live-data.js';
import crypto from 'node:crypto';
import { checkRateLimit, readJsonBody, sendJson, getPolicyMode } from '../_lib/auth.js';
import { isRedisConfigured, redisCmd, redisReadJsonList, redisPushJson, redisGetJson } from '../_lib/redis.js';

const WATCHLIST_KEY = 'docket:watchlist';
const MOVES_PREFIX = 'docket:moves:';
const ALERTS_QUEUE_KEY = 'docket:alerts:queue';
const SUBS_KEY = 'docket:subscriptions';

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
        mode: 'STANDBY_NO_REDIS',
        adapters: { courtlistener: Boolean(process.env.COURTLISTENER_API_TOKEN), ector_public_feed: Boolean(process.env.ECTOR_DOCKET_FEED_URL) },
        ingestion: null,
        policy_mode: getPolicyMode(),
        notice: 'Connect UPSTASH_REDIS_REST_URL/TOKEN and feed adapters for live diffs. Zero subscriber emails exposed.',
        timelines: []
      });
    }

    try {
      if (requestedCase) {
        const key = makeCaseKey(requestedCourt, requestedCase);
        const moves = (await redisReadJsonList(`${MOVES_PREFIX}${key}`, 0, 29)).filter(isLiveRecord);
        return sendJson(res, 200, {
          ok: true,
          mode: moves.length ? 'LIVE' : 'EMPTY_WATCH_TIMELINE',
          policy_mode: getPolicyMode(),
          case_key: key,
          timelines: moves
        });
      }

      const timelines = (await redisReadJsonList(ALERTS_QUEUE_KEY, 0, 24)).filter(isLiveRecord);
      const ingestion = await redisGetJson('docket:ingestion:status');
      return sendJson(res, 200, {
        ok: true,
        mode: timelines.length ? 'LIVE' : 'AWAITING_DOCKET_MOVEMENTS',
        adapters: { courtlistener: Boolean(process.env.COURTLISTENER_API_TOKEN), ector_public_feed: Boolean(process.env.ECTOR_DOCKET_FEED_URL) },
        ingestion,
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

    if (!isRedisConfigured()) {
      return sendJson(res, 503, { ok: false, error: 'Watch storage is not configured. No watch was saved.' });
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
      message: `Saved watch for ${caseNumber} (${court}). Collection requires a configured source and a successful scheduled run; alerts appear only after a baseline changes.`
    });
  }

  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
}
