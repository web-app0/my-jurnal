import { clearSessionCookie, sendJson } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
  }
  clearSessionCookie(res);
  return sendJson(res, 200, { ok: true });
}
