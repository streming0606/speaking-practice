import supabase from './db-client.js';
import { cors } from './_cors.js';

export default async function handler(req, res) {
  if (cors(req, res, 'GET, POST, DELETE')) return;

  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const token = req.headers.authorization?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

    // ── GET — list sessions ───────────────────────────────────────────────
    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('sessions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(15);
      if (error) throw error;
      return res.status(200).json(data);
    }

    // ── POST — create session ─────────────────────────────────────────────
    if (req.method === 'POST') {
      const { persona, personaLabel } = req.body || {};
      if (!persona?.trim() || !personaLabel?.trim())
        return res.status(400).json({ error: 'Persona and label are required' });

      const { data, error } = await supabase
        .from('sessions')
        .insert({ user_id: user.id, persona: persona.trim(), persona_label: personaLabel.trim() })
        .select()
        .single();
      if (error) throw error;
      return res.status(201).json(data);
    }

    // ── DELETE — remove session + its messages ────────────────────────────
    if (req.method === 'DELETE') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'Session id is required' });

      // Ownership check
      const { data: owned, error: findError } = await supabase
        .from('sessions')
        .select('id')
        .eq('id', id)
        .eq('user_id', user.id)
        .single();
      if (findError || !owned) return res.status(404).json({ error: 'Session not found' });

      // Delete messages first (manual cascade)
      const { error: messageError } = await supabase
        .from('messages')
        .delete()
        .eq('session_id', id)
        .eq('user_id', user.id);
      if (messageError) throw messageError;

      // Delete session
      const { error } = await supabase
        .from('sessions')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id);
      if (error) throw error;

      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });

  } catch (err) {
    console.error('Sessions API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
