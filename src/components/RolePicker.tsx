import { useEffect, useState } from 'react';

export type Persona = { id: number; label: string; description: string; persona_text: string; custom: boolean };

type Props = { token: string; onChoose: (persona: Persona, customText?: string) => Promise<void>; onClose?: () => void; canClose: boolean };
export default function RolePicker({ token, onChoose, onClose, canClose }: Props) {
  const [roles, setRoles] = useState<Persona[]>([]);
  const [selected, setSelected] = useState<Persona | null>(null);
  const [custom, setCustom] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { fetch('/api/personas', { headers: { Authorization: `Bearer ${token}` } }).then(async r => { if (!r.ok) throw new Error((await r.json()).error); return r.json(); }).then(setRoles).catch(e => setError(e.message)).finally(() => setLoading(false)); }, [token]);
  async function choose(role: Persona) {
    if (role.custom) { setSelected(role); return; }
    setCreating(true); setError(''); try { await onChoose(role); } catch (e) { setError(e instanceof Error ? e.message : 'Could not create session'); setCreating(false); }
  }
  async function submitCustom() {
    if (custom.trim().length < 20) return setError('DESCRIBE THE ROLE IN AT LEAST 20 CHARACTERS.');
    if (!selected) return;
    setCreating(true); setError(''); try { await onChoose(selected, custom.trim()); } catch (e) { setError(e instanceof Error ? e.message : 'Could not create session'); setCreating(false); }
  }
  return <div className="role-overlay" role="dialog" aria-modal="true">
    <div className="role-head"><div><div className="eyebrow">— CHOOSE YOUR CONVERSATION</div><h2>Who should challenge you?</h2></div>{canClose && <button className="icon-button" onClick={onClose}>CLOSE ×</button>}</div>
    {loading ? <div className="loader-block"><span className="spinner"/> LOADING ROLES</div> : <div className="role-grid">{roles.map(role => <button key={role.id} className="role-card" onClick={() => choose(role)} disabled={creating}><strong>{role.label}</strong><span>— {role.description}</span><b>SELECT →</b></button>)}</div>}
    {error && <p className="form-error">— {error.toUpperCase()}</p>}
    {selected?.custom && <div className="custom-panel"><label>— DEFINE THE ROLE<textarea autoFocus value={custom} onChange={e => setCustom(e.target.value)} placeholder="Describe who they are, how they speak, and how hard they should push you." /></label><div><button className="ghost" onClick={() => setSelected(null)}>BACK</button><button className="primary" onClick={submitCustom} disabled={creating}>{creating ? 'CREATING...' : 'START SESSION'}</button></div></div>}
  </div>;
}
