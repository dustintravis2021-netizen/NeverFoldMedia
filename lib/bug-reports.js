import { createHmac, randomUUID } from 'node:crypto';

const areas = new Set(['navigation', 'case-locker', 'books-checkout', 'chat', 'accounts', 'calculators', 'other']);
const retentionSeconds = 30 * 24 * 60 * 60;
const maxBodyBytes = 8192;

// Atomic limits and storage. The index contains IDs only; each report expires
// independently after 30 days. Never expose a public GET/list endpoint.
export const storeScript = `
local hourly = redis.call('INCR', KEYS[1])
if hourly == 1 then redis.call('EXPIRE', KEYS[1], 3600) end
if hourly > 5 then return 0 end
local daily = redis.call('INCR', KEYS[2])
if daily == 1 then redis.call('EXPIRE', KEYS[2], 86400) end
if daily > 100 then return 0 end
redis.call('SET', KEYS[3], ARGV[1], 'EX', ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[4], '-inf', ARGV[3])
redis.call('ZADD', KEYS[4], ARGV[4], ARGV[5])
redis.call('ZREMRANGEBYRANK', KEYS[4], 0, -3001)
redis.call('EXPIRE', KEYS[4], ARGV[2])
return 1
`;

function reply(status, body, extraHeaders = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  } });
}

async function readBody(request) {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createReportHandler({ env = process.env, fetchImpl = fetch, now = Date.now, uuid = randomUUID } = {}) {
  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, { error: 'Use the bug-report form to submit a report.' }, { Allow: 'POST' });
    const origin = request.headers.get('origin');
    if (!origin || origin !== new URL(request.url).origin) return reply(403, { error: 'Submit reports from this site.' });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, { error: 'Send a JSON report.' });
    }
    const data = await readBody(request);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(400, { error: 'Invalid or oversized report.' });
    const validString = (key, min, max) => typeof data[key] === 'string' && data[key].trim().length >= min && data[key].trim().length <= max;
    if (!areas.has(data.area) || !validString('summary', 5, 120) || !validString('details', 20, 2000) || data.consent !== true || data.website !== '') {
      return reply(400, { error: 'Choose an area, add a short summary and reproduction steps, and confirm the privacy notice.' });
    }
    const endpoint = env.KV_REST_API_URL;
    const token = env.KV_REST_API_TOKEN;
    if (!endpoint || !token) return reply(503, { error: 'Reporting is temporarily unavailable. Your report has not been saved; keep a copy and try again later.' });
    try {
      const parsedEndpoint = new URL(endpoint);
      if (parsedEndpoint.protocol !== 'https:' || parsedEndpoint.username || parsedEndpoint.password) throw new Error('Invalid storage configuration');
      const timestamp = now();
      const id = uuid();
      const namespace = env.VERCEL_ENV === 'production' ? 'production' : 'preview';
      const prefix = `neverfoldmedia:bug-reports:${namespace}`;
      // Short-lived keyed pseudonym for abuse limits only. Raw IP, user agent,
      // referrer, cookies, account data, and case contents are not saved by us.
      const ip = (request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
      const hour = Math.floor(timestamp / 3600000);
      const bucket = createHmac('sha256', token).update(`${hour}:${ip}`).digest('hex');
      const report = {
        id,
        createdAt: new Date(timestamp).toISOString(),
        area: data.area,
        summary: data.summary.trim(),
        details: data.details.trim(),
        release: /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA || '') ? env.VERCEL_GIT_COMMIT_SHA : 'unknown',
      };
      const response = await fetchImpl(parsedEndpoint.href, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', storeScript, 4,
          `${prefix}:limit:${hour}:${bucket}`,
          `${prefix}:daily:${Math.floor(timestamp / 86400000)}`,
          `${prefix}:report:${id}`,
          `${prefix}:index`,
          JSON.stringify(report), retentionSeconds, timestamp - retentionSeconds * 1000, timestamp, id,
        ]),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Storage rejected report');
      const result = await response.json();
      if (result.result === 0) return reply(429, { error: 'Report limit reached. Please keep a copy and try again later.' }, { 'Retry-After': '3600' });
      if (result.error || result.result !== 1) throw new Error('Storage did not confirm report');
      return reply(201, { id, message: 'Report saved. Thank you for helping improve the site.' });
    } catch {
      // Never log report bodies, provider responses, or storage credentials.
      return reply(503, { error: 'Could not confirm your report was saved. Keep a copy; retrying may create a duplicate.' });
    }
  };
}
