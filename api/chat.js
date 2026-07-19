import supabase from './db-client.js';
import { cors } from './_cors.js';

export const config = { maxDuration: 60 };

const DIVIDER = '---CORRECTIONS---';
const NO_CORRECTION = /^no correction needed/i;

/** Strip the corrections section so only the in-character reply goes into Gemini history. */
const cleanAssistant = (text = '') => text.split(DIVIDER)[0].trim();

/** Map Gemini error status/codes to human-readable messages. */
function safeGeminiError(status, payload) {
  const message = payload?.error?.message || '';
  if (status === 400 && /api key|key not valid/i.test(message))
    return 'The Gemini API key is invalid. Replace GEMINI_API_KEY in the Secrets tab.';
  if (status === 403)
    return 'The Gemini API is not enabled for this Google project, or the API key is restricted.';
  if (status === 404)
    return message
      ? `Gemini model error: ${message.slice(0, 240)}`
      : 'The configured Gemini model is not available.';
  if (status === 429)
    return 'The Gemini quota is exhausted. Wait for reset or enable billing on your Google account.';
  if (status >= 500)
    return 'Gemini is temporarily unavailable. Please try again shortly.';
  return message
    ? `Gemini rejected the request: ${message.slice(0, 180)}`
    : 'Gemini could not process this message.';
}

/**
 * Build the Gemini `contents` array from persisted message history.
 *
 * Gemini requires strictly alternating user/model turns. Old failed requests
 * may have left consecutive same-role messages in the DB, so we merge them.
 */
function buildGeminiHistory(history, newMessage) {
  const turns = [];

  for (const item of history || []) {
    const role = item.role === 'assistant' ? 'model' : 'user';
    const text = role === 'model' ? cleanAssistant(item.content) : item.content?.trim();
    if (!text) continue;

    const previous = turns[turns.length - 1];
    if (previous?.role === role) {
      // Merge consecutive same-role messages
      previous.parts[0].text += `\n\n${text}`;
    } else {
      turns.push({ role, parts: [{ text }] });
    }
  }

  // Append the new user message
  const previous = turns[turns.length - 1];
  if (previous?.role === 'user') {
    previous.parts[0].text += `\n\n${newMessage}`;
  } else {
    turns.push({ role: 'user', parts: [{ text: newMessage }] });
  }

  return turns;
}

function cleanSecret(value = '') {
  return value.trim().replace(/^['\"]|['\"]$/g, '');
}

export default async function handler(req, res) {
  if (cors(req, res, 'POST')) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // ── Auth ────────────────────────────────────────────────────────────────
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

    // ── Validate input ───────────────────────────────────────────────────────
    const { sessionId, message } = req.body || {};
    const userMessage = typeof message === 'string' ? message.trim() : '';
    if (!sessionId || !userMessage)
      return res.status(400).json({ error: 'Session and message are required' });
    if (userMessage.length > 6000)
      return res.status(400).json({ error: 'Message is too long' });

    // ── Gemini API key ───────────────────────────────────────────────────────
    const apiKey = cleanSecret(process.env.GEMINI_API_KEY);
    if (!apiKey)
      return res.status(503).json({ error: 'AI is not configured. Add GEMINI_API_KEY in the Secrets tab.' });

    // ── Fetch session (ownership check) ─────────────────────────────────────
    const { data: practice, error: sessionError } = await supabase
      .from('sessions')
      .select('*')
      .eq('id', sessionId)
      .eq('user_id', user.id)
      .single();
    if (sessionError || !practice)
      return res.status(404).json({ error: 'Session not found' });

    // ── Fetch history + correction memory in parallel ────────────────────────
    const [{ data: history, error: historyError }, { data: recentCorrections, error: correctionError }] =
      await Promise.all([
        supabase
          .from('messages')
          .select('role,content,created_at')
          .eq('session_id', sessionId)
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('corrections_log')
          .select('correction,created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);
    if (historyError) throw historyError;
    if (correctionError) throw correctionError;

    const correctionMemory = recentCorrections?.length
      ? recentCorrections.map((item, i) => `${i + 1}. ${item.correction}`).join('\n')
      : "No earlier corrections yet. Establish the learner's baseline from this message.";

    // ── System prompt ────────────────────────────────────────────────────────
    const systemPrompt = `You are a memory-led English speaking partner who genuinely knows the learner.

CURRENT ROLE: ${practice.persona_label}
ROLE INSTRUCTIONS: ${practice.persona}

BEHAVIOR RULES:
- Stay fully in character. Never describe yourself as an AI or break the role.
- Be challenging, realistic, specific, and human. Push back on vague claims.
- Use facts and preferences from the conversation naturally, without announcing that you remember them.
- Always end the in-character response with one relevant follow-up question.
- Do not mention grammar inside the role-play response.

THE LEARNER'S 10 MOST RECENT CORRECTION RECORDS:
${correctionMemory}
If a mistake repeats, explicitly name it as a recurring pattern in the corrections.

OUTPUT CONTRACT:
Return exactly two sections separated by the exact plain-text divider ${DIVIDER}.
First provide only the in-character response.
After the divider, provide brutally honest but useful English corrections.
For every issue, quote the problematic wording, give a natural correction, and briefly explain why.
Correct grammar, word choice, register, and unnatural phrasing.
If there is genuinely nothing to correct, write exactly: No correction needed — your English was natural and accurate.
Never omit or alter the divider.`;

    // ── Build conversation history for Gemini ────────────────────────────────
    const contents = buildGeminiHistory(history, userMessage);

    // Use env-configured model or fall back to a known-good stable model.
    const model = cleanSecret(process.env.GEMINI_MODEL) || 'gemini-2.0-flash';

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
      console.error('Gemini API rejection:', geminiResponse.status, geminiData?.error?.status || 'UNKNOWN');
      return res
        .status(geminiResponse.status === 429 ? 429 : 502)
        .json({ error: safeGeminiError(geminiResponse.status, geminiData) });
    }

    // ── Parse response ───────────────────────────────────────────────────────
    let full = geminiData.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
    if (!full) throw new Error('The AI returned an empty response');

    // Guarantee the divider exists even if Gemini omits it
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

    // ── Log corrections for future memory ────────────────────────────────────
    if (corrections && !NO_CORRECTION.test(corrections)) {
      const { error: logError } = await supabase
        .from('corrections_log')
        .insert({ user_id: user.id, correction: corrections });
      if (logError) throw logError;
    }

    return res.status(200).json({ reply, corrections, userMessage: userMessageRow, message: saved });

  } catch (err) {
    console.error('Chat API error:', err);
    if (err?.name === 'AbortError') {
      return res.status(504).json({
        error: 'Gemini took too long to respond. Your message was not charged or saved; please retry.',
      });
    }
    return res.status(500).json({ error: err.message || 'Chat request failed' });
  }
}
