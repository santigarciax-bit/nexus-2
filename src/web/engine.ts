// The web app's engine. Every command the screens send is answered here, in the browser, the way
// src-tauri/src/lib.rs answers it on a computer or phone.
import type { AttachmentIn, Message } from '../api';
import { safeHookUrl } from '../webhookUrl.ts';
import { OPENROUTER_URL, candidates, cloud, compat, free, post, readJson, request, short, type Fetch, type Picture, type Turn } from './ai.ts';
import { SPECS, TOOLS, checkToken, parseCall, pretty, resultMessage, runTool, stripCall, toolPrompt } from './connectors.ts';
import { KNOWN_SETTINGS, PROVIDERS, freshDb, importPocket, serviceUrl, setting, stamp, type Db, type Keys, type StoredMessage } from './db.ts';
import type { Store } from './store.ts';

export type Deps = {
  store: Store;
  fetch: Fetch;
  /** Opens a mail link or a web page. */
  open: (url: string) => void;
  /** How full this app's share of the browser's storage is, in percent. */
  usage?: () => Promise<number>;
  seed?: Record<string, string>;
  /** Reads what the earlier web app saved (localStorage). */
  legacy?: (key: string) => string | null;
  wait?: (ms: number) => Promise<void>;
  now?: () => Date;
};

const SYSTEM_PROMPT = 'You are N.E.X.U.S., a concise, helpful personal AI assistant.';
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const FEEDBACK_TO = 'santi.garciax@icloud.com';
const PASSWORD_TO = 'nexus.ai.github@gmail.com';
const MACHINES = 'https://santigarciax-bit.github.io/nexus-2/remote.html';
const NOT_HERE = 'This sign-in is only in the desktop app. Paste a token instead.';

const isCustom = (p: string) => p === 'custom1' || p === 'custom2';
function need(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
const text = (v: unknown) => (typeof v === 'string' ? v : '');

function isLocalUrl(url: string) {
  try {
    const host = new URL(url.trim()).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const [a, b] = host.split('.').map(Number);
      return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
    }
    if (host.includes(':')) return host === '::1' || /^(f[cd]|fe[89ab])/.test(host);
    return host === 'localhost' || /\.(localhost|local|lan|home\.arpa)$/.test(host) || !host.includes('.');
  } catch { return false; }
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
function toBase64(bytes: Uint8Array) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Raw 16-bit mono sound with a WAV header, so the audio element can play it. */
function wav(pcm: Uint8Array, rate: number) {
  const out = new Uint8Array(44 + pcm.length), view = new DataView(out.buffer);
  const put = (at: number, s: string) => out.set([...s].map(c => c.charCodeAt(0)), at);
  put(0, 'RIFF'); view.setUint32(4, 36 + pcm.length, true); put(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  put(36, 'data'); view.setUint32(40, pcm.length, true); out.set(pcm, 44);
  return out;
}

/** An error page sent in place of sound: the whole reply reads as text. */
function looksLikeText(bytes: Uint8Array) {
  try { return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { return false; }
}

// ---------- notes ----------

const COMMON_WORDS = new Set(('a an the and or but if so of to in on at by for from with about as is are am be was were been it its this that these those there here '
  + 'what which who when where why how do does did can could should would will may might must not no any some all more most than then too very just also into over '
  + 'me my we us our you your he she his her him they them their tell say please know like want need get give show let '
  + 'de la el los las un una unos unas que qué como cómo cuando cuándo cuanto cuánto donde dónde cual cuál por para con sin sobre entre en es son ser estar está están '
  + 'fue era se lo le les te nos mi tu su sus mis tus al del este esta esto estos estas ese esa eso esos esas más mas pero muy ya sí si hay tengo tiene dime favor').split(' '));
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const plural = (one: string, many: string) => one.length >= 3 && (many === one + 's' || many === one + 'es');
const sameWord = (a: string, b: string) => a === b || plural(a, b) || plural(b, a);
function chunks(content: string, size = 2500) {
  const out = [''];
  for (let line of content.split(/(?<=\n)/)) {
    while (line) {
      if (out.at(-1)!.length && out.at(-1)!.length + line.length > size) out.push('');
      out[out.length - 1] += line.slice(0, size);
      line = line.slice(size);
    }
  }
  return out;
}

/** The pieces of notes that share the most words with the question (up to 3). */
function knowledge(db: Db, query: string) {
  const wanted = [...new Set(words(query).filter(w => w.length >= 2 && !COMMON_WORDS.has(w)))];
  if (!wanted.length) return '';
  return db.notes.flatMap(n => chunks(n.content).map(piece => {
    const here = new Set([...words(piece), ...words(n.title)]);
    return { score: wanted.filter(w => [...here].some(h => sameWord(w, h))).length, title: n.title, piece };
  })).filter(x => x.score).sort((a, b) => b.score - a.score).slice(0, 3).map(x => `### ${x.title}\n${x.piece}\n\n`).join('');
}

// ---------- the engine ----------

export function createEngine(deps: Deps) {
  const { store, fetch, open } = deps;
  const now = deps.now ?? (() => new Date());
  const wait = deps.wait ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));

  async function load(): Promise<{ db: Db; keys: Keys }> {
    const db = await store.get<Db>('db');
    return { db: db!, keys: (await store.get<Keys>('keys')) ?? {} };
  }
  // The first use fills in the starter content, and brings over the old web app's data.
  let started: Promise<void> | null = null;
  const ready = () => started ??= store.lock(async () => {
    if (await store.get('db')) return;
    const db = freshDb(deps.seed ?? {}), keys = (await store.get<Keys>('keys')) ?? {};
    if (deps.legacy) importPocket(db, keys, deps.legacy, now());
    await store.set('keys', keys);
    await store.set('db', db);
  }).catch(e => { started = null; throw e; });

  async function view() { await ready(); return load(); }
  /** One change to the saved data. If it throws, nothing is saved. */
  async function change<T>(fn: (db: Db, keys: Keys) => T | Promise<T>): Promise<T> {
    await ready();
    return store.lock(async () => {
      const { db, keys } = await load();
      const out = await fn(db, keys);
      await store.set('keys', keys);
      await store.set('db', db);
      return out;
    });
  }

  const connected = (db: Db, keys: Keys, p: string) => {
    if (!isCustom(p)) return !!keys[p];
    const url = setting(db, `url_${p}`);
    return !!url.trim() && (!!keys[p] || isLocalUrl(url));
  };
  /** Basic (the free AI) until a provider is set up, unless the person chose. */
  const mode = (db: Db, keys: Keys) => {
    const chosen = db.settings.mode;
    return chosen === 'basic' || chosen === 'advanced' ? chosen : PROVIDERS.some(p => keys[p]) ? 'advanced' : 'basic';
  };
  const validKey = (p: string) => need(p === 'image' || (PROVIDERS as readonly string[]).includes(p), `Unknown provider: ${p}`);

  const attachmentsOf = (db: Db, message: number) => db.attachments.filter(a => a.message_id === message).map(({ id, name, mime }) => ({ id, name, mime }));
  const shape = (db: Db, m: StoredMessage): Message => ({ id: m.id, role: m.role, content: m.content, provider: m.provider, created: m.created, attachments: attachmentsOf(db, m.id) });

  /** What the AI reads for a message: the text, plus the contents of attached text files. */
  async function modelText(db: Db, m: StoredMessage) {
    const files = attachmentsOf(db, m.id);
    const said = m.sent ?? m.content;
    let out = !said.trim() && files.length ? '(no text, see the attachment)' : said;
    for (const a of files) {
      if (IMAGE_TYPES.includes(a.mime)) { out += `\n[Picture attached: ${a.name}]`; continue; }
      const data = await store.get<string>(`att:${a.id}`);
      if (data === undefined) continue;
      const whole = new TextDecoder().decode(fromBase64(data));
      out += `\n\n[Attached file: ${a.name}]\n${whole.slice(0, 40_000)}${whole.length > 40_000 ? '\n[…file cut short]' : ''}\n[End of file]`;
    }
    return out;
  }

  function checkFiles(list: AttachmentIn[]) {
    need(list.length <= 6, 'You can attach up to 6 files per message.');
    return list.map(a => {
      const name = text(a.name).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120);
      let bytes: Uint8Array;
      try { bytes = fromBase64(text(a.data).trim()); } catch { throw new Error(`${name}: the file could not be read`); }
      if (IMAGE_TYPES.includes(a.mime)) {
        need(bytes.length <= 8_000_000, `${name} is too big (pictures up to 8 MB).`);
        return { name, mime: a.mime, data: a.data.trim() };
      }
      need(bytes.length <= 400_000, `${name} is too big (text files up to 400 KB).`);
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new Error(`${name} isn't a text file. Pictures and text-based files are supported.`); }
      return { name, mime: 'text/plain', data: a.data.trim() };
    });
  }

  function removeMessages(db: Db, gone: (m: StoredMessage) => boolean) {
    const ids = new Set(db.messages.filter(gone).map(m => m.id));
    const files = db.attachments.filter(a => ids.has(a.message_id));
    db.messages = db.messages.filter(m => !ids.has(m.id));
    db.attachments = db.attachments.filter(a => !ids.has(a.message_id));
    return Promise.all(files.map(a => store.del(`att:${a.id}`)));
  }
  const removeChat = async (db: Db, id: number) => {
    db.conversations = db.conversations.filter(c => c.id !== id);
    await removeMessages(db, m => m.conversation_id === id);
  };

  async function sendMessage(a: any) {
    const content = text(a.content).trim();
    const list: AttachmentIn[] = a.attachments ?? [];
    need(content || list.length, 'Message is empty');
    const files = checkFiles(list);
    // A plug-in command: the chat keeps what was typed, the AI reads what it expands to.
    const typed = text(a.shown).trim();
    const sent = typed && typed !== content ? content : undefined;
    const shown = sent === undefined ? content : typed;
    const isNew = a.conversationId === null || a.conversationId === undefined;
    const pictures: Picture[] = files.filter(f => IMAGE_TYPES.includes(f.mime));

    // Save the question and collect what the AI needs; nothing is locked while it thinks.
    const turn = await change(async (db, keys) => {
      const basic = mode(db, keys) === 'basic';
      need(!(basic && pictures.length), 'Pictures need Advanced mode (Settings → Advanced) and an AI model that can see them. Text files work in Basic mode.');
      let conv = db.conversations.find(c => c.id === a.conversationId);
      need(isNew || conv, 'That chat was deleted.');
      if (!conv) {
        conv = { id: db.nextId++, title: (shown || files[0]?.name || '').slice(0, 48), created: stamp(now()), agent_id: a.agentId ?? null };
        db.conversations.push(conv);
      }
      // The conversation's own agent wins over the request's.
      const agent = db.agents.find(x => x.id === conv.agent_id);
      let system = SYSTEM_PROMPT;
      if (agent) system = `Your name is ${agent.name}. You are ${agent.name}, the ${agent.role} agent in this app. Whenever you introduce yourself or are asked who or what you are, answer as ${agent.name}. Never call yourself N.E.X.U.S. or Nexus.\n${agent.instructions}`;
      if (a.voice) {
        system += '\n\nThe user is talking to you by voice and your reply will be read aloud. Answer in one to three short, natural sentences. No markdown, lists, emojis or links.';
        const style = text(a.style).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 400).trim();
        if (style) system += `\n\nVoice personality (stay in this character while keeping answers short): ${style}`;
      }
      // The free AI never gets connected accounts: what is in them stays with providers the person chose.
      if (!basic && setting(db, 'connectors_auto') === '1') system += toolPrompt(c => !!keys[`conn_${c}`]);
      if (a.useKnowledge) {
        let found = knowledge(db, shown);
        if (!found) {
          // A follow-up such as "tell me more" has nothing to match on: use the question before it too.
          const before = db.messages.filter(m => m.conversation_id === conv.id && m.role === 'user').at(-1)?.content;
          if (before) found = knowledge(db, `${before} ${shown}`);
        }
        if (found) system += `\n\nRelevant notes from the user's knowledge base (use them when helpful, and say when you rely on them):\n${found}`;
      }
      const message: StoredMessage = { id: db.nextId++, conversation_id: conv.id, role: 'user', content: shown, provider: null, created: stamp(now()), sent };
      db.messages.push(message);
      for (const f of files) {
        const id = db.nextId++;
        db.attachments.push({ id, message_id: message.id, name: f.name, mime: f.mime });
        await store.set(`att:${id}`, f.data);
      }
      const recent = db.messages.filter(m => m.conversation_id === conv.id).slice(-30);
      const history: Turn[] = [];
      for (const m of recent) history.push({ role: m.role, content: await modelText(db, m) });
      const models = Object.fromEntries(PROVIDERS.map(p => [p, p === 'nexai' ? setting(db, 'cloud_url') : setting(db, `model_${p}`)]));
      const urls = Object.fromEntries(PROVIDERS.map(p => [p, p === 'openrouter' ? OPENROUTER_URL : p === 'nexai' ? setting(db, 'cloud_url') : setting(db, `url_${p}`)]));
      const up = Object.fromEntries(PROVIDERS.map(p => [p, connected(db, keys, p)]));
      return { basic, conv: conv.id, messageId: message.id, history, system, preferred: agent?.provider ?? null, models, urls, up, keys: { ...keys }, order: setting(db, 'order') };
    });

    const reply = (answer: string, provider: string) => change(db => {
      need(db.conversations.some(c => c.id === turn.conv), 'That chat was deleted.');
      const m: StoredMessage = { id: db.nextId++, conversation_id: turn.conv, role: 'assistant', content: answer, provider, created: stamp(now()) };
      db.messages.push(m);
      return { conversation_id: turn.conv, message: shape(db, m) };
    });

    /** Calls one service; while the AI asks for a look-up, runs it and lets the AI go on (up to 5). */
    async function withTools(ask: (history: Turn[]) => Promise<string>) {
      const on = turn.system.includes('TOOLS (read-only'), used: string[] = [], history = [...turn.history];
      let lookups = 0;
      for (;;) {
        const answer = await ask(history);
        const call = on && lookups < 5 ? parseCall(answer) : null;
        if (call) {
          const out = await runTool(fetch, c => turn.keys[`conn_${c}`], call.name, call.args);
          if (!used.includes(pretty(call.name))) used.push(pretty(call.name));
          lookups++;
          history.push({ role: 'assistant', content: answer }, { role: 'user', content: resultMessage(call.name, out) });
          continue;
        }
        const clean = (on ? stripCall(answer) : answer) || "I couldn't finish that lookup.";
        return used.length && !a.voice ? `${clean}\n\n(Used ${used.join(', ')})` : clean;
      }
    }

    try {
      if (turn.basic) return await reply(await free(fetch, turn.system, turn.history, wait), 'basic');
      const errors: string[] = [];
      const list = candidates(PROVIDERS, text(a.provider) || 'auto', turn.preferred, turn.order, p => turn.up[p]);
      for (const p of list) {
        const key = turn.keys[p] ?? '';
        if (!key && !(isCustom(p) && turn.urls[p])) {
          need(a.provider === 'auto', `${p} isn't set up. Add it in Settings.`);
          continue;
        }
        try {
          const answer = await withTools(history => p === 'nexai'
            ? cloud(fetch, turn.urls[p], key, turn.system, history, pictures)
            : compat(fetch, turn.urls[p], turn.models[p], key, turn.system, history, pictures));
          return await reply(answer, p);
        } catch (e) { errors.push(`${p}: ${e instanceof Error ? e.message : e}`); }
      }
      need(errors.length, 'No API keys configured. Set up NexAi Cloud or a Cloud 2/3 service in Settings, or switch to Basic mode.');
      const hint = pictures.length ? '  (Pictures need an AI model that can see them. Pick one in Settings, for example a model with “vl” or “vision” in its name.)' : '';
      throw new Error(`All providers failed — ${errors.join(' | ')}${hint}`);
    } catch (e) {
      // Take back a message that got no answer, and an empty chat with it.
      await change(db => isNew ? removeChat(db, turn.conv) : removeMessages(db, m => m.id === turn.messageId).then(() => {}));
      throw e;
    }
  }

  // ---------- pictures and sound ----------

  async function download(resp: Response) {
    const mime = (resp.headers.get('content-type') ?? '').split(';')[0].trim();
    const bytes = new Uint8Array(await resp.arrayBuffer());
    need(resp.ok, `HTTP ${resp.status}: ${short(new TextDecoder().decode(bytes))}`);
    need(mime.startsWith('image/'), `the service did not return an image (${short(new TextDecoder().decode(bytes))})`);
    need(bytes.length <= 12_000_000, 'The image is too large');
    return `data:${mime};base64,${toBase64(bytes)}`;
  }

  async function generateImage(a: any) {
    const prompt = text(a.prompt).trim();
    need(prompt && Array.from(prompt).length <= 500, 'The prompt must be 1–500 characters');
    const { db, keys } = await view();
    let data: string;
    if (setting(db, 'img_mode') === 'compat') {
      const url = setting(db, 'img_url'), model = setting(db, 'img_model');
      need(url && model, 'Set the image service URL and model in Settings');
      const resp = await request(fetch, `${url}/images/generations`, post({ model, prompt, n: 1, size: '1024x1024' }, keys.image), 180_000);
      const body = await readJson(resp);
      need(resp.ok, `HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
      const item = body?.data?.[0];
      if (item?.b64_json) data = `data:image/png;base64,${item.b64_json}`;
      else {
        need(String(item?.url ?? '').startsWith('https://'), 'The service returned no image');
        data = await download(await request(fetch, item.url));
      }
    } else {
      // Free, no key. The prompt is sent to image.pollinations.ai.
      data = await download(await request(fetch, `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`));
    }
    return change(async db => {
      const meta = { id: db.nextId++, prompt, created: stamp(now()) };
      await store.set(`img:${meta.id}`, data);
      db.images.push(meta);
      return meta;
    });
  }

  async function transcribe(a: any) {
    const { db, keys } = await view();
    const source = setting(db, 'stt_source'), audio = text(a.audioB64);
    need(source !== 'browser', 'This browser cannot turn speech into text. Use Chrome, Edge or Safari, or choose a speech service in Settings → Voice.');
    let bytes: Uint8Array;
    try { bytes = fromBase64(audio); } catch { throw new Error('The recording could not be read'); }
    need(bytes.length >= 100 && bytes.length <= 3_000_000, 'The recording is empty or too long (60 seconds max)');
    if (source !== 'nexai') {
      const url = source === 'openrouter' ? OPENROUTER_URL : setting(db, `url_${source}`);
      need(url, 'Set up the Cloud service chosen for speech recognition in Settings');
      const resp = await request(fetch, `${url}/chat/completions`, post({
        model: setting(db, 'stt_model'),
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'Transcribe this audio exactly. Reply with only the words that were spoken, or nothing if there is no speech.' },
          { type: 'input_audio', input_audio: { data: audio, format: 'wav' } },
        ] }],
      }, keys[source]), 60_000);
      const body = await readJson(resp);
      need(resp.ok, `Speech recognition failed — HTTP ${resp.status}: ${short(body?.error?.message ?? 'request failed')}`);
      return text(body?.choices?.[0]?.message?.content).trim();
    }
    const base = setting(db, 'cloud_url');
    need(base && keys.nexai, 'Dictation needs NexAi Cloud. Connect it in Settings.');
    const resp = await request(fetch, `${base}/v1/stt`, { method: 'POST', headers: { Authorization: `Bearer ${keys.nexai}`, 'content-type': 'audio/wav' }, body: bytes }, 60_000);
    const body = await readJson(resp);
    need(resp.ok, `HTTP ${resp.status}: ${short(body?.message ?? body?.error ?? 'request failed')}`);
    return text(body?.text).trim();
  }

  async function synthesize(a: any) {
    const input = Array.from(text(a.text).trim()).slice(0, 2000).join('');
    need(input, 'Nothing to say');
    const { db, keys } = await view();
    need(keys.openrouter, 'Add your OpenRouter key in Settings to use this voice');
    const voice = setting(db, 'tts_voice');
    const resp = await request(fetch, `${OPENROUTER_URL}/audio/speech`, post({ model: setting(db, 'tts_model'), input, response_format: 'pcm', ...(voice ? { voice } : {}) }, keys.openrouter), 60_000);
    const type = (resp.headers.get('content-type') ?? '').toLowerCase();
    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (!resp.ok) {
      let message = 'request failed';
      try { message = JSON.parse(new TextDecoder().decode(bytes)).error.message; } catch { /* not JSON */ }
      throw new Error(`Voice service HTTP ${resp.status}: ${short(message)}`);
    }
    need(type.startsWith('audio/') && bytes.length <= 12_000_000, 'The voice service did not return audio');
    need(!looksLikeText(bytes), `The voice service returned text, not audio: ${short(new TextDecoder().decode(bytes))}`);
    const head = String.fromCharCode(...bytes.subarray(0, 4));
    const mime = head === 'RIFF' && bytes.length >= 12 ? 'audio/wav'
      : type.includes('pcm') || type.includes('l16') ? null
      : head.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ? 'audio/mpeg'
      : head === 'OggS' ? 'audio/ogg' : head === 'fLaC' ? 'audio/flac' : null;
    if (mime) return `data:${mime};base64,${toBase64(bytes)}`;
    return `data:audio/wav;base64,${toBase64(wav(bytes, Number(setting(db, 'tts_rate')) || 44_100))}`;
  }

  // ---------- settings, plug-ins, connectors ----------

  const setSetting = (a: any) => change((db, keys) => {
    const key = text(a.key), value = text(a.value).trim();
    need(KNOWN_SETTINGS.includes(key), 'Unknown setting');
    const addresses: Record<string, string> = { url_custom1: 'custom1', url_custom2: 'custom2', cloud_url: 'nexai', img_url: 'image' };
    if (key in addresses) {
      // A key was meant for the site it was saved for: it never follows the address to another one.
      const v = serviceUrl(value), old = setting(db, key);
      const site = (u: string) => { try { return new URL(u).origin; } catch { return ''; } };
      const removed = !!old && site(old) !== site(v) && !!keys[addresses[key]];
      if (removed) delete keys[addresses[key]];
      db.settings[key] = v;
      return removed;
    }
    need(key !== 'stt_source' || ['browser', 'nexai', 'openrouter', 'custom1', 'custom2'].includes(value), 'Invalid speech source');
    need(key !== 'tts_rate' || (/^\d+$/.test(value) && +value >= 8000 && +value <= 48000), 'Sample rate must be between 8000 and 48000');
    need(key !== 'tts_source' || value === 'windows' || value === 'openrouter', 'Invalid voice source');
    need(key !== 'mode' || value === 'basic' || value === 'advanced', 'Invalid mode');
    need(key !== 'img_mode' || value === 'pollinations' || value === 'compat', 'Invalid image mode');
    need((value || key.startsWith('model_custom') || key === 'img_model' || key === 'tts_voice') && value.length <= 200, 'Invalid value');
    db.settings[key] = value;
    return false;
  });

  const savePlugin = (a: any) => change(db => {
    const name = text(a.name).trim(), command = text(a.command).trim().replace(/^\/+/, '').toLowerCase();
    const description = text(a.description).trim(), target = text(a.target).trim(), kind = a.kind;
    need(name && name.length <= 60, 'Name is required (60 characters max)');
    need(/^[a-z0-9_-]{1,20}$/.test(command), 'Command must be 1–20 characters: a–z, 0–9, - or _');
    need(kind === 'prompt' || kind === 'webhook', 'Unknown plug-in type');
    need(target && target.length <= 4000, 'The template or URL is required');
    need(kind !== 'webhook' || safeHookUrl(target), 'Web hook URLs must start with https:// (or http://localhost)');
    need(description.length <= 200, 'Keep the description to 200 characters');
    need(!db.plugins.some(p => p.command === command && p.id !== a.id), 'That command already exists');
    const old = db.plugins.find(p => p.id === a.id);
    if (old) Object.assign(old, { name, command, description, kind, target });
    else db.plugins.push({ id: db.nextId++, name, command, description, kind, target, enabled: true });
  });

  async function runWebhook(a: any) {
    const { db } = await view();
    const hook = db.plugins.find(p => p.command === a.command && p.kind === 'webhook' && p.enabled);
    need(hook, 'No enabled web-hook plug-in with that command');
    need(safeHookUrl(hook.target), 'Unsafe web-hook URL');
    let resp: Response;
    try { resp = await request(fetch, hook.target, post({ command: a.command, input: a.input }), 15_000); }
    catch (e) { throw new Error(`web hook failed: ${e instanceof Error ? e.message : e}`); }
    const body = await resp.text();
    need(resp.ok, `Web hook returned HTTP ${resp.status}`);
    let out = body;
    try { const v = JSON.parse(body); out = ['text', 'result', 'output'].map(k => v[k]).find(x => typeof x === 'string') ?? body; } catch { /* plain text */ }
    return Array.from(out).slice(0, 20_000).join('');
  }

  async function connectorSetToken(a: any) {
    const spec = SPECS.find(s => s.id === a.id);
    need(spec, `Unknown connector: ${a.id}`);
    const token = text(a.token).trim();
    need(token && token.length <= 500 && !/\s/.test(token), "That doesn't look like a valid token");
    try { await checkToken(fetch, spec.id, token); }
    catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(why.startsWith('network error') ? `Couldn't reach ${spec.name} to check the token, so it was not saved. Try again.` : `${spec.name} did not accept that token (${why}).`);
    }
    await change((_, keys) => { keys[`conn_${spec.id}`] = token; });
  }

  async function cloudConnect() {
    const base = setting((await view()).db, 'cloud_url');
    need(base, 'Enter your NexAi Cloud URL first');
    let resp: Response;
    try { resp = await request(fetch, `${base}/v1/register`, { method: 'POST' }, 30_000); }
    catch (e) { throw new Error(`Could not reach the service: ${e instanceof Error ? e.message : e}`); }
    const body = await readJson(resp);
    need(resp.ok, `HTTP ${resp.status}: ${short(body?.message ?? 'registration failed')}`);
    need(body?.token, 'The service did not return a token — is this the NexAi Cloud URL?');
    await change((_, keys) => { keys.nexai = body.token; });
  }

  // ---------- mail and links ----------

  /** As a mail link wants it: everything unusual encoded, new lines as CR LF. */
  const encode = (s: string) => Array.from(new TextEncoder().encode(s), b => b === 10 ? '%0D%0A' : /[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  const mail = (to: string, subject: string, body: string) => open(`mailto:${to}?subject=${encode(subject)}&body=${encode(body)}`);

  const commands: Record<string, (args: any) => unknown> = {
    key_status: async () => { const { db, keys } = await view(); return { ...Object.fromEntries(PROVIDERS.map(p => [p, connected(db, keys, p)])), image: !!keys.image }; },
    set_key: a => { validKey(a.provider); const key = text(a.key).trim(); need(key, 'Key is empty'); return change((_, keys) => { keys[a.provider] = key; }); },
    delete_key: a => { validKey(a.provider); return change((_, keys) => { delete keys[a.provider]; }); },
    get_settings: async () => { const { db, keys } = await view(); return { ...Object.fromEntries(KNOWN_SETTINGS.map(k => [k, setting(db, k)])), mode: mode(db, keys) }; },
    set_setting: setSetting,
    cloud_connect: cloudConnect,

    list_conversations: async () => (await view()).db.conversations.slice().sort((a, b) => b.id - a.id),
    get_messages: async a => { const { db } = await view(); return db.messages.filter(m => m.conversation_id === a.conversationId).map(m => shape(db, m)); },
    delete_conversation: a => change(db => removeChat(db, a.conversationId)),
    get_attachment: async a => {
      const found = (await view()).db.attachments.find(x => x.id === a.id);
      const data = found && await store.get<string>(`att:${a.id}`);
      need(found && data !== undefined, 'Attachment not found');
      return `data:${found.mime};base64,${data}`;
    },
    send_message: sendMessage,

    list_missions: async () => (await view()).db.missions.slice().sort((a, b) => b.id - a.id),
    add_mission: a => { const title = text(a.title).trim(); need(title, 'Title is empty'); return change(db => { db.missions.push({ id: db.nextId++, title, status: 'todo', created: stamp(now()) }); }); },
    set_mission_status: a => { need(['todo', 'doing', 'done'].includes(a.status), 'Invalid status'); return change(db => { const m = db.missions.find(x => x.id === a.id); if (m) m.status = a.status; }); },
    delete_mission: a => change(db => { db.missions = db.missions.filter(x => x.id !== a.id); }),

    list_agents: async () => (await view()).db.agents,
    save_agent: a => {
      const name = text(a.name).trim(), role = text(a.role).trim(), instructions = text(a.instructions);
      need(name && role, 'Name and role are required');
      need(instructions.length <= 20_000, 'Instructions are too long');
      need(a.provider === 'auto' || (PROVIDERS as readonly string[]).includes(a.provider), `Unknown provider: ${a.provider}`);
      return change(db => {
        const old = db.agents.find(x => x.id === a.id);
        if (old) Object.assign(old, { name, role, instructions, provider: a.provider });
        else db.agents.push({ id: db.nextId++, name, role, instructions, provider: a.provider });
      });
    },
    delete_agent: a => change(db => {
      db.agents = db.agents.filter(x => x.id !== a.id);
      for (const c of db.conversations) if (c.agent_id === a.id) c.agent_id = null;
    }),

    list_notes: async () => (await view()).db.notes.slice().sort((a, b) => b.id - a.id),
    save_note: a => {
      const title = text(a.title).trim(), content = text(a.content);
      need(title, 'Title is empty');
      need(new TextEncoder().encode(content).length <= 200_000, 'Note is too large (200 KB max)');
      return change(db => {
        const old = db.notes.find(x => x.id === a.id);
        if (old) Object.assign(old, { title, content });
        else db.notes.push({ id: db.nextId++, title, content, created: stamp(now()) });
      });
    },
    delete_note: a => change(db => { db.notes = db.notes.filter(x => x.id !== a.id); }),

    generate_image: generateImage,
    list_images: async () => (await view()).db.images.slice().sort((a, b) => b.id - a.id),
    get_image: async a => { const data = await store.get<string>(`img:${a.id}`); need(data, 'Image not found'); return data; },
    delete_image: a => change(async db => { db.images = db.images.filter(x => x.id !== a.id); await store.del(`img:${a.id}`); }),

    transcribe,
    synthesize,

    list_plugins: async () => (await view()).db.plugins,
    save_plugin: savePlugin,
    set_plugin_enabled: a => change(db => { const p = db.plugins.find(x => x.id === a.id); if (p) p.enabled = !!a.enabled; }),
    delete_plugin: a => change(db => { db.plugins = db.plugins.filter(x => x.id !== a.id); }),
    run_webhook: runWebhook,

    connector_status: async () => {
      const { keys } = await view();
      return SPECS.map(s => ({ ...s, kind: 'token', connected: !!keys[`conn_${s.id}`], one_click: false, tools: TOOLS.filter(t => t.conn === s.id).map(t => t.name) }));
    },
    connector_set_token: connectorSetToken,
    connector_disconnect: a => { need(SPECS.some(s => s.id === a.id), `Unknown connector: ${a.id}`); return change((_, keys) => { delete keys[`conn_${a.id}`]; }); },
    cancel_sign_in: () => {},
    google_save_client: () => { throw new Error(NOT_HERE); },
    google_connect: () => { throw new Error(NOT_HERE); },
    github_connect: () => { throw new Error(NOT_HERE); },

    // The free AI needs no sign-in, and a web page is always the newest version once reloaded.
    basic_status: () => true,
    basic_sign_in: () => {},
    update_check: () => null,
    update_install: () => {},

    feedback_address: () => FEEDBACK_TO,
    feedback_send: a => mail(FEEDBACK_TO, text(a.subject).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120), text(a.body).slice(0, 1500)),
    remote_password_address: () => PASSWORD_TO,
    remote_password_request: a => {
      const name = text(a.name).replace(/[\u0000-\u001f\u007f]/g, '').trim();
      need(/\p{L}/u.test(name), 'Please type your name first.');
      need(name.length <= 80, 'That name is too long.');
      mail(PASSWORD_TO, `Remote test machines: password request from ${name}`, `Hi,\n\nMy name is ${name}.\n\nI would like the password for the N.E.X.U.S. remote test machines.\n\nThanks`);
    },
    open_test_machines: a => {
      if (!a.system) return open(MACHINES);
      need(['windows', 'mac-27', 'linux-x64'].includes(a.system), 'Unknown test machine');
      open(`${MACHINES}?system=${a.system}`);
    },

    get_stats: async () => {
      const { db, keys } = await view();
      return {
        cpu: 0, memory: 0, storage: await (deps.usage?.() ?? 0),
        conversations: db.conversations.length, messages: db.messages.length,
        missions_open: db.missions.filter(m => m.status !== 'done').length, missions_total: db.missions.length,
        providers_connected: PROVIDERS.filter(p => connected(db, keys, p)).length,
      };
    },
  };

  return async function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<any> {
    const run = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
    need(run, `Unknown command: ${cmd}`);
    return run(args);
  };
}
