import { supabaseRequest } from '../../lib/supabase.js';
import { requireAuth, readJsonBody, sendJson } from '../../lib/auth.js';
import { convertToUsdAmounts, isValidDateStr } from '../../lib/entries.js';
import { getLiveUsdIdrRate } from '../../lib/rates.js';

function extractId(req) {
  if (req.query && req.query.id) {
    return String(req.query.id).trim();
  }
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const id = extractId(req);
  if (!isUuid(id)) {
    return sendJson(res, 400, { error: 'ID transaksi tidak valid.' });
  }

  if (req.method === 'PATCH') {
    try {
      const { data: existingList } = await supabaseRequest(
        'tradeentries?id=eq.' + encodeURIComponent(id) + '&limit=1'
      );
      const existing = Array.isArray(existingList) && existingList.length > 0 ? existingList[0] : null;
      if (!existing) {
        return sendJson(res, 404, { error: 'Catatan tidak ditemukan.' });
      }

      const body = await readJsonBody(req);
      const tradedate = isValidDateStr(body.tradedate) ? body.tradedate : existing.tradedate;
      const entrytype = body.entrytype === 'loss' ? 'loss' : body.entrytype === 'profit' ? 'profit' : existing.entrytype;
      const originalcurrency =
        body.originalcurrency === 'IDR' ? 'IDR' : body.originalcurrency === 'USD' ? 'USD' : existing.originalcurrency;
      const originalamount =
        body.originalamount !== undefined ? Number(body.originalamount) : Number(existing.originalamount);

      if (!Number.isFinite(originalamount) || originalamount <= 0) {
        return sendJson(res, 400, { error: 'Nominal harus lebih besar dari 0.' });
      }

      let rateToUse = Number(existing.exchangerateused) || 16200;
      if (originalcurrency === 'IDR' && body.originalamount !== undefined) {
        const live = await getLiveUsdIdrRate(false);
        rateToUse = live.rate;
      }

      const { cleanAmount, amountusd, signedusd } = convertToUsdAmounts(
        originalamount,
        originalcurrency,
        entrytype,
        rateToUse
      );

      const { data: updatedList } = await supabaseRequest(
        'tradeentries?id=eq.' + encodeURIComponent(id),
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            tradedate,
            entrytype,
            originalamount: cleanAmount,
            originalcurrency,
            amountusd,
            signedusd,
            exchangerateused: rateToUse
          }
        }
      );

      const updated = Array.isArray(updatedList) && updatedList.length > 0 ? updatedList[0] : null;
      return sendJson(res, 200, { entry: updated });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Gagal memperbarui catatan.' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      await supabaseRequest('tradeentries?id=eq.' + encodeURIComponent(id), {
        method: 'DELETE',
        prefer: 'return=minimal'
      });
      return sendJson(res, 200, { ok: true, id });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Gagal menghapus catatan.' });
    }
  }

  return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
}
