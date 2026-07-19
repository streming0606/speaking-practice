import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

export async function getSupabase() {
  if (client) return client;
  let url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  let key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) {
    const response = await fetch('/api/config');
    if (!response.ok) throw new Error('Could not load authentication configuration.');
    const config = await response.json();
    url = config.supabaseUrl;
    key = config.supabaseAnonKey;
  }
  if (!url || !key) throw new Error('Supabase configuration is missing.');
  client = createClient(url, key);
  return client;
}
