import { cors } from './_cors.js';

/**
 * GET /api/config
 *
 * Returns public Supabase configuration to the browser.
 * This is used as a fallback when VITE_ env vars aren't baked into
 * the frontend build (common on Vercel when using server-side env vars).
 *
 * Note: Only the anon key (public) is returned — never the service role key.
 */
export default async function handler(req, res) {
  if (cors(req, res, 'GET')) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  return res.status(200).json({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY,
  });
}
