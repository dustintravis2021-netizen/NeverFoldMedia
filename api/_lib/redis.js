/**
 * Zero-dependency Upstash Redis REST client.
 * Gracefully returns null / false when UPSTASH_REDIS_REST_URL or TOKEN are unset.
 */

export function isRedisConfigured() {
  return Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN)
  );
}

export async function redisCmd(commandArgs = []) {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL);
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  if (!url || !token) return null;

  const endpoint = url.replace(/\/+$/, '');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commandArgs)
  });

  if (!res.ok) {
    throw new Error(`Upstash Redis HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data && data.error) {
    throw new Error(`Upstash Redis error: ${data.error}`);
  }
  return data ? data.result : null;
}

export async function redisGetJson(key) {
  const raw = await redisCmd(['GET', key]);
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function redisSetJson(key, value, ttlSeconds = 0) {
  const payload = JSON.stringify(value);
  if (ttlSeconds > 0) {
    return redisCmd(['SET', key, payload, 'EX', String(ttlSeconds)]);
  }
  return redisCmd(['SET', key, payload]);
}

export async function redisPushJson(listKey, value, maxKeep = 200) {
  const payload = JSON.stringify(value);
  await redisCmd(['LPUSH', listKey, payload]);
  if (maxKeep > 0) {
    await redisCmd(['LTRIM', listKey, '0', String(maxKeep - 1)]);
  }
  return true;
}

export async function redisReadJsonList(listKey, start = 0, stop = 49) {
  const rows = await redisCmd(['LRANGE', listKey, String(start), String(stop)]);
  if (!Array.isArray(rows)) return [];
  const parsed = [];
  for (const row of rows) {
    try {
      parsed.push(JSON.parse(row));
    } catch {
      // Skip malformed entries
    }
  }
  return parsed;
}
