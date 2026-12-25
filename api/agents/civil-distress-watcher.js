import { verifyCronAuth, sendJson } from '../_lib/auth.js';
import { isRedisConfigured, redisSetJson } from '../_lib/redis.js';

const CIVIL_KEY = 'unrepresented:civil_distress';

const STATUTORY_NOTES = {
  FORECLOSURE: 'Tex. Prop. Code § 51.002 — First Tuesday auction; 21-day advance posting rule.',
  BANKRUPTCY: '11 U.S.C. § 362 — Automatic stay stops foreclosure, eviction, and collections when filed.',
  EVICTION: 'Tex. Prop. Code Ch. 24 / TRCP 510 — 5-calendar-day appeal deadline from JP judgment.'
};

function normalizeCivilRow(recordType, row = {}) {
  return {
    record_type: recordType,
    county: String(row.county || 'Ector County').trim(),
    case_or_notice_id: String(row.case_or_notice_id || row.id || '').trim(),
    party_or_address_summary: String(row.party_or_address_summary || row.summary || '').slice(0, 160).trim(),
    filing_or_sale_date: String(row.filing_or_sale_date || row.date || '').slice(0, 10),
    statutory_deadline_note: STATUTORY_NOTES[recordType] || '',
    source_url: String(row.source_url || '').trim(),
    ingested_at: new Date().toISOString()
  };
}

async function fetchJsonFeed(url, recordType) {
  if (!url) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'NeverFoldMedia-CivilDistressWatcher/2.6' },
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data) ? data : Array.isArray(data.records) ? data.records : [];
    return list.slice(0, 100).map((r) => normalizeCivilRow(recordType, r));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCourtListenerBankruptcies() {
  const token = process.env.COURTLISTENER_API_TOKEN;
  if (!token) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(
      'https://www.courtlistener.com/api/rest/v4/search/?q=Midland+OR+Odessa&type=r&court=txwb',
      {
        headers: {
          Authorization: `Token ${token}`,
          'User-Agent': 'NeverFoldMedia-CivilDistressWatcher/2.6'
        },
        signal: controller.signal
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results.slice(0, 50) : [];
    return results.map((r) =>
      normalizeCivilRow('BANKRUPTCY', {
        county: 'W.D. Tex. (Midland-Odessa)',
        case_or_notice_id: r.docketNumber || '',
        party_or_address_summary: r.caseName || '',
        filing_or_sale_date: r.dateFiled || '',
        source_url: r.absolute_url ? `https://www.courtlistener.com${r.absolute_url}` : 'https://www.courtlistener.com/'
      })
    );
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  const auth = verifyCronAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

  const [foreclosures, evictions, bankruptcies] = await Promise.all([
    fetchJsonFeed(process.env.FORECLOSURE_PUBLIC_FEED_URL, 'FORECLOSURE'),
    fetchJsonFeed(process.env.EVICTION_PUBLIC_FEED_URL, 'EVICTION'),
    fetchCourtListenerBankruptcies()
  ]);

  const rows = [...foreclosures, ...bankruptcies, ...evictions];
  const status = rows.length > 0 ? 'ACTIVE' : 'STANDBY_AWAITING_FEED';

  const payload = {
    status,
    updated_at: new Date().toISOString(),
    fcra_notice: 'B2B property/docket-level public record research only. Prohibited for tenant, employment, or credit screening.',
    counts: {
      FORECLOSURE: foreclosures.length,
      BANKRUPTCY: bankruptcies.length,
      EVICTION: evictions.length
    },
    rows,
    official_portals: [
      { label: 'Ector County Clerk Foreclosures', url: 'https://www.co.ector.tx.us/' },
      { label: 'Midland County Clerk', url: 'https://www.co.midland.tx.us/' },
      { label: 'W.D. Tex. Bankruptcy (CourtListener / RECAP)', url: 'https://www.courtlistener.com/?q=&type=r&court=txwb' },
      { label: 'Texas Justice Court Rules (TRCP 510)', url: 'https://www.txcourts.gov/' }
    ]
  };

  if (isRedisConfigured()) {
    await redisSetJson(CIVIL_KEY, payload);
  }

  return sendJson(res, 200, {
    ok: true,
    ...payload
  });
}
