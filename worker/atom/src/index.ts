/**
 * Atom 1: the N.E.X.U.S. AI model family (Cloudflare Worker + free models via OpenRouter + web search).
 * POST /v1/chat/completions  { messages, model?, search? }  ->  OpenAI-style completion
 * GET  /v1/models                                           ->  the Atom 1 family
 */
import { buildMessages, extractText, MODEL_NAME, sanitize, withSources, type Msg } from './chat.ts';
import { modelChain, pickModel, ATOM_MODELS, type AtomModel } from './models.ts';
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
const CLOUDFLARE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

class UpstreamError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

type Via = 'openrouter' | 'cloudflare';

/**
 * Free capacity, in order: the chosen model and the backups on OpenRouter, then Cloudflare's own free pool.
 * A capped, failing or empty model falls through to the next; the app falls back to the public free AI after that.
 */
async function complete(env: Env, chosen: AtomModel, build: (name: string) => Msg[]): Promise<{ text: string; used: AtomModel; via: Via }> {
  let failure: UpstreamError | null = null;

  if (env.AI_API_KEY) {
    for (const used of modelChain(chosen)) {
      try {
        const resp = await fetch(`${OPENROUTER}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
          body: JSON.stringify({ model: used.model, messages: build(used.name), max_tokens: 1500, temperature: 0.4 }),
          signal: AbortSignal.timeout(40_000),
        });
        if (resp.status === 401 || resp.status === 403) { failure = new UpstreamError('The AI key was rejected. Check AI_API_KEY.', 502); break; }
        if (!resp.ok) { failure = new UpstreamError(resp.status === 429 ? 'The AI is busy right now. Try again in a moment.' : `The model is unavailable (HTTP ${resp.status}).`, resp.status === 429 ? 429 : 502); continue; }
        const text = extractText(await resp.json());
        if (text) return { text, used, via: 'openrouter' };
        failure = new UpstreamError('The model returned an empty answer.', 502);
      } catch {
        failure = new UpstreamError('The model took too long or could not be reached.', 502);
      }
    }
  }

  if (env.AI) {
    try {
      const text = extractText(await env.AI.run(CLOUDFLARE_MODEL, { messages: build(chosen.name), max_tokens: 1000 }));
      if (text) return { text, used: chosen, via: 'cloudflare' };
    } catch { /* keep the OpenRouter failure, if there is one */ }
    failure ??= new UpstreamError('The AI is busy right now. Try again in a moment.', 429);
  }

  throw failure ?? new UpstreamError('No model is configured.', 502);
}
const ORIGIN_OK = /^(https:\/\/santigarciax-bit\.github\.io|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?|https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/;

const recent = new Map<string, number[]>();
function limited(ip: string): boolean {
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter(t => now - t < 60_000);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 2000) recent.clear();
  return hits.length > 12;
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

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (req.method === 'GET' && url.pathname === '/') return json(req, { name: MODEL_NAME, ok: true });
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return json(req, { models: ATOM_MODELS.map(({ id, name, blurb, vision }) => ({ id, name, blurb, vision: !!vision })) });
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') return json(req, { error: { message: 'Not found' } }, 404);

    if (limited(req.headers.get('CF-Connecting-IP') ?? 'unknown')) {
      return json(req, { error: { message: 'Too many requests. Wait a minute and try again.' } }, 429);
    }

    let body: { messages?: unknown; model?: unknown; search?: boolean };
    try { body = await req.json(); } catch { return json(req, { error: { message: 'Invalid JSON' } }, 400); }

    const { turns, clientSystem } = sanitize(body.messages);
    const last = turns[turns.length - 1];
    if (!last || last.role !== 'user') return json(req, { error: { message: 'The last message must be from the user.' } }, 400);
    if (!env.AI_API_KEY && !env.AI) return json(req, { error: { message: 'The model is not configured yet (AI_API_KEY is missing).' } }, 503);

    const wantSearch = body.search ?? shouldSearch(last.content);
    const hits: Hit[] = wantSearch ? await webSearch(last.content, { tavily: env.TAVILY_KEY, googleKey: env.GOOGLE_CSE_KEY, googleCx: env.GOOGLE_CSE_CX }) : [];

    let result: Awaited<ReturnType<typeof complete>>;
    try {
      result = await complete(env, pickModel(body.model), name => buildMessages(turns, clientSystem, hits, new Date(), name));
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
