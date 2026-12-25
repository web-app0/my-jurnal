import { supabaseRequest } from '../../lib/supabase.js';
import { requireAuth, readJsonBody, sendJson } from '../../lib/auth.js';
import { createTradeEntry, getTodayJakarta, isValidDateStr } from '../../lib/entries.js';

function getMonthBounds(monthStr) {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) return null;
  const [y, m] = monthStr.split('-').map(Number);
  if (m < 1 || m > 12) return null;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: monthStr + '-01',
    end: monthStr + '-' + String(lastDay).padStart(2, '0')
  };
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'GET') {
    try {
      const url = new URL(req.url, 'http://localhost');
      const month = url.searchParams.get('month') || '';
      const date = url.searchParams.get('date') || '';
      const type = url.searchParams.get('type') || '';
      const rawQ = (url.searchParams.get('q') || '').trim();
      const limitParam = Number(url.searchParams.get('limit') || 20);
      const offsetParam = Number(url.searchParams.get('offset') || 0);

      const limit = Math.min(Math.max(Number.isFinite(limitParam) ? limitParam : 20, 1), 100);
      const offset = Math.max(Number.isFinite(offsetParam) ? offsetParam : 0, 0);

      const filters = [];

      if (isValidDateStr(date)) {
        filters.push('tradedate=eq.' + encodeURIComponent(date));
      } else if (month) {
        const bounds = getMonthBounds(month);
        if (bounds) {
          filters.push('tradedate=gte.' + encodeURIComponent(bounds.start));
          filters.push('tradedate=lte.' + encodeURIComponent(bounds.end));
        }
      }

      if (type === 'profit' || type === 'loss') {
        filters.push('entrytype=eq.' + encodeURIComponent(type));
      }

      if (rawQ) {
        const cleanQ = rawQ.replace(/[^a-zA-Z0-9.\-]/g, '');
        if (cleanQ) {
          filters.push(
            'or=(' +
              'entrycode.ilike.*' + encodeURIComponent(cleanQ) + '*,' +
              'source.ilike.*' + encodeURIComponent(cleanQ) + '*' +
            ')'
          );
        }
      }

      const queryParts = [
        'select=id,entrycode,tradedate,entrytype,amountusd,signedusd,originalamount,originalcurrency,exchangerateused,source,createdat',
        'order=tradedate.desc,createdat.desc',
        'limit=' + limit,
        'offset=' + offset,
        ...filters
      ];

      const { data, totalCount } = await supabaseRequest(
        'tradeentries?' + queryParts.join('&'),
        { prefer: 'count=exact' }
      );

      const items = Array.isArray(data) ? data : [];
      return sendJson(res, 200, {
        items,
        total: totalCount !== null ? totalCount : items.length,
        limit,
        offset,
        hasMore: totalCount !== null ? offset + items.length < totalCount : items.length === limit
      });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Gagal memuat riwayat transaksi.' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const entrytype = body.entrytype === 'loss' ? 'loss' : 'profit';
      const originalamount = Number(body.originalamount);
      const originalcurrency = body.originalcurrency === 'IDR' ? 'IDR' : 'USD';
      const tradedate = isValidDateStr(body.tradedate) ? body.tradedate : getTodayJakarta();

      const result = await createTradeEntry({
        tradedate,
        entrytype,
        originalamount,
        originalcurrency,
        source: 'web'
      });

      return sendJson(res, 201, {
        entry: result.entry,
        rateUsed: result.rateUsed
      });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Gagal menyimpan catatan trading.' });
    }
  }

  return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
}
