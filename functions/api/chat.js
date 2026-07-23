import { handleCors, json } from './_cors.js';
import { getDb } from './_db.js';

const DIVIDER = '---CORRECTIONS---';
const NO_CORRECTION = /^no correction needed/i;

/** Strip the corrections block so only the in-character reply goes into Gemini history. */
const cleanAssistant = (text = '') => text.split(DIVIDER)[0].trim();

function cleanSecret(value = '') {
  return (value || '').trim().replace(/^['\"]|['\"]$/g, '');
}

/** Map Gemini error codes to human-readable messages. */
function safeGeminiError(status, payload) {
  const message = payload?.error?.message || '';
  if (status === 400 && /api key|key not valid/i.test(message))
    return 'The Gemini API key is invalid. Check GEMINI_API_KEY in the Cloudflare Dashboard.';
  if (status === 403)
    return 'The Gemini API is not enabled for this Google project, or the API key is restricted.';
  if (status === 404)
    return message ? `Gemini model error: ${message.slice(0, 240)}` : 'The configured Gemini model is not available.';
  if (status === 429)
    return 'The Gemini quota is exhausted. Wait for reset or enable billing on your Google account.';
  if (status >= 500)
    return 'Gemini is temporarily unavailable. Please try again shortly.';
  return message ? `Gemini rejected the request: ${message.slice(0, 180)}` : 'Gemini could not process this message.';
}

/**
 * Build Gemini contents array from persisted message history.
 * Merges consecutive same-role messages (Gemini requires alternating turns).
 */
function buildGeminiHistory(history, newMessage) {
  const turns = [];
  for (const item of history || []) {
    const role = item.role === 'assistant' ? 'model' : 'user';
    const text = role === 'model' ? cleanAssistant(item.content) : item.content?.trim();
    if (!text) continue;
    const previous = turns[turns.length - 1];
    if (previous?.role === role) {
      previous.parts[0].text += `\n\n${text}`;
    } else {
      turns.push({ role, parts: [{ text }] });
    }
  }
  const previous = turns[turns.length - 1];
  if (previous?.role === 'user') {
    previous.parts[0].text += `\n\n${newMessage}`;
  } else {
    turns.push({ role: 'user', parts: [{ text: newMessage }] });
  }
  return turns;
}

export async function onRequest({ request, env }) {
  // ── CORS preflight ────────────────────────────────────────────────────────
  const preflight = handleCors(request, env, 'POST');
  if (preflight) return preflight;

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, env, 'POST');

  try {
    const supabase = getDb(env);

    // ── Auth ────────────────────────────────────────────────────────────────
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return json({ error: 'Unauthorized' }, 401, env, 'POST');

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401, env, 'POST');

    // ── Validate input ───────────────────────────────────────────────────────
    const body = await request.json();
    const { sessionId, message } = body || {};
    const userMessage = typeof message === 'string' ? message.trim() : '';
    if (!sessionId || !userMessage) return json({ error: 'Session and message are required' }, 400, env, 'POST');
    if (userMessage.length > 6000) return json({ error: 'Message is too long' }, 400, env, 'POST');

    // ── Gemini API key ───────────────────────────────────────────────────────
    const apiKey = cleanSecret(env.GEMINI_API_KEY);
    if (!apiKey) return json({ error: 'AI is not configured. Add GEMINI_API_KEY in the Cloudflare Dashboard.' }, 503, env, 'POST');

    // ── Fetch session (ownership check) ─────────────────────────────────────
    const { data: practice, error: sessionError } = await supabase
      .from('sessions').select('*').eq('id', sessionId).eq('user_id', user.id).single();
    if (sessionError || !practice) return json({ error: 'Session not found' }, 404, env, 'POST');

    // ── Fetch history + correction memory in parallel ────────────────────────
    const [{ data: history, error: historyError }, { data: recentCorrections, error: correctionError }] =
      await Promise.all([
        supabase.from('messages').select('role,content,created_at')
          .eq('session_id', sessionId).eq('user_id', user.id).order('created_at', { ascending: true }),
        supabase.from('corrections_log').select('correction,created_at')
          .eq('user_id', user.id).order('created_at', { ascending: false }).limit(10),
      ]);
    if (historyError) throw historyError;
    if (correctionError) throw correctionError;

    const correctionMemory = recentCorrections?.length
      ? recentCorrections.map((item, i) => `${i + 1}. ${item.correction}`).join('\n')
      : "No earlier corrections yet. Establish the learner's baseline from this message.";

    // ── System prompt ────────────────────────────────────────────────────────
    const systemPrompt = `You are a memory-led English speaking partner who genuinely knows the learner.\n\nCURRENT ROLE: ${practice.persona_label}\nROLE INSTRUCTIONS: ${practice.persona}\n\nBEHAVIOR RULES:\n- Stay fully in character. Never describe yourself as an AI or break the role.\n- Be challenging, realistic, specific, and human. Push back on vague claims.\n- Use facts and preferences from the conversation naturally.\n- Always end the in-character response with one relevant follow-up question.\n- Do not mention grammar inside the role-play response.\n\nTHE LEARNER'S 10 MOST RECENT CORRECTION RECORDS:\n${correctionMemory}\nIf a mistake repeats, explicitly name it as a recurring pattern in the corrections.\n\nOUTPUT CONTRACT:\nReturn exactly two sections separated by the exact plain-text divider ${DIVIDER}.\nFirst provide only the in-character response.\nAfter the divider, provide brutally honest but useful English corrections.\nFor every issue, quote the problematic wording, give a natural correction, and briefly explain why.\nIf there is genuinely nothing to correct, write exactly: No correction needed — your English was natural and accurate.\nNever omit or alter the divider.`;

    const contents = buildGeminiHistory(history, userMessage);
    const model = cleanSecret(env.GEMINI_MODEL) || 'gemini-2.0-flash';

    // ── Call Gemini with 45s abort ───────────────────────────────────────────
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    const geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.85, maxOutputTokens: 1200 },
        }),
      },
    );
    clearTimeout(timeout);

    const geminiData = await geminiResponse.json();
    if (!geminiResponse.ok) {
      return json(
        { error: safeGeminiError(geminiResponse.status, geminiData) },
        geminiResponse.status === 429 ? 429 : 502,
        env, 'POST'
      );
    }

    // ── Parse response ───────────────────────────────────────────────────────
    let full = geminiData.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
    if (!full) throw new Error('The AI returned an empty response');
    if (!full.includes(DIVIDER)) {
      full = `${full}\n\n${DIVIDER}\nNo correction needed — your English was natural and accurate.`;
    }

    const [rawReply, ...correctionParts] = full.split(DIVIDER);
    const reply = rawReply.trim();
    const corrections = correctionParts.join(DIVIDER).trim();
    const normalized = `${reply}\n\n${DIVIDER}\n${corrections}`;

    // ── Persist messages ─────────────────────────────────────────────────────
    const { data: savedMessages, error: saveError } = await supabase
      .from('messages')
      .insert([
        { session_id: sessionId, user_id: user.id, role: 'user', content: userMessage },
        { session_id: sessionId, user_id: user.id, role: 'assistant', content: normalized },
      ])
      .select();
    if (saveError) throw saveError;

    const userMessageRow = savedMessages.find((m) => m.role === 'user');
    const saved = savedMessages.find((m) => m.role === 'assistant');

    // ── Log corrections ───────────────────────────────────────────────────────
    if (corrections && !NO_CORRECTION.test(corrections)) {
      const { error: logError } = await supabase
        .from('corrections_log').insert({ user_id: user.id, correction: corrections });
      if (logError) throw logError;
    }

    return json({ reply, corrections, userMessage: userMessageRow, message: saved }, 200, env, 'POST');

  } catch (err) {
    console.error('Chat error:', err);
    if (err?.name === 'AbortError') {
      return json({ error: 'Gemini took too long to respond. Your message was not saved; please retry.' }, 504, env, 'POST');
    }
    return json({ error: err.message || 'Chat request failed' }, 500, env, 'POST');
  }
}
