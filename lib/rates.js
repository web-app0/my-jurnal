import { supabaseRequest } from './supabase.js';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 menit
const DEFAULT_FALLBACK_RATE = 16200;

async function fetchFromOpenErApi() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal
    });
    if (!res.ok) throw new Error('open.er-api HTTP ' + res.status);
    const json = await res.json();
    const idr = Number(json?.rates?.IDR);
    if (!Number.isFinite(idr) || idr <= 1000) {
      throw new Error('Nilai kurs open.er-api tidak valid');
    }
    return { rate: Math.round(idr * 100) / 100, provider: 'open.er-api' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromFrankfurter() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=IDR', {
      signal: controller.signal
    });
    if (!res.ok) throw new Error('frankfurter HTTP ' + res.status);
    const json = await res.json();
    const idr = Number(json?.rates?.IDR);
    if (!Number.isFinite(idr) || idr <= 1000) {
      throw new Error('Nilai kurs frankfurter tidak valid');
    }
    return { rate: Math.round(idr * 100) / 100, provider: 'frankfurter' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gets live USD/IDR exchange rate with database caching and fallback.
 */
export async function getLiveUsdIdrRate(forceRefresh = false) {
  let cachedRow = null;

  try {
    const { data } = await supabaseRequest(
      'exchangerates?currencycode=eq.USDIDR&select=currencycode,rate,provider,fetchedat&limit=1'
    );
    if (Array.isArray(data) && data.length > 0) {
      cachedRow = data[0];
    }
  } catch {
    // Abaikan jika tabel belum terisi, lanjut ke API eksternal
  }

  if (cachedRow && !forceRefresh) {
    const ageMs = Date.now() - new Date(cachedRow.fetchedat).getTime();
    if (Number.isFinite(ageMs) && ageMs < CACHE_TTL_MS && cachedRow.provider !== 'initial') {
      return {
        rate: Number(cachedRow.rate),
        provider: cachedRow.provider,
        fetchedat: cachedRow.fetchedat,
        cached: true
      };
    }
  }

  let live = null;
  try {
    live = await fetchFromOpenErApi();
  } catch {
    try {
      live = await fetchFromFrankfurter();
    } catch {
      live = null;
    }
  }

  if (live) {
    const fetchedat = new Date().toISOString();
    try {
      await supabaseRequest('exchangerates?on_conflict=currencycode', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          currencycode: 'USDIDR',
          rate: live.rate,
          provider: live.provider,
          fetchedat
        }
      });
    } catch {
      // Tetap kembalikan nilai live meski cache gagal disimpan
    }
    return {
      rate: live.rate,
      provider: live.provider,
      fetchedat,
      cached: false
    };
  }

  if (cachedRow) {
    return {
      rate: Number(cachedRow.rate),
      provider: cachedRow.provider + ' (cache)',
      fetchedat: cachedRow.fetchedat,
      cached: true
    };
  }

  return {
    rate: DEFAULT_FALLBACK_RATE,
    provider: 'fallback',
    fetchedat: new Date().toISOString(),
    cached: true
  };
}
