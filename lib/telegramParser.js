/**
 * Telegram text & photo screenshot parser using regex + Gemini AI Vision.
 */

function parseNumericToken(rawToken) {
  if (!rawToken) return NaN;
  let s = rawToken.trim().toLowerCase().replace(/\s+/g, '');

  let multiplier = 1;
  if (/(juta|jt|m)$/.test(s)) {
    multiplier = 1000000;
    s = s.replace(/(juta|jt|m)$/, '');
  } else if (/(ribu|rb|k)$/.test(s)) {
    multiplier = 1000;
    s = s.replace(/(ribu|rb|k)$/, '');
  }

  // Handle Indonesian vs US thousand/decimal separators:
  // e.g. "1.500.000" -> 1500000, "1,500.50" -> 1500.50, "150,5" -> 150.5
  const dotCount = (s.match(/\./g) || []).length;
  const commaCount = (s.match(/,/g) || []).length;

  if (dotCount > 1 && commaCount === 0) {
    s = s.replace(/\./g, '');
  } else if (commaCount > 1 && dotCount === 0) {
    s = s.replace(/,/g, '');
  } else if (dotCount === 1 && commaCount === 1) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (dotCount === 1 && commaCount === 0) {
    const afterDot = s.split('.')[1];
    if (afterDot && afterDot.length === 3 && multiplier === 1 && Number(s.replace('.', '')) >= 1000) {
      // Ambiguous like 250.000 -> 250000 if 3 trailing zeros and >= 10000, else keep decimal if small like 1.500?
      if (afterDot === '000') {
        s = s.replace('.', '');
      }
    }
  } else if (commaCount === 1 && dotCount === 0) {
    const afterComma = s.split(',')[1];
    if (afterComma && afterComma.length === 3 && afterComma === '000') {
      s = s.replace(',', '');
    } else {
      s = s.replace(',', '.');
    }
  }

  const val = Number(s);
  if (!Number.isFinite(val)) return NaN;
  return Math.round(val * multiplier * 100) / 100;
}

/**
 * Parses a Telegram text message into { found, entrytype, amount, currency, reason }.
 */
export function parseTextPnL(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { found: false, reason: 'Pesan kosong' };
  }

  const text = rawText.trim();
  const lower = text.toLowerCase();

  // Detect profit vs loss intent
  const hasLossWord = /\b(loss|rugi|minus|min|kalah|sl|stop\s*loss|cut\s*loss|merah|boncos)\b/i.test(lower);
  const hasProfitWord = /\b(profit|cuan|win|untung|plus|tp|take\s*profit|hijau|opit)\b/i.test(lower);
  const hasLeadingMinus = /(?:^|\s)-\s*[$rp\d]/i.test(text);
  const hasLeadingPlus = /(?:^|\s)\+\s*[$rp\d]/i.test(text);

  let entrytype = null;
  if (hasLossWord || (hasLeadingMinus && !hasProfitWord)) {
    entrytype = 'loss';
  } else if (hasProfitWord || hasLeadingPlus) {
    entrytype = 'profit';
  }

  // Extract first number with optional suffix (rb/ribu/k/jt/juta)
  const numMatch = text.match(/(\d+(?:[.,]\d+)*(?:\s*(?:juta|jt|ribu|rb|k|m))?)/i);
  if (!numMatch) {
    return { found: false, reason: 'Tidak ditemukan nominal angka pada pesan.' };
  }

  const amount = parseNumericToken(numMatch[1]);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { found: false, reason: 'Nominal angka tidak valid atau nol.' };
  }

  // Default to profit only if user explicitly wrote positive/profit, otherwise require clarity
  if (!entrytype) {
    return {
      found: false,
      reason: 'Belum jelas apakah ini Profit atau Loss. Contoh format: "+150", "-50", "profit 120", atau "loss 300rb".'
    };
  }

  const hasIdrCue = /\b(rp|idr|rupiah|rb|ribu|jt|juta)\b/i.test(lower) || /rp\s*\d/i.test(lower);
  const hasUsdCue = /(\$|\busd\b|\bdolar\b|\bdollar\b)/i.test(lower);

  let currency = 'USD';
  if (hasIdrCue && !hasUsdCue) {
    currency = 'IDR';
  } else if (!hasUsdCue && amount >= 10000) {
    // Angka besar tanpa simbol $ biasanya Rupiah (misal "profit 500000")
    currency = 'IDR';
  }

  return {
    found: true,
    entrytype,
    amount,
    currency
  };
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const cleaned = rawText
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callGeminiApi(model, parts, thinkingConfig = null) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di Environment Variables Vercel.');
  }

  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent?key=' +
    encodeURIComponent(apiKey);

  const generationConfig = {
    temperature: 0.1,
    responseMimeType: 'application/json'
  };
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig
      })
    });

    const data = await response.json();
    if (!response.ok) {
      const err = new Error(data?.error?.message || 'Gemini API HTTP ' + response.status);
      err.status = response.status;
      throw err;
    }

    const respParts = data?.candidates?.[0]?.content?.parts || [];
    const textPart = respParts.filter((p) => p && !p.thought && p.text).pop() || respParts[0];
    return extractJsonObject(textPart?.text || '');
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Timeout membaca foto di Gemini AI (>35 detik).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function runGeminiWithFallback(parts) {
  const attempts = [
    { model: 'gemini-3.8-flash', thinkingConfig: { thinkingLevel: 'LOW' } },
    { model: 'gemini-3.8-flash', thinkingConfig: null },
    { model: 'gemini-2.5-flash', thinkingConfig: { thinkingBudget: 0 } }
  ];

  let lastErr = null;
  for (const cfg of attempts) {
    try {
      const parsed = await callGeminiApi(cfg.model, parts, cfg.thinkingConfig);
      if (parsed) return parsed;
    } catch (err) {
      lastErr = err;
      if (err.status === 404 || err.status === 400) continue;
      throw err;
    }
  }

  if (lastErr) throw lastErr;
  return null;
}

/**
 * Uses Gemini AI Vision to extract Profit/Loss amount and currency from a trading screenshot.
 */
export async function parsePhotoWithGemini(imageBuffer, mimeType = 'image/jpeg', caption = '') {
  const cleanCaption = (caption || '').trim();
  const prompt = [
    'Kamu adalah asisten pencatat jurnal trading MyJurnal.',
    'Analisis gambar screenshot trading/PnL ini' + (cleanCaption ? ' (caption pengguna: "' + cleanCaption + '")' : '') + '.',
    'Tugasmu HANYA mengekstrak hasil akhir Profit atau Loss total yang terlihat pada screenshot.',
    'Panduan membaca berbagai aplikasi trading:',
    '- Pada MetaTrader 4/5 (MT4/MT5): perhatikan baris ringkasan bawah "Keuntungan" atau "Profit" (ABAIKAN Deposito/Deposit, Penarikan/Withdrawal, Saldo/Balance, Swap, Komisi, dan jangan hanya mengambil 1 baris transaksi jika ada total Keuntungan/Profit).',
    '- Angka pada MT4/MT5 sering memakai spasi sebagai pemisah ribuan (contoh: "1 049 505.34" berarti 1049505.34, "-59 405.24" berarti -59405.24). Pastikan output "amount" adalah angka desimal murni tanpa spasi.',
    '- Pada aplikasi crypto/broker lain (Binance, Bybit, Exness, XM, TradingView, dll): ambil total PnL / Realized PnL / Net Profit utama.',
    '- Jika hasil negatif / ada tanda minus (-) / berwarna merah / bertuliskan Loss atau Rugi, isi entrytype = "loss".',
    '- Jika hasil positif (+) / berwarna hijau atau biru pada ringkasan keuntungan / bertuliskan Profit atau Keuntungan positif, isi entrytype = "profit".',
    '- Ambil nilai absolut positif untuk "amount" (tanpa tanda + atau -).',
    '- Untuk "currency": jika caption menyebut "idr" atau "rp", pilih "IDR"; jika caption menyebut "usd" atau "$", pilih "USD". Jika tidak ada di caption: pilih "IDR" bila ada simbol Rp/IDR pada gambar, atau "USD" bila ada $/USD/USDT atau tidak ada simbol mata uang sama sekali.',
    '- Jika gambar BUKAN screenshot profit/loss atau angkanya tidak terbaca jelas, isi "found": false.',
    'Kembalikan HANYA JSON valid:',
    '{"found": true/false, "entrytype": "profit"|"loss"|null, "amount": number|null, "currency": "USD"|"IDR"|null, "reason": "penjelasan singkat bahasa Indonesia"}'
  ].join('\n');

  const parts = [
    { text: prompt },
    {
      inline_data: {
        mime_type: mimeType,
        data: imageBuffer.toString('base64')
      }
    }
  ];

  const parsed = await runGeminiWithFallback(parts);

  if (!parsed) {
    return { found: false, reason: 'AI tidak dapat membaca angka profit/loss dari gambar ini.' };
  }

  let amount = Number(parsed.amount);
  if (!Number.isFinite(amount) && typeof parsed.amount === 'string') {
    amount = parseNumericToken(parsed.amount);
  }

  const entrytype = parsed.entrytype === 'loss' ? 'loss' : parsed.entrytype === 'profit' ? 'profit' : null;
  let currency = parsed.currency === 'IDR' ? 'IDR' : 'USD';
  if (/\b(idr|rp|rupiah)\b/i.test(cleanCaption)) {
    currency = 'IDR';
  } else if (/(\$|usd)/i.test(cleanCaption)) {
    currency = 'USD';
  }

  if (!parsed.found || !entrytype || !Number.isFinite(amount) || amount <= 0) {
    return {
      found: false,
      reason: parsed.reason || 'Angka profit/loss tidak terlihat jelas pada screenshot.'
    };
  }

  return {
    found: true,
    entrytype,
    amount: Math.round(amount * 100) / 100,
    currency,
    reason: parsed.reason || ''
  };
}

/**
 * Fallback Gemini text parser for free-form messages that regex couldn't catch.
 */
export async function parseTextWithGemini(rawText) {
  if (!process.env.GEMINI_API_KEY) {
    return { found: false, reason: 'Format pesan belum dikenali.' };
  }
  const prompt = [
    'Ekstrak informasi Profit/Loss trading dari pesan ini: "' + rawText + '"',
    'Kembalikan HANYA JSON valid:',
    '{"found": true/false, "entrytype": "profit"|"loss"|null, "amount": number|null, "currency": "USD"|"IDR"|null, "reason": "singkat"}'
  ].join('\n');

  try {
    const parsed = await runGeminiWithFallback([{ text: prompt }]);
    if (parsed && parsed.found && Number(parsed.amount) > 0 && (parsed.entrytype === 'profit' || parsed.entrytype === 'loss')) {
      return {
        found: true,
        entrytype: parsed.entrytype,
        amount: Math.round(Number(parsed.amount) * 100) / 100,
        currency: parsed.currency === 'IDR' ? 'IDR' : 'USD'
      };
    }
    if (parsed) return { found: false, reason: parsed.reason || 'Pesan tidak berisi nominal profit/loss.' };
  } catch {
    // Abaikan error fallback teks
  }
  return { found: false, reason: 'Pesan tidak dikenali sebagai catatan profit/loss.' };
}
