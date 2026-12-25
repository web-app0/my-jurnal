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

async function callGeminiApi(model, parts) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di Environment Variables.');
  }

  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent?key=' +
    encodeURIComponent(apiKey);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data?.error?.message || 'Gemini API HTTP ' + response.status);
    err.status = response.status;
    throw err;
  }

  const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return extractJsonObject(candidateText);
}

/**
 * Uses Gemini AI Vision to extract Profit/Loss amount and currency from a trading screenshot.
 */
export async function parsePhotoWithGemini(imageBuffer, mimeType = 'image/jpeg', caption = '') {
  const prompt = [
    'Kamu adalah asisten pencatat jurnal trading MyJurnal.',
    'Analisis gambar screenshot trading/PnL ini (dan caption jika ada: "' + (caption || '') + '").',
    'Tugasmu HANYA mengekstrak hasil akhir Profit atau Loss total yang terlihat pada screenshot.',
    'Aturan ketat:',
    '- Jika ada tanda minus (-) atau warna merah atau tulisan Loss/Rugi pada PnL utama, entrytype = "loss".',
    '- Jika positif (+) atau warna hijau atau tulisan Profit/Gain pada PnL utama, entrytype = "profit".',
    '- Ambil angka positif murni untuk "amount" (tanpa tanda + atau -).',
    '- Tentukan "currency": "USD" (jika ada $, USD, USDT, atau broker internasional tanpa Rp) atau "IDR" (jika ada Rp, IDR).',
    '- Jika gambar BUKAN screenshot profit/loss atau angkanya tidak bisa dibaca jelas, isi "found": false.',
    'Kembalikan HANYA JSON valid dengan format persis:',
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

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let parsed = null;
  let lastErr = null;

  for (const model of models) {
    try {
      parsed = await callGeminiApi(model, parts);
      if (parsed) break;
    } catch (err) {
      lastErr = err;
      if (err.status === 404 || err.status === 400) continue;
      throw err;
    }
  }

  if (!parsed) {
    if (lastErr) throw lastErr;
    return { found: false, reason: 'AI tidak dapat membaca angka profit/loss dari gambar ini.' };
  }

  const amount = Number(parsed.amount);
  const entrytype = parsed.entrytype === 'loss' ? 'loss' : parsed.entrytype === 'profit' ? 'profit' : null;
  const currency = parsed.currency === 'IDR' ? 'IDR' : 'USD';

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

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of models) {
    try {
      const parsed = await callGeminiApi(model, [{ text: prompt }]);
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
      continue;
    }
  }
  return { found: false, reason: 'Pesan tidak dikenali sebagai catatan profit/loss.' };
}
