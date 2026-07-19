import supabase from './db-client.js';
import { cors } from './_cors.js';

export default async function handler(req, res) {
  if (cors(req, res, 'GET')) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const token = req.headers.authorization?.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

    // ── Fetch personas ordered by display_order ───────────────────────────
    const { data, error } = await supabase
      .from('personas')
      .select('*')
      .order('display_order', { ascending: true });
    if (error) throw error;

    return res.status(200).json(data);

  } catch (err) {
    console.error('Personas API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
