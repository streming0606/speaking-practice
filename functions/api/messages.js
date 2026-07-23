import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

const PAGE_SIZE = 30;

export async function onRequest({ request, env }) {
  const preflight = handleCors(request, env, 'GET');
  if (preflight) return preflight;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, env, 'GET');

  try {
    const supabase = getDb(env);

    // ── Auth ──────────────────────────────────────────────────────────────
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, 'GET');

    // ── Parse query params ────────────────────────────────────────────────
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('sessionId');
    const before = url.searchParams.get('before');
    if (!sessionId) return json({ error: 'Session id is required' }, 400, env, 'GET');

    // Ownership check
    const { data: owned } = await supabase
      .from('sessions').select('id').eq('id', sessionId).eq('user_id', user.id).limit(1);
    if (!owned?.length) return json({ error: 'Session not found' }, 404, env, 'GET');

    // ── Paginated query (newest first, then reverse for display) ──────────
    let query = supabase.from('messages').select('*')
      .eq('session_id', sessionId).eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(PAGE_SIZE);

    if (before) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) throw error;

    return json({ messages: (data || []).reverse(), hasMore: data.length === PAGE_SIZE }, 200, env, 'GET');

  } catch (err) {
    console.error('Messages error:', err);
    return json({ error: err.message }, 500, env, 'GET');
  }
}
