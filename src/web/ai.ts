// Calls to the AI services, as the desktop app makes them (src-tauri/src/lib.rs), from the browser.
export type Fetch = typeof globalThis.fetch;
export type Turn = { role: string; content: string };
export type Picture = { mime: string; data: string };

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
/** Basic mode: a free public service that needs no key. Anything sent to it leaves the device. */
export const FREE_URL = 'https://text.pollinations.ai/openai';
const FREE_MODEL = 'openai';

declare const __ATOM_URL__: string;
/** Atom 1 BigBang, the N.E.X.U.S. model with web search. Empty until its Worker is deployed and the build sets ATOM_URL. */
export const ATOM_URL: string = (typeof __ATOM_URL__ !== 'undefined' ? __ATOM_URL__ : '').replace(/\/$/, '');
// The free service refuses more than 16,000 characters, counting the whole list of messages.
const FREE_LIMIT = 14_500;
const CUT = '\n[…cut short to fit the free AI]';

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

/** Any OpenAI-compatible chat endpoint. */
export async function compat(fetch: Fetch, base: string, model: string, key: string, system: string, history: Turn[], pics: Picture[]) {
  if (!base || !model) throw new Error('set both a URL and a model in Settings');
  const messages: unknown[] = [{ role: 'system', content: system }];
  history.forEach((m, i) => messages.push(i === history.length - 1 && pics.length
    ? { role: m.role, content: [{ type: 'text', text: m.content }, ...pics.map(p => ({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }))] }
    : { role: m.role, content: m.content }));
  const resp = await request(fetch, `${base}/chat/completions`, post({ model, messages }, key));
  const body = await readJson(resp);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
  return answer(body);
}

/** NexAi Cloud: the person's own service, which streams its reply. */
export async function cloud(fetch: Fetch, base: string, token: string, system: string, history: Turn[], pics: Picture[]) {
  if (!base) throw new Error('no cloud URL set (Settings → NexAi Cloud)');
  const contents = history.map((m, i) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }, ...(i === history.length - 1 ? pics.map(p => ({ inlineData: { mimeType: p.mime, data: p.data } })) : [])],
  }));
  const resp = await request(fetch, `${base}/v1/chat`, post({ system: Array.from(system).slice(0, 2000).join(''), contents, agent: true }, token));
  const body = await resp.text();
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('device token rejected — use Reconnect in Settings');
    let message = 'request failed';
    try { const v = JSON.parse(body); message = v.message ?? v.error ?? message; } catch { /* not JSON */ }
    throw new Error(`HTTP ${resp.status}: ${short(String(message))}`);
  }
  const text = body.split('\n').filter(l => l.startsWith('data:')).map(l => {
    try { return (JSON.parse(l.slice(5).trim()).candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join(''); }
    catch { return ''; }
  }).join('');
  if (!text.trim()) throw new Error('empty response');
  return text;
}

/** The newest message, as much of the instructions as fit, then as many earlier messages as fit. */
export function fitFree(system: string, history: Turn[]) {
  const size = (m: unknown) => JSON.stringify(m).length;
  const newest = { ...history[history.length - 1] };
  if (size(newest) > FREE_LIMIT - 2000) {
    // Attached files can be cut; what the person typed is not silently thrown away.
    if (!newest.content.includes('[Attached file:')) throw new Error('That message is too long for the free AI. Shorten it, or use your own key in Advanced mode.');
    while (size(newest) > FREE_LIMIT - 2000) newest.content = newest.content.slice(0, Math.floor(newest.content.length * 0.85)) + CUT;
  }
  const head = { role: 'system', content: system.slice(0, 5000) };
  while (size(head) + size(newest) > FREE_LIMIT) head.content = head.content.slice(0, Math.floor(head.content.length * 0.85));
  const messages: Turn[] = [newest];
  let used = size(head) + size(newest);
  for (let i = history.length - 2; i >= 0; i--) {
    const earlier = { role: history[i].role, content: history[i].content.slice(0, 3000) };
    used += size(earlier) + 1;
    if (used > FREE_LIMIT) break;
    messages.unshift(earlier);
  }
  return [head, ...messages];
}

export const ATOM_MODEL_KEY = 'nexus_atom_model';
export interface AtomInfo { id: string; name: string; blurb: string; vision: boolean }

export async function atomModels(fetch: Fetch): Promise<AtomInfo[]> {
  const resp = await request(fetch, `${ATOM_URL}/v1/models`, {}, 15_000);
  const body = await readJson(resp);
  if (!resp.ok || !Array.isArray(body?.models)) throw new Error('could not load the Atom models');
  return body.models;
}

async function atom(fetch: Fetch, system: string, history: Turn[]) {
  const model = typeof localStorage !== 'undefined' ? localStorage.getItem(ATOM_MODEL_KEY) ?? undefined : undefined;
  const resp = await request(fetch, `${ATOM_URL}/v1/chat/completions`, post({ messages: fitFree(system, history), model }), 60_000);
  const body = await readJson(resp);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
  return answer(body);
}

export async function free(fetch: Fetch, system: string, history: Turn[], wait: (ms: number) => Promise<void>) {
  if (ATOM_URL) {
    try { return await atom(fetch, system, history); } catch { /* fall back to the public free AI below */ }
  }
  const messages = fitFree(system, history);
  for (let attempt = 0; ; attempt++) {
    const resp = await request(fetch, FREE_URL, post({ model: FREE_MODEL, messages }));
    const body = await readJson(resp);
    if (resp.ok) return answer(body);
    // It allows only so many questions at a time from one address, so try once more.
    if (attempt === 0 && (resp.status === 429 || resp.status >= 500)) { await wait(3000); continue; }
    throw new Error(`The free AI is busy or unavailable (HTTP ${resp.status}). Try again in a moment, or use your own key in Advanced mode.`);
  }
}

/** Which services to try, in order (see `candidates` in lib.rs). */
export function candidates(all: readonly string[], requested: string, preferred: string | null, order: string, ready: (p: string) => boolean) {
  if (requested !== 'auto') {
    if (!all.includes(requested)) throw new Error(`Unknown provider: ${requested}`);
    return [requested];
  }
  if (preferred && all.includes(preferred) && ready(preferred)) return [preferred];
  const list = order.split(',').map(s => s.trim()).filter(p => all.includes(p));
  for (const p of all) if (!list.includes(p)) list.push(p);
  return list;
}
