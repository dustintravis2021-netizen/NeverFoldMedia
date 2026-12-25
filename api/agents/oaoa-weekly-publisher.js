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
  META_LAST_RUN: 'unrepresented:ector:last_run',
  TIMESERIES: 'unrepresented:stats:timeseries',
  STAGING_TIMESERIES: 'unrepresented:stats:staging_timeseries'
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

export const TRANSPARENCY_DIRECTORY = [
  {
    id: 'ector-district-clerk',
    name: 'Ector County District Clerk',
    location: 'Odessa, TX (Ector County)',
    category: 'COURT_RECORDS',
    action_label: 'Public Records & Court Index',
    phone: '432-498-4290',
    url: 'https://www.ectorcountytx.gov/243/District-Clerk',
    description: 'Felony criminal docket, civil/Ch. 59 filings, indictments, and public court records portal.'
  },
  {
    id: 'midland-district-clerk',
    name: 'Midland County District Clerk',
    location: 'Midland, TX (Midland County)',
    category: 'COURT_RECORDS',
    action_label: 'Docket & Indictment Records',
    phone: '432-688-4500',
    url: 'https://www.co.midland.tx.us/199/District-Clerk',
    description: 'Felony indictments, civil/Ch. 59 filings, expunctions, and appellate clerk records (500 N Loraine St, Ste 300).'
  },
  {
    id: 'ector-commissioners',
    name: 'Ector County Commissioners Court',
    location: 'Odessa, TX (Ector County)',
    category: 'LOCAL_OVERSIGHT',
    action_label: 'Agendas, Minutes & Budgets',
    phone: '432-498-4000',
    url: 'https://www.ectorcountytx.gov/166/Commissioners-Court',
    description: 'County governance agendas, meeting minutes, budgets, and official rules of procedure.'
  },
  {
    id: 'tcjs-complaints',
    name: 'Texas Commission on Jail Standards',
    location: 'Statewide (Austin, TX)',
    category: 'COMPLAINT_PORTAL',
    action_label: 'File Jail Complaint',
    phone: '',
    url: 'https://www.tcjs.state.tx.us/jail-complaints-inquiries/',
    description: 'Official online complaint and inquiry portal for Texas county jail conditions and inmate rights.'
  },
  {
    id: 'scjc-complaints',
    name: 'State Commission on Judicial Conduct',
    location: 'Statewide (Austin, TX)',
    category: 'COMPLAINT_PORTAL',
    action_label: 'Judicial Misconduct Portal',
    phone: '',
    url: 'https://scjc.texas.gov/',
    description: 'Independent Texas agency investigating allegations of judicial misconduct and disability.'
  },
  {
    id: 'tx-oag-pia',
    name: 'Texas Attorney General — PIA',
    location: 'Statewide (Austin, TX)',
    category: 'OPEN_RECORDS',
    action_label: 'Open Government & PIA Guide',
    phone: '512-478-6736 / 877-673-6839',
    url: 'https://www.texasattorneygeneral.gov/open-government/office-attorney-general-and-public-information-act',
    description: 'Texas Public Information Act rulings, compliance handbooks, and Open Government Hotline.'
  },
  {
    id: 'tx-ethics',
    name: 'Texas Ethics Commission',
    location: 'Statewide (Austin, TX)',
    category: 'OPEN_RECORDS',
    action_label: 'Campaign Finance & Complaints',
    phone: '',
    url: 'https://www.ethics.texas.gov/',
    description: 'Campaign finance filings, lobby registrations, Form 1295 disclosures, and ethics complaints.'
  }
];

export const CHARGE_CATEGORIES = [
  'DRUG_OFFENSE',
  'SEX_OFFENSE_QUARANTINED',
  'VIOLENT_ASSAULT_HOMICIDE',
  'PROPERTY_THEFT_BURGLARY',
  'ORGANIZED_FRAUD_OTHER'
];

export function classifyChargeCategory(entry) {
  if (entry?.zero_assistance_excluded) return 'SEX_OFFENSE_QUARANTINED';
  const hay = `${entry?.charge || ''} ${entry?.statute || ''} ${entry?.disposition_note || ''}`.toLowerCase();
  if (/pos(?:s|session)|controlled|meth|cocaine|fentanyl|heroin|marijuana|cannabis|481\.1|drug|narcotic|manufacture\/deliver|man\/del/.test(hay)) {
    return 'DRUG_OFFENSE';
  }
  if (/murder|manslaughter|homicide|capital\s+murder|aggravated\s+assault|assault|strangul|family\s+violence|robbery|kidnap|deadly\s+conduct|weapons|firearm|19\.0|20\.0|22\.0|29\.0/.test(hay)) {
    return 'VIOLENT_ASSAULT_HOMICIDE';
  }
  if (/theft|burglary|stolen|unauthorized\s+use|uumv|arson|criminal\s+mischief|property|shoplift|trespass|30\.0|31\.0|28\.0/.test(hay)) {
    return 'PROPERTY_THEFT_BURGLARY';
  }
  return 'ORGANIZED_FRAUD_OTHER';
}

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
    'Do NOT invent names, judge names, cause numbers, cities, agencies, dates, or sentences. Only populate judge_name, court_name, city, and agency if explicitly printed in the source record; otherwise use "".',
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
                court_name: { type: Type.STRING },
                judge_name: { type: Type.STRING },
                city: { type: Type.STRING },
                agency: { type: Type.STRING },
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


function parseSentenceYears(raw) {
  const s = String(raw || '');
  const yrMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:yr|year)/i);
  if (yrMatch) return Number(yrMatch[1]);
  const moMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:mo|month)/i);
  if (moMatch) return Number((Number(moMatch[1]) / 12).toFixed(2));
  if (/\blife\b/i.test(s)) return 99;
  return null;
}

function parseForfeitureUsd(raw) {
  const s = String(raw || '');
  const m = s.match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!m) return 0;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) ? val : 0;
}

function summarizeYears(arr) {
  if (!arr.length) return { avg: 0, min: 0, max: 0, n: 0 };
  const sum = arr.reduce((a, b) => a + b, 0);
  return {
    avg: Number((sum / arr.length).toFixed(1)),
    min: Number(Math.min(...arr).toFixed(1)),
    max: Number(Math.max(...arr).toFixed(1)),
    n: arr.length
  };
}

export function computeWeeklyTimeseriesPoint(entries, quarantinedCount, editionDate) {
  const outcomes = {
    DISMISSED: 0,
    ACQUITTED: 0,
    DEFERRED_ADJUDICATION: 0,
    PROBATION: 0,
    TDCJ_PRISON: 0,
    PLEA_DOWN_MISDEMEANOR: 0
  };
  let indictmentsTotal = 0;
  let dispositionsTotal = 0;
  let forfeitureTotalUsd = 0;
  const drugYears = [];
  const sexQYears = [];
  const byJudgeAcc = {};
  const byChargeAcc = {};
  const byLocationAcc = {};
  const recentAssets = [];

  for (const cat of CHARGE_CATEGORIES) {
    byChargeAcc[cat] = {
      total: 0,
      dismissed: 0,
      deferred: 0,
      probation: 0,
      tdcj_prison: 0,
      plea_down: 0,
      prison_yrs: []
    };
  }

  for (const e of entries) {
    const status = String(e.status || '').toUpperCase();
    const note = `${e.disposition_note || ''} ${e.sentence || ''}`.toLowerCase();
    const charge = `${e.charge || ''} ${e.statute || ''}`.toLowerCase();
    const chargeCat = classifyChargeCategory(e);

    if (status === 'PENDING') {
      indictmentsTotal += 1;
    } else {
      dispositionsTotal += 1;
    }

    const isDismissed = status === 'DISMISSED';
    const isDeferred = status === 'DEFERRED';
    const isProbation = /probation|community supervision/.test(note);
    const isTdcj = status === 'TDCJ';
    const isPleaDown = status === 'PLEA_DOWN';
    const isAcquitted = /acquitt|not guilty/.test(note);

    if (isDismissed) outcomes.DISMISSED += 1;
    else if (isAcquitted) outcomes.ACQUITTED += 1;
    else if (isDeferred) outcomes.DEFERRED_ADJUDICATION += 1;
    else if (isProbation) outcomes.PROBATION += 1;
    else if (isTdcj) outcomes.TDCJ_PRISON += 1;
    else if (isPleaDown) outcomes.PLEA_DOWN_MISDEMEANOR += 1;

    const entryForfUsd = e.ch59_forfeiture
      ? parseForfeitureUsd(`${e.charge || ''} ${e.disposition_note || ''} ${e.sentence || ''}`)
      : 0;
    if (e.ch59_forfeiture) {
      forfeitureTotalUsd += entryForfUsd;
      recentAssets.push({
        description: String(e.charge || 'Ch. 59 Seized Asset').trim().slice(0, 120),
        amount_usd: Math.round(entryForfUsd),
        edition_date: editionDate,
        statute_tag: 'Tex. Code Crim. Proc. Ch. 59',
        location: String(e.court_name && e.court_name !== 'Not Listed in Roll' ? e.court_name : (e.county || 'Not Listed in Roll')).trim()
      });
    }

    const yrs = parseSentenceYears(`${e.sentence || ''} ${e.disposition_note || ''}`);
    if (yrs !== null && yrs > 0) {
      if (e.zero_assistance_excluded) {
        sexQYears.push(yrs);
      } else if (chargeCat === 'DRUG_OFFENSE') {
        drugYears.push(yrs);
      }
    }

    // by_charge_category rollup
    const cc = byChargeAcc[chargeCat];
    cc.total += 1;
    if (isDismissed) cc.dismissed += 1;
    else if (isDeferred) cc.deferred += 1;
    else if (isProbation) cc.probation += 1;
    else if (isTdcj) {
      cc.tdcj_prison += 1;
      if (yrs !== null && yrs > 0) cc.prison_yrs.push(yrs);
    } else if (isPleaDown) cc.plea_down += 1;

    // by_judge rollup
    const jNameRaw = String(e.judge_name || '').trim();
    const jKey = (jNameRaw && jNameRaw !== 'Not Listed in Roll')
      ? jNameRaw
      : 'All Ector District Courts (Roll Aggregate)';
    if (!byJudgeAcc[jKey]) {
      byJudgeAcc[jKey] = {
        drug_dispositions: 0,
        sex_offense_quarantined_dispositions: 0,
        drug_yrs: [],
        sex_yrs: [],
        dismissed: 0,
        deferred: 0,
        probation: 0,
        tdcj_prison: 0,
        plea_down: 0
      };
    }
    const jb = byJudgeAcc[jKey];
    if (isDismissed) jb.dismissed += 1;
    else if (isDeferred) jb.deferred += 1;
    else if (isProbation) jb.probation += 1;
    else if (isTdcj) jb.tdcj_prison += 1;
    else if (isPleaDown) jb.plea_down += 1;

    if (e.zero_assistance_excluded) {
      jb.sex_offense_quarantined_dispositions += 1;
      if (yrs !== null && yrs > 0) jb.sex_yrs.push(yrs);
    } else if (chargeCat === 'DRUG_OFFENSE') {
      jb.drug_dispositions += 1;
      if (yrs !== null && yrs > 0) jb.drug_yrs.push(yrs);
    }

    // by_location rollup (ONLY explicitly printed county/court_name/city/agency; default 'Not Listed in Roll')
    const locParts = [e.court_name, e.city, e.agency]
      .map((x) => String(x || '').trim())
      .filter((x) => x && x !== 'Not Listed in Roll');
    const locKey = locParts.length > 0
      ? locParts[0]
      : (e.county && String(e.county).trim() ? String(e.county).trim() : 'Not Listed in Roll');
    if (!byLocationAcc[locKey]) {
      byLocationAcc[locKey] = {
        indictments: 0,
        dispositions: 0,
        dismissals: 0,
        forfeiture_usd: 0,
        complaints_or_pia_filed: 0
      };
    }
    const lb = byLocationAcc[locKey];
    if (status === 'PENDING') lb.indictments += 1;
    else lb.dispositions += 1;
    if (isDismissed) lb.dismissals += 1;
    if (e.ch59_forfeiture) lb.forfeiture_usd += Math.round(entryForfUsd);
  }

  const byJudge = {};
  for (const [k, v] of Object.entries(byJudgeAcc)) {
    byJudge[k] = {
      drug_dispositions: v.drug_dispositions,
      sex_offense_quarantined_dispositions: v.sex_offense_quarantined_dispositions,
      drug_avg_yrs: v.drug_yrs.length ? Number((v.drug_yrs.reduce((a, b) => a + b, 0) / v.drug_yrs.length).toFixed(1)) : 0,
      sex_avg_yrs: v.sex_yrs.length ? Number((v.sex_yrs.reduce((a, b) => a + b, 0) / v.sex_yrs.length).toFixed(1)) : 0,
      dismissed: v.dismissed,
      deferred: v.deferred,
      probation: v.probation,
      tdcj_prison: v.tdcj_prison,
      plea_down: v.plea_down
    };
  }

  const byChargeCategory = {};
  for (const cat of CHARGE_CATEGORIES) {
    const v = byChargeAcc[cat];
    const t = v.total || 0;
    byChargeCategory[cat] = {
      total: t,
      dismissed: v.dismissed,
      deferred: v.deferred,
      probation: v.probation,
      tdcj_prison: v.tdcj_prison,
      plea_down: v.plea_down,
      dismissed_pct: t ? Number(((v.dismissed / t) * 100).toFixed(1)) : 0,
      deferred_probation_pct: t ? Number((((v.deferred + v.probation) / t) * 100).toFixed(1)) : 0,
      tdcj_prison_pct: t ? Number(((v.tdcj_prison / t) * 100).toFixed(1)) : 0,
      plea_down_pct: t ? Number(((v.plea_down / t) * 100).toFixed(1)) : 0,
      avg_prison_yrs: v.prison_yrs.length ? Number((v.prison_yrs.reduce((a, b) => a + b, 0) / v.prison_yrs.length).toFixed(1)) : 0,
      prison_yrs_n: v.prison_yrs.length,
      prison_yrs_sum: Number(v.prison_yrs.reduce((a, b) => a + b, 0).toFixed(2))
    };
  }

  return {
    edition_date: editionDate,
    indictments_total: indictmentsTotal,
    dispositions_total: dispositionsTotal,
    forfeiture_total_usd: Math.round(forfeitureTotalUsd),
    seizure_count: recentAssets.length,
    recent_assets: recentAssets.slice(0, 12),
    quarantined_count: quarantinedCount,
    outcomes,
    sentence_years: {
      drug: summarizeYears(drugYears),
      sex_offense_quarantined: summarizeYears(sexQYears)
    },
    by_judge: byJudge,
    by_charge_category: byChargeCategory,
    by_location: byLocationAcc,
    statutory_ref_only: false
  };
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
          court: String(item.court_name || item.court || 'Ector County District Court').trim(),
          court_name: String(item.court_name || item.court || 'Not Listed in Roll').trim(),
          judge_name: String(item.judge_name || '').trim() || 'Not Listed in Roll',
          city: String(item.city || '').trim() || 'Not Listed in Roll',
          agency: String(item.agency || '').trim() || 'Not Listed in Roll',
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
        court: String(item.court_name || item.court || 'Ector County District Court').trim(),
          court_name: String(item.court_name || item.court || 'Not Listed in Roll').trim(),
          judge_name: String(item.judge_name || '').trim() || 'Not Listed in Roll',
          city: String(item.city || '').trim() || 'Not Listed in Roll',
          agency: String(item.agency || '').trim() || 'Not Listed in Roll',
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
      const tsPoint = computeWeeklyTimeseriesPoint(allowedEntries, quarantined.length, rollPayload.fetched_at.slice(0, 10));
      const timeseriesKey = autoPublish ? REDIS_KEYS.TIMESERIES : REDIS_KEYS.STAGING_TIMESERIES;
      const prevTs = (await redis.get(timeseriesKey)) || [];
      const nextTs = [tsPoint, ...(Array.isArray(prevTs) ? prevTs : []).filter((p) => p?.edition_date !== tsPoint.edition_date)].slice(0, 52);
      await redis.set(timeseriesKey, nextTs);
      await redis.set(REDIS_KEYS.META_LAST_RUN, { at: rollPayload.fetched_at, target: targetKey, stats: rollPayload.stats });
    }

    return res.status(200).json({ ok: true, persisted_to: persistedTo, policy_mode: policyMode, auto_publish: autoPublish, stats: rollPayload.stats });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Publisher execution failed' });
  }
}
