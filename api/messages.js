import supabase from './db-client.js';
import { cors } from './_cors.js';

/** Default number of messages to return per page. */
const PAGE_SIZE = 30;

export default async function handler(req, res) {
  if (cors(req, res, 'GET')) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const token = req.headers.authorization?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

    // ── Validate sessionId ────────────────────────────────────────────────
    const { sessionId, before } = req.query;
    if (!sessionId) return res.status(400).json({ error: 'Session id is required' });

    // Ownership check
    const { data: owned } = await supabase
      .from('sessions')
      .select('id')
      .eq('id', sessionId)
      .eq('user_id', user.id)
      .limit(1);
    if (!owned?.length) return res.status(404).json({ error: 'Session not found' });

    // ── Paginated query ───────────────────────────────────────────────────
    // Fetch messages in descending order (newest first), optionally filtered
    // to messages before a given ISO timestamp, then reverse for chronological display.
    let query = supabase
      .from('messages')
      .select('*')
      .eq('session_id', sessionId)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(PAGE_SIZE);

    if (before) {
      query = query.lt('created_at', before);
    }

    const { data, error } = await query;
    if (error) throw error;

    // Reverse so the UI receives messages in chronological order
    const messages = (data || []).reverse();

    return res.status(200).json({
      messages,
      hasMore: data.length === PAGE_SIZE,
    });

  } catch (err) {
    console.error('Messages API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
