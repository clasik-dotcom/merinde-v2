const URL_ENV = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_ENV = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export async function kv(command) {
  if (!URL_ENV || !TOKEN_ENV) {
    throw new Error('Lipsesc variabilele KV_REST_API_URL / KV_REST_API_TOKEN');
  }
  const res = await fetch(URL_ENV, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN_ENV}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || `Eroare Redis (${res.status})`);
  }
  return data.result;
}

export function jsonRes(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders
    }
  });
}

export async function getStoredPrices() {
  const raw = await kv(['GET', 'merinde:prices']);
  if (!raw) return { asOf: null, overrides: {} };
  try {
    const parsed = JSON.parse(raw);
    return {
      asOf: parsed.asOf || null,
      overrides: parsed.overrides || {}
    };
  } catch {
    return { asOf: null, overrides: {} };
  }
}

export function todayRo() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date());
}
