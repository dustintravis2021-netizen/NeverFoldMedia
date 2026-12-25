import { GoogleGenAI, Type } from '@google/genai';
import { Redis } from '@upstash/redis';

/**
 * UNREPRESENTED // Never Fold Media
 * Autonomous OAOA Weekly Felony Publisher
 *
 * Default Policy: QUARANTINE (public-record bare entry retained with
 * zero_assistance_excluded=true and zero defense/commissary links).
 * Set env SEX_OFFENSE_POLICY_MODE=PURGE to drop sex-offense rows entirely.
 */

const OAOA_RSS_URLS = [
  'https://www.oaoa.com/feed/',
  'https://www.oaoa.com/local-news/crime/feed/',
  'https://www.oaoa.com/category/local-news/crime/feed/'
];

const OAOA_FALLBACK_PAGES = [
  'https://www.oaoa.com/local-news/crime/',
  'https://www.oaoa.com/search/?l=25&sd=desc&s=start_time&f=html&t=article&q=felony+indictments+OR+dispositions'
];

const REDIS_KEYS = {
  WEEKLY_ROLLS: 'unrepresented:ector:weekly_rolls',
  STAGING_ROLLS: 'unrepresented:ector:staging_rolls',
  QUARANTINE: 'unrepresented:ector:quarantine_log',
  HIGH_PROFILE_CANDIDATES: 'unrepresented:high_profile:candidates',
  META_LAST_RUN: 'unrepresented:ector:last_run'
};

const SEX_OFFENSE_BLOCKLIST = [
  /\b(?:continuous\s+)?sex(?:ual)?\s+(?:assault|abuse|offense|conduct|battery|exploitation|misconduct)\b/i,
  /\baggravated\s+sexual\s+assault\b/i,
  /\bindecency\s+with\s+a\s+child\b/i,
  /\bchild\s+(?:pornography|exploitation|abuse\s+material|molestation|grooming)\b/i,
  /\bcsam\b/i,
  /\bpossession\s+of\s+child\s+porn/i,
  /\bindecent\s+exposure\b/i,
  /\bimproper\s+relationship\s+between\s+educator\b/i,
  /\bimproper\s+photography\b/i,
  /\binvasive\s+visual\s+recording\b/i,
  /\bonline\s+solicitation\s+of\s+a\s+minor\b/i,
  /\bsex\s+offender\s+registration\b/i,
  /\bfailure\s+to\s+comply\s+with\s+sex\s+offender\b/i,
  /\bsex\s+trafficking\b/i,
  /\bcompelling\s+prostitution\b/i,
  /\bpromotion\s+of\s+prostitution\b/i,
  /\brape\b/i,
  /\bincest\b/i,
  /\bvoyeurism\b/i,
  /\bbestiality\b/i,
  /\b(?:penal\s+code|tx\s+penal|sec\.?|§)\s*(?:20a\.02|21\.02|21\.07|21\.08|21\.11|21\.12|21\.15|21\.16|22\.011|22\.021|33\.021|43\.05|43\.25|43\.26)\b/i,
  /\bchapter\s*62\s*(?:ccp|code\s+of\s+criminal\s+procedure)?\b/i
];

const CH59_FORFEITURE_REGEX = /\b(?:chapter\s*59|ch\.?\s*59|civil\s+forfeiture|asset\s+forfeiture|seiz(?:ed|ure)\s+(?:cash|currency|vehicle|property|funds))\b/i;

const PRESUMPTION_STAMP =
  'PRESUMPTION OF INNOCENCE: All arrests, indictments, and pending allegations reflect accusations only. Every defendant is presumed innocent until proven guilty in a court of law.';

export function isSexOffenseBlocked(recordOrText) {
  const haystack =
    typeof recordOrText === 'string'
      ? recordOrText
      : [
          recordOrText?.charge,
          recordOrText?.charges,
          recordOrText?.offense,
          recordOrText?.statute,
          recordOrText?.summary,
          recordOrText?.disposition_note,
          recordOrText?.headline
        ]
          .filter(Boolean)
          .join(' | ');

  for (const regex of SEX_OFFENSE_BLOCKLIST) {
    if (regex.test(haystack)) {
      return { blocked: true, rule: regex.source };
    }
  }
  return { blocked: false, rule: null };
}

function getRedisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function isAuthorized(req) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return { ok: false, status: 500, reason: 'CRON_SECRET not configured' };
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  return authHeader === `Bearer ${cronSecret}`
    ? { ok: true }
    : { ok: false, status: 401, reason: 'Unauthorized' };
}

function stripTags(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml) {
  const items = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const title = stripTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = stripTags((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = stripTags((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const description = stripTags(
      (block.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i) ||
        block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) ||
        [])[1] || ''
    );
    if (!title) continue;
    if (/felony|indict|disposition|dismiss|deferred|probation|tdcj|sentenc|plea|arrest|forfeiture|chapter\s*59|ector|odessa|district\s*court|grand\s*jury/i.test(`${title} ${description}`)) {
      items.push({ title, link, pubDate, excerpt: description.slice(0, 1800) });
    }
  }
  return items;
}

async function fetchOaoaSources() {
  const headers = {
    'User-Agent': 'NeverFoldMedia-UNREPRESENTED-Wire/2.1 (+https://neverfold.digital/)',
    Accept: 'application/rss+xml, application/xml, text/xml, text/html'
  };

  for (const rssUrl of OAOA_RSS_URLS) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(rssUrl, { headers, signal: controller.signal });
      clearTimeout(t);
      if (!res.ok) continue;
      const parsed = parseRssItems(await res.text());
      if (parsed.length > 0) return { source: rssUrl, mode: 'RSS', items: parsed.slice(0, 20) };
    } catch {}
  }

  for (const pageUrl of OAOA_FALLBACK_PAGES) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(pageUrl, { headers, signal: controller.signal });
      clearTimeout(t);
      if (!res.ok) continue;
      const text = stripTags(await res.text()).slice(0, 12000);
      if (text.length > 200) {
        return {
          source: pageUrl,
          mode: 'HTML_FALLBACK',
          items: [{ title: 'OAOA Crime & Courts Snapshot', link: pageUrl, pubDate: new Date().toISOString(), excerpt: text }]
        };
      }
    } catch {}
  }

  return { source: null, mode: 'EMPTY', items: [] };
}

function getDispositionCategory(rawStatus, rawNote) {
  const s = `${rawStatus || ''} ${rawNote || ''}`.toLowerCase();
  if (/dismiss|no[\s-]?bill|acquitt|dropped/.test(s)) return 'DISMISSED';
  if (/deferred|adjudication/.test(s)) return 'DEFERRED';
  if (/plea|lesser|reduced|misdemeanor/.test(s)) return 'PLEA_DOWN';
  if (/tdcj|prison|institutional\s*division|penitentiary/.test(s)) return 'TDCJ';
  if (/chapter\s*59|forfeiture|seiz/.test(s)) return 'CH59_SEIZURE';
  if (/indict|pending|arrest|grand\s*jury/.test(s)) return 'PENDING';
  return 'OTHER';
}

async function extractWithGemini(sourceBundle) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const model = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
  const ai = new GoogleGenAI({ apiKey });

  const prompt = [
    'Extract structured Ector County Texas court/indictment/disposition records from these Odessa American (OAOA) source items.',
    'Do NOT invent names, cause numbers, dates, or sentences. Use "" when absent.',
    'Flag ch59_forfeiture=true for Chapter 59 / civil asset forfeiture.',
    'Flag high_profile_candidate=true only for major multi-agency indictments, public-official cases, or systemic institutional cases.',
    'Normalize status into: DISMISSED, DEFERRED, PLEA_DOWN, TDCJ, CH59_SEIZURE, PENDING, OTHER.',
    '',
    'SOURCE PAYLOAD:',
    JSON.stringify(sourceBundle.items)
  ].join('\n');

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          edition_label: { type: Type.STRING },
          entries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                defendant: { type: Type.STRING },
                cause_number: { type: Type.STRING },
                charge: { type: Type.STRING },
                statute: { type: Type.STRING },
                status: { type: Type.STRING },
                disposition_note: { type: Type.STRING },
                court: { type: Type.STRING },
                sentence: { type: Type.STRING },
                article_url: { type: Type.STRING },
                published_at: { type: Type.STRING },
                ch59_forfeiture: { type: Type.BOOLEAN },
                high_profile_candidate: { type: Type.BOOLEAN }
              },
              required: ['defendant', 'charge', 'status']
            }
          }
        },
        required: ['entries']
      }
    }
  });

  return JSON.parse(typeof response.text === 'string' ? response.text : '{}');
}

export default async function handler(req, res) {
  const auth = isAuthorized(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.reason });

  // DEFAULT: QUARANTINE (bare public-record row with Zero Assistance exclusion badge)
  const policyMode = (process.env.SEX_OFFENSE_POLICY_MODE || 'QUARANTINE').toUpperCase() === 'PURGE'
    ? 'MODE_PURGE'
    : 'MODE_QUARANTINE';
  const autoPublish = String(process.env.AUTO_PUBLISH || 'false').toLowerCase() === 'true';

  try {
    const sourceBundle = await fetchOaoaSources();
    if (sourceBundle.items.length === 0) {
      return res.status(200).json({ ok: true, status: 'NO_NEW_SOURCE_ITEMS', policy_mode: policyMode, auto_publish: autoPublish });
    }

    const extracted = await extractWithGemini(sourceBundle);
    const rawEntries = Array.isArray(extracted?.entries) ? extracted.entries : [];

    const allowedEntries = [];
    const quarantined = [];
    const highProfileCandidates = [];
    let purgedCount = 0;

    for (const item of rawEntries) {
      const gate = isSexOffenseBlocked(item);
      const category = getDispositionCategory(item.status, item.disposition_note);
      const isCh59 = Boolean(item.ch59_forfeiture) || CH59_FORFEITURE_REGEX.test(`${item.charge} ${item.disposition_note}`);

      if (gate.blocked) {
        if (policyMode === 'MODE_PURGE') {
          purgedCount += 1;
          continue;
        }
        // MODE_QUARANTINE: retain bare public-record row with Zero Assistance exclusion
        const bareRow = {
          id: `ector-q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          county: 'Ector County',
          source: 'Odessa American (OAOA)',
          source_url: item.article_url || sourceBundle.source,
          defendant: String(item.defendant || '').trim(),
          cause_number: String(item.cause_number || '').trim(),
          charge: String(item.charge || '').trim(),
          statute: String(item.statute || '').trim(),
          status: category,
          disposition_note: 'Public record only. Zero Assistance policy applies.',
          court: String(item.court || 'Ector County District Court').trim(),
          sentence: String(item.sentence || '').trim(),
          published_at: item.published_at || new Date().toISOString(),
          ch59_forfeiture: false,
          zero_assistance_excluded: true,
          expunction_eligible_hint: false,
          presumption_notice: PRESUMPTION_STAMP
        };
        allowedEntries.push(bareRow);
        quarantined.push({ quarantined_at: new Date().toISOString(), rule: gate.rule, cause_number: bareRow.cause_number, charge: bareRow.charge });
        continue;
      }

      const normalized = {
        id: `ector-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        county: 'Ector County',
        source: 'Odessa American (OAOA)',
        source_url: item.article_url || sourceBundle.source,
        defendant: String(item.defendant || '').trim(),
        cause_number: String(item.cause_number || '').trim(),
        charge: String(item.charge || '').trim(),
        statute: String(item.statute || '').trim(),
        status: category,
        disposition_note: String(item.disposition_note || '').trim(),
        court: String(item.court || 'Ector County District Court').trim(),
        sentence: String(item.sentence || '').trim(),
        published_at: item.published_at || new Date().toISOString(),
        ch59_forfeiture: isCh59,
        zero_assistance_excluded: false,
        expunction_eligible_hint: category === 'DISMISSED',
        presumption_notice: PRESUMPTION_STAMP
      };

      allowedEntries.push(normalized);

      if (item.high_profile_candidate) {
        highProfileCandidates.push({ ...normalized, candidate_status: 'PENDING_REVIEW', flagged_at: new Date().toISOString() });
      }
    }

    const rollPayload = {
      roll_id: `roll-${new Date().toISOString().slice(0, 10)}`,
      edition_label: extracted?.edition_label || `Ector County Felony Roll — ${new Date().toISOString().slice(0, 10)}`,
      fetched_at: new Date().toISOString(),
      source_url: sourceBundle.source,
      source_mode: sourceBundle.mode,
      policy_mode: policyMode,
      auto_publish: autoPublish,
      presumption_notice: PRESUMPTION_STAMP,
      stats: {
        total_extracted: rawEntries.length,
        published_or_staged: allowedEntries.length,
        purged_sex_offenses: purgedCount,
        quarantined_sex_offenses: quarantined.length,
        ch59_alerts: allowedEntries.filter((e) => e.ch59_forfeiture).length,
        high_profile_candidates: highProfileCandidates.length
      },
      entries: allowedEntries
    };

    const redis = getRedisClient();
    let persistedTo = 'SKIPPED_NO_REDIS_ENV';

    if (redis) {
      const targetKey = autoPublish ? REDIS_KEYS.WEEKLY_ROLLS : REDIS_KEYS.STAGING_ROLLS;
      const existingRolls = (await redis.get(targetKey)) || [];
      const nextRolls = [rollPayload, ...(Array.isArray(existingRolls) ? existingRolls : []).filter((r) => r?.roll_id !== rollPayload.roll_id)].slice(0, 24);
      await redis.set(targetKey, nextRolls);
      persistedTo = targetKey;

      if (quarantined.length > 0) {
        const prevQ = (await redis.get(REDIS_KEYS.QUARANTINE)) || [];
        await redis.set(REDIS_KEYS.QUARANTINE, [...quarantined, ...(Array.isArray(prevQ) ? prevQ : [])].slice(0, 100));
      }
      if (highProfileCandidates.length > 0) {
        const prevC = (await redis.get(REDIS_KEYS.HIGH_PROFILE_CANDIDATES)) || [];
        await redis.set(REDIS_KEYS.HIGH_PROFILE_CANDIDATES, [...highProfileCandidates, ...(Array.isArray(prevC) ? prevC : [])].slice(0, 60));
      }
      await redis.set(REDIS_KEYS.META_LAST_RUN, { at: rollPayload.fetched_at, target: targetKey, stats: rollPayload.stats });
    }

    return res.status(200).json({ ok: true, persisted_to: persistedTo, policy_mode: policyMode, auto_publish: autoPublish, stats: rollPayload.stats });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Publisher execution failed' });
  }
}
