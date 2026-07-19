/**
 * Shared CORS helper for all Vercel API functions.
 *
 * In production, set the ALLOWED_ORIGIN environment variable to your
 * Vercel deployment URL (e.g. https://your-app.vercel.app) to restrict
 * cross-origin access.
 *
 * In development / when unset, it defaults to '*' so local dev works
 * without any extra configuration.
 */

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

/**
 * Apply CORS headers and handle OPTIONS preflight requests.
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} methods - Comma-separated allowed HTTP methods
 * @returns {boolean} true if the request was a preflight (caller should return early)
 */
export function cors(req, res, methods = 'GET, OPTIONS') {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', `${methods}, OPTIONS`);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true; // signals "preflight handled — return early"
  }
  return false;
}
