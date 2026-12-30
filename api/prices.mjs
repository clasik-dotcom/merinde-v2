import { getStoredPrices, jsonRes } from './_kv.mjs';

export default {
  async fetch() {
    try {
      const data = await getStoredPrices();
      return jsonRes(data, 200, {
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=120'
      });
    } catch (err) {
      return jsonRes({ asOf: null, overrides: {}, error: err.message }, 200);
    }
  }
};
