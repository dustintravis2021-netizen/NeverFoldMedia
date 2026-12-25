import crypto from 'node:crypto';
import { isRedisConfigured, redisCmd } from './redis.js';

const memoryBuckets = new Map();

/**
 * Timing-safe Bearer token check for all /api/agents/* cron endpoints.
 */
export function verifyCronAuth(req) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) {
    return { ok: false, status: 503, error: 'CRON_SECRET is not configured.' };
  }
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  if (!header.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized: missing Bearer token.' };
  }
  const provided = header.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Unauthorized: invalid Bearer token.' };
  }
  return { ok: true };
}

/**
 * Extract client IP safely for rate-limit hashing without storing raw IP addresses.
 */
export function getHashedClientKey(req, scope = 'global') {
  const forwarded = req.headers?.['x-forwarded-for'] || '';
  const rawIp = String(forwarded).split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(`${scope}:${rawIp}`).digest('hex').slice(0, 16);
}

/**
 * Fixed-window rate limiter backed by Upstash Redis with in-memory fallback.
 */
export async function checkRateLimit(req, scope, maxRequests = 15, windowSeconds = 300) {
  const bucketKey = `ratelimit:${scope}:${getHashedClientKey(req, scope)}`;

  if (isRedisConfigured()) {
    try {
      const count = await redisCmd(['INCR', bucketKey]);
      if (Number(count) === 1) {
        await redisCmd(['EXPIRE', bucketKey, String(windowSeconds)]);
      }
      return {
        allowed: Number(count) <= maxRequests,
        remaining: Math.max(0, maxRequests - Number(count))
      };
    } catch {
      // Fall through to local bucket if Redis hiccups
    }
  }

  const now = Date.now();
  const existing = memoryBuckets.get(bucketKey);
  if (!existing || now > existing.resetAt) {
    memoryBuckets.set(bucketKey, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: maxRequests - 1 };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxRequests,
    remaining: Math.max(0, maxRequests - existing.count)
  };
}

/**
 * Strip potential PII patterns (emails, phone numbers, SSNs) from public-facing strings.
 */
export function scrubPii(input = '') {
  return String(input)
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED-SSN]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED-EMAIL]')
    .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[REDACTED-PHONE]')
    .trim();
}

export function getPolicyMode() {
  const raw = String(process.env.SEX_OFFENSE_POLICY_MODE || 'QUARANTINE').toUpperCase();
  return raw === 'QUARANTINE' ? 'QUARANTINE' : 'QUARANTINE';
}

export function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) raw = raw.slice(0, 64 * 1024);
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}
