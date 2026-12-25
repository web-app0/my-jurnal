import crypto from 'node:crypto';

const COOKIE_NAME = 'mj_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14 hari
const MAX_PIN_ATTEMPTS = 6;
const LOCKOUT_MS = 60 * 1000;

// In-memory brute-force guard per warm serverless instance
const attemptTracker = new Map();

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET belum diatur atau terlalu pendek (minimal 16 karakter).');
  }
  return secret;
}

/**
 * Validates that a PIN is strictly 6 numeric digits.
 */
export function isValidPinFormat(pin) {
  return typeof pin === 'string' && /^\d{6}$/.test(pin);
}

/**
 * Hashes a 6-digit PIN with a random salt using scrypt.
 */
export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return { hash, salt };
}

/**
 * Verifies a PIN against stored scrypt hash and salt using timing-safe compare.
 */
export function verifyPinHash(pin, storedHash, storedSalt) {
  if (!storedHash || !storedSalt || !isValidPinFormat(pin)) {
    return false;
  }
  const derived = crypto.scryptSync(pin, storedSalt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Generates an HMAC-signed session token.
 */
export function createSessionToken() {
  const secret = getSessionSecret();
  const payload = {
    sub: 'owner',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return encoded + '.' + sig;
}

/**
 * Verifies an HMAC-signed session token.
 */
export function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return false;
  }
  const secret = getSessionSecret();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    return Boolean(payload && payload.sub === 'owner' && payload.exp > now);
  } catch {
    return false;
  }
}

export function parseCookies(req) {
  const header = req.headers && req.headers.cookie ? req.headers.cookie : '';
  const result = {};
  if (!header) return result;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

export function setSessionCookie(res, token) {
  const isProd = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  const parts = [
    COOKIE_NAME + '=' + encodeURIComponent(token),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + SESSION_MAX_AGE_SEC
  ];
  if (isProd) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  const isProd = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  const parts = [
    COOKIE_NAME + '=',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isProd) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function isAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

export function requireAuth(req, res) {
  if (!isAuthenticated(req)) {
    sendJson(res, 401, { error: 'Sesi terkunci. Silakan masukkan PIN 6 angka.' });
    return false;
  }
  return true;
}

export function getClientKey(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkPinRateLimit(clientKey) {
  const entry = attemptTracker.get(clientKey);
  if (!entry) return { blocked: false, retryAfterSec: 0 };
  if (entry.blockedUntil && Date.now() < entry.blockedUntil) {
    return {
      blocked: true,
      retryAfterSec: Math.ceil((entry.blockedUntil - Date.now()) / 1000)
    };
  }
  if (entry.blockedUntil && Date.now() >= entry.blockedUntil) {
    attemptTracker.delete(clientKey);
  }
  return { blocked: false, retryAfterSec: 0 };
}

export function recordPinFailure(clientKey) {
  const entry = attemptTracker.get(clientKey) || { count: 0, blockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_PIN_ATTEMPTS) {
    entry.blockedUntil = Date.now() + LOCKOUT_MS;
    entry.count = 0;
  }
  attemptTracker.set(clientKey, entry);
}

export function clearPinFailures(clientKey) {
  attemptTracker.delete(clientKey);
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}
