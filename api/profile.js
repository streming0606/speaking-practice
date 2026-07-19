import supabase from './db-client.js';
import { cors } from './_cors.js';

export default async function handler(req, res) {
  if (cors(req, res, 'POST')) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const token = req.headers.authorization?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

    // ── Upsert profile ────────────────────────────────────────────────────
    // Return existing profile if it already exists; create it otherwise.
    const { data: existing } = await supabase
      .from('profiles')
      .select('*')
      .eq('user_id', user.id)
      .limit(1);

    if (existing?.length) return res.status(200).json(existing[0]);

    const { data, error } = await supabase
      .from('profiles')
      .insert({ user_id: user.id, email: user.email })
      .select()
      .single();
    if (error) throw error;

    return res.status(201).json(data);

  } catch (err) {
    console.error('Profile API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
