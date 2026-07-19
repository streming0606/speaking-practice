import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import AuthScreen from './components/AuthScreen';
import RolePicker, { type Persona } from './components/RolePicker';
import { getSupabase } from './lib/supabase';

// ── Types ─────────────────────────────────────────────────────────────────────

interface PracticeSession {
  id: string;
  persona_label: string;
  persona: string;
  created_at: string;
  updated_at: string;
}

interface Message {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Split AI response into in-character reply and corrections section. */
function cleanParts(content: string) {
  const [reply, ...rest] = content.split('---CORRECTIONS---');
  return { reply: reply.trim(), corrections: rest.join('---CORRECTIONS---').trim() };
}

/** Detect whether the current browser supports the Web Speech API for STT. */
function hasSpeechRecognition(): boolean {
  return typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
}

// ── Main App Component ────────────────────────────────────────────────────────

function SpeakingApp() {
  const { user, session, loading: authLoading, error: authError } = useAuth();

  // Session / message state
  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [active, setActive] = useState<PracticeSession | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // UI state
  const [picker, setPicker] = useState(false);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [voice, setVoice] = useState(true);
  const [listening, setListening] = useState(false);
  const [dismissed, setDismissed] = useState<number[]>([]);

  // Feature detection (computed once, never changes)
  const speechSupported = hasSpeechRecognition();

  // Refs
  const bottomRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const bootstrappedTokenRef = useRef('');
  const loadedSessionRef = useRef('');
  const sendingRef = useRef(false);

  const token = session?.access_token ?? '';

  // ── Shared API helper ──────────────────────────────────────────────────────

  const api = useCallback(async (url: string, options: RequestInit = {}) => {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    const raw = await response.text();
    let data: any = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }

    if (!response.ok) {
      const fallback =
        response.status === 504
          ? 'The AI response timed out. Please send again.'
          : response.status === 429
            ? 'Gemini usage limit reached. Please wait before sending again.'
            : response.status >= 500
              ? 'The chat service is temporarily unavailable. Please retry.'
              : `Request failed (${response.status}).`;
      throw new Error(data.error || fallback);
    }
    return data;
  }, [token]);

  // ── Load sessions ──────────────────────────────────────────────────────────

  const loadSessions = useCallback(async () => {
    if (!token) return;
    setLoadingSessions(true);
    setError('');
    try {
      const data = await api('/api/sessions');
      setSessions(data);
      if (!active && data.length) setActive(data[0]);
      if (!data.length) setPicker(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load sessions.');
    } finally {
      setLoadingSessions(false);
    }
  }, [api, token, active]);

  // ── Bootstrap on login ─────────────────────────────────────────────────────

  useEffect(() => {
    if (!token || bootstrappedTokenRef.current === token) return;
    bootstrappedTokenRef.current = token;
    api('/api/profile', { method: 'POST' }).catch(() => {});
    loadSessions();
  }, [token, api, loadSessions]);

  // ── Load messages for active session (paginated) ───────────────────────────

  useEffect(() => {
    if (!active) {
      setMessages([]);
      setHasMore(false);
      loadedSessionRef.current = '';
      return;
    }
    if (loadedSessionRef.current === active.id) return;
    loadedSessionRef.current = active.id;

    setLoadingMessages(true);
    setError('');

    api(`/api/messages?sessionId=${active.id}`)
      .then((result) => {
        setMessages(result.messages ?? result); // support both paginated and legacy responses
        setHasMore(result.hasMore ?? false);
      })
      .catch((e) => {
        loadedSessionRef.current = '';
        setError(e.message);
      })
      .finally(() => setLoadingMessages(false));
  }, [active, api]);

  // ── Load earlier messages (pagination) ────────────────────────────────────

  async function loadEarlier() {
    if (!active || !hasMore || loadingMore) return;
    const oldest = messages[0];
    if (!oldest) return;

    setLoadingMore(true);
    try {
      const result = await api(
        `/api/messages?sessionId=${active.id}&before=${encodeURIComponent(oldest.created_at)}`
      );
      const older: Message[] = result.messages ?? result;
      setMessages((prev) => [...older, ...prev]);
      setHasMore(result.hasMore ?? false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load earlier messages.');
    } finally {
      setLoadingMore(false);
    }
  }

  // ── Auto-scroll ────────────────────────────────────────────────────────────

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // ── Cleanup on unmount ─────────────────────────────────────────────────────

  useEffect(() => () => {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort?.();
  }, []);

  // ── Session management ─────────────────────────────────────────────────────

  async function createSession(persona: Persona, customText?: string) {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort?.();
    setListening(false);

    const payload = {
      personaLabel: customText ? 'Custom Role' : persona.label,
      persona: customText || persona.persona_text,
    };
    const created = await api('/api/sessions', { method: 'POST', body: JSON.stringify(payload) });
    loadedSessionRef.current = created.id;
    setMessages([]);
    setHasMore(false);
    setDismissed([]);
    setActive(created);
    setSessions((previous) => [created, ...previous].slice(0, 15));
    setPicker(false);
  }

  async function deleteSession(id: string) {
    if (!confirm('Delete this conversation permanently?')) return;
    try {
      await api('/api/sessions', { method: 'DELETE', body: JSON.stringify({ id }) });
      const remaining = sessions.filter((s) => s.id !== id);
      setSessions(remaining);
      if (active?.id === id) {
        setActive(remaining[0] || null);
        if (!remaining.length) setPicker(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete session.');
    }
  }

  // ── TTS ────────────────────────────────────────────────────────────────────

  function speak(text: string) {
    if (!voice || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 0.92;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  }

  // ── Send message ───────────────────────────────────────────────────────────

  async function sendText(text: string) {
    const value = text.trim();
    if (!value || !active || sendingRef.current) return;

    sendingRef.current = true;
    setInput('');
    setSending(true);
    setError('');

    // Optimistic UI — show user's message immediately
    const optimistic: Message = {
      id: Date.now(),
      role: 'user',
      content: value,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const result = await api('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ sessionId: active.id, message: value }),
      });
      // Replace optimistic message with the DB-persisted versions
      setMessages((previous) => [
        ...previous.filter((m) => m.id !== optimistic.id),
        result.userMessage,
        result.message,
      ]);
      speak(result.reply);
    } catch (e) {
      // Roll back optimistic message on error
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setInput(value);
      setError(e instanceof Error ? e.message : 'Message failed.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  // ── Speech-to-Text (STT) ───────────────────────────────────────────────────

  function startMic() {
    window.speechSynthesis?.cancel();
    if (listening) {
      recognitionRef.current?.stop?.();
      return;
    }

    // This should never be reached because the button is disabled, but guard anyway
    if (!speechSupported) {
      setError('VOICE INPUT IS NOT SUPPORTED IN THIS BROWSER. PLEASE USE GOOGLE CHROME.');
      return;
    }

    const Recognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const recognition = new Recognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.continuous = false;

    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = (event: any) => {
      setListening(false);
      setError(`MICROPHONE: ${event.error}`);
    };
    recognition.onresult = (event: any) => {
      const text = event.results[0][0].transcript;
      setInput(text);
      sendText(text);
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  // ── Navigation helpers ─────────────────────────────────────────────────────

  async function signOut() {
    window.speechSynthesis?.cancel();
    const supabase = await getSupabase();
    await supabase.auth.signOut();
  }

  function openRolePicker() {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort?.();
    setListening(false);
    setPicker(true);
  }

  // ── Render guards ──────────────────────────────────────────────────────────

  if (authLoading) {
    return (
      <div className="full-loader">
        <span className="spinner" /> — LOADING SPEAKING PARTNER
      </div>
    );
  }

  if (!user || !session) {
    return <AuthScreen configError={authError} />;
  }

  // ── Main UI ────────────────────────────────────────────────────────────────

  return (
    <div className="app-shell">

      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="brand">
          <div className="eyebrow">— SPEAKING PARTNER</div>
          <div className="brand-mark">SP<span className="live-dot" /></div>
        </div>

        <div className="account">
          <span>— SIGNED IN</span>
          <strong>{user.email}</strong>
          <button onClick={signOut}>SIGN OUT →</button>
        </div>

        <section className="active-role">
          <span>— ACTIVE ROLE</span>
          <strong>{active?.persona_label || 'NONE SELECTED'}</strong>
          <button className="ghost" onClick={openRolePicker}>CHANGE ROLE</button>
        </section>

        <div className="history-head">
          <span>— CONVERSATIONS</span>
          <b>{sessions.length.toString().padStart(2, '0')}</b>
        </div>

        <nav className="sessions">
          {loadingSessions
            ? <div className="mini-loader">LOADING...</div>
            : sessions.map((item) => (
              <div
                key={item.id}
                className={`session-row ${active?.id === item.id ? 'selected' : ''}`}
              >
                <button className="session-main" onClick={() => setActive(item)}>
                  <strong>{item.persona_label}</strong>
                  <span>
                    {new Date(item.created_at).toLocaleDateString(undefined, {
                      month: 'short', day: '2-digit', year: 'numeric',
                    })}
                  </span>
                </button>
                <button
                  className="delete"
                  aria-label="Delete session"
                  onClick={() => deleteSession(item.id)}
                >×</button>
              </div>
            ))
          }
        </nav>
      </aside>

      {/* ── Chat main ── */}
      <main className="chat-main">
        <header className="topbar">
          <div>
            <span>— CURRENT CONVERSATION</span>
            <h2>{active?.persona_label || 'Choose a role'}</h2>
          </div>
          <button
            className={`voice-toggle ${voice ? 'on' : ''}`}
            onClick={() => { window.speechSynthesis?.cancel(); setVoice((v) => !v); }}
          >
            <span className="live-dot" /> VOICE {voice ? 'ON' : 'OFF'}
          </button>
        </header>

        <section className="message-list">

          {/* Empty states */}
          {!active && (
            <div className="empty">
              <span>— NO ACTIVE ROLE</span>
              <h2>Choose someone<br />worth talking to.</h2>
              <button className="primary" onClick={openRolePicker}>CHOOSE ROLE</button>
            </div>
          )}

          {loadingMessages && (
            <div className="loader-block"><span className="spinner" /> LOADING MEMORY</div>
          )}

          {!loadingMessages && active && !messages.length && (
            <div className="empty">
              <span>— SESSION READY</span>
              <h2>Start with something<br />real.</h2>
              <p>Your partner will remember the details and challenge your English.</p>
            </div>
          )}

          {/* Load earlier button (pagination) */}
          {hasMore && !loadingMessages && (
            <button
              className="load-earlier"
              onClick={loadEarlier}
              disabled={loadingMore}
            >
              {loadingMore ? '— LOADING...' : '— LOAD EARLIER MESSAGES'}
            </button>
          )}

          {/* Message list */}
          {messages.map((message) => {
            const parts = cleanParts(message.content);
            return (
              <div key={message.id} className="message-wrap">
                <article className={`message-card ${message.role}`}>
                  <div className="message-label">
                    — {message.role === 'user' ? 'YOU' : active?.persona_label?.toUpperCase()}
                  </div>
                  <p>{parts.reply}</p>
                  <time>
                    {new Date(message.created_at).toLocaleTimeString([], {
                      hour: '2-digit', minute: '2-digit',
                    })}
                  </time>
                </article>

                {/* Inline correction card */}
                {message.role === 'assistant' && parts.corrections && !dismissed.includes(message.id) && (
                  <article className="correction-card">
                    <div>
                      <span>— CORRECTIONS</span>
                      <button onClick={() => setDismissed((d) => [...d, message.id])}>
                        DISMISS ×
                      </button>
                    </div>
                    <p>{parts.corrections}</p>
                  </article>
                )}
              </div>
            );
          })}

          {sending && (
            <div className="thinking"><span className="spinner" /> — THINKING IN CHARACTER</div>
          )}

          <div ref={bottomRef} />
        </section>

        {/* Error banner */}
        {error && (
          <div className="app-error">
            — {error.toUpperCase()}{' '}
            <button onClick={() => setError('')}>×</button>
          </div>
        )}

        {/* Composer */}
        <form
          className="composer"
          onSubmit={(e: FormEvent) => { e.preventDefault(); sendText(input); }}
        >
          <textarea
            aria-label="Message"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendText(input);
              }
            }}
            placeholder={active ? 'Say what you actually mean...' : 'Choose a role to begin'}
            disabled={!active || sending}
          />

          {/* Mic button — disabled with tooltip when browser doesn't support STT */}
          <button
            type="button"
            className={`mic ${listening ? 'recording' : ''}`}
            onClick={startMic}
            disabled={!active || sending || !speechSupported}
            title={speechSupported ? (listening ? 'Stop recording' : 'Start voice input') : 'Voice input requires Google Chrome'}
          >
            {listening ? '● STOP' : 'MIC'}
          </button>

          <button
            className="primary send"
            disabled={!active || sending || !input.trim()}
          >
            {sending ? '...' : 'SEND →'}
          </button>
        </form>
      </main>

      {/* Role picker overlay */}
      {picker && (
        <RolePicker
          token={token}
          onChoose={createSession}
          onClose={() => setPicker(false)}
          canClose={!!active}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SpeakingApp />
    </AuthProvider>
  );
}
