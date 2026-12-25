import { supabaseRequest } from '../lib/supabase.js';
import { requireAuth, sendJson } from '../lib/auth.js';
import { computeSummaryStats, getTodayJakarta } from '../lib/entries.js';
import { getLiveUsdIdrRate } from '../lib/rates.js';

function getMonthBounds(monthStr) {
  const target = /^\d{4}-\d{2}$/.test(monthStr) ? monthStr : getTodayJakarta().slice(0, 7);
  const [y, m] = target.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    month: target,
    start: target + '-01',
    end: target + '-' + String(lastDay).padStart(2, '0')
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }
  if (!requireAuth(req, res)) return;

  try {
    const url = new URL(req.url, 'http://localhost');
    const requestedMonth = url.searchParams.get('month') || '';
    const bounds = getMonthBounds(requestedMonth);

    const [monthRes, allRes, rateInfo] = await Promise.all([
      supabaseRequest(
        'tradeentries?tradedate=gte.' + encodeURIComponent(bounds.start) +
        '&tradedate=lte.' + encodeURIComponent(bounds.end) +
        '&select=id,entrycode,tradedate,entrytype,amountusd,signedusd,originalamount,originalcurrency,exchangerateused,source,createdat' +
        '&order=tradedate.asc,createdat.asc'
      ),
      supabaseRequest(
        'tradeentries?select=entrytype,amountusd,signedusd'
      ),
      getLiveUsdIdrRate(false)
    ]);

    const monthEntries = Array.isArray(monthRes.data) ? monthRes.data : [];
    const allRows = Array.isArray(allRes.data) ? allRes.data : [];

    const dailyTotals = {};
    for (const row of monthEntries) {
      const day = row.tradedate;
      if (!dailyTotals[day]) {
        dailyTotals[day] = { netUsd: 0, count: 0, profitCount: 0, lossCount: 0 };
      }
      dailyTotals[day].netUsd = Math.round((dailyTotals[day].netUsd + Number(row.signedusd)) * 100) / 100;
      dailyTotals[day].count += 1;
      if (row.entrytype === 'profit') {
        dailyTotals[day].profitCount += 1;
      } else {
        dailyTotals[day].lossCount += 1;
      }
    }

    return sendJson(res, 200, {
      month: bounds.month,
      todayJakarta: getTodayJakarta(),
      monthStats: computeSummaryStats(monthEntries),
      overallStats: computeSummaryStats(allRows),
      dailyTotals,
      monthEntries,
      rateInfo
    });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Gagal memuat ringkasan kalender.' });
  }
}
