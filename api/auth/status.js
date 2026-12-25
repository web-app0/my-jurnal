import { supabaseRequest } from '../../lib/supabase.js';
import { isAuthenticated, isValidPinFormat, hashPin, sendJson } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }

  try {
    const { data } = await supabaseRequest(
      'appsettings?id=eq.1&select=id,defaultcurrency,theme&limit=1'
    );

    let settings = Array.isArray(data) && data.length > 0 ? data[0] : null;

    // Jika appsettings belum ada tapi DEFAULT_PIN diisi di env, inisialisasi otomatis
    if (!settings && isValidPinFormat(process.env.DEFAULT_PIN)) {
      const { hash, salt } = hashPin(process.env.DEFAULT_PIN);
      const inserted = await supabaseRequest('appsettings?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          id: 1,
          pinhash: hash,
          pinsalt: salt,
          defaultcurrency: 'USD',
          theme: 'dark'
        }
      });
      settings = Array.isArray(inserted.data) ? inserted.data[0] : inserted.data;
    }

    const authenticated = isAuthenticated(req);

    return sendJson(res, 200, {
      authenticated,
      pinConfigured: Boolean(settings),
      defaultCurrency: settings?.defaultcurrency || 'USD',
      theme: settings?.theme || 'dark',
      telegramConfigured: Boolean(
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ALLOWED_CHAT_ID
      )
    });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Gagal memeriksa status aplikasi.' });
  }
}
