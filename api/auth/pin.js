import { supabaseRequest } from '../../lib/supabase.js';
import {
  requireAuth,
  isValidPinFormat,
  hashPin,
  verifyPinHash,
  readJsonBody,
  sendJson
} from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }
  if (!requireAuth(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const currentPin = String(body.currentPin || '').trim();
    const newPin = String(body.newPin || '').trim();

    if (!isValidPinFormat(currentPin) || !isValidPinFormat(newPin)) {
      return sendJson(res, 400, { error: 'PIN lama dan PIN baru harus tepat 6 digit angka.' });
    }
    if (currentPin === newPin) {
      return sendJson(res, 400, { error: 'PIN baru tidak boleh sama dengan PIN lama.' });
    }

    const { data } = await supabaseRequest(
      'appsettings?id=eq.1&select=id,pinhash,pinsalt&limit=1'
    );
    const settings = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!settings) {
      return sendJson(res, 404, { error: 'Pengaturan PIN belum ditemukan.' });
    }

    if (!verifyPinHash(currentPin, settings.pinhash, settings.pinsalt)) {
      return sendJson(res, 401, { error: 'PIN lama tidak sesuai.' });
    }

    const { hash, salt } = hashPin(newPin);
    await supabaseRequest('appsettings?id=eq.1', {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: {
        pinhash: hash,
        pinsalt: salt,
        updatedat: new Date().toISOString()
      }
    });

    return sendJson(res, 200, { ok: true, message: 'PIN berhasil diperbarui.' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Gagal mengganti PIN.' });
  }
}
