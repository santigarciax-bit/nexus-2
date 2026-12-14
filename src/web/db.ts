// The web app's saved data: what the desktop app keeps in its database, what a new one starts with,
// and bringing over what the earlier web app ("Nexus Pocket") saved in this browser.
import type { Agent, Conversation, Message, Mission, Note, Plugin } from '../api';
import { safeHookUrl } from '../webhookUrl.ts';

export type StoredMessage = Omit<Message, 'attachments'> & { conversation_id: number; sent?: string };
export type Db = {
  nextId: number;
  settings: Record<string, string>;
  conversations: Conversation[];
  messages: StoredMessage[];
  attachments: { id: number; message_id: number; name: string; mime: string }[];
  missions: Mission[];
  agents: Agent[];
  images: { id: number; prompt: string; created: string }[];
  plugins: Plugin[];
  notes: Note[];
};
export type Keys = Record<string, string>;

export const PROVIDERS = ['nexai', 'openrouter', 'custom1', 'custom2'] as const;
export const KNOWN_SETTINGS = [
  'mode', 'connectors_auto', 'google_client_id', 'tts_rate', 'tts_source', 'tts_model', 'tts_voice', 'model_openrouter', 'order',
  'cloud_url', 'img_mode', 'img_url', 'img_model', 'stt_source', 'stt_model', 'url_custom1', 'model_custom1', 'url_custom2', 'model_custom2',
];
const DEFAULTS: Record<string, string> = {
  order: 'nexai,openrouter,custom1,custom2',
  connectors_auto: '1',
  model_openrouter: 'nvidia/nemotron-3.5-super-vl:free',
  img_mode: 'pollinations',
  // The browser's own speech recognition needs no key.
  stt_source: 'browser',
  tts_source: 'windows',
  tts_rate: '44100',
  tts_model: 'fish-audio/s3-pro:free',
  stt_model: 'google/gemini-2.5-flash',
};
export const setting = (db: Db, key: string) => db.settings[key] ?? DEFAULTS[key] ?? '';

/** The same form the desktop database writes: UTC, "2026-12-14 09:30:00". */
export const stamp = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);

/** https anywhere, or plain http only to this computer. */
export function serviceUrl(value: string) {
  const v = value.trim().replace(/\/+$/, '');
  if (v.length > 200 || /\s/.test(v)) throw new Error('Invalid URL');
  if (v && !safeHookUrl(v)) throw new Error('The cloud URL must start with https://');
  return v;
}

const STARTER_PLUGINS = [
  ['Summarize', 'summarize', 'Summarize text in a few bullet points', 'Summarize the following in a few clear bullet points:\n\n{{input}}'],
  ['Translate to English', 'translate', 'Translate text into English', 'Translate the following into English, keeping the tone:\n\n{{input}}'],
  ['Explain simply', 'explain', 'Explain something in plain language', 'Explain the following in simple terms, with one example:\n\n{{input}}'],
  ['Rewrite', 'rewrite', 'Improve clarity and tone', 'Rewrite the following to be clearer and more professional, keeping the meaning:\n\n{{input}}'],
];
const STARTER_AGENTS = [
  ['Atlas', 'Research', 'Research topics thoroughly. Separate facts from assumptions, state your confidence, and structure answers with short headings and bullet points.'],
  ['Nova', 'Creative', 'Help with writing, naming and ideation. Offer several distinct options, then recommend one and say why.'],
  ['Cipher', 'Analysis', 'Analyze data, plans and arguments rigorously. Show your reasoning step by step and call out risks and gaps.'],
];

export function freshDb(seed: Record<string, string>): Db {
  const db: Db = { nextId: 1, settings: {}, conversations: [], messages: [], attachments: [], missions: [], agents: [], images: [], plugins: [], notes: [] };
  for (const [k, v] of Object.entries(seed)) if (KNOWN_SETTINGS.includes(k)) db.settings[k] = v;
  for (const [name, command, description, target] of STARTER_PLUGINS) db.plugins.push({ id: db.nextId++, name, command, description, kind: 'prompt', target, enabled: true });
  for (const [name, role, instructions] of STARTER_AGENTS) db.agents.push({ id: db.nextId++, name, role, instructions, provider: 'auto' });
  return db;
}

const word = (v: unknown, max = 200_000) => (typeof v === 'string' ? v : '').slice(0, max);

/** Copies the earlier web app's data into a new database. Its own records are left where they are. */
export function importPocket(db: Db, keys: Keys, read: (key: string) => string | null, now: Date) {
  const json = (key: string): any => { try { return JSON.parse(read(key) ?? 'null'); } catch { return null; } };
  const list = (key: string): any[] => { const v = json(key); return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; };
  const when = (ms: unknown) => stamp(typeof ms === 'number' && ms > 0 ? new Date(ms) : now);
  // The old lists put the newest first; here the newest gets the highest number.
  const oldestFirst = (key: string) => list(key).reverse();

  for (const t of list('nexus-pocket-threads').sort((a, b) => (a.updated ?? 0) - (b.updated ?? 0))) {
    const kept = (Array.isArray(t.messages) ? t.messages : []).filter((m: any) => m && !m.error && (m.role === 'user' || m.role === 'assistant') && word(m.content));
    if (!kept.length) continue;
    const id = db.nextId++;
    db.conversations.push({ id, title: word(t.title, 48) || word(kept[0].content, 48), created: when(t.updated), agent_id: null });
    for (const m of kept) db.messages.push({ id: db.nextId++, conversation_id: id, role: m.role, content: word(m.content), provider: null, created: when(t.updated) });
  }
  for (const m of oldestFirst('nexus-pocket-missions')) {
    if (!word(m.title)) continue;
    db.missions.push({ id: db.nextId++, title: word(m.title, 500), status: ['todo', 'doing', 'done'].includes(m.status) ? m.status : 'todo', created: when(m.created) });
  }
  for (const a of oldestFirst('nexus-pocket-agents')) {
    if (!word(a.name)) continue;
    db.agents.push({ id: db.nextId++, name: word(a.name, 60), role: word(a.role, 60) || 'Assistant', instructions: word(a.instructions, 20_000), provider: 'auto' });
  }
  for (const n of oldestFirst('nexus-pocket-notes')) {
    if (!word(n.content)) continue;
    db.notes.push({ id: db.nextId++, title: word(n.title, 200) || 'Imported note', content: word(n.content), created: when(n.updated) });
  }
  for (const p of oldestFirst('nexus-pocket-plugins')) {
    const kind = p.kind === 'webhook' ? 'webhook' : 'prompt', target = word(p.value, 4000);
    if (!target || (kind === 'webhook' && !safeHookUrl(target))) continue;
    const base = word(p.name).toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 17) || 'plugin';
    let command = base;
    for (let n = 2; db.plugins.some(x => x.command === command); n++) command = `${base}-${n}`;
    db.plugins.push({ id: db.nextId++, name: word(p.name, 60) || command, command, description: '', kind, target, enabled: true });
  }

  const s = json('nexus-pocket-settings-v2') ?? {};
  const take = (name: string, key: unknown) => { if (word(key).trim()) keys[name] = word(key).trim(); };
  take('openrouter', read('nexus-pocket-openrouter-key') || s.openrouterKey);
  take('conn_github', read('nexus-pocket-github-token') || s.githubToken);
  take('nexai', s.cloudToken);
  take('custom1', s.customKey);
  take('custom2', s.custom2Key);
  take('image', s.imageKey);
  const put = (name: string, value: unknown) => { if (word(value, 200).trim()) db.settings[name] = word(value, 200).trim(); };
  const address = (name: string, value: unknown) => { try { put(name, serviceUrl(word(value))); } catch { /* not an address we would send a key to */ } };
  put('model_openrouter', s.model || read('nexus-pocket-model'));
  address('cloud_url', s.cloudUrl);
  address('url_custom1', s.customUrl);
  put('model_custom1', s.customModel);
  address('url_custom2', s.custom2Url);
  put('model_custom2', s.custom2Model);
  if (s.imageProvider && s.imageProvider !== 'pollinations') {
    put('img_mode', 'compat');
    address('img_url', s.imageUrl);
    put('img_model', s.imageModel);
  }
  if (Array.isArray(s.order)) put('order', s.order.map((p: string) => p === 'cloud' ? 'nexai' : p).filter((p: string) => (PROVIDERS as readonly string[]).includes(p)).join(','));
  // The old app said "advanced" even before any key was added, so that alone is not a choice.
  if (s.mode === 'basic' || (s.mode === 'advanced' && Object.keys(keys).some(k => (PROVIDERS as readonly string[]).includes(k)))) db.settings.mode = s.mode;
}
