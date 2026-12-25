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

let cachedModelList = null;
let cachedModelAt = 0;

async function discoverFastVisionModels() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di Environment Variables Vercel.');
  }

  if (cachedModelList && Date.now() - cachedModelAt < 10 * 60 * 1000) {
    return cachedModelList;
  }

  const fallback = [
    'gemini-3.8-flash-lite',
    'gemini-3.8-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash'
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(apiKey),
      { signal: controller.signal }
    );
    if (!res.ok) return fallback;
    const json = await res.json();
    const rawModels = Array.isArray(json.models) ? json.models : [];

    const valid = rawModels
      .filter((m) => {
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) return false;
        const name = (m.name || '').replace(/^models\//, '');
        if (!name.includes('gemini')) return false;
        if (/(tts|embedding|aqa|imagen|veo|robotics|computer-use|native-audio|live|thinking-exp|deep-research)/i.test(name)) {
          return false;
        }
        return true;
      })
      .map((m) => (m.name || '').replace(/^models\//, ''));

    const scoreModel = (name) => {
      let s = 0;
      if (name.includes('flash-lite')) s += 50;
      else if (name.includes('flash')) s += 30;
      if (name.includes('3.8')) s += 20;
      else if (name.includes('3.')) s += 15;
      else if (name.includes('2.5')) s += 10;
      if (name.includes('latest')) s += 5;
      if (name.includes('preview') || name.includes('exp')) s -= 3;
      return s;
    };

    valid.sort((a, b) => scoreModel(b) - scoreModel(a));
    if (valid.length > 0) {
      cachedModelList = valid.slice(0, 6);
      cachedModelAt = Date.now();
      return cachedModelList;
    }
  } catch {
    // Gunakan daftar fallback jika gagal list models
  } finally {
    clearTimeout(timer);
  }

  return fallback;
}

async function callGeminiApi(model, parts, extraGenConfig = null, timeoutMs = 14000) {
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
    maxOutputTokens: 350,
    ...(extraGenConfig || {})
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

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
    return {
      rawText: textPart?.text || '',
      json: extractJsonObject(textPart?.text || '')
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Timeout pada model ' + model + ' (>' + Math.round(timeoutMs / 1000) + 'd)');
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function runGeminiWithFallback(parts, isImage = false) {
  const models = await discoverFastVisionModels();
  let lastErr = null;

  for (const model of models.slice(0, 4)) {
    const extra = {};
    if (isImage) {
      extra.mediaResolution = 'MEDIA_RESOLUTION_MEDIUM';
    }
    if (model.includes('3.8')) {
      extra.thinkingConfig = { thinkingLevel: 'LOW' };
    } else if (model.includes('2.5')) {
      extra.thinkingConfig = { thinkingBudget: 0 };
    }

    try {
      const res = await callGeminiApi(model, parts, extra, 14000);
      if (res && res.json) return res.json;
    } catch (err) {
      lastErr = err;
      // Jika parameter opsional (mediaResolution/thinkingConfig) ditolak 400, coba ulang model ini tanpa extra
      if (err.status === 400 && Object.keys(extra).length > 0) {
        try {
          const retry = await callGeminiApi(model, parts, null, 14000);
          if (retry && retry.json) return retry.json;
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
      // Lanjut ke model berikutnya jika 404, 400, 429, 503, atau timeout
      if (err.isTimeout || err.status === 404 || err.status === 400 || err.status === 429 || err.status === 503) {
        continue;
      }
      throw err;
    }
  }

  if (lastErr) throw lastErr;
  return null;
}

/**
 * Diagnoses active Gemini models and response latency for /cekgemini command.
 */
export async function diagnoseGeminiModels() {
  const models = await discoverFastVisionModels();
  const topModel = models[0] || 'gemini-3.8-flash';
  const start = Date.now();
  try {
    const res = await callGeminiApi(topModel, [{ text: 'Balas hanya dengan kata: OK' }], null, 10000);
    return {
      ok: true,
      models,
      testedModel: topModel,
      latencyMs: Date.now() - start,
      reply: (res.rawText || '').trim().slice(0, 40)
    };
  } catch (err) {
    return {
      ok: false,
      models,
      testedModel: topModel,
      latencyMs: Date.now() - start,
      error: err.message
    };
  }
}

/**
 * Uses Gemini AI Vision to extract Profit/Loss amount and currency from a trading screenshot.
 */
export async function parsePhotoWithGemini(imageBuffer, mimeType = 'image/jpeg', caption = '') {
  const cleanCaption = (caption || '').trim();
  const prompt = [
    'Ekstrak hasil akhir Profit atau Loss total dari screenshot trading ini' + (cleanCaption ? ' (caption: "' + cleanCaption + '")' : '') + '.',
    'Aturan:',
    '1. Di MT4/MT5, ambil baris ringkasan "Keuntungan" atau "Profit" di bawah (abaikan Deposito, Penarikan, Saldo, Swap, Komisi). Angka berspasi seperti "1 049 505.34" = 1049505.34.',
    '2. Di app lain, ambil total PnL / Net Profit utama.',
    '3. Negatif/minus/merah = "loss", positif/biru/hijau = "profit". "amount" selalu angka positif murni.',
    '4. "currency": pakai "IDR" jika ada Rp/IDR atau caption menyebut idr/rp; selain itu pakai "USD".',
    'Balas HANYA JSON: {"found":true/false,"entrytype":"profit"|"loss"|null,"amount":number|null,"currency":"USD"|"IDR"|null,"reason":"singkat"}'
  ].join('\n');

  const parts = [
    { text: prompt },
    {
      inlineData: {
        mimeType,
        data: imageBuffer.toString('base64')
      }
    }
  ];

  const parsed = await runGeminiWithFallback(parts, true);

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
