/**
 * Shared CORS helper for Cloudflare Pages Functions.
 *
 * In production, set ALLOWED_ORIGIN to your Cloudflare Pages URL
 * e.g.  https://speaking-partner.pages.dev
 * In development / when unset it defaults to * so local dev works.
 *
 * @param {object} env  - context.env from the Cloudflare Pages Function
 * @returns {Headers}   - pre-built CORS headers object
 */
export function corsHeaders(env, methods = 'GET, OPTIONS') {
  const origin = env?.ALLOWED_ORIGIN || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': `${methods}, OPTIONS`,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

/**
 * Returns a 204 preflight response if the request is OPTIONS,
 * otherwise returns null (caller should continue handling).
 */
export function handleCors(request, env, methods = 'GET, OPTIONS') {
  const headers = corsHeaders(env, methods);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  return null; // not a preflight — continue
}

/**
 * Convenience: wrap a JSON payload in a Response with CORS + Content-Type headers.
 */
export function json(data, status = 200, env = null, methods = 'GET, OPTIONS') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(env, methods),
    },
  });
}
