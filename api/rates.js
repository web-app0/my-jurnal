import { requireAuth, sendJson } from '../lib/auth.js';
import { getLiveUsdIdrRate } from '../lib/rates.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }
  if (!requireAuth(req, res)) return;

  try {
    const url = new URL(req.url, 'http://localhost');
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const rateInfo = await getLiveUsdIdrRate(forceRefresh);
    return sendJson(res, 200, rateInfo);
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Gagal mengambil kurs USD/IDR.' });
  }
}
