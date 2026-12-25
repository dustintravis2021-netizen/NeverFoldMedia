import crypto from 'node:crypto';
import { checkRateLimit, readJsonBody, scrubPii, sendJson } from '../_lib/auth.js';
import { isRedisConfigured, redisPushJson } from '../_lib/redis.js';

const TAKEDOWN_QUEUE_KEY = 'moderation:takedowns';
const ALLOWED_REASONS = new Set([
  'EXPUNCTION_ORDER',
  'NONDISCLOSURE_SEALED',
  'CHARGE_MISCLASSIFICATION',
  'DISPOSITION_ERROR',
  'DUPLICATE_OR_TYPO',
  'OTHER_CORRECTION'
]);

/**
 * 1-Click Correction / Expunction / Sealed Record Takedown intake.
 * Writes strictly to private Redis moderation queue; returns confirmation ID only.
 * Zero PII is ever returned publicly.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const limit = await checkRateLimit(req, 'takedown_intake', 8, 900);
  if (!limit.allowed) {
    return sendJson(res, 429, { ok: false, error: 'Too many requests. Please wait before submitting again.' });
  }

  const body = await readJsonBody(req);
  if (body.website) {
    return sendJson(res, 200, { ok: true, confirmation_id: 'NFM-TD-OK', status: 'QUEUED' });
  }

  const caseNumber = String(body.case_number || '').trim().toUpperCase().slice(0, 40);
  const county = String(body.county || 'Ector County').trim().slice(0, 60);
  const reason = ALLOWED_REASONS.has(String(body.reason || '').toUpperCase())
    ? String(body.reason).toUpperCase()
    : 'OTHER_CORRECTION';
  const details = scrubPii(String(body.details || '').slice(0, 1200));
  const referenceUrl = String(body.reference_url || '').trim().slice(0, 300);
  const contactEmail = String(body.contact_email || '').trim().toLowerCase();

  if (!caseNumber || caseNumber.length < 3) {
    return sendJson(res, 400, { ok: false, error: 'A valid case number or record identifier is required.' });
  }
  if (!details || details.length < 10) {
    return sendJson(res, 400, { ok: false, error: 'Please briefly describe the correction, expunction, or sealing order (min 10 characters).' });
  }
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return sendJson(res, 400, { ok: false, error: 'Provide a valid contact email or leave blank.' });
  }

  const confirmationId = `NFM-TD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const ticket = {
    confirmation_id: confirmationId,
    submitted_at: new Date().toISOString(),
    status: 'PENDING_REVIEW',
    case_number: caseNumber,
    county,
    reason,
    details,
    reference_url: referenceUrl.startsWith('https://') || referenceUrl.startsWith('http://') ? referenceUrl : '',
    contact_hash: contactEmail ? crypto.createHash('sha256').update(contactEmail).digest('hex') : null
  };

  if (isRedisConfigured()) {
    try {
      await redisPushJson(TAKEDOWN_QUEUE_KEY, ticket, 500);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: `Could not queue takedown request: ${err.message}` });
    }
  }

  return sendJson(res, 201, {
    ok: true,
    confirmation_id: confirmationId,
    status: 'PENDING_REVIEW',
    stored_live: isRedisConfigured(),
    notice: 'Your request has been queued for manual review. Zero personal data is published or returned on public endpoints.'
  });
}
