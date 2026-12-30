import { kv, jsonRes, todayRo } from './_kv.mjs';

const VALID_STORES = new Set(['lidl', 'kaufland', 'carrefour', 'penny', 'mega_image']);

export default {
  async fetch(request) {
    if (request.method !== 'POST') {
      return jsonRes({ error: 'Method not allowed' }, 405);
    }
    try {
      const ip = (request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
      const rlKey = `merinde:rl:${ip}`;
      const hits = await kv(['INCR', rlKey]);
      if (hits === 1) await kv(['EXPIRE', rlKey, 3600]);
      if (hits > 20) {
        return jsonRes({ error: 'Prea multe propuneri într-o oră. Încearcă mai târziu.' }, 429);
      }

      const body = await request.json();
      const id = String(body.id || '').trim();
      const store = String(body.store || '').trim();
      const name = String(body.name || id).slice(0, 80);
      const pack = String(body.pack || '').slice(0, 30);
      const newPrice = Math.round(Number(body.newPrice) * 100) / 100;
      const oldPrice = Math.round(Number(body.oldPrice || 0) * 100) / 100;

      if (!id || !VALID_STORES.has(store)) {
        return jsonRes({ error: 'Produs sau magazin invalid.' }, 400);
      }
      if (!Number.isFinite(newPrice) || newPrice < 0.5 || newPrice > 500) {
        return jsonRes({ error: 'Prețul trebuie să fie între 0,50 și 500 lei.' }, 400);
      }

      const proposal = {
        pid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        id,
        name,
        pack,
        store,
        oldPrice,
        newPrice,
        date: todayRo(),
        createdAt: new Date().toISOString()
      };

      await kv(['LPUSH', 'merinde:pending', JSON.stringify(proposal)]);
      await kv(['LTRIM', 'merinde:pending', 0, 199]);

      return jsonRes({ ok: true });
    } catch (err) {
      return jsonRes({ error: err.message }, 500);
    }
  }
};
