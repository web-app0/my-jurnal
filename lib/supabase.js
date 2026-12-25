/**
 * Lightweight Supabase PostgREST client using native fetch.
 * Keeps deployment zero-dependency and fast on Vercel Serverless.
 */

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Konfigurasi SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diisi di Environment Variables.');
  }
  return {
    baseUrl: url.replace(/\/+$/, ''),
    serviceKey
  };
}

/**
 * Executes a REST request against Supabase PostgREST.
 * @param {string} path - Relative path under /rest/v1/, including query string.
 * @param {object} [options] - Fetch options (method, body, headers, prefer).
 */
export async function supabaseRequest(path, options = {}) {
  const { baseUrl, serviceKey } = getSupabaseConfig();
  const headers = {
    apikey: serviceKey,
    Authorization: 'Bearer ' + serviceKey,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  if (options.prefer) {
    headers.Prefer = options.prefer;
  }

  const response = await fetch(baseUrl + '/rest/v1/' + path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const err = new Error(
      (data && (data.message || data.error || data.hint)) ||
      'Supabase error HTTP ' + response.status
    );
    err.status = response.status;
    err.code = data && data.code ? data.code : null;
    err.details = data && data.details ? data.details : null;
    throw err;
  }

  const contentRange = response.headers.get('content-range');
  let totalCount = null;
  if (contentRange && contentRange.includes('/')) {
    const countPart = contentRange.split('/')[1];
    const parsed = Number(countPart);
    if (Number.isFinite(parsed)) {
      totalCount = parsed;
    }
  }

  return { data, totalCount };
}
