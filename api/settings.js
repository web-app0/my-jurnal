import { supabaseRequest } from '../../lib/supabase.js';
import { requireAuth, readJsonBody, sendJson } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'GET') {
    try {
      const { data } = await supabaseRequest(
        'appsettings?id=eq.1&select=defaultcurrency,theme,updatedat&limit=1'
      );
      const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
      return sendJson(res, 200, {
        defaultCurrency: row?.defaultcurrency || 'USD',
        theme: row?.theme || 'dark',
        telegramConfigured: Boolean(
          process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ALLOWED_CHAT_ID
        )
      });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Gagal memuat pengaturan.' });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const patch = { updatedat: new Date().toISOString() };

      if (body.defaultCurrency === 'USD' || body.defaultCurrency === 'IDR') {
        patch.defaultcurrency = body.defaultCurrency;
      }
      if (body.theme === 'dark' || body.theme === 'light') {
        patch.theme = body.theme;
      }

      const { data } = await supabaseRequest('appsettings?id=eq.1', {
        method: 'PATCH',
        prefer: 'return=representation',
        body: patch
      });
      const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
      return sendJson(res, 200, {
        defaultCurrency: row?.defaultcurrency || patch.defaultcurrency || 'USD',
        theme: row?.theme || patch.theme || 'dark'
      });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Gagal menyimpan pengaturan.' });
    }
  }

  return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
}
