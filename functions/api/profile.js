import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'POST');
  if (preflight) return preflight;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, env, 'POST');

  try {
    const supabase = getDb(env);

    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, 'POST');

    // Return existing profile if already created, otherwise create it
    const { data: existing } = await supabase
      .from('profiles').select('*').eq('user_id', user.id).limit(1);
    if (existing?.length) return json(existing[0], 200, env, 'POST');

    const { data, error } = await supabase
      .from('profiles').insert({ user_id: user.id, email: user.email }).select().single();
    if (error) throw error;

    return json(data, 201, env, 'POST');

  } catch (err) {
    console.error('Profile error:', err);
    return json({ error: err.message }, 500, env, 'POST');
  }
}
