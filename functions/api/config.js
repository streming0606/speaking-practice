import { handleCors, json } from './_cors.js';

/**
 * GET /api/config
 * Returns public Supabase config to the browser. Used as a fallback when
 * VITE_ vars aren't baked into the frontend build.
 * Note: Only the anon (public) key is returned — never the service role key.
 */
export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'GET');
  if (preflight) return preflight;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, env, 'GET');

  return json({
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL,
    supabaseAnonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY,
  }, 200, env, 'GET');
}
