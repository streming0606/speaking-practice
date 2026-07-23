import { createClient } from '@supabase/supabase-js';

/**
 * Create a Supabase admin client using environment variables from Cloudflare context.
 * In Cloudflare Pages Functions, secrets come from context.env — NOT process.env.
 *
 * @param {object} env - context.env passed from the Cloudflare Pages Function handler
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export function getDb(env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Supabase environment variables are not configured. Add them in the Cloudflare Dashboard.');
  }

  return createClient(url, key, {
    auth: {
      // Disable auto-refresh — not needed for short-lived edge functions
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
