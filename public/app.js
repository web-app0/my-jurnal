/**
 * MyJurnal Frontend Application (PWA)
 * - 3 Halaman: Kalender, Input (+), Riwayat & Pengaturan
 * - PIN 6 Angka, Tema Gelap/Terang, Kurs USD/IDR Live, Privacy Blur
 * - In-Memory Caching + Auto-Invalidation + Optimistic UI
 */

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const state = {
  authenticated: false,
  pinConfigured: true,
  pinSetupStep: 1,
  pinSetupFirst: '',
  pinBuffer: '',
  pinBusy: false,

  currency: 'USD',
  theme: localStorage.getItem('mj_theme') || 'dark',
  privacyMode: localStorage.getItem('mj_privacy') === '1',
  telegramConfigured: false,

  rateInfo: { rate: 16200, provider: 'initial', fetchedat: null },
  todayJakarta: getLocalTodayFallback(),
  currentMonth: getLocalTodayFallback().slice(0, 7),
  activeTab: 'calendar',

  // In-Memory Cache
  summaryCache: new Map(),
  overallStats: {
    totalNetUsd: 0,
    totalProfitUsd: 0,
    totalLossUsd: 0,
    profitCount: 0,
    lossCount: 0,
    totalCount: 0,
    winRate: 0
  },

  // History pagination state
  historyCache: new Map(),
  historyItems: [],
  historyOffset: 0,
  historyHasMore: false,
  historyLoadedOnce: false,

  // Form & modal states
  addType: 'profit',
  addCurrency: 'USD',
  selectedDayDate: null,
  pendingDeleteId: null
};

function getLocalTodayFallback() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const el = (id) => document.getElementById(id);

function showToast(message, type = 'success') {
  const container = el('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast ' + (type === 'error' ? 'toast-error' : 'toast-success');
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3200);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.authenticated) {
    lockAppLocally('Sesi berakhir. Silakan masukkan PIN kembali.');
    throw new Error(data.error || 'Sesi terkunci.');
  }
  if (!res.ok) {
    throw new Error(data.error || 'Permintaan gagal (' + res.status + ').');
  }
  return data;
}

// ============================================================================
// Formatting Helpers (USD & IDR Live)
// ============================================================================
function convertSignedUsdToDisplay(signedUsd) {
  const num = Number(signedUsd) || 0;
  if (state.currency === 'IDR') {
    return num * (Number(state.rateInfo.rate) || 16200);
  }
  return num;
}

function formatMoney(signedUsd, options = {}) {
  const { showPlus = true, compact = false } = options;
  const val = convertSignedUsdToDisplay(signedUsd);
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : val > 0 && showPlus ? '+' : '';

  if (state.currency === 'IDR') {
    if (compact) {
      if (abs >= 1000000) {
        return sign + (abs / 1000000).toFixed(1).replace(/\.0$/, '') + 'jt';
      }
      if (abs >= 1000) {
        return sign + Math.round(abs / 1000) + 'rb';
      }
      return sign + Math.round(abs).toString();
    }
    return sign + 'Rp ' + Math.round(abs).toLocaleString('id-ID');
  }

  if (compact) {
    if (abs >= 1000) {
      return sign + '$' + (abs / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    }
    const fixed = abs % 1 === 0 ? abs.toFixed(0) : abs.toFixed(2).replace(/0$/, '');
    return sign + '$' + fixed;
  }

  return (
    sign +
    '$' +
    abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  );
}

function formatMonthLabel(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  return (MONTH_NAMES_ID[m - 1] || '') + ' ' + y;
}

function shiftMonth(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return yy + '-' + mm;
}

function formatSourceLabel(source) {
  if (source === 'telegramphoto') return 'Telegram Foto';
  if (source === 'telegramtext') return 'Telegram Teks';
  return 'Manual Web';
}

function formatDateReadable(dateStr) {
  if (!dateStr) return '-';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  return parts[2] + ' ' + (MONTH_NAMES_ID[parts[1] - 1] || '') + ' ' + parts[0];
}

// ============================================================================
// Theme, Currency & Privacy UI
// ============================================================================
function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('mj_theme', state.theme);

  const metaTheme = el('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', state.theme === 'dark' ? '#08101C' : '#F6F3EC');
  }

  const sunIcon = el('icon-sun');
  const moonIcon = el('icon-moon');
  if (sunIcon && moonIcon) {
    sunIcon.classList.toggle('hidden', state.theme !== 'dark');
    moonIcon.classList.toggle('hidden', state.theme === 'dark');
  }

  const btnDark = el('set-theme-dark');
  const btnLight = el('set-theme-light');
  if (btnDark && btnLight) {
    btnDark.classList.toggle('active', state.theme === 'dark');
    btnLight.classList.toggle('active', state.theme === 'light');
  }
}

function applyCurrencyUI() {
  const isUsd = state.currency === 'USD';
  el('cur-label-usd').classList.toggle('active', isUsd);
  el('cur-label-idr').classList.toggle('active', !isUsd);
  el('set-cur-usd').classList.toggle('active', isUsd);
  el('set-cur-idr').classList.toggle('active', !isUsd);
  const analyticsCurLabel = el('analytics-cur-label');
  if (analyticsCurLabel) analyticsCurLabel.textContent = state.currency;

  const rate = Number(state.rateInfo.rate) || 16200;
  el('header-rate-badge').textContent = '1 USD = Rp ' + Math.round(rate).toLocaleString('id-ID');

  const rateTime = state.rateInfo.fetchedat
    ? new Date(state.rateInfo.fetchedat).toLocaleString('id-ID')
    : 'baru saja';
  el('setting-rate-info').textContent =
    '1 USD = Rp ' + Math.round(rate).toLocaleString('id-ID') + ' (' + state.rateInfo.provider + ' • ' + rateTime + ')';

  renderActiveViews();
  updateAddConversionPreview();
}

function applyPrivacyUI() {
  document.body.classList.toggle('privacy-on', state.privacyMode);
  localStorage.setItem('mj_privacy', state.privacyMode ? '1' : '0');
  el('icon-eye-open').classList.toggle('hidden', state.privacyMode);
  el('icon-eye-closed').classList.toggle('hidden', !state.privacyMode);
}

async function persistSettings(patch) {
  try {
    await apiFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  } catch {
    // Tetap responsif di UI meski jaringan sedang lambat
  }
}

// ============================================================================
// PIN Lock Screen Logic
// ============================================================================
function renderPinDots() {
  const dots = el('pin-dots').querySelectorAll('.pin-dot');
  dots.forEach((dot, idx) => {
    dot.classList.toggle('filled', idx < state.pinBuffer.length);
  });
}

function updatePinSubtitle() {
  const sub = el('pin-subtitle');
  if (!state.pinConfigured) {
    sub.textContent =
      state.pinSetupStep === 1
        ? 'Buat PIN 6 angka baru Anda'
        : 'Konfirmasi ulang PIN 6 angka';
  } else {
    sub.textContent = 'Masukkan 6 angka PIN Anda';
  }
}

function lockAppLocally(notice) {
  state.authenticated = false;
  state.pinBuffer = '';
  state.summaryCache.clear();
  state.historyCache.clear();
  localStorage.removeItem('mj_boot_cache_v1');
  el('app-shell').classList.add('hidden');
  el('pin-screen').classList.remove('hidden');
  renderPinDots();
  updatePinSubtitle();
  if (notice) {
    el('pin-error').textContent = notice;
  }
}

async function submitPinBuffer() {
  if (state.pinBusy || state.pinBuffer.length !== 6) return;
  const pin = state.pinBuffer;
  el('pin-error').textContent = '';

  if (!state.pinConfigured) {
    if (state.pinSetupStep === 1) {
      state.pinSetupFirst = pin;
      state.pinSetupStep = 2;
      state.pinBuffer = '';
      renderPinDots();
      updatePinSubtitle();
      return;
    }

    if (pin !== state.pinSetupFirst) {
      state.pinSetupStep = 1;
      state.pinSetupFirst = '';
      state.pinBuffer = '';
      renderPinDots();
      updatePinSubtitle();
      el('pin-error').textContent = 'Konfirmasi PIN tidak cocok. Silakan buat ulang.';
      return;
    }
  }

  state.pinBusy = true;
  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        pin,
        mode: state.pinConfigured ? 'login' : 'setup'
      })
    });

    state.authenticated = true;
    state.pinConfigured = true;
    state.pinBuffer = '';
    if (data.defaultCurrency) state.currency = data.defaultCurrency;
    if (data.theme) applyTheme(data.theme);

    await enterAuthenticatedApp();
  } catch (err) {
    state.pinBuffer = '';
    renderPinDots();
    el('pin-error').textContent = err.message || 'PIN tidak valid.';
  } finally {
    state.pinBusy = false;
  }
}

function handlePinKey(key) {
  if (state.pinBusy) return;
  el('pin-error').textContent = '';

  if (key === 'clear') {
    state.pinBuffer = '';
    if (!state.pinConfigured) {
      state.pinSetupStep = 1;
      state.pinSetupFirst = '';
      updatePinSubtitle();
    }
  } else if (key === 'backspace') {
    state.pinBuffer = state.pinBuffer.slice(0, -1);
  } else if (/^\d$/.test(key) && state.pinBuffer.length < 6) {
    state.pinBuffer += key;
  }

  renderPinDots();
  if (state.pinBuffer.length === 6) {
    submitPinBuffer();
  }
}

// ============================================================================
// Data Fetching, Instant Boot Cache & Optimistic UI Helpers
// ============================================================================
const BOOT_CACHE_KEY = 'mj_boot_cache_v1';

function saveBootCache() {
  try {
    const currentSummary = state.summaryCache.get(state.currentMonth) || null;
    localStorage.setItem(
      BOOT_CACHE_KEY,
      JSON.stringify({
        month: state.currentMonth,
        summary: currentSummary,
        overallStats: state.overallStats,
        rateInfo: state.rateInfo,
        historyItems: state.historyItems.slice(0, 15),
        historyHasMore: state.historyHasMore,
        savedAt: Date.now()
      })
    );
  } catch {
    // Abaikan jika storage penuh
  }
}

function hydrateFromBootCache() {
  try {
    const raw = localStorage.getItem(BOOT_CACHE_KEY);
    if (!raw) return false;
    const cached = JSON.parse(raw);
    if (!cached || !cached.summary) return false;
    state.summaryCache.set(cached.month || state.currentMonth, cached.summary);
    if (cached.overallStats) state.overallStats = cached.overallStats;
    if (cached.rateInfo) state.rateInfo = cached.rateInfo;
    if (Array.isArray(cached.historyItems)) {
      state.historyItems = cached.historyItems;
      state.historyOffset = cached.historyItems.length;
      state.historyHasMore = Boolean(cached.historyHasMore);
      state.historyLoadedOnce = true;
    }
    return true;
  } catch {
    return false;
  }
}

function computeStatsFromList(rows) {
  let totalNetUsd = 0;
  let totalProfitUsd = 0;
  let totalLossUsd = 0;
  let profitCount = 0;
  let lossCount = 0;

  for (const r of rows) {
    const signed = Number(r.signedusd) || 0;
    const absUsd = Number(r.amountusd) || Math.abs(signed);
    totalNetUsd += signed;
    if (r.entrytype === 'profit' || signed >= 0) {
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

function recomputeMonthSummaryCache(monthData) {
  if (!monthData) return;
  const entries = monthData.monthEntries || [];
  monthData.monthStats = computeStatsFromList(entries);
  const dailyTotals = {};
  for (const row of entries) {
    const d = row.tradedate;
    if (!dailyTotals[d]) {
      dailyTotals[d] = { netUsd: 0, count: 0, profitCount: 0, lossCount: 0 };
    }
    dailyTotals[d].netUsd = Math.round((dailyTotals[d].netUsd + Number(row.signedusd)) * 100) / 100;
    dailyTotals[d].count += 1;
    if (row.entrytype === 'profit') {
      dailyTotals[d].profitCount += 1;
    } else {
      dailyTotals[d].lossCount += 1;
    }
  }
  monthData.dailyTotals = dailyTotals;
}

function adjustOverallStats(deltaSign, entry) {
  const s = state.overallStats;
  const signed = (Number(entry.signedusd) || 0) * deltaSign;
  const absUsd = Number(entry.amountusd) || Math.abs(Number(entry.signedusd) || 0);
  s.totalNetUsd = Math.round((s.totalNetUsd + signed) * 100) / 100;
  if (entry.entrytype === 'profit') {
    s.totalProfitUsd = Math.max(0, Math.round((s.totalProfitUsd + absUsd * deltaSign) * 100) / 100);
    s.profitCount = Math.max(0, s.profitCount + deltaSign);
  } else {
    s.totalLossUsd = Math.max(0, Math.round((s.totalLossUsd + absUsd * deltaSign) * 100) / 100);
    s.lossCount = Math.max(0, s.lossCount + deltaSign);
  }
  s.totalCount = s.profitCount + s.lossCount;
  s.winRate = s.totalCount > 0 ? Math.round((s.profitCount / s.totalCount) * 1000) / 10 : 0;
}

function applyOptimisticMutation({ added, updated, deletedItem }) {
  if (added) {
    const m = added.tradedate.slice(0, 7);
    const md = state.summaryCache.get(m);
    if (md) {
      md.monthEntries.push(added);
      recomputeMonthSummaryCache(md);
    }
    adjustOverallStats(1, added);
    if (!el('filter-month').value && !el('filter-type').value && !el('filter-search').value.trim()) {
      state.historyItems = [added, ...state.historyItems];
      state.historyOffset = state.historyItems.length;
    }
  }

  if (updated) {
    const oldItem = findEntryById(updated.id);
    if (oldItem) {
      adjustOverallStats(-1, oldItem);
      const oldMonth = state.summaryCache.get(oldItem.tradedate.slice(0, 7));
      if (oldMonth) {
        oldMonth.monthEntries = oldMonth.monthEntries.filter((x) => x.id !== updated.id);
        recomputeMonthSummaryCache(oldMonth);
      }
    }
    adjustOverallStats(1, updated);
    const newMonth = state.summaryCache.get(updated.tradedate.slice(0, 7));
    if (newMonth) {
      newMonth.monthEntries.push(updated);
      recomputeMonthSummaryCache(newMonth);
    }
    state.historyItems = state.historyItems.map((x) => (x.id === updated.id ? updated : x));
  }

  if (deletedItem) {
    adjustOverallStats(-1, deletedItem);
    const md = state.summaryCache.get(deletedItem.tradedate.slice(0, 7));
    if (md) {
      md.monthEntries = md.monthEntries.filter((x) => x.id !== deletedItem.id);
      recomputeMonthSummaryCache(md);
    }
    state.historyItems = state.historyItems.filter((x) => x.id !== deletedItem.id);
    state.historyOffset = state.historyItems.length;
  }

  state.historyCache.clear();
  saveBootCache();
  renderActiveViews();
}

function populateMonthFilterOptions() {
  const selectEl = el('filter-month');
  if (!selectEl) return;
  const currentVal = selectEl.value;
  selectEl.innerHTML = '';

  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = 'Semua Bulan';
  selectEl.appendChild(allOpt);

  let cursor = state.todayJakarta.slice(0, 7);
  for (let i = 0; i < 18; i++) {
    const opt = document.createElement('option');
    opt.value = cursor;
    opt.textContent = formatMonthLabel(cursor);
    selectEl.appendChild(opt);
    cursor = shiftMonth(cursor, -1);
  }
  selectEl.value = currentVal;
}

function invalidateDataCaches() {
  state.summaryCache.clear();
  state.historyCache.clear();
  state.historyLoadedOnce = false;
}

async function fetchMonthSummary(monthStr, force = false) {
  if (!force && state.summaryCache.has(monthStr)) {
    return state.summaryCache.get(monthStr);
  }
  const data = await apiFetch('/api/summary?month=' + encodeURIComponent(monthStr));
  state.summaryCache.set(monthStr, data);
  state.overallStats = data.overallStats || state.overallStats;
  state.todayJakarta = data.todayJakarta || state.todayJakarta;
  if (data.rateInfo && data.rateInfo.rate) {
    state.rateInfo = data.rateInfo;
  }
  saveBootCache();
  return data;
}

async function loadCalendarView(force = false) {
  try {
    const data = await fetchMonthSummary(state.currentMonth, force);
    applyCurrencyUI();
    renderCalendarFromData(data);
    renderOverallMetrics();
  } catch (err) {
    showToast(err.message || 'Gagal memuat kalender.', 'error');
  }
}

function getHistoryFilterKey(offset) {
  return [
    el('filter-month').value || '',
    el('filter-type').value || '',
    (el('filter-search').value || '').trim(),
    offset
  ].join('|');
}

async function loadHistoryView(reset = true, force = false) {
  const offset = reset ? 0 : state.historyOffset;
  const key = getHistoryFilterKey(offset);

  try {
    let data = null;
    if (!force && state.historyCache.has(key)) {
      data = state.historyCache.get(key);
    } else {
      const params = new URLSearchParams();
      params.set('limit', '15');
      params.set('offset', String(offset));
      const month = el('filter-month').value;
      const type = el('filter-type').value;
      const q = el('filter-search').value.trim();
      if (month) params.set('month', month);
      if (type) params.set('type', type);
      if (q) params.set('q', q);

      data = await apiFetch('/api/entries?' + params.toString());
      state.historyCache.set(key, data);
    }

    if (reset) {
      state.historyItems = data.items || [];
      state.historyOffset = state.historyItems.length;
    } else {
      state.historyItems = state.historyItems.concat(data.items || []);
      state.historyOffset = state.historyItems.length;
    }
    state.historyHasMore = Boolean(data.hasMore);
    state.historyLoadedOnce = true;

    renderHistoryList();
    renderOverallMetrics();
  } catch (err) {
    showToast(err.message || 'Gagal memuat riwayat.', 'error');
  }
}

// ============================================================================
// Rendering Functions
// ============================================================================
function renderOverallMetrics() {
  const s = state.overallStats;
  const netEl = el('sum-all-net');
  netEl.textContent = formatMoney(s.totalNetUsd);
  netEl.classList.toggle('text-profit', s.totalNetUsd > 0);
  netEl.classList.toggle('text-loss', s.totalNetUsd < 0);

  el('sum-all-count').textContent = s.totalCount + ' total catatan';
  el('sum-all-wr').textContent = s.winRate + '%';
  el('sum-all-wl').textContent = s.profitCount + 'W / ' + s.lossCount + 'L';
  el('sum-all-profit').textContent = formatMoney(s.totalProfitUsd);
  el('sum-all-loss').textContent = formatMoney(-Math.abs(s.totalLossUsd));
}

function renderCalendarFromData(data) {
  const monthStr = data.month || state.currentMonth;
  el('cal-month-label').textContent = formatMonthLabel(monthStr);

  const ms = data.monthStats || { totalNetUsd: 0, totalCount: 0, profitCount: 0, lossCount: 0, winRate: 0 };
  const pnlEl = el('cal-month-pnl');
  pnlEl.textContent = formatMoney(ms.totalNetUsd);
  pnlEl.classList.toggle('text-profit', ms.totalNetUsd > 0);
  pnlEl.classList.toggle('text-loss', ms.totalNetUsd < 0);

  el('cal-month-count').textContent = ms.totalCount + ' transaksi';
  el('cal-month-wr').textContent = ms.winRate + '%';
  el('cal-month-wl').textContent = ms.profitCount + 'W / ' + ms.lossCount + 'L';

  const grid = el('calendar-grid');
  grid.innerHTML = '';

  const [year, month] = monthStr.split('-').map(Number);
  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Monday=0 ... Sunday=6
  const startOffset = (firstDayUtc.getUTCDay() + 6) % 7;

  for (let i = 0; i < startOffset; i++) {
    const emptyCell = document.createElement('div');
    emptyCell.className = 'cal-cell cal-empty';
    grid.appendChild(emptyCell);
  }

  const dailyTotals = data.dailyTotals || {};

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = monthStr + '-' + String(day).padStart(2, '0');
    const info = dailyTotals[dateStr];

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cal-cell';
    cell.setAttribute('data-date', dateStr);

    if (dateStr === state.todayJakarta) {
      cell.classList.add('cal-today');
    }

    const dayNum = document.createElement('span');
    dayNum.className = 'cal-day-num';
    dayNum.textContent = String(day);
    cell.appendChild(dayNum);

    const pnlSpan = document.createElement('span');
    pnlSpan.className = 'cal-day-pnl sensitive-value';

    if (info && info.count > 0) {
      if (info.netUsd > 0) {
        cell.classList.add('cal-profit');
        pnlSpan.classList.add('text-profit');
      } else if (info.netUsd < 0) {
        cell.classList.add('cal-loss');
        pnlSpan.classList.add('text-loss');
      }
      pnlSpan.textContent = formatMoney(info.netUsd, { compact: true });
      cell.appendChild(pnlSpan);
    } else if (dateStr === state.todayJakarta) {
      const todayDot = document.createElement('span');
      todayDot.className = 'cal-today-dot';
      cell.appendChild(todayDot);
    }

    grid.appendChild(cell);
  }

  renderMonthlyAnalyticsChart(data);
}

function renderMonthlyAnalyticsChart(data) {
  const pnlEl = el('analytics-pnl');
  const deltaEl = el('analytics-delta');
  const svg = el('analytics-chart-svg');
  if (!pnlEl || !deltaEl || !svg) return;

  const ms = data.monthStats || { totalNetUsd: 0, winRate: 0, totalCount: 0 };
  pnlEl.textContent = formatMoney(ms.totalNetUsd);
  pnlEl.classList.toggle('text-profit', ms.totalNetUsd > 0);
  pnlEl.classList.toggle('text-loss', ms.totalNetUsd < 0);

  if (ms.totalCount === 0) {
    deltaEl.textContent = '▲ 0.0% WR';
    deltaEl.className = 'analytics-delta';
  } else if (ms.totalNetUsd >= 0) {
    deltaEl.textContent = '▲ ' + ms.winRate + '% WR';
    deltaEl.className = 'analytics-delta text-profit';
  } else {
    deltaEl.textContent = '▼ ' + ms.winRate + '% WR';
    deltaEl.className = 'analytics-delta text-loss';
  }

  // Bangun titik kurva kumulatif riil berdasarkan tanggal yang memiliki transaksi
  const dailyTotals = data.dailyTotals || {};
  const sortedDates = Object.keys(dailyTotals).sort();
  const pointsUsd = [0];
  let running = 0;
  for (const d of sortedDates) {
    running = Math.round((running + (Number(dailyTotals[d].netUsd) || 0)) * 100) / 100;
    pointsUsd.push(running);
  }

  const w = 220;
  const h = 68;
  const padX = 8;
  const padY = 10;

  if (pointsUsd.length === 1) {
    // Belum ada transaksi bulan ini -> garis datar baseline halus
    svg.innerHTML =
      '<line x1="8" y1="46" x2="212" y2="46" stroke="rgba(147,165,189,0.28)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      '<circle cx="212" cy="46" r="3" fill="rgba(226,190,83,0.65)"/>';
    return;
  }

  const minVal = Math.min(...pointsUsd);
  const maxVal = Math.max(...pointsUsd);
  const span = maxVal - minVal || 1;
  const coords = pointsUsd.map((val, idx) => {
    const x = padX + (idx / (pointsUsd.length - 1)) * (w - padX * 2);
    const y = h - padY - ((val - minVal) / span) * (h - padY * 2);
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  });

  const strokeColor = ms.totalNetUsd >= 0 ? '#10B981' : '#F43F5E';
  const fillColor = ms.totalNetUsd >= 0 ? 'rgba(16,185,129,0.16)' : 'rgba(244,63,94,0.16)';

  const linePath = coords
    .map((p, i) => (i === 0 ? 'M' + p.x + ' ' + p.y : 'L' + p.x + ' ' + p.y))
    .join(' ');
  const areaPath =
    linePath +
    ' L' + coords[coords.length - 1].x + ' ' + (h - 2) +
    ' L' + coords[0].x + ' ' + (h - 2) + ' Z';

  const dotsSvg = coords
    .slice(1)
    .map((p) => '<circle cx="' + p.x + '" cy="' + p.y + '" r="2.6" fill="' + strokeColor + '" stroke="#08101C" stroke-width="1"/>')
    .join('');

  svg.innerHTML =
    '<path d="' + areaPath + '" fill="' + fillColor + '"/>' +
    '<path d="' + linePath + '" fill="none" stroke="' + strokeColor + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    dotsSvg;
}

function buildEntryRowElement(item) {
  const row = document.createElement('div');
  row.className = 'history-item';

  const meta = document.createElement('div');
  meta.className = 'history-meta';

  const codeRow = document.createElement('div');
  codeRow.className = 'history-code-row';

  const codeSpan = document.createElement('span');
  codeSpan.className = 'history-code';
  codeSpan.textContent = item.entrycode || '-';

  const srcBadge = document.createElement('span');
  srcBadge.className = 'source-badge';
  srcBadge.textContent = formatSourceLabel(item.source);

  codeRow.appendChild(codeSpan);
  codeRow.appendChild(srcBadge);

  const dateSpan = document.createElement('span');
  dateSpan.className = 'history-date';
  dateSpan.textContent = formatDateReadable(item.tradedate);

  meta.appendChild(codeRow);
  meta.appendChild(dateSpan);

  const right = document.createElement('div');
  right.className = 'history-right';

  const amtCol = document.createElement('div');
  amtCol.className = 'history-amount-col';

  const amtEl = document.createElement('strong');
  const signedUsd = Number(item.signedusd) || 0;
  amtEl.className =
    'history-amount sensitive-value ' + (signedUsd >= 0 ? 'text-profit' : 'text-loss');
  amtEl.textContent = formatMoney(signedUsd);
  amtCol.appendChild(amtEl);

  if (item.originalcurrency === 'IDR') {
    const origEl = document.createElement('span');
    origEl.className = 'history-sub-orig sensitive-value';
    origEl.textContent =
      'Input: Rp ' + Math.round(Number(item.originalamount) || 0).toLocaleString('id-ID');
    amtCol.appendChild(origEl);
  }

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'mini-action-btn';
  editBtn.setAttribute('data-action', 'edit');
  editBtn.setAttribute('data-id', item.id);
  editBtn.setAttribute('aria-label', 'Edit catatan');
  editBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>' +
    '<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>' +
    '</svg>';

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mini-action-btn del';
  delBtn.setAttribute('data-action', 'delete');
  delBtn.setAttribute('data-id', item.id);
  delBtn.setAttribute('aria-label', 'Hapus catatan');
  delBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<polyline points="3 6 5 6 21 6"></polyline>' +
    '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>' +
    '<path d="M10 11v6"></path><path d="M14 11v6"></path>' +
    '</svg>';

  actions.appendChild(editBtn);
  actions.appendChild(delBtn);

  right.appendChild(amtCol);
  right.appendChild(actions);

  row.appendChild(meta);
  row.appendChild(right);
  return row;
}

function renderHistoryList() {
  const listEl = el('history-list');
  listEl.innerHTML = '';

  if (state.historyItems.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Belum ada catatan profit atau loss yang sesuai filter.';
    listEl.appendChild(empty);
  } else {
    for (const item of state.historyItems) {
      listEl.appendChild(buildEntryRowElement(item));
    }
  }

  el('history-load-more-wrap').classList.toggle('hidden', !state.historyHasMore);
}

function renderActiveViews() {
  const cachedMonth = state.summaryCache.get(state.currentMonth);
  if (cachedMonth) {
    renderCalendarFromData(cachedMonth);
  }
  renderOverallMetrics();
  if (state.historyLoadedOnce) {
    renderHistoryList();
  }
  if (state.selectedDayDate && !el('day-modal').classList.contains('hidden')) {
    renderDayModalContent(state.selectedDayDate);
  }
}

// ============================================================================
// Tab Switching (0-sec Cached Rendering)
// ============================================================================
function switchTab(tabName) {
  state.activeTab = tabName;

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
  });

  el('view-calendar').classList.toggle('hidden', tabName !== 'calendar');
  el('view-add').classList.toggle('hidden', tabName !== 'add');
  el('view-history').classList.toggle('hidden', tabName !== 'history');

  if (tabName === 'calendar') {
    if (state.summaryCache.has(state.currentMonth)) {
      renderCalendarFromData(state.summaryCache.get(state.currentMonth));
    } else {
      loadCalendarView(false);
    }
  } else if (tabName === 'add') {
    if (!el('add-date').value) {
      el('add-date').value = state.todayJakarta;
    }
    updateAddConversionPreview();
  } else if (tabName === 'history') {
    renderOverallMetrics();
    if (!state.historyLoadedOnce) {
      loadHistoryView(true, false);
    }
  }
}

// ============================================================================
// Day Modal, Edit Modal, Delete Confirm Modal
// ============================================================================
function findEntryById(id) {
  const fromHistory = state.historyItems.find((x) => x.id === id);
  if (fromHistory) return fromHistory;
  for (const data of state.summaryCache.values()) {
    const match = (data.monthEntries || []).find((x) => x.id === id);
    if (match) return match;
  }
  return null;
}

function renderDayModalContent(dateStr) {
  state.selectedDayDate = dateStr;
  el('day-modal-title').textContent = formatDateReadable(dateStr);

  const monthData = state.summaryCache.get(dateStr.slice(0, 7));
  const entries = (monthData?.monthEntries || []).filter((e) => e.tradedate === dateStr);
  const netUsd = entries.reduce((acc, item) => acc + (Number(item.signedusd) || 0), 0);

  const netEl = el('day-modal-net');
  netEl.textContent = formatMoney(netUsd);
  netEl.classList.toggle('text-profit', netUsd > 0);
  netEl.classList.toggle('text-loss', netUsd < 0);

  const listEl = el('day-entries-list');
  listEl.innerHTML = '';

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Belum ada catatan pada tanggal ini.';
    listEl.appendChild(empty);
  } else {
    for (const item of entries) {
      listEl.appendChild(buildEntryRowElement(item));
    }
  }
}

function openDayModal(dateStr) {
  el('day-add-amount').value = '';
  el('day-add-currency').value = state.currency;
  renderDayModalContent(dateStr);
  el('day-modal').classList.remove('hidden');
}

function closeDayModal() {
  el('day-modal').classList.add('hidden');
  state.selectedDayDate = null;
}

function openEditModal(id) {
  const item = findEntryById(id);
  if (!item) return;
  el('edit-entry-id').value = item.id;
  el('edit-type').value = item.entrytype;
  el('edit-currency').value = item.originalcurrency || 'USD';
  el('edit-amount').value = Number(item.originalamount);
  el('edit-date').value = item.tradedate;
  el('edit-modal').classList.remove('hidden');
}

function closeEditModal() {
  el('edit-modal').classList.add('hidden');
}

function openConfirmDelete(id) {
  const item = findEntryById(id);
  state.pendingDeleteId = id;
  el('confirm-modal-desc').textContent = item
    ? 'Hapus catatan ' + item.entrycode + ' (' + formatMoney(item.signedusd) + ')?'
    : 'Catatan yang dihapus tidak dapat dikembalikan.';
  el('confirm-modal').classList.remove('hidden');
}

function closeConfirmDelete() {
  el('confirm-modal').classList.add('hidden');
  state.pendingDeleteId = null;
}

// ============================================================================
// Add Form Preview
// ============================================================================
function updateAddConversionPreview() {
  const val = Number(el('add-amount').value);
  const rate = Number(state.rateInfo.rate) || 16200;
  const preview = el('add-conversion-preview');

  if (!Number.isFinite(val) || val <= 0) {
    preview.textContent =
      state.addCurrency === 'USD'
        ? 'Kurs aktif: 1 USD = Rp ' + Math.round(rate).toLocaleString('id-ID')
        : 'Kurs aktif: Rp ' + Math.round(rate).toLocaleString('id-ID') + ' = $1.00';
    return;
  }

  if (state.addCurrency === 'USD') {
    const idr = Math.round(val * rate);
    preview.textContent = 'Setara Rp ' + idr.toLocaleString('id-ID');
  } else {
    const usd = val / rate;
    preview.textContent = 'Tercatat sebagai $' + usd.toFixed(2) + ' USD';
  }
}

// ============================================================================
// App Initialization & Event Wiring
// ============================================================================
async function enterAuthenticatedApp() {
  el('pin-screen').classList.add('hidden');
  el('app-shell').classList.remove('hidden');

  const tgBadge = el('telegram-badge');
  const tgDesc = el('setting-telegram-status');
  if (state.telegramConfigured) {
    tgBadge.textContent = 'Siap';
    tgBadge.classList.add('ok');
    tgDesc.textContent = 'Bot Telegram & AI Foto terhubung di server';
  } else {
    tgBadge.textContent = 'Belum Diset';
    tgBadge.classList.remove('ok');
    tgDesc.textContent = 'Isi TELEGRAM_BOT_TOKEN & ALLOWED_CHAT_ID di Vercel';
  }

  populateMonthFilterOptions();
  applyPrivacyUI();
  el('add-date').value = state.todayJakarta;

  // Render instan dari boot cache jika ada (0ms), lalu sinkronkan di latar belakang
  const hasBootCache = hydrateFromBootCache();
  applyCurrencyUI();
  if (hasBootCache) {
    renderActiveViews();
  }

  Promise.all([
    loadCalendarView(true),
    loadHistoryView(true, true)
  ]).then(() => {
    el('add-date').value = state.todayJakarta;
    saveBootCache();
  });
}

function wireEvents() {
  // Cegah pinch-zoom di iOS Safari PWA
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // PIN Keypad
  el('pin-keypad').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-key]');
    if (!btn) return;
    handlePinKey(btn.getAttribute('data-key'));
  });

  // Keyboard PIN support on desktop
  document.addEventListener('keydown', (e) => {
    if (state.authenticated) return;
    if (/^\d$/.test(e.key)) {
      handlePinKey(e.key);
    } else if (e.key === 'Backspace') {
      handlePinKey('backspace');
    } else if (e.key === 'Escape') {
      handlePinKey('clear');
    }
  });

  // Bottom Navigation
  document.querySelector('.bottom-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    switchTab(btn.getAttribute('data-tab'));
  });

  // Header Controls
  el('btn-privacy').addEventListener('click', () => {
    state.privacyMode = !state.privacyMode;
    applyPrivacyUI();
  });

  const toggleCurrency = (nextCur) => {
    const target = nextCur || (state.currency === 'USD' ? 'IDR' : 'USD');
    if (state.currency === target) return;
    state.currency = target;
    applyCurrencyUI();
    persistSettings({ defaultCurrency: target });
  };

  el('btn-currency-toggle').addEventListener('click', () => toggleCurrency());
  el('analytics-cur-btn').addEventListener('click', () => toggleCurrency());
  el('set-cur-usd').addEventListener('click', () => toggleCurrency('USD'));
  el('set-cur-idr').addEventListener('click', () => toggleCurrency('IDR'));

  const toggleTheme = (nextTheme) => {
    const target = nextTheme || (state.theme === 'dark' ? 'light' : 'dark');
    applyTheme(target);
    persistSettings({ theme: target });
  };

  el('btn-theme-toggle').addEventListener('click', () => toggleTheme());
  el('set-theme-dark').addEventListener('click', () => toggleTheme('dark'));
  el('set-theme-light').addEventListener('click', () => toggleTheme('light'));

  // Calendar Month Navigation
  el('btn-prev-month').addEventListener('click', () => {
    state.currentMonth = shiftMonth(state.currentMonth, -1);
    loadCalendarView(false);
  });

  el('btn-next-month').addEventListener('click', () => {
    state.currentMonth = shiftMonth(state.currentMonth, 1);
    loadCalendarView(false);
  });

  el('btn-refresh-cal').addEventListener('click', () => {
    loadCalendarView(true);
    showToast('Kalender disegarkan.');
  });

  // Click calendar day
  el('calendar-grid').addEventListener('click', (e) => {
    const cell = e.target.closest('button[data-date]');
    if (!cell) return;
    openDayModal(cell.getAttribute('data-date'));
  });

  // Add Form (+)
  el('add-type-profit').addEventListener('click', () => {
    state.addType = 'profit';
    el('add-type-profit').classList.add('active-profit');
    el('add-type-loss').classList.remove('active-loss');
  });

  el('add-type-loss').addEventListener('click', () => {
    state.addType = 'loss';
    el('add-type-loss').classList.add('active-loss');
    el('add-type-profit').classList.remove('active-profit');
  });

  el('add-currency-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-cur]');
    if (!btn) return;
    state.addCurrency = btn.getAttribute('data-cur');
    el('add-currency-tabs').querySelectorAll('.mini-cur-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    el('add-currency-prefix').textContent = state.addCurrency === 'IDR' ? 'Rp' : '$';
    updateAddConversionPreview();
  });

  el('add-amount').addEventListener('input', updateAddConversionPreview);

  el('form-add-entry').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = el('btn-submit-add');
    const amount = Number(el('add-amount').value);
    const tradedate = el('add-date').value || state.todayJakarta;

    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Masukkan nominal lebih dari 0.', 'error');
      return;
    }

    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = 'Menyimpan...';

    try {
      const payload = {
        entrytype: state.addType,
        originalamount: amount,
        originalcurrency: state.addCurrency,
        tradedate
      };
      const res = await apiFetch('/api/entries', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      el('add-amount').value = '';
      updateAddConversionPreview();
      state.currentMonth = tradedate.slice(0, 7);
      applyOptimisticMutation({ added: res.entry });
      showToast('Tersimpan (' + res.entry.entrycode + ')');
      switchTab('calendar');
      // Sinkron latar belakang tanpa memblokir UI
      fetchMonthSummary(state.currentMonth, true).then(() => renderActiveViews()).catch(() => {});
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan catatan.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  });

  // Day Quick Add Modal
  el('btn-close-day-modal').addEventListener('click', closeDayModal);
  el('day-modal').addEventListener('click', (e) => {
    if (e.target === el('day-modal')) closeDayModal();
  });

  el('form-day-quick-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedDayDate) return;
    const btn = el('btn-day-quick-submit');
    const amount = Number(el('day-add-amount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Nominal harus lebih dari 0.', 'error');
      return;
    }

    btn.disabled = true;
    try {
      const res = await apiFetch('/api/entries', {
        method: 'POST',
        body: JSON.stringify({
          tradedate: state.selectedDayDate,
          entrytype: el('day-add-type').value,
          originalcurrency: el('day-add-currency').value,
          originalamount: amount
        })
      });
      el('day-add-amount').value = '';
      applyOptimisticMutation({ added: res.entry });
      renderDayModalContent(state.selectedDayDate);
      showToast('Ditambahkan (' + res.entry.entrycode + ')');
    } catch (err) {
      showToast(err.message || 'Gagal menambah catatan.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Delegated Edit / Delete actions on both Day Modal & History List
  const handleItemAction = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');
    if (action === 'edit') {
      openEditModal(id);
    } else if (action === 'delete') {
      openConfirmDelete(id);
    }
  };

  el('day-entries-list').addEventListener('click', handleItemAction);
  el('history-list').addEventListener('click', handleItemAction);

  // Edit Modal
  el('btn-close-edit-modal').addEventListener('click', closeEditModal);
  el('btn-cancel-edit').addEventListener('click', closeEditModal);
  el('edit-modal').addEventListener('click', (e) => {
    if (e.target === el('edit-modal')) closeEditModal();
  });

  el('form-edit-entry').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = el('btn-submit-edit');
    const id = el('edit-entry-id').value;
    const amount = Number(el('edit-amount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Nominal harus lebih dari 0.', 'error');
      return;
    }

    btn.disabled = true;
    try {
      const res = await apiFetch('/api/entries/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify({
          entrytype: el('edit-type').value,
          originalcurrency: el('edit-currency').value,
          originalamount: amount,
          tradedate: el('edit-date').value
        })
      });
      closeEditModal();
      applyOptimisticMutation({ updated: res.entry });
      if (state.selectedDayDate && !el('day-modal').classList.contains('hidden')) {
        renderDayModalContent(state.selectedDayDate);
      }
      showToast('Catatan diperbarui.');
    } catch (err) {
      showToast(err.message || 'Gagal memperbarui catatan.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Confirm Delete Modal
  el('btn-confirm-cancel').addEventListener('click', closeConfirmDelete);
  el('confirm-modal').addEventListener('click', (e) => {
    if (e.target === el('confirm-modal')) closeConfirmDelete();
  });

  el('btn-confirm-yes').addEventListener('click', async () => {
    const id = state.pendingDeleteId;
    if (!id) return;
    const deletedItem = findEntryById(id);
    closeConfirmDelete();

    // Hapus optimistik seketika di UI
    if (deletedItem) {
      applyOptimisticMutation({ deletedItem });
      if (state.selectedDayDate && !el('day-modal').classList.contains('hidden')) {
        renderDayModalContent(state.selectedDayDate);
      }
    }

    try {
      await apiFetch('/api/entries/' + encodeURIComponent(id), { method: 'DELETE' });
      showToast('Catatan dihapus.');
    } catch (err) {
      invalidateDataCaches();
      await Promise.all([loadCalendarView(true), loadHistoryView(true, true)]);
      showToast(err.message || 'Gagal menghapus catatan.', 'error');
    }
  });

  // History Filters & Pagination
  el('btn-refresh-history').addEventListener('click', async () => {
    invalidateDataCaches();
    await Promise.all([loadCalendarView(true), loadHistoryView(true, true)]);
    showToast('Riwayat diperbarui.');
  });

  el('filter-month').addEventListener('change', () => loadHistoryView(true, false));
  el('filter-type').addEventListener('change', () => loadHistoryView(true, false));

  let searchTimer = null;
  el('filter-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistoryView(true, false), 320);
  });

  el('btn-load-more').addEventListener('click', () => loadHistoryView(false, false));

  // Refresh Live Rate
  el('btn-refresh-rate').addEventListener('click', async () => {
    const btn = el('btn-refresh-rate');
    btn.disabled = true;
    try {
      const rateInfo = await apiFetch('/api/rates?refresh=1');
      state.rateInfo = rateInfo;
      applyCurrencyUI();
      showToast('Kurs diperbarui: Rp ' + Math.round(rateInfo.rate).toLocaleString('id-ID'));
    } catch (err) {
      showToast(err.message || 'Gagal menyegarkan kurs.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Change PIN
  el('form-change-pin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = el('btn-save-pin');
    const currentPin = el('pin-current').value.trim();
    const newPin = el('pin-new').value.trim();

    if (!/^\d{6}$/.test(currentPin) || !/^\d{6}$/.test(newPin)) {
      showToast('PIN lama & baru harus 6 digit angka.', 'error');
      return;
    }

    btn.disabled = true;
    try {
      await apiFetch('/api/auth/pin', {
        method: 'POST',
        body: JSON.stringify({ currentPin, newPin })
      });
      el('pin-current').value = '';
      el('pin-new').value = '';
      showToast('PIN berhasil diubah.');
    } catch (err) {
      showToast(err.message || 'Gagal mengubah PIN.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Lock App (Logout)
  el('btn-lock-app').addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Abaikan error jaringan saat kunci
    }
    lockAppLocally('');
  });
}

async function bootstrap() {
  applyTheme(state.theme);
  applyPrivacyUI();
  wireEvents();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  try {
    const status = await apiFetch('/api/auth/status');
    state.pinConfigured = Boolean(status.pinConfigured);
    state.telegramConfigured = Boolean(status.telegramConfigured);
    if (status.defaultCurrency) state.currency = status.defaultCurrency;
    if (status.theme) applyTheme(status.theme);

    if (status.authenticated) {
      state.authenticated = true;
      await enterAuthenticatedApp();
    } else {
      updatePinSubtitle();
    }
  } catch (err) {
    el('pin-error').textContent =
      err.message || 'Server belum terhubung ke database Supabase.';
  }
}

bootstrap();
