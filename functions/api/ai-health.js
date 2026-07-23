import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

/** GET /api/ai-health — checks Gemini API key is valid */
export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'GET');
  if (preflight) return preflight;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, env, 'GET');

  // Auth required
  const supabase = getDb(env);
  const token = request.headers.get('authorization')?.replace('Bearer ', '');
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, 'GET');

  const apiKey = (env.GEMINI_API_KEY || '').trim().replace(/^['\"]|['\"]$/g, '');
  if (!apiKey) {
    return json({ ok: false, code: 'KEY_MISSING', error: 'GEMINI_API_KEY is not configured.' }, 503, env, 'GET');
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    const payload = await response.json();

    if (!response.ok) {
      return json({
        ok: false,
        code: payload?.error?.status || `GOOGLE_${response.status}`,
        error: payload?.error?.message || 'Google rejected the API key.',
      }, 502, env, 'GET');
    }

    const models = (payload.models || [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', ''));

    return json({
      ok: true,
      configured: true,
      defaultModelAvailable: models.includes('gemini-2.0-flash'),
      models: models.slice(0, 20),
    }, 200, env, 'GET');

  } catch (error) {
    return json({ ok: false, code: 'GOOGLE_UNREACHABLE', error: error.message }, 502, env, 'GET');
  }
}
