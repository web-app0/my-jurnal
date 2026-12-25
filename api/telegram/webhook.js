import { supabaseRequest } from '../../lib/supabase.js';
import { readJsonBody, sendJson } from '../../lib/auth.js';
import { createTradeEntry, getTodayJakarta, computeSummaryStats } from '../../lib/entries.js';
import { getLiveUsdIdrRate } from '../../lib/rates.js';
import { parseTextPnL, parsePhotoWithGemini, parseTextWithGemini, diagnoseGeminiModels } from '../../lib/telegramParser.js';

async function sendTelegramMessage(chatId, text, replyToMessageId) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;

  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML'
  };
  if (replyToMessageId) {
    payload.reply_to_message_id = replyToMessageId;
  }

  await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

async function downloadTelegramPhoto(fileId) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const metaRes = await fetch(
      'https://api.telegram.org/bot' + token + '/getFile?file_id=' + encodeURIComponent(fileId),
      { signal: controller.signal }
    );
    const metaJson = await metaRes.json();
    if (!metaRes.ok || !metaJson.ok || !metaJson.result?.file_path) {
      throw new Error('Gagal mengambil info file foto dari Telegram.');
    }

    const fileUrl = 'https://api.telegram.org/file/bot' + token + '/' + metaJson.result.file_path;
    const fileRes = await fetch(fileUrl, { signal: controller.signal });
    if (!fileRes.ok) {
      throw new Error('Gagal mengunduh foto dari server Telegram.');
    }

    const arrayBuffer = await fileRes.arrayBuffer();
    const contentType = fileRes.headers.get('content-type') || 'image/jpeg';
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType: contentType.startsWith('image/') ? contentType : 'image/jpeg'
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Timeout mengunduh foto dari server Telegram (>12 detik).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isAllowedChat(chatId) {
  const rawAllowed = process.env.TELEGRAM_ALLOWED_CHAT_ID || '';
  const list = rawAllowed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) return false;
  return list.includes(String(chatId));
}

function formatUsd(val) {
  const abs = Math.abs(Number(val) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return (val < 0 ? '-$' : '+$') + abs;
}

function formatIdr(val) {
  const abs = Math.round(Math.abs(Number(val) || 0)).toLocaleString('id-ID');
  return (val < 0 ? '-Rp ' : '+Rp ') + abs;
}

async function buildTodaySummaryText(rate) {
  const today = getTodayJakarta();
  const { data } = await supabaseRequest(
    'tradeentries?tradedate=eq.' + encodeURIComponent(today) + '&select=entrytype,amountusd,signedusd'
  );
  const rows = Array.isArray(data) ? data : [];
  const stats = computeSummaryStats(rows);
  const netIdr = stats.totalNetUsd * rate;
  return (
    'Total Hari Ini (' + today + '):\n' +
    '<b>' + formatUsd(stats.totalNetUsd) + '</b> (' + formatIdr(netIdr) + ')\n' +
    'Entri: ' + stats.totalCount + 'x | WR: ' + stats.winRate + '%'
  );
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'MyJurnal Telegram Webhook' });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }

  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (expectedSecret) {
    const incomingSecret = req.headers['x-telegram-bot-api-secret-token'];
    if (incomingSecret !== expectedSecret) {
      return sendJson(res, 403, { error: 'Webhook secret tidak valid.' });
    }
  }

  let allowedChatId = null;
  let lastMessageId = null;

  try {
    const update = await readJsonBody(req);
    const msg = update.message || update.edited_message;
    if (!msg || !msg.chat) {
      return sendJson(res, 200, { ok: true, ignored: true });
    }

    const chatId = msg.chat.id;
    const messageId = msg.message_id;
    lastMessageId = messageId;

    if (!isAllowedChat(chatId)) {
      await sendTelegramMessage(
        chatId,
        '<b>Akses Ditolak</b>\nChat ID Anda (<code>' + String(chatId) + '</code>) belum terdaftar di <code>TELEGRAM_ALLOWED_CHAT_ID</code> MyJurnal.',
        messageId
      );
      return sendJson(res, 200, { ok: true, unauthorized: true });
    }

    allowedChatId = chatId;

    const text = (msg.text || msg.caption || '').trim();
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const hasImageDoc = Boolean(
      msg.document &&
      msg.document.file_id &&
      typeof msg.document.mime_type === 'string' &&
      msg.document.mime_type.startsWith('image/')
    );
    const isImage = hasPhoto || hasImageDoc;

    if (!isImage && /^\/(start|help)\b/i.test(text)) {
      const helpMsg = [
        '<b>MyJurnal Bot Aktif</b>',
        '',
        'Kirim profit atau loss Anda dengan cara:',
        '1. <b>Kirim Teks:</b>',
        '   • <code>+150</code> atau <code>profit 150</code> (USD)',
        '   • <code>-45.5</code> atau <code>loss 45.5</code> (USD)',
        '   • <code>cuan 500rb</code> atau <code>loss 1.2jt</code> (IDR otomatis dikonversi ke USD)',
        '2. <b>Kirim Foto Screenshot PnL:</b>',
        '   • Langsung kirim gambar hasil trading (MT4/MT5/Broker), bisa tambahkan caption <code>idr</code> atau <code>usd</code> jika perlu.',
        '3. <b>Cek Ringkasan:</b> ketik <code>/hariini</code>'
      ].join('\n');
      await sendTelegramMessage(chatId, helpMsg, messageId);
      return sendJson(res, 200, { ok: true });
    }

    if (!isImage && /^\/(hariini|ringkasan|status)\b/i.test(text)) {
      const rateInfo = await getLiveUsdIdrRate(false);
      const summaryText = await buildTodaySummaryText(rateInfo.rate);
      await sendTelegramMessage(chatId, '<b>Ringkasan MyJurnal</b>\n\n' + summaryText, messageId);
      return sendJson(res, 200, { ok: true });
    }

    if (!isImage && /^\/cekgemini\b/i.test(text)) {
      const diag = await diagnoseGeminiModels();
      const diagMsg = [
        '<b>Diagnostik Gemini AI</b>',
        'Model tersedia: <code>' + diag.models.join(', ') + '</code>',
        'Diuji: <code>' + diag.testedModel + '</code> (' + diag.latencyMs + ' ms)',
        diag.ok ? 'Status: <b>OK</b> (' + diag.reply + ')' : 'Status: <b>GAGAL</b> — <code>' + diag.error + '</code>'
      ].join('\n');
      await sendTelegramMessage(chatId, diagMsg, messageId);
      return sendJson(res, 200, { ok: true });
    }

    let parsed = null;
    let source = 'telegramtext';

    if (isImage) {
      source = 'telegramphoto';
      const photoIdx = hasPhoto
        ? (msg.photo.length >= 3 ? msg.photo.length - 2 : msg.photo.length - 1)
        : 0;
      const fileId = hasPhoto
        ? msg.photo[photoIdx].file_id
        : msg.document.file_id;
      const { buffer, mimeType } = await downloadTelegramPhoto(fileId);
      parsed = await parsePhotoWithGemini(buffer, mimeType, text);
    } else if (text) {
      parsed = parseTextPnL(text);
      if (!parsed.found) {
        parsed = await parseTextWithGemini(text);
      }
    } else {
      await sendTelegramMessage(
        chatId,
        'Kirim teks profit/loss (contoh: <code>+120</code> atau <code>loss 50</code>) atau kirim foto screenshot trading Anda.',
        messageId
      );
      return sendJson(res, 200, { ok: true });
    }

    if (!parsed || !parsed.found) {
      await sendTelegramMessage(
        chatId,
        'Belum dapat mencatat otomatis:\n' + (parsed?.reason || 'Format tidak dikenali.') +
        '\n\nContoh cepat: <code>+120</code>, <code>-35</code>, <code>profit 500rb</code>.',
        messageId
      );
      return sendJson(res, 200, { ok: true, parsed: false });
    }

    const today = getTodayJakarta();
    const saved = await createTradeEntry({
      tradedate: today,
      entrytype: parsed.entrytype,
      originalamount: parsed.amount,
      originalcurrency: parsed.currency,
      source,
      telegrammsgid: messageId
    });

    if (saved.duplicate) {
      return sendJson(res, 200, { ok: true, duplicate: true });
    }

    const entry = saved.entry;
    const rateUsed = saved.rateUsed;
    const signedUsd = Number(entry.signedusd);
    const idrEquiv = signedUsd * rateUsed;
    const labelType = entry.entrytype === 'profit' ? 'PROFIT' : 'LOSS';
    const labelSource = source === 'telegramphoto' ? 'Foto Screenshot (AI)' : 'Pesan Teks';
    const summaryText = await buildTodaySummaryText(rateUsed);

    const confirmMsg = [
      '<b>Tercatat ke MyJurnal</b>',
      'Kode: <code>' + entry.entrycode + '</code>',
      'Status: <b>' + labelType + '</b> (' + labelSource + ')',
      'Nominal: <b>' + formatUsd(signedUsd) + '</b> (' + formatIdr(idrEquiv) + ')',
      entry.originalcurrency === 'IDR'
        ? 'Input asli: Rp ' + Number(entry.originalamount).toLocaleString('id-ID') + ' (Kurs: ' + Number(rateUsed).toLocaleString('id-ID') + ')'
        : '',
      '',
      summaryText
    ]
      .filter(Boolean)
      .join('\n');

    await sendTelegramMessage(chatId, confirmMsg, messageId);
    return sendJson(res, 200, { ok: true, entrycode: entry.entrycode });
  } catch (err) {
    if (allowedChatId) {
      try {
        await sendTelegramMessage(
          allowedChatId,
          '<b>Gagal Memproses Pesan/Foto</b>\nPenyebab: <code>' +
            String(err.message || 'Terjadi kesalahan server').slice(0, 200) +
            '</code>',
          lastMessageId
        );
      } catch {
        // Abaikan jika pengiriman pesan error gagal
      }
    }
    return sendJson(res, 200, { ok: false, error: err.message });
  }
}
