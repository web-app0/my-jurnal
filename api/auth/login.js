import { supabaseRequest } from '../../lib/supabase.js';
import {
  isValidPinFormat,
  hashPin,
  verifyPinHash,
  createSessionToken,
  setSessionCookie,
  getClientKey,
  checkPinRateLimit,
  recordPinFailure,
  clearPinFailures,
  readJsonBody,
  sendJson
} from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }

  try {
    const clientKey = getClientKey(req);
    const rateCheck = checkPinRateLimit(clientKey);
    if (rateCheck.blocked) {
      return sendJson(res, 429, {
        error: 'Terlalu banyak percobaan PIN salah. Coba lagi dalam ' + rateCheck.retryAfterSec + ' detik.'
      });
    }

    const body = await readJsonBody(req);
    const pin = String(body.pin || '').trim();
    const mode = body.mode === 'setup' ? 'setup' : 'login';

    if (!isValidPinFormat(pin)) {
      return sendJson(res, 400, { error: 'PIN harus berupa tepat 6 digit angka.' });
    }

    const { data } = await supabaseRequest(
      'appsettings?id=eq.1&select=id,pinhash,pinsalt,defaultcurrency,theme&limit=1'
    );
    const existing = Array.isArray(data) && data.length > 0 ? data[0] : null;

    if (!existing) {
      if (mode !== 'setup') {
        return sendJson(res, 400, { error: 'PIN belum dibuat. Silakan buat PIN 6 angka terlebih dahulu.' });
      }
      const { hash, salt } = hashPin(pin);
      const { data: created } = await supabaseRequest('appsettings', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          id: 1,
          pinhash: hash,
          pinsalt: salt,
          defaultcurrency: 'USD',
          theme: 'dark'
        }
      });
      const row = Array.isArray(created) ? created[0] : created;
      clearPinFailures(clientKey);
      setSessionCookie(res, createSessionToken());
      return sendJson(res, 200, {
        ok: true,
        defaultCurrency: row?.defaultcurrency || 'USD',
        theme: row?.theme || 'dark'
      });
    }

    const valid = verifyPinHash(pin, existing.pinhash, existing.pinsalt);
    if (!valid) {
      recordPinFailure(clientKey);
      return sendJson(res, 401, { error: 'PIN salah. Periksa kembali 6 angka PIN Anda.' });
    }

    clearPinFailures(clientKey);
    setSessionCookie(res, createSessionToken());
    return sendJson(res, 200, {
      ok: true,
      defaultCurrency: existing.defaultcurrency || 'USD',
      theme: existing.theme || 'dark'
    });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Gagal memproses login PIN.' });
  }
}
