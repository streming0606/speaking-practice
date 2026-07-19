import { cors } from './_cors.js';

/**
 * GET /api/health
 * Simple liveness probe — returns 200 OK with service name.
 */
export default async function handler(req, res) {
  if (cors(req, res, 'GET')) return;
  return res.status(200).json({ ok: true, service: 'speaking-partner' });
}
