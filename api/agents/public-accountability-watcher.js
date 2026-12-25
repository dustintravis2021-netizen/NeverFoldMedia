import { GoogleGenAI, Type } from '@google/genai';
import { Redis } from '@upstash/redis';
import { isSexOffenseBlocked } from './oaoa-weekly-publisher.js';

/**
 * UNREPRESENTED // Never Fold Media
 * Public Accountability Watcher (Lawful Public RSS & Gov Releases ONLY)
 *
 * Schedule (UTC via vercel.json):
 *  - Daily 15:00 UTC (9:00 AM CST / 10:00 AM CDT)
 *
 * Monitors lawful public feeds (Odessa/Ector County public news, city/county
 * agendas, Texas Ethics Commission & DPS public releases). Does NOT scrape
 * private groups or non-public social platforms.
 */

const PUBLIC_FEEDS = [
  { name: 'Odessa American (OAOA) Local', url: 'https://www.oaoa.com/feed/' },
  { name: 'Ector County Texas Official', url: 'https://www.ectorcountytx.gov/' },
  { name: 'City of Odessa Official', url: 'https://www.odessa-tx.gov/' },
  { name: 'Texas Ethics Commission', url: 'https://www.ethics.state.tx.us/' },
  { name: 'Texas DPS News Releases', url: 'https://www.dps.texas.gov/news' }
];

const REDIS_KEYS = {
  OFFICIAL_WATCH: 'unrepresented:official_watch',
  COMMS_FEED: 'unrepresented:comms_feed',
  LAST_WATCH: 'unrepresented:official_watch:last_run'
};

const PUBLIC_RECORD_STAMP =
  'PUBLIC RECORD SUMMARY: Source-attributed public information only. Allegations and pending indictments do not establish guilt; every individual is presumed innocent until proven guilty in a court of law.';

function getRedisClient() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL);
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function isAuthorized(req) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return { ok: false, status: 500, reason: 'CRON_SECRET not configured' };
  }
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (authHeader === `Bearer ${cronSecret}`) {
    return { ok: true };
  }
  return { ok: false, status: 401, reason: 'Unauthorized' };
}

function stripTags(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseFeedOrPage(feed, rawText) {
  const isXml = /<item[\s>]/i.test(rawText);
  const relevance = /commissioners|city\s+council|agenda|vote|budget|contract|ethics|campaign\s+finance|indict|resign|misconduct|audit|pia|chapter\s*552|open\s+records|district\s+attorney|sheriff|police\s+chief|judge|ector|odessa|midland|tx\s*dps/i;

  if (isXml) {
    const items = [];
    const blocks = rawText.match(/<item[\s\S]*?<\/item>/gi) || [];
    for (const block of blocks) {
      const title = stripTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const link = stripTags((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
      const pubDate = stripTags((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      const desc = stripTags((block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '');
      if (title && relevance.test(`${title} ${desc}`)) {
        items.push({ source_name: feed.name, title, link: link || feed.url, pubDate, excerpt: desc.slice(0, 1200) });
      }
    }
    return items.slice(0, 8);
  }

  const text = stripTags(rawText);
  if (text.length > 200 && relevance.test(text)) {
    return [{
      source_name: feed.name,
      title: `${feed.name} Public Page Snapshot`,
      link: feed.url,
      pubDate: new Date().toISOString(),
      excerpt: text.slice(0, 3200)
    }];
  }
  return [];
}

async function gatherPublicSources() {
  const headers = {
    'User-Agent': 'NeverFoldMedia-UNREPRESENTED-Accountability/2.0 (+https://neverfold.digital/)',
    Accept: 'application/rss+xml, application/xml, text/xml, text/html'
  };
  const collected = [];

  for (const feed of PUBLIC_FEEDS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7500);
      const res = await fetch(feed.url, { headers, signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) continue;
      const body = await res.text();
      const parsed = parseFeedOrPage(feed, body);
      collected.push(...parsed);
    } catch {
      // Skip unreachable feed gracefully
    }
  }
  return collected.slice(0, 20);
}

async function extractAccountabilityItems(items) {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GEMINI);
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  const model = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
  const ai = new GoogleGenAI({ apiKey });

  const prompt = [
    'You are a strictly factual public-record monitoring engine for UNREPRESENTED / Never Fold Media (Ector County / Odessa / Texas).',
    'Extract verifiable official-accountability updates from these lawful public sources.',
    'STRICT RULES:',
    '1. Only include factual, source-attributed actions: government agendas/votes, Texas Ethics Commission filings, official resignations/appointments, formal misconduct indictments, or public PIA/Ch. 552 releases.',
    '2. ZERO speculation, ZERO unverified accusations, ZERO defamatory language.',
    '3. Every item must retain its exact source_url from the payload.',
    '4. Classify category into one of: AGENDA_VOTE, ETHICS_FILING, INDICTMENT_RESIGNATION, PIA_REQUEST, PUBLIC_RELEASE.',
    '5. Include a short neutral 1-sentence chat_summary suitable for the OFFICIAL WATCH live feed.',
    '',
    'SOURCE PAYLOAD:',
    JSON.stringify(items)
  ].join('\n');

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          updates: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                body: { type: Type.STRING },
                official_or_entity: { type: Type.STRING },
                category: { type: Type.STRING },
                source_name: { type: Type.STRING },
                source_url: { type: Type.STRING },
                published_at: { type: Type.STRING },
                chat_summary: { type: Type.STRING }
              },
              required: ['title', 'category', 'source_url']
            }
          }
        },
        required: ['updates']
      }
    }
  });

  const rawText = typeof response.text === 'string' ? response.text : '{}';
  return JSON.parse(rawText);
}

export default async function handler(req, res) {
  const auth = isAuthorized(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.reason });
  }

  try {
    const sources = await gatherPublicSources();
    if (sources.length === 0) {
      return res.status(200).json({
        ok: true,
        status: 'NO_NEW_PUBLIC_UPDATES',
        saved_count: 0,
        checked_at: new Date().toISOString()
      });
    }

    const extracted = await extractAccountabilityItems(sources);
    const rawUpdates = Array.isArray(extracted?.updates) ? extracted.updates : [];

    const cleanUpdates = [];
    const commsItems = [];
    let blockedPurged = 0;

    for (const u of rawUpdates) {
      const gate = isSexOffenseBlocked({
        charge: u.title,
        summary: u.body,
        headline: u.chat_summary
      });
      if (gate.blocked) {
        blockedPurged += 1;
        continue;
      }

      const id = `ow-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const publishedAt = u.published_at || new Date().toISOString();
      const sourceUrl = String(u.source_url || '').trim();
      if (!/^https?:\/\//i.test(sourceUrl)) continue;

      const record = {
        id,
        title: String(u.title || '').trim(),
        body: String(u.body || '').trim(),
        official_or_entity: String(u.official_or_entity || 'Public Entity').trim(),
        category: String(u.category || 'PUBLIC_RELEASE').trim(),
        source_name: String(u.source_name || 'Public Record').trim(),
        source_url: sourceUrl,
        published_at: publishedAt,
        verification: 'SOURCE_ATTRIBUTED_PUBLIC_RECORD',
        presumption_notice: PUBLIC_RECORD_STAMP
      };
      cleanUpdates.push(record);

      commsItems.push({
        id: `bot-${id}`,
        author: 'OFFICIAL_WATCH_BOT',
        badge: 'VERIFIED BOT',
        county: 'ECTOR / TX',
        channel: 'OFFICIAL WATCH',
        text: `${record.category}: ${u.chat_summary || record.title} — Source: ${record.source_name}`,
        source_url: sourceUrl,
        upvotes: 0,
        createdAt: Date.now()
      });
    }

    const redis = getRedisClient();
    let persisted = false;

    if (redis && cleanUpdates.length > 0) {
      const prevWatch = (await redis.get(REDIS_KEYS.OFFICIAL_WATCH)) || [];
      const prevComms = (await redis.get(REDIS_KEYS.COMMS_FEED)) || [];

      const seenUrls = new Set((Array.isArray(prevWatch) ? prevWatch : []).map((x) => `${x.title}|${x.source_url}`));
      const freshWatch = cleanUpdates.filter((x) => !seenUrls.has(`${x.title}|${x.source_url}`));
      const freshIds = new Set(freshWatch.map((x) => `bot-${x.id}`));
      const freshComms = commsItems.filter((c) => freshIds.has(c.id));

      await redis.set(REDIS_KEYS.OFFICIAL_WATCH, [...freshWatch, ...(Array.isArray(prevWatch) ? prevWatch : [])].slice(0, 60));
      await redis.set(REDIS_KEYS.COMMS_FEED, [...freshComms, ...(Array.isArray(prevComms) ? prevComms : [])].slice(0, 60));
      await redis.set(REDIS_KEYS.LAST_WATCH, {
        checked_at: new Date().toISOString(),
        added_watch: freshWatch.length,
        added_comms: freshComms.length,
        blocked_purged: blockedPurged
      });
      persisted = true;
    }

    return res.status(200).json({
      ok: true,
      persisted,
      sources_scanned: sources.length,
      updates_extracted: cleanUpdates.length,
      blocked_purged: blockedPurged,
      checked_at: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Accountability watcher failed'
    });
  }
}
