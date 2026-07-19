import { useState, type FormEvent } from 'react';
import { getSupabase } from '../lib/supabase';

export default function AuthScreen({ configError = '' }: { configError?: string }) {
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(configError);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setNotice('');
    if (!email.trim()) return setError('EMAIL IS REQUIRED.');
    if (password.length < 6) return setError('PASSWORD MUST BE AT LEAST 6 CHARACTERS.');
    if (signup && password !== confirm) return setError('PASSWORDS DO NOT MATCH.');
    setLoading(true);
    try {
      const supabase = await getSupabase();
      const result = signup
        ? await supabase.auth.signUp({ email: email.trim(), password })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (signup) setNotice('CHECK YOUR EMAIL TO CONFIRM YOUR ACCOUNT.');
    } catch (err) { setError(err instanceof Error ? err.message.toUpperCase() : 'AUTHENTICATION FAILED.'); }
    finally { setLoading(false); }
  }

  return <main className="auth-shell">
    <section className="auth-card">
      <div className="eyebrow">— SPEAKING PARTNER</div>
      <h1>Speak better.<br/>Be remembered.</h1>
      <p className="intro">Practice difficult conversations with an AI that knows your history and catches every mistake.</p>
      <div className="auth-tabs">
        <button className={!signup ? 'active' : ''} onClick={() => { setSignup(false); setError(''); }}>LOGIN</button>
        <button className={signup ? 'active' : ''} onClick={() => { setSignup(true); setError(''); }}>SIGN UP</button>
      </div>
      <form onSubmit={submit}>
        <label>— EMAIL<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label>
        <label>— PASSWORD<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        {signup && <label>— CONFIRM PASSWORD<input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" /></label>}
        {error && <p className="form-error">— {error}</p>}
        {notice && <p className="form-notice">— {notice}</p>}
        <button className="primary full" disabled={loading}>{loading ? 'PLEASE WAIT...' : signup ? 'CREATE ACCOUNT' : 'ENTER'}</button>
      </form>
      <div className="status"><span className="live-dot"/> — MEMORY-LED ENGLISH PRACTICE</div>
    </section>
  </main>;
}
