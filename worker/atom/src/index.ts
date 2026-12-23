/**
 * Atom 1: the N.E.X.U.S. AI model family (Cloudflare Worker + free models via OpenRouter + web search).
 * POST /v1/chat/completions  { messages, model?, search? }  ->  OpenAI-style completion
 * POST /v1/audio/transcriptions  { audio: base64 }          ->  { text }
 * GET  /v1/models                                           ->  the Atom 1 family
 */
import { buildMessages, extractText, MODEL_NAME, sanitize, searchText, textOf, withSources, type Msg } from './chat.ts';
import { modelChain, pickModel, pictureChain, ATOM_MODELS, type AtomModel } from './models.ts';
import { shouldSearch, webSearch, type Hit } from './search.ts';

interface Env {
  /** An OpenRouter key: the Atom 1 models run on OpenRouter's free models. */
  AI_API_KEY?: string;
  /** Cloudflare Workers AI binding: a separate free pool used when OpenRouter is capped or has no key. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  TAVILY_KEY?: string;
  /** Optional Google Programmable Search: API key and search-engine id. */
  GOOGLE_CSE_KEY?: string;
  GOOGLE_CSE_CX?: string;
}

const OPENROUTER = 'https://openrouter.ai/api/v1';
const WHISPER = '@cf/openai/whisper-large-v3-turbo';
/** About 3 MB of sound, as base64: a minute of speech. */
const MAX_AUDIO_CHARS = 4_200_000;

class UpstreamError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

type Via = 'openrouter' | 'cloudflare';

/** Says in the Worker's log why a model gave no answer. Never anything that was asked. */
const note = (model: string, why: string) => console.warn(`atom: ${model} gave no answer: ${why.slice(0, 400)}`);

async function reason(resp: Response): Promise<string> {
  const body = await resp.json().catch(() => null) as { error?: { message?: string; metadata?: { raw?: unknown } } } | null;
  return `HTTP ${resp.status} ${body?.error?.message ?? ''} ${typeof body?.error?.metadata?.raw === 'string' ? body.error.metadata.raw : ''}`.trim();
}

/**
 * Free capacity, in order: the chosen name's own model (on OpenRouter, then on Cloudflare if it has one there), then
 * other Atom models the same way. A capped, failing or empty one falls through to the next, and the reply names the one
 * that answered. A message with pictures only goes to models that can see.
 */
async function complete(env: Env, chosen: AtomModel, build: (name: string) => Msg[], pictures: boolean): Promise<{ text: string; used: AtomModel; via: Via }> {
  let failure: UpstreamError | null = null;
  let keyRejected = false;

  const openRouter = (m: AtomModel) => (env.AI_API_KEY && m.model ? [{ used: m, via: 'openrouter' as Via, model: m.model }] : []);
  const cloudflare = (model: string | undefined, maxTokens: number, used = chosen) => (env.AI && model ? [{ used, via: 'cloudflare' as Via, model, maxTokens }] : []);
  const [, ...backups] = modelChain(chosen);
  const seeing = () => {
    const [first, ...rest] = pictureChain(chosen);
    // A name that can't see hands the picture to Nebula on Cloudflare, or to the others on OpenRouter.
    const own = chosen.vision ? [...openRouter(first), ...cloudflare(first.cloudflare, 1500, first)] : cloudflare(first.cloudflare, 1500, first);
    const last = own.some(t => t.via === 'cloudflare') ? [] : rest.flatMap(m => cloudflare(m.cloudflare, 1500, m)).slice(0, 1);
    return [...own, ...rest.flatMap(openRouter), ...last];
  };
  const tries: { used: AtomModel; via: Via; model: string; maxTokens?: number }[] = pictures ? seeing() : [
    ...openRouter(chosen),
    ...cloudflare(chosen.cloudflare, 1500),
    ...backups.flatMap(m => [...openRouter(m), ...cloudflare(m.cloudflare, 1500, m)]),
  ];

  for (const { used, via, model, maxTokens } of tries) {
    if (via === 'cloudflare') {
      try {
        const text = extractText(await env.AI!.run(model, { messages: build(used.name), max_tokens: maxTokens }));
        if (text) return { text, used, via };
        note(model, 'empty answer');
      } catch (e) {
        note(model, e instanceof Error ? e.message : 'request failed');
      }
      failure ??= new UpstreamError('The AI is busy right now. Try again in a moment.', 429);
      continue;
    }
    if (keyRejected) continue;
    try {
      const resp = await fetch(`${OPENROUTER}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
        body: JSON.stringify({ model, messages: build(used.name), max_tokens: 1500, temperature: 0.4 }),
        // The chosen model gets less time than a backup: when it hangs, someone is already waiting.
        signal: AbortSignal.timeout(used === chosen ? 25_000 : 40_000),
      });
      if (!resp.ok) note(model, await reason(resp));
      if (resp.status === 401 || resp.status === 403) { failure = new UpstreamError('The AI key was rejected. Check AI_API_KEY.', 502); keyRejected = true; continue; }
      if (!resp.ok) { failure = new UpstreamError(resp.status === 429 ? 'The AI is busy right now. Try again in a moment.' : `The model is unavailable (HTTP ${resp.status}).`, resp.status === 429 ? 429 : 502); continue; }
      const data = await resp.json() as { choices?: { finish_reason?: string }[] };
      const text = extractText(data);
      if (text) return { text, used, via };
      note(model, `empty answer (finish: ${data.choices?.[0]?.finish_reason ?? 'unknown'})`);
      failure = new UpstreamError('The model returned an empty answer.', 502);
    } catch (e) {
      note(model, e instanceof Error ? e.name : 'request failed');
      failure = new UpstreamError('The model took too long or could not be reached.', 502);
    }
  }

  throw failure ?? new UpstreamError('No model is configured.', 502);
}
const ORIGIN_OK = /^(https:\/\/santigarciax-bit\.github\.io|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?|https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/;

const recent = new Map<string, number[]>();
function limited(ip: string, max = 12): boolean {
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter(t => now - t < 60_000);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 2000) recent.clear();
  return hits.length > max;
}

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGIN_OK.test(origin) ? origin : 'https://santigarciax-bit.github.io',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(req) } });
}

/** Speech to words for voice mode. */
async function transcribe(req: Request, env: Env): Promise<Response> {
  let body: { audio?: unknown };
  try { body = await req.json(); } catch { return json(req, { error: { message: 'Invalid JSON' } }, 400); }
  const audio = body?.audio;
  if (typeof audio !== 'string' || audio.length > MAX_AUDIO_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
    return json(req, { error: { message: 'The recording is empty or too long (60 seconds max).' } }, 400);
  }
  if (!env.AI) return json(req, { error: { message: 'Speech recognition is not set up.' } }, 503);
  try {
    const out = await env.AI.run(WHISPER, { audio }) as { text?: unknown };
    return json(req, { text: typeof out?.text === 'string' ? out.text.trim() : '' });
  } catch (e) {
    note(WHISPER, e instanceof Error ? e.message : 'request failed');
    return json(req, { error: { message: 'Speech recognition is busy right now. Try again in a moment.' } }, 502);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (req.method === 'GET' && url.pathname === '/') return json(req, { name: MODEL_NAME, ok: true });
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return json(req, { models: ATOM_MODELS.map(({ id, name, blurb, vision }) => ({ id, name, blurb, vision: !!vision })) });
    }
    if (req.method === 'POST' && url.pathname === '/v1/audio/transcriptions') {
      // Counted apart from chats, so that talking does not use up the chat limit.
      if (limited(`voice:${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 20)) return json(req, { error: { message: 'Too many requests. Wait a minute and try again.' } }, 429);
      return transcribe(req, env);
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') return json(req, { error: { message: 'Not found' } }, 404);

    if (limited(req.headers.get('CF-Connecting-IP') ?? 'unknown')) {
      return json(req, { error: { message: 'Too many requests. Wait a minute and try again.' } }, 429);
    }

    let body: { messages?: unknown; model?: unknown; search?: boolean };
    try { body = await req.json(); } catch { return json(req, { error: { message: 'Invalid JSON' } }, 400); }

    const { turns, clientSystem, error } = sanitize(body.messages);
    if (error) return json(req, { error: { message: error } }, 400);
    const last = turns[turns.length - 1];
    if (!last || last.role !== 'user') return json(req, { error: { message: 'The last message must be from the user.' } }, 400);
    if (!env.AI_API_KEY && !env.AI) return json(req, { error: { message: 'The model is not configured yet (AI_API_KEY is missing).' } }, 503);

    // A picture question is about the picture: nothing is searched for it.
    const pictures = Array.isArray(last.content);
    const query = searchText(textOf(last.content));
    const wantSearch = !pictures && (body.search ?? shouldSearch(query));
    const hits: Hit[] = wantSearch ? await webSearch(query, { tavily: env.TAVILY_KEY, googleKey: env.GOOGLE_CSE_KEY, googleCx: env.GOOGLE_CSE_CX }) : [];

    let result: Awaited<ReturnType<typeof complete>>;
    try {
      result = await complete(env, pickModel(body.model), name => buildMessages(turns, clientSystem, hits, new Date(), name), pictures);
    } catch (e) {
      const err = e instanceof UpstreamError ? e : new UpstreamError('The model could not be reached.', 502);
      return json(req, { error: { message: err.message } }, err.status);
    }

    return json(req, {
      object: 'chat.completion',
      model: result.used.name,
      via: result.via,
      searched: hits.length > 0,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: withSources(result.text, hits) } }],
    });
  },
};
