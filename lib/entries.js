import { supabaseRequest } from './supabase.js';
import { getLiveUsdIdrRate } from './rates.js';

/**
 * Returns today's date in Asia/Jakarta (GMT+7) formatted as YYYY-MM-DD.
 */
export function getTodayJakarta() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

export function isValidDateStr(dateStr) {
  return typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

/**
 * Scans the highest sequential suffix for a date (MAX + 1) to prevent collisions.
 */
export async function generateNextEntryCode(tradedate) {
  const compactDate = tradedate.replace(/-/g, '');
  const prefix = 'MJ-' + compactDate + '-';

  const { data } = await supabaseRequest(
    'tradeentries?tradedate=eq.' + encodeURIComponent(tradedate) +
    '&entrycode=like.' + encodeURIComponent(prefix + '*') +
    '&select=entrycode&order=entrycode.desc&limit=1'
  );

  let nextNum = 1;
  if (Array.isArray(data) && data.length > 0 && data[0].entrycode) {
    const parts = data[0].entrycode.split('-');
    const lastSeq = Number(parts[2]);
    if (Number.isFinite(lastSeq) && lastSeq >= 1) {
      nextNum = lastSeq + 1;
    }
  }

  return prefix + String(nextNum).padStart(3, '0');
}

/**
 * Computes consistent USD amounts from an input amount & currency.
 */
export function convertToUsdAmounts(originalamount, originalcurrency, entrytype, rate) {
  const cleanAmount = Math.round(Number(originalamount) * 100) / 100;
  let amountusd = cleanAmount;
  if (originalcurrency === 'IDR') {
    amountusd = Math.round((cleanAmount / rate) * 100) / 100;
  }
  if (!Number.isFinite(amountusd) || amountusd <= 0) {
    throw new Error('Nominal terlalu kecil setelah dikonversi ke USD (minimal $0.01).');
  }
  const signedusd = entrytype === 'loss' ? -amountusd : amountusd;
  return { cleanAmount, amountusd, signedusd };
}

/**
 * Inserts a new trade entry with sequential code retry and Telegram dedup protection.
 */
export async function createTradeEntry({
  tradedate,
  entrytype,
  originalamount,
  originalcurrency = 'USD',
  source = 'web',
  telegrammsgid = null
}) {
  const cleanDate = isValidDateStr(tradedate) ? tradedate : getTodayJakarta();
  const cleanType = entrytype === 'loss' ? 'loss' : 'profit';
  const cleanCurrency = originalcurrency === 'IDR' ? 'IDR' : 'USD';
  const numAmount = Number(originalamount);

  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    throw new Error('Nominal profit/loss harus lebih besar dari 0.');
  }

  if (telegrammsgid !== null && telegrammsgid !== undefined) {
    const { data: existing } = await supabaseRequest(
      'tradeentries?telegrammsgid=eq.' + encodeURIComponent(String(telegrammsgid)) + '&limit=1'
    );
    if (Array.isArray(existing) && existing.length > 0) {
      return { entry: existing[0], duplicate: true, rateUsed: Number(existing[0].exchangerateused) };
    }
  }

  const rateInfo = await getLiveUsdIdrRate(false);
  const { cleanAmount, amountusd, signedusd } = convertToUsdAmounts(
    numAmount,
    cleanCurrency,
    cleanType,
    rateInfo.rate
  );

  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const entrycode = await generateNextEntryCode(cleanDate);
    try {
      const { data } = await supabaseRequest('tradeentries', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          entrycode,
          tradedate: cleanDate,
          entrytype: cleanType,
          amountusd,
          signedusd,
          originalamount: cleanAmount,
          originalcurrency: cleanCurrency,
          exchangerateused: rateInfo.rate,
          source,
          telegrammsgid: telegrammsgid !== null && telegrammsgid !== undefined ? Number(telegrammsgid) : null
        }
      });
      return {
        entry: Array.isArray(data) ? data[0] : data,
        duplicate: false,
        rateUsed: rateInfo.rate
      };
    } catch (err) {
      lastError = err;
      // Retry only if entrycode collided; return existing if telegrammsgid collided
      if (err.code === '23505') {
        if (err.details && String(err.details).includes('telegrammsgid') && telegrammsgid !== null) {
          const { data: existing } = await supabaseRequest(
            'tradeentries?telegrammsgid=eq.' + encodeURIComponent(String(telegrammsgid)) + '&limit=1'
          );
          if (Array.isArray(existing) && existing.length > 0) {
            return { entry: existing[0], duplicate: true, rateUsed: Number(existing[0].exchangerateused) };
          }
        }
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('Gagal membuat kode entri unik setelah beberapa percobaan.');
}

/**
 * Computes summary metrics (Net, Total Profit, Total Loss, Win Rate) from entry rows.
 */
export function computeSummaryStats(rows) {
  let totalNetUsd = 0;
  let totalProfitUsd = 0;
  let totalLossUsd = 0;
  let profitCount = 0;
  let lossCount = 0;

  for (const row of rows) {
    const signed = Number(row.signedusd) || 0;
    const absUsd = Number(row.amountusd) || Math.abs(signed);
    totalNetUsd += signed;
    if (row.entrytype === 'profit' || signed >= 0) {
      totalProfitUsd += absUsd;
      profitCount += 1;
    } else {
      totalLossUsd += absUsd;
      lossCount += 1;
    }
  }

  const totalCount = profitCount + lossCount;
  const winRate = totalCount > 0 ? Math.round((profitCount / totalCount) * 1000) / 10 : 0;

  return {
    totalNetUsd: Math.round(totalNetUsd * 100) / 100,
    totalProfitUsd: Math.round(totalProfitUsd * 100) / 100,
    totalLossUsd: Math.round(totalLossUsd * 100) / 100,
    profitCount,
    lossCount,
    totalCount,
    winRate
  };
}
