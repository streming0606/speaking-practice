import supabase from './db-client.js';
import { cors } from './_cors.js';

/**
 * GET /api/ai-health
 * Checks that the GEMINI_API_KEY is set and valid by listing available models.
 * Requires a valid user session.
 */
export default async function handler(req, res) {
  if (cors(req, res, 'GET')) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  // ── Auth ────────────────────────────────────────────────────────────────
  const token = req.headers.authorization?.replace('Bearer ', '');
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

  // ── Check API key ────────────────────────────────────────────────────────
  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^['\"]|['\"]$/g, '');
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      code: 'KEY_MISSING',
      error: 'GEMINI_API_KEY is not available to the deployment.',
    });
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    );
    const payload = await response.json();

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        code: payload?.error?.status || `GOOGLE_${response.status}`,
        error: payload?.error?.message || 'Google rejected the API key.',
      });
    }

    const models = (payload.models || [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', ''));

    return res.status(200).json({
      ok: true,
      configured: true,
      defaultModelAvailable: models.includes('gemini-2.0-flash'),
      models: models.slice(0, 20),
    });

  } catch (error) {
    return res.status(502).json({ ok: false, code: 'GOOGLE_UNREACHABLE', error: error.message });
  }
}
