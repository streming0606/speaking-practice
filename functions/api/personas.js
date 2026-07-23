import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'GET');
  if (preflight) return preflight;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, env, 'GET');

  try {
    const supabase = getDb(env);

    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, 'GET');

    const { data, error } = await supabase
      .from('personas').select('*').order('display_order', { ascending: true });
    if (error) throw error;

    return json(data, 200, env, 'GET');

  } catch (err) {
    console.error('Personas error:', err);
    return json({ error: err.message }, 500, env, 'GET');
  }
}
