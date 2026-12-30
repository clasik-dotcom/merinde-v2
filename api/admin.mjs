import { kv, jsonRes, getStoredPrices, todayRo } from './_kv.mjs';

function checkAuth(request) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return { ok: false, status: 500, msg: 'ADMIN_PASSWORD nu este configurată în Vercel.' };
  const sent = request.headers.get('x-admin-password') || '';
  if (sent !== expected) return { ok: false, status: 401, msg: 'Parolă incorectă.' };
  return { ok: true };
}

export default {
  async fetch(request) {
    const auth = checkAuth(request);
    if (!auth.ok) return jsonRes({ error: auth.msg }, auth.status);

    try {
      if (request.method === 'GET') {
        const rawList = (await kv(['LRANGE', 'merinde:pending', 0, 199])) || [];
        const pending = rawList.map((raw) => {
          try { return { raw, ...JSON.parse(raw) }; } catch { return null; }
        }).filter(Boolean);
        const prices = await getStoredPrices();
        return jsonRes({ pending, prices });
      }

      if (request.method === 'POST') {
        const body = await request.json();
        const { action } = body;

        if (action === 'approve' && body.raw && body.id && body.store) {
          const price = Math.round(Number(body.newPrice) * 100) / 100;
          if (!Number.isFinite(price) || price <= 0) return jsonRes({ error: 'Preț invalid' }, 400);

          const prices = await getStoredPrices();
          if (!prices.overrides[body.id]) prices.overrides[body.id] = {};
          prices.overrides[body.id][body.store] = price;
          prices.asOf = todayRo();

          await kv(['SET', 'merinde:prices', JSON.stringify(prices)]);
          await kv(['LREM', 'merinde:pending', 0, body.raw]);
          return jsonRes({ ok: true, prices });
        }

        if (action === 'reject' && body.raw) {
          await kv(['LREM', 'merinde:pending', 0, body.raw]);
          return jsonRes({ ok: true });
        }

        if (action === 'bulk_sync' && Array.isArray(body.updates)) {
          const prices = await getStoredPrices();
          let count = 0;
          for (const u of body.updates) {
            const p = Math.round(Number(u.price) * 100) / 100;
            if (!u.id || !u.store || !Number.isFinite(p) || p <= 0) continue;
            if (!prices.overrides[u.id]) prices.overrides[u.id] = {};
            prices.overrides[u.id][u.store] = p;
            count++;
          }
          if (count > 0) {
            prices.asOf = todayRo();
            await kv(['SET', 'merinde:prices', JSON.stringify(prices)]);
          }
          return jsonRes({ ok: true, updated: count, asOf: prices.asOf });
        }

        if (action === 'set_price' && body.id && body.store) {
          const price = Math.round(Number(body.newPrice) * 100) / 100;
          if (!Number.isFinite(price) || price <= 0) return jsonRes({ error: 'Preț invalid' }, 400);

          const prices = await getStoredPrices();
          if (!prices.overrides[body.id]) prices.overrides[body.id] = {};
          prices.overrides[body.id][body.store] = price;
          prices.asOf = todayRo();

          await kv(['SET', 'merinde:prices', JSON.stringify(prices)]);
          return jsonRes({ ok: true, prices });
        }

        return jsonRes({ error: 'Acțiune necunoscută' }, 400);
      }

      return jsonRes({ error: 'Method not allowed' }, 405);
    } catch (err) {
      return jsonRes({ error: err.message }, 500);
    }
  }
};
