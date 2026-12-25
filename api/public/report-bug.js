import { Redis } from '@upstash/redis';

/**
 * UNREPRESENTED // Never Fold Media
 * Lightweight, rate-limited bug report intake endpoint.
 * Stores private reports in Upstash Redis with 30-day automatic TTL.
 */

const TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const RATE_LIMIT_SECONDS = 60;
const RATE_LIMIT_MAX = 5;

function getRedisClient() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL);
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'] || req.headers?.['X-Forwarded-For'] || '';
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const category = String(body.category || '').trim().slice(0, 48);
  const summary = String(body.summary || '').trim().slice(0, 140);
  const details = String(body.details || '').trim().slice(0, 2000);
  const pageUrl = String(body.pageUrl || '').trim().slice(0, 300);
  const contact = String(body.contact || '').trim().slice(0, 120);

  if (!category || !summary || !details) {
    return res.status(400).json({ ok: false, error: 'Category, summary, and details are required.' });
  }

  const reportId = `bug-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const record = {
    id: reportId,
    category,
    summary,
    details,
    pageUrl,
    contact,
    userAgent: String(req.headers?.['user-agent'] || '').slice(0, 200),
    createdAt: new Date().toISOString()
  };

  const redis = getRedisClient();
  if (!redis) {
    return res.status(200).json({
      ok: true,
      mode: 'OFFLINE_NO_REDIS',
      id: reportId,
      message: 'Redis not yet configured. Report validated cleanly in offline mode.'
    });
  }

  try {
    const ip = getClientIp(req);
    const rateKey = `unrepresented:ratelimit:bug:${ip}`;
    const count = await redis.incr(rateKey);
    if (count === 1) await redis.expire(rateKey, RATE_LIMIT_SECONDS);
    if (count > RATE_LIMIT_MAX) {
      return res.status(429).json({ ok: false, error: 'Rate limit exceeded. Please wait a minute and try again.' });
    }

    await redis.set(`unrepresented:bug_reports:${reportId}`, record, { ex: TTL_SECONDS });
    return res.status(200).json({
      ok: true,
      mode: 'LIVE_REDIS',
      id: reportId,
      retention_days: 30
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Unable to store bug report' });
  }
}
