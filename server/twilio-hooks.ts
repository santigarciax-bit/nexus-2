/**
 * Twilio webhook handlers for SMS and voice calls.
 *
 * SMS:   POST /sms         — incoming text → AI reply → <Message>
 * Voice: POST /voice       — call starts   → greet + <Gather speech>
 *        POST /voice/gather — speech heard  → AI reply → <Say> + <Gather speech>
 *
 * Special commands (SMS only):
 *   "reset" — clear conversation history for this number
 *   "id"    — reply with the generated conversation ID
 */
import { getThread, addTurn, clearThread } from './conversations.ts';
import { ask } from './ai.ts';
import { config } from './nexus-server.ts';

function twiml(inner: string) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}

function say(text: string, more = '') {
  return twiml(`<Say voice="Polly.Joanna">${esc(text)}</Say>${more}`);
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function gatherMore(prompt: string) {
  const action = `${config.publicUrl}/voice/gather`;
  return `<Gather input="speech" action="${esc(action)}" timeout="6" speechTimeout="2"><Say voice="Polly.Joanna">${esc(prompt)}</Say></Gather><Say voice="Polly.Joanna">I didn't catch that. Goodbye.</Say>`;
}

// ── SMS ──────────────────────────────────────────────────────────────────────

export async function handleSms(body: URLSearchParams): Promise<string> {
  const from = body.get('From') ?? 'unknown';
  const text = (body.get('Body') ?? '').trim();
  const lower = text.toLowerCase();

  if (lower === 'reset') {
    clearThread(from);
    return twiml(`<Message>Conversation cleared. Start fresh anytime.</Message>`);
  }

  const thread = getThread(from);

  if (lower === 'id') {
    return twiml(`<Message>Your conversation ID is ${thread.id}. Reply "reset" to start over.</Message>`);
  }

  addTurn(from, 'user', text);
  let reply: string;
  try {
    reply = await ask([...thread.turns], config);
  } catch {
    reply = 'Something went wrong on my end. Try again in a moment.';
  }
  addTurn(from, 'assistant', reply);

  // SMS has a 1600-char limit; truncate gracefully
  const out = reply.length > 1550 ? reply.slice(0, 1547) + '…' : reply;
  return twiml(`<Message>${esc(out)}</Message>`);
}

// ── Voice ─────────────────────────────────────────────────────────────────────

export async function handleVoice(body: URLSearchParams): Promise<string> {
  const from = body.get('From') ?? 'unknown';
  const thread = getThread(from);
  const greeting = thread.turns.length === 0
    ? 'Hello, this is N.E.X.U.S. How can I help you today?'
    : 'Welcome back. What can I do for you?';
  return twiml(gatherMore(greeting));
}

export async function handleVoiceGather(body: URLSearchParams): Promise<string> {
  const from = body.get('From') ?? 'unknown';
  const speech = (body.get('SpeechResult') ?? '').trim();

  if (!speech) {
    return say('I didn\'t catch that. Please call back and try again. Goodbye.');
  }

  addTurn(from, 'user', speech);
  let reply: string;
  try {
    const thread = getThread(from);
    reply = await ask([...thread.turns], config);
  } catch {
    reply = 'Something went wrong. Please try again in a moment.';
  }
  addTurn(from, 'assistant', reply);

  // After answering, listen for a follow-up question
  return twiml(gatherMore(reply));
}
