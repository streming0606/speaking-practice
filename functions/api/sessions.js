import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

export async function onRequest({ request, env }) {
  const methods = 'GET, POST, DELETE';
  const preflight = handleCors(request, env, methods);
  if (preflight) return preflight;

  try {
    const supabase = getDb(env);

    // ── Auth ──────────────────────────────────────────────────────────────
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, methods);

    // ── GET — list sessions ───────────────────────────────────────────────
    if (request.method === 'GET') {
      const { data, error } = await supabase
        .from('sessions').select('*').eq('user_id', user.id)
        .order('created_at', { ascending: false }).limit(15);
      if (error) throw error;
      return json(data, 200, env, methods);
    }

    // ── POST — create session ─────────────────────────────────────────────
    if (request.method === 'POST') {
      const { persona, personaLabel } = await request.json();
      if (!persona?.trim() || !personaLabel?.trim())
        return json({ error: 'Persona and label are required' }, 400, env, methods);

      const { data, error } = await supabase
        .from('sessions')
        .insert({ user_id: user.id, persona: persona.trim(), persona_label: personaLabel.trim() })
        .select().single();
      if (error) throw error;
      return json(data, 201, env, methods);
    }

    // ── DELETE — remove session + its messages ────────────────────────────
    if (request.method === 'DELETE') {
      const { id } = await request.json();
      if (!id) return json({ error: 'Session id is required' }, 400, env, methods);

      const { data: owned, error: findError } = await supabase
        .from('sessions').select('id').eq('id', id).eq('user_id', user.id).single();
      if (findError || !owned) return json({ error: 'Session not found' }, 404, env, methods);

      const { error: msgErr } = await supabase.from('messages').delete()
        .eq('session_id', id).eq('user_id', user.id);
      if (msgErr) throw msgErr;

      const { error } = await supabase.from('sessions').delete()
        .eq('id', id).eq('user_id', user.id);
      if (error) throw error;
      return json({ ok: true }, 200, env, methods);
    }

    return json({ error: 'Method not allowed' }, 405, env, methods);

  } catch (err) {
    console.error('Sessions error:', err);
    return json({ error: err.message }, 500, env, methods);
  }
}
