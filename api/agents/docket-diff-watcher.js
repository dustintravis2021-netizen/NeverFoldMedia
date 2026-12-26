import { isLiveRecord } from '../_lib/live-data.js';
import crypto from 'node:crypto';
import { verifyCronAuth, sendJson, getPolicyMode } from '../_lib/auth.js';
import {
  isRedisConfigured,
  redisCmd,
  redisGetJson,
  redisSetJson,
  redisPushJson
} from '../_lib/redis.js';
import { classifyCharge, classifyDisposition } from '../_lib/classifier.js';

const WATCHLIST_KEY = 'docket:watchlist';
const SNAP_PREFIX = 'docket:snap:';
const MOVES_PREFIX = 'docket:moves:';
const ALERTS_QUEUE_KEY = 'docket:alerts:queue';

const REQUEST_TIMEOUT_MS = 12000;
const ADAPTER_DELAY_MS = 750;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeCaseKey(court = 'tx-ector', caseNumber = '') {
  const cleanCourt = String(court).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  const cleanNum = String(caseNumber).toUpperCase().replace(/[^A-Z0-9:-]+/g, '').trim();
  return `${cleanCourt}:${cleanNum}`;
}

function normalizeSnapshot(raw = {}) {
  const events = Array.isArray(raw.events)
    ? raw.events.map((e) => ({
        date: String(e.date || '').trim(),
        code: String(e.code || '').trim().toUpperCase(),
        description: String(e.description || '').trim()
      }))
    : [];

  events.sort((a, b) => `${a.date}:${a.code}:${a.description}`.localeCompare(`${b.date}:${b.code}:${b.description}`));

  const chargeText = String(raw.charge || '').trim();
  const chargeCategory = classifyCharge(chargeText);
  const disposition = classifyDisposition(String(raw.status || raw.disposition || ''));

  const normalized = {
    case_number: String(raw.case_number || '').toUpperCase().trim(),
    court: String(raw.court || 'Ector County').trim(),
    source_adapter: String(raw.source_adapter || '').trim(),
    source_url: String(raw.source_url || '').trim(),
    status: String(raw.status || 'PENDING').trim(),
    disposition,
    charge_category: chargeCategory,
    quarantined: chargeCategory === 'SEX_OFFENSE',
    next_hearing_date: String(raw.next_hearing_date || '').trim(),
    bond_amount: raw.bond_amount !== undefined && raw.bond_amount !== null ? String(raw.bond_amount).trim() : '',
    events
  };

  const hashPayload = JSON.stringify({
    status: normalized.status,
    disposition: normalized.disposition,
    next_hearing_date: normalized.next_hearing_date,
    bond_amount: normalized.bond_amount,
    events: normalized.events
  });

  const contentHash = crypto.createHash('sha256').update(hashPayload).digest('hex');
  return { ...normalized, content_hash: contentHash };
}

function detectMovementTypes(prev, next) {
  const types = new Set();
  if (!prev) {
    types.add('BASELINE_CREATED');
    return Array.from(types);
  }

  if (prev.next_hearing_date !== next.next_hearing_date) {
    types.add('HEARING_DATE_CHANGE');
  }
  if (prev.bond_amount !== next.bond_amount) {
    types.add('BOND_CHANGE');
  }

  const prevKeys = new Set((prev.events || []).map((e) => `${e.date}|${e.code}|${e.description}`));
  const newEvents = (next.events || []).filter((e) => !prevKeys.has(`${e.date}|${e.code}|${e.description}`));

  if (newEvents.length > 0) {
    types.add('NEW_FILING');
    for (const ev of newEvents) {
      const text = `${ev.code} ${ev.description}`.toUpperCase();
      if (/\bINDICT|TRUE BILL\b/.test(text)) types.add('INDICTMENT');
      if (/\bCONTINU|RESET\b/.test(text)) types.add('CONTINUANCE');
      if (/\bDISMISS|NO[- ]?BILL|NOLLE\b/.test(text)) types.add('DISMISSAL');
      if (/\bACQUITT|NOT GUILTY\b/.test(text)) types.add('ACQUITTAL');
      if (/\bWARRANT|CAPIAS|BENCH WARRANT\b/.test(text)) types.add('WARRANT');
      if (/\bJUDGMENT|SENTENC|ORDER OF CONVICTION\b/.test(text)) types.add('JUDGMENT');
    }
  }

  if (prev.status !== next.status || prev.disposition !== next.disposition) {
    types.add('STATUS_CHANGE');
    if (next.disposition === 'ACQUITTED') types.add('ACQUITTAL');
    if (next.disposition === 'DISMISSED') types.add('DISMISSAL');
  }

  return Array.from(types);
}

function buildDeterministicSummary(caseKey, moveTypes, prev, next) {
  const parts = [`Docket ${next.case_number} (${next.court}) updated: ${moveTypes.join(', ')}.`];
  if (prev && prev.next_hearing_date !== next.next_hearing_date) {
    parts.push(`Hearing date: ${prev.next_hearing_date || 'none'} -> ${next.next_hearing_date || 'vacated'}.`);
  }
  if (prev && prev.bond_amount !== next.bond_amount) {
    parts.push(`Bond: ${prev.bond_amount || 'none'} -> ${next.bond_amount || 'none'}.`);
  }
  if (prev && prev.status !== next.status) {
    parts.push(`Status: ${prev.status} -> ${next.status}.`);
  }
  const latestEvent = next.events?.[next.events.length - 1];
  if (latestEvent) {
    parts.push(`Latest entry (${latestEvent.date || 'undated'}): ${latestEvent.code || 'FILING'} - ${latestEvent.description.slice(0, 140)}.`);
  }
  if (next.quarantined) {
    parts.push('[POLICY: ZERO ASSISTANCE QUARANTINE]');
  }
  return parts.join(' ');
}

/**
 * Optional server-side Gemini plain-English diff summarizer.
 * Gracefully falls back to deterministic summary if GEMINI_API_KEY is unset or fails.
 */
async function summarizeDiffWithOptionalAI(caseKey, moveTypes, prev, next) {
  const deterministic = buildDeterministicSummary(caseKey, moveTypes, prev, next);
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GEMINI);
  if (!apiKey || next.quarantined) {
    return { text: deterministic, source: 'deterministic' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const prompt = [
      'Translate this factual court-docket diff into 1-2 crisp neutral newsroom sentences.',
      'Do NOT give legal advice, speculate on guilt, or invent facts.',
      `Case: ${next.case_number} (${next.court})`,
      `Detected Changes: ${moveTypes.join(', ')}`,
      `Deterministic Fact Line: ${deterministic}`
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 120, temperature: 0.1 }
        })
      }
    );

    if (!res.ok) return { text: deterministic, source: 'deterministic' };
    const data = await res.json();
    const aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (aiText && aiText.length > 10) {
      return { text: aiText.slice(0, 420), source: 'gemini' };
    }
    return { text: deterministic, source: 'deterministic' };
  } catch {
    return { text: deterministic, source: 'deterministic' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adapter A: Federal CourtListener / RECAP API (polite timeout + auth token).
 */
function sameCase(a, b) {
  return String(a || '').toUpperCase().replace(/[^A-Z0-9]/g, '') ===
    String(b || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function fetchFederalCourtListenerDocket(target) {
  const token = process.env.COURTLISTENER_API_TOKEN;
  if (!token) throw new Error('COURTLISTENER_NOT_CONFIGURED');
  const court = /bankruptcy|\bbk\b/i.test(`${target.court} ${target.case_number}`) ? 'txwb' : 'txwd';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const headers = { Authorization: `Token ${token}`, 'User-Agent': 'NeverFoldMedia-DocketDiffWatcher/2.6' };
  async function getJson(url) {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) throw new Error(`COURTLISTENER_HTTP_${response.status}`);
    return response.json();
  }
  try {
    const query = encodeURIComponent(`docketNumber:"${target.case_number}"`);
    const data = await getJson(`https://www.courtlistener.com/api/rest/v4/search/?q=${query}&type=r&court=${court}`);
    const matches = (data.results || []).filter((row) => sameCase(row.docketNumber, target.case_number));
    if (matches.length !== 1) return null; // Never use the first unrelated/ambiguous search result.
    const match = matches[0];
    if (!/^\d+$/.test(String(match.docket_id || ''))) throw new Error('COURTLISTENER_DOCKET_ID_MISSING');

    // Search metadata alone does not include new filings. Read the actual docket entries.
    // This API requires CourtListener docket-entry access in addition to a token.
    let next = `https://www.courtlistener.com/api/rest/v4/docket-entries/?docket=${match.docket_id}&order_by=recap_sequence_number,entry_number`;
    const events = [];
    for (let page = 0; next; page += 1) {
      if (page >= 25) throw new Error('COURTLISTENER_PAGINATION_LIMIT');
      const url = new URL(next, 'https://www.courtlistener.com');
      if (url.origin !== 'https://www.courtlistener.com' || url.pathname !== '/api/rest/v4/docket-entries/') {
        throw new Error('COURTLISTENER_INVALID_PAGE');
      }
      const entries = await getJson(url.href);
      if (!Array.isArray(entries.results)) throw new Error('COURTLISTENER_INVALID_ENTRIES');
      events.push(...entries.results.map((entry) => ({
        date: entry.date_filed || '',
        code: String(entry.entry_number ?? entry.id ?? ''),
        description: String(entry.description || '')
      })));
      next = entries.next;
    }
    return {
      case_number: match.docketNumber,
      court: target.court,
      source_adapter: 'courtlistener',
      source_url: `https://www.courtlistener.com/docket/${match.docket_id}/`,
      status: match.dateTerminated ? 'TERMINATED' : 'ACTIVE',
      charge: '', // A case name is not a criminal charge.
      events
    };
  } finally {
    clearTimeout(timer);
  }
}

/** County adapter accepts structured docket JSON only, not unverified portal HTML. */
async function fetchTexasCountyFeedDocket(target) {
  const feedUrl = process.env.ECTOR_DOCKET_FEED_URL;
  if (!feedUrl) throw new Error('COUNTY_FEED_NOT_CONFIGURED');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const url = new URL(feedUrl);
    url.searchParams.set('case', target.case_number);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'NeverFoldMedia-DocketDiffWatcher/2.6' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`COUNTY_FEED_HTTP_${res.status}`);
    if (!(res.headers.get('content-type') || '').includes('application/json')) {
      throw new Error('COUNTY_FEED_EXPECTED_JSON');
    }
    const json = await res.json();
    const list = Array.isArray(json) ? json : Array.isArray(json.dockets) ? json.dockets : Array.isArray(json.records) ? json.records : [json];
    const matches = list.filter((item) => isLiveRecord(item) && sameCase(item.case_number, target.case_number));
    if (matches.length !== 1) return null;
    const match = matches[0];
    return {
      case_number: match.case_number,
      court: match.court || target.court || 'Ector County',
      source_adapter: 'ector_public_feed',
      source_url: match.source_url || '',
      status: match.status || match.disposition || 'PENDING',
      charge: match.charge || '',
      next_hearing_date: match.next_hearing_date || '',
      bond_amount: match.bond_amount ?? '',
      events: Array.isArray(match.events) ? match.events : []
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  const auth = verifyCronAuth(req);
  if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

  const policyMode = getPolicyMode();
  const hasRedis = isRedisConfigured();
  const hasCourtListener = Boolean(process.env.COURTLISTENER_API_TOKEN);
  const hasCountyFeed = Boolean(process.env.ECTOR_DOCKET_FEED_URL);

  if (!hasRedis) {
    return sendJson(res, 200, {
      ok: true,
      mode: 'STANDBY_NO_REDIS',
      policy_mode: policyMode,
      adapters: { courtlistener: hasCourtListener, ector_public_feed: hasCountyFeed },
      checked: 0,
      diffs_recorded: 0
    });
  }

  let watchlist = [];
  try {
    const members = await redisCmd(['SMEMBERS', WATCHLIST_KEY]);
    if (Array.isArray(members)) {
      watchlist = members
        .map((m) => {
          try {
            return JSON.parse(m);
          } catch {
            return null;
          }
        })
        .filter((x) => x && x.case_number);
    }
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: `Watchlist read failed: ${err.message}` });
  }

  // Respect polite rate cap per invocation (targeted watch-list only, never mass-scraping)
  const batch = watchlist.slice(0, 25);
  let checked = 0;
  let diffsRecorded = 0;
  let fetched = 0;
  let noMatch = 0;
  let failed = 0;
  const errors = new Set();
  const nowIso = new Date().toISOString();

  for (const target of batch) {
    checked += 1;
    const caseKey = target.case_key || makeCaseKey(target.court, target.case_number);
    let raw = null;

    try {
      if (String(target.adapter || '').toLowerCase() === 'courtlistener' || /w\.d\. tex/i.test(target.court || '')) {
        raw = await fetchFederalCourtListenerDocket(target);
      } else {
        raw = await fetchTexasCountyFeedDocket(target);
      }
    } catch (error) {
      failed += 1;
      // Fixed adapter codes only; never expose feed URLs or authorization values.
      errors.add(/^(COURTLISTENER|COUNTY_FEED)_[A-Z0-9_]+$/.test(error.message) ? error.message : 'UPSTREAM_REQUEST_FAILED');
      continue;
    }
    if (!raw) {
      noMatch += 1;
      await sleep(200);
      continue;
    }
    fetched += 1;

    const nextSnap = normalizeSnapshot(raw);
    const prevSnap = await redisGetJson(`${SNAP_PREFIX}${caseKey}`);

    if (!prevSnap || prevSnap.content_hash !== nextSnap.content_hash) {
      const moveTypes = detectMovementTypes(prevSnap, nextSnap);
      const summary = await summarizeDiffWithOptionalAI(caseKey, moveTypes, prevSnap, nextSnap);

      const moveEntry = {
        id: `MV-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        case_key: caseKey,
        case_number: nextSnap.case_number,
        court: nextSnap.court,
        source_adapter: nextSnap.source_adapter,
        source_url: nextSnap.source_url,
        detected_at: nowIso,
        movement_types: moveTypes,
        content_hash: nextSnap.content_hash,
        previous_hash: prevSnap ? prevSnap.content_hash : null,
        summary: summary.text,
        summary_engine: summary.source,
        quarantined: nextSnap.quarantined,
        policy_badge: nextSnap.quarantined ? 'ZERO ASSISTANCE' : null
      };

      await redisPushJson(`${MOVES_PREFIX}${caseKey}`, moveEntry, 100);

      // Push non-baseline real diffs into Newsroom / Press Wire subscriber alert queue
      if (prevSnap) {
        await redisPushJson(ALERTS_QUEUE_KEY, moveEntry, 250);
        diffsRecorded += 1;
      }
    }

    await redisSetJson(`${SNAP_PREFIX}${caseKey}`, { ...nextSnap, last_checked_at: nowIso });
    await sleep(ADAPTER_DELAY_MS);
  }

  const result = {
    ok: true,
    mode: !hasCourtListener && !hasCountyFeed ? 'STANDBY_AWAITING_FEED' : !batch.length ? 'NO_WATCHES' : failed ? 'DEGRADED' : fetched ? 'ACTIVE' : 'NO_MATCHING_DOCKETS',
    policy_mode: policyMode,
    auto_publish: String(process.env.AUTO_PUBLISH || 'false').toLowerCase() === 'true',
    adapters: {
      courtlistener: hasCourtListener,
      ector_public_feed: hasCountyFeed,
      gemini_summarizer: Boolean((process.env.GEMINI_API_KEY || process.env.GEMINI))
    },
    watchlist_total: watchlist.length,
    checked,
    fetched,
    no_match: noMatch,
    failed,
    errors: [...errors],
    diffs_recorded: diffsRecorded,
    ran_at: nowIso
  };
  await redisSetJson('docket:ingestion:status', result);
  console.info('Docket ingestion', JSON.stringify(result));
  return sendJson(res, 200, result);
}
