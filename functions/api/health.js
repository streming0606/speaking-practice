import { handleCors, json } from './_cors.js';

/** GET /api/health — simple liveness probe */
export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'GET');
  if (preflight) return preflight;
  return json({ ok: true, service: 'speaking-partner' }, 200, env, 'GET');
}
