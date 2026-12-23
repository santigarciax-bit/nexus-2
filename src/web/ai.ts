// Calls to Atom, as the desktop app makes them (src-tauri/src/lib.rs), from the browser.
export type Fetch = typeof globalThis.fetch;
export type Turn = { role: string; content: string };
export type Picture = { mime: string; data: string };

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
declare const __ATOM_URL__: string;
/** Atom 1, the only AI in the app: the N.E.X.U.S. models with web search. A build can point at another copy of the service. */
export const ATOM_URL: string = ((typeof __ATOM_URL__ !== 'undefined' && __ATOM_URL__) || 'https://atom-1-bigbang.santi-garciax-a2c.workers.dev').replace(/\/$/, '');
/** How many of the latest messages Atom is sent. */
const ATOM_TURNS = 12;

export const short = (s: string) => Array.from(s).slice(0, 300).join('');

/** fetch with a time limit, and failures put in words. A browser hides why a call was blocked. */
export async function request(fetch: Fetch, url: string, init: RequestInit = {}, ms = 120_000) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    throw new Error(e instanceof Error && e.name === 'TimeoutError'
      ? 'network error: it took too long to answer'
      : "network error: couldn't reach it (you may be offline, or the service does not let web pages call it)");
  }
}

export const readJson = async (resp: Response): Promise<any> => resp.json().catch(() => null);

export const post = (body: unknown, key = ''): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: JSON.stringify(body),
});

function answer(body: any): string {
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty response');
  return text;
}

const imagePart = (p: Picture) => ({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } });

export const ATOM_MODEL_KEY = 'nexus_atom_model';
export interface AtomInfo { id: string; name: string; blurb: string; vision: boolean }

export async function atomModels(fetch: Fetch): Promise<AtomInfo[]> {
  const resp = await request(fetch, `${ATOM_URL}/v1/models`, {}, 15_000);
  const body = await readJson(resp);
  if (!resp.ok || !Array.isArray(body?.models)) throw new Error('could not load the Atom models');
  return body.models;
}

/** After a look-up in a connected account, Atom is told not to search the web: what was found must not go to a search engine. */
export async function atom(fetch: Fetch, system: string, history: Turn[], pics: Picture[] = [], afterLookup = false) {
  const model = typeof localStorage !== 'undefined' ? localStorage.getItem(ATOM_MODEL_KEY) ?? undefined : undefined;
  const messages: unknown[] = [{ role: 'system', content: system }, ...history.slice(-ATOM_TURNS)];
  const last = history[history.length - 1];
  if (pics.length) messages[messages.length - 1] = { role: last.role, content: [{ type: 'text', text: last.content }, ...pics.map(imagePart)] };
  // A busy model hands over to another one, which takes a moment.
  const resp = await request(fetch, `${ATOM_URL}/v1/chat/completions`, post({ messages, model, ...(afterLookup ? { search: false } : {}) }), 120_000);
  const body = await readJson(resp);
  if (!resp.ok) throw new Error(`Atom could not answer — HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
  return answer(body);
}

/** Speech to words, for voice mode. `audio` is a short recording as base64. */
export async function atomTranscribe(fetch: Fetch, audio: string) {
  const resp = await request(fetch, `${ATOM_URL}/v1/audio/transcriptions`, post({ audio }), 60_000);
  const body = await readJson(resp);
  if (!resp.ok) throw new Error(`Speech recognition failed — HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
  return typeof body?.text === 'string' ? body.text.trim() : '';
}
