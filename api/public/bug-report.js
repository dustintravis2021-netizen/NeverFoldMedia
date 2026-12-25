import crypto from 'node:crypto';
import { checkRateLimit, readJsonBody, scrubPii, sendJson } from '../_lib/auth.js';
import { isRedisConfigured, redisPushJson } from '../_lib/redis.js';

const BUG_QUEUE_KEY = 'moderation:bug_reports';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const limit = await checkRateLimit(req, 'bug_report', 8, 600);
  if (!limit.allowed) {
    return sendJson(res, 429, { ok: false, error: 'Rate limit exceeded. Try again shortly.' });
  }

  const body = await readJsonBody(req);
  if (body.website) {
    return sendJson(res, 200, { ok: true, report_id: 'NFM-BUG-OK' });
  }

  const area = String(body.area || 'Other').trim().slice(0, 60);
  const summary = scrubPii(String(body.summary || '').slice(0, 140));
  const details = scrubPii(String(body.details || '').slice(0, 2000));

  if (summary.length < 5 || details.length < 10) {
    return sendJson(res, 400, { ok: false, error: 'Provide a concise summary and steps to reproduce.' });
  }

  const reportId = `NFM-BUG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const entry = {
    report_id: reportId,
    area,
    summary,
    details,
    created_at: new Date().toISOString()
  };

  if (isRedisConfigured()) {
    try {
      await redisPushJson(BUG_QUEUE_KEY, entry, 300);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 201, {
    ok: true,
    report_id: reportId,
    stored_live: isRedisConfigured(),
    notice: 'Bug report logged privately (30-day retention policy).'
  });
}
