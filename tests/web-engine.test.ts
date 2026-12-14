// The web app's engine: what the desktop app does in Rust, done in the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine, type Deps } from '../src/web/engine.ts';
import { memoryStore } from '../src/web/store.ts';

type Sent = { url: string; headers: Headers; body: any; method: string };

function setup(more: Partial<Deps> = {}, answer: (sent: Sent) => Response | Promise<Response> = () => say('ok')) {
  const calls: Sent[] = [], opened: string[] = [];
  const store = more.store ?? memoryStore();
  const fetch = (async (url: unknown, init: RequestInit = {}) => {
    const raw = init.body;
    let body: any = raw;
    if (typeof raw === 'string') { try { body = JSON.parse(raw); } catch { body = raw; } }
    const sent = { url: String(url), headers: new Headers(init.headers), body, method: init.method ?? 'GET' };
    calls.push(sent);
    return answer(sent);
  }) as typeof globalThis.fetch;
  const invoke = createEngine({ fetch, open: url => opened.push(url), wait: async () => {}, ...more, store });
  return { invoke, calls, opened, store };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const say = (text: string) => json({ choices: [{ message: { content: text } }] });
const ask = (content: string, more: Record<string, unknown> = {}) => ({ conversationId: null, content, provider: 'auto', agentId: null, useKnowledge: false, voice: false, style: null, attachments: [], shown: null, ...more });
const FREE = 'https://text.pollinations.ai/openai';

test('every command the screens use has an answer in the browser', async () => {
  const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
  const names = [...api.matchAll(/call<[^(]*\('([a-z_]+)'/g)].map(m => m[1]);
  assert.ok(names.length > 40, `only found ${names.length} commands`);
  const { invoke } = setup();
  for (const name of names) {
    const failure = await invoke(name, {}).then(() => '', e => String(e));
    assert.doesNotMatch(failure, /Unknown command/, name);
  }
});

test('without keys the web app starts in Basic mode, and a saved key starts it in Advanced', async () => {
  const fresh = setup();
  assert.equal((await fresh.invoke('get_settings')).mode, 'basic');
  const keyed = setup();
  await keyed.invoke('set_key', { provider: 'openrouter', key: '  sk-test  ' });
  assert.equal((await keyed.invoke('get_settings')).mode, 'advanced');
  await keyed.invoke('set_setting', { key: 'mode', value: 'basic' });
  assert.equal((await keyed.invoke('get_settings')).mode, 'basic');
});

test('a new browser gets the starter agents and plug-ins', async () => {
  const { invoke } = setup();
  assert.deepEqual((await invoke('list_agents')).map((a: any) => a.name), ['Atlas', 'Nova', 'Cipher']);
  assert.deepEqual((await invoke('list_plugins')).map((p: any) => p.command), ['summarize', 'translate', 'explain', 'rewrite']);
});

test('built-in settings are filled in once and never over a choice', async () => {
  const store = memoryStore();
  const seed = { url_custom1: 'https://openrouter.ai/api/v1', model_custom1: 'free-model', not_a_setting: 'x' };
  const first = setup({ store, seed });
  const s = await first.invoke('get_settings');
  assert.equal(s.url_custom1, seed.url_custom1);
  assert.equal(s.not_a_setting, undefined);
  await first.invoke('set_setting', { key: 'model_custom1', value: 'mine' });
  assert.equal((await setup({ store, seed }).invoke('get_settings')).model_custom1, 'mine');
});

test('missions, agents and notes can be added, changed and removed', async () => {
  const { invoke } = setup();
  await invoke('add_mission', { title: '  Ship it  ' });
  const [m] = await invoke('list_missions');
  assert.equal(m.title, 'Ship it');
  assert.equal(m.status, 'todo');
  assert.match(m.created, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  await invoke('set_mission_status', { id: m.id, status: 'done' });
  assert.equal((await invoke('list_missions'))[0].status, 'done');
  await assert.rejects(invoke('set_mission_status', { id: m.id, status: 'later' }), /Invalid status/);
  await invoke('delete_mission', { id: m.id });
  assert.equal((await invoke('list_missions')).length, 0);

  await invoke('save_agent', { id: null, name: 'Sol', role: 'Tutor', instructions: 'Teach.', provider: 'auto' });
  const sol = (await invoke('list_agents')).at(-1);
  await invoke('save_agent', { id: sol.id, name: 'Sol', role: 'Coach', instructions: 'Coach.', provider: 'openrouter' });
  assert.equal((await invoke('list_agents')).at(-1).role, 'Coach');
  await assert.rejects(invoke('save_agent', { id: null, name: ' ', role: 'x', instructions: '', provider: 'auto' }), /required/);
  await invoke('delete_agent', { id: sol.id });
  assert.equal((await invoke('list_agents')).length, 3);

  await invoke('save_note', { id: null, title: 'Older', content: 'a' });
  await invoke('save_note', { id: null, title: 'Newer', content: 'b' });
  assert.deepEqual((await invoke('list_notes')).map((n: any) => n.title), ['Newer', 'Older']);
  await assert.rejects(invoke('save_note', { id: null, title: '', content: 'x' }), /Title is empty/);
});

test('a change that fails leaves the saved data as it was', async () => {
  const { invoke } = setup();
  await assert.rejects(invoke('save_plugin', { id: null, name: 'Again', command: '/Summarize', description: '', kind: 'prompt', target: 'x' }), /already exists/);
  assert.equal((await invoke('list_plugins')).length, 4);
  await assert.rejects(invoke('save_plugin', { id: null, name: 'Hook', command: 'hook', description: '', kind: 'webhook', target: 'http://example.com' }), /https/);
});

test('changes made at the same moment are all kept', async () => {
  const { invoke } = setup();
  await Promise.all([1, 2, 3, 4, 5].map(n => invoke('add_mission', { title: `m${n}` })));
  assert.equal((await invoke('list_missions')).length, 5);
});

test('a key stays with the site it was saved for', async () => {
  const { invoke } = setup();
  await invoke('set_setting', { key: 'url_custom1', value: 'https://a.example/v1' });
  await invoke('set_key', { provider: 'custom1', key: 'k1' });
  assert.equal(await invoke('set_setting', { key: 'url_custom1', value: 'https://a.example/v2/' }), false);
  assert.equal((await invoke('key_status')).custom1, true);
  assert.equal(await invoke('set_setting', { key: 'url_custom1', value: 'https://b.example/v1' }), true);
  assert.equal((await invoke('key_status')).custom1, false);
  await assert.rejects(invoke('set_setting', { key: 'url_custom1', value: 'http://b.example' }), /https/);
  await assert.rejects(invoke('set_setting', { key: 'nonsense', value: 'x' }), /Unknown setting/);
});

test('Basic mode asks the free AI with the chat so far and saves the answer', async () => {
  let n = 0;
  const { invoke, calls } = setup({}, () => say(`answer ${++n}`));
  const first = await invoke('send_message', ask('Hello there'));
  assert.equal(first.message.content, 'answer 1');
  assert.equal(first.message.provider, 'basic');
  const second = await invoke('send_message', ask('And again', { conversationId: first.conversation_id }));
  assert.equal(second.conversation_id, first.conversation_id);
  assert.equal(calls[1].url, FREE);
  assert.equal(calls[1].headers.get('authorization'), null);
  assert.deepEqual(calls[1].body.messages.slice(1).map((m: any) => [m.role, m.content]), [['user', 'Hello there'], ['assistant', 'answer 1'], ['user', 'And again']]);
  assert.equal((await invoke('list_conversations'))[0].title, 'Hello there');
  assert.equal((await invoke('get_messages', { conversationId: first.conversation_id })).length, 4);
});

test('a long chat is trimmed to what the free AI accepts, newest words kept', async () => {
  const { invoke, calls } = setup({}, () => say('y'.repeat(6000)));
  await invoke('save_note', { id: null, title: 'zebra facts', content: 'zebra '.repeat(3000) });
  let id: number | null = null;
  for (let i = 0; i < 6; i++) id = (await invoke('send_message', ask(`zebra question ${i} ` + 'x'.repeat(3000), { conversationId: id, useKnowledge: true }))).conversation_id;
  const sent = calls.at(-1)!.body.messages;
  assert.ok(JSON.stringify(sent).length < 16000, String(JSON.stringify(sent).length));
  assert.match(sent.at(-1).content, /^zebra question 5 /);
  assert.equal(sent[0].role, 'system');
  await assert.rejects(invoke('send_message', ask('z'.repeat(20000))), /too long/);
});

test('a message that gets no answer is not kept', async () => {
  const { invoke } = setup({}, () => json({ error: { message: 'busy' } }, 503));
  await assert.rejects(invoke('send_message', ask('lost?')), /free AI/);
  assert.equal((await invoke('list_conversations')).length, 0);
});

test('Basic mode takes text files but not pictures', async () => {
  const { invoke, calls } = setup();
  const data = btoa('line one');
  await assert.rejects(invoke('send_message', ask('see', { attachments: [{ name: 'a.png', mime: 'image/png', data }] })), /Advanced/);
  const r = await invoke('send_message', ask('read this', { attachments: [{ name: 'a.txt', mime: 'text/plain', data }] }));
  assert.match(calls.at(-1)!.body.messages.at(-1).content, /\[Attached file: a\.txt\]\nline one/);
  const [mine] = await invoke('get_messages', { conversationId: r.conversation_id });
  assert.equal(await invoke('get_attachment', { id: mine.attachments[0].id }), `data:text/plain;base64,${data}`);
});

test('Advanced mode uses the key and model, and moves on when a service fails', async () => {
  const { invoke, calls } = setup({}, sent => sent.url.startsWith('https://openrouter.ai') ? say('from openrouter') : json({ error: { message: 'down' } }, 500));
  await invoke('set_setting', { key: 'url_custom1', value: 'https://a.example/v1' });
  await invoke('set_setting', { key: 'model_custom1', value: 'first' });
  await invoke('set_key', { provider: 'custom1', key: 'k1' });
  await invoke('set_key', { provider: 'openrouter', key: 'k2' });
  await invoke('set_setting', { key: 'order', value: 'custom1,openrouter' });
  const r = await invoke('send_message', ask('hi'));
  assert.equal(r.message.provider, 'openrouter');
  assert.deepEqual(calls.map(c => [c.url, c.headers.get('authorization')]), [['https://a.example/v1/chat/completions', 'Bearer k1'], ['https://openrouter.ai/api/v1/chat/completions', 'Bearer k2']]);
  await assert.rejects(invoke('send_message', ask('hi', { provider: 'custom1' })), /custom1: HTTP 500: down/);
  await assert.rejects(invoke('send_message', ask('hi', { provider: 'nexai' })), /isn't set up/);
});

test('an agent and matching notes reach the AI', async () => {
  const { invoke, calls } = setup();
  await invoke('set_key', { provider: 'openrouter', key: 'k' });
  await invoke('save_note', { id: null, title: 'Pets', content: 'The cat is called Miso.' });
  const atlas = (await invoke('list_agents'))[0];
  await invoke('send_message', ask('What is the cat called?', { agentId: atlas.id, useKnowledge: true }));
  const system = calls[0].body.messages[0].content;
  assert.match(system, /Your name is Atlas/);
  assert.match(system, /Miso/);
});

test('the AI can look things up in a connected account, and only that', async () => {
  let turn = 0;
  const { invoke, calls } = setup({}, sent => {
    if (sent.url === 'https://api.github.com/user') return json({ login: 'me' });
    if (sent.url.startsWith('https://api.github.com/user/repos')) return json([{ full_name: 'me/app', description: 'An app' }]);
    return say(++turn === 1 ? '<tool>{"name":"github_my_repos","args":{}}</tool>' : 'You have me/app.');
  });
  await invoke('set_key', { provider: 'openrouter', key: 'k' });
  await invoke('connector_set_token', { id: 'github', token: 'ghp_x' });
  const r = await invoke('send_message', ask('list my repos'));
  assert.equal(r.message.content, 'You have me/app.\n\n(Used GitHub)');
  assert.match(calls.at(-1)!.body.messages.at(-1).content, /me\/app.*An app/s);
  const list = await invoke('connector_status');
  assert.deepEqual(list.map((c: any) => c.id), ['github', 'notion', 'linear', 'slack']);
  assert.equal(list[0].connected, true);
  await invoke('connector_disconnect', { id: 'github' });
  assert.equal((await invoke('connector_status'))[0].connected, false);
});

test('a token the service refuses is not saved', async () => {
  const { invoke } = setup({}, () => json({ message: 'Bad credentials' }, 401));
  await assert.rejects(invoke('connector_set_token', { id: 'github', token: 'nope' }), /did not accept/);
  assert.equal((await invoke('connector_status'))[0].connected, false);
});

test('Slack gets its token in the form body, so the browser may send it', async () => {
  const { invoke, calls } = setup({}, () => json({ ok: true }));
  await invoke('connector_set_token', { id: 'slack', token: 'xoxb-1' });
  assert.equal(calls[0].headers.get('authorization'), null);
  assert.match(String(calls[0].body), /token=xoxb-1/);
});

test('speech goes to the chosen service, and raw sound comes back playable', async () => {
  const { invoke, calls } = setup({}, sent => sent.url.endsWith('/audio/speech')
    ? new Response(new Uint8Array([0, 1, 2, 3, 250, 251]), { headers: { 'content-type': 'audio/pcm' } })
    : say(' hello '));
  await invoke('set_key', { provider: 'openrouter', key: 'k' });
  await invoke('set_setting', { key: 'stt_source', value: 'openrouter' });
  assert.equal(await invoke('transcribe', { audioB64: 'A'.repeat(400) }), 'hello');
  assert.equal(calls[0].body.messages[0].content[1].type, 'input_audio');
  const url: string = await invoke('synthesize', { text: 'Hi' });
  assert.match(url, /^data:audio\/wav;base64,/);
  const wav = Buffer.from(url.split(',')[1], 'base64');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.length, 44 + 6);
});

test('a picture is made, kept and removed', async () => {
  const { invoke, calls } = setup({}, () => new Response(new Uint8Array([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } }));
  const meta = await invoke('generate_image', { prompt: 'a fox / in snow?' });
  assert.match(calls[0].url, /^https:\/\/image\.pollinations\.ai\/prompt\/a%20fox%20%2F%20in%20snow%3F\?/);
  assert.equal(await invoke('get_image', { id: meta.id }), 'data:image/jpeg;base64,/9j/');
  await invoke('delete_image', { id: meta.id });
  assert.equal((await invoke('list_images')).length, 0);
});

test('a web hook gets the text and its reply is read', async () => {
  const { invoke, calls } = setup({}, () => json({ result: 'done' }));
  await invoke('save_plugin', { id: null, name: 'Hook', command: 'hook', description: '', kind: 'webhook', target: 'https://example.com/h' });
  assert.equal(await invoke('run_webhook', { command: 'hook', input: 'text' }), 'done');
  assert.deepEqual(calls[0].body, { command: 'hook', input: 'text' });
});

test('feedback and the test machines open in the mail app or a new tab', async () => {
  const { invoke, opened } = setup();
  await invoke('feedback_send', { subject: 'A & B', body: 'line1\nline2' });
  assert.equal(opened[0], 'mailto:santi.garciax@icloud.com?subject=A%20%26%20B&body=line1%0D%0Aline2');
  await invoke('open_test_machines', { system: 'windows' });
  assert.equal(opened[1], 'https://santigarciax-bit.github.io/nexus-2/remote.html?system=windows');
  await assert.rejects(invoke('open_test_machines', { system: 'https://evil.example' }), /Unknown/);
  await assert.rejects(invoke('remote_password_request', { name: '123' }), /name/);
});

test('what was saved in the old web app is brought over once', async () => {
  const old: Record<string, unknown> = {
    'nexus-pocket-settings-v2': { mode: 'advanced', model: 'old/model', cloudUrl: 'https://cloud.example', cloudToken: 'ct', customUrl: 'https://c1.example/v1', customModel: 'm1', customKey: 'k1', order: ['custom1', 'cloud'] },
    'nexus-pocket-threads': [{ id: 'b', title: 'Second', updated: 2000, messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }, { role: 'assistant', content: 'boom', error: true }] }, { id: 'a', title: 'First', updated: 1000, messages: [{ role: 'user', content: 'hi' }] }],
    'nexus-pocket-missions': [{ id: 'm', title: 'Old mission', status: 'doing', created: 0 }],
    'nexus-pocket-agents': [{ id: 'g', name: 'Mine', role: 'Helper', instructions: 'Help.' }],
    'nexus-pocket-notes': [{ id: 'n', title: 'Old note', content: 'text', updated: 0 }],
    'nexus-pocket-plugins': [{ id: 'p', kind: 'prompt', name: 'Poem Maker', value: 'Write a poem about {{input}}' }],
  };
  const legacy = (key: string) => key === 'nexus-pocket-openrouter-key' ? 'or-key' : key in old ? JSON.stringify(old[key]) : null;
  const store = memoryStore();
  const { invoke } = setup({ store, legacy });
  assert.deepEqual((await invoke('list_conversations')).map((c: any) => c.title), ['Second', 'First']);
  const chats = await invoke('list_conversations');
  assert.deepEqual((await invoke('get_messages', { conversationId: chats[0].id })).map((m: any) => m.content), ['q', 'a']);
  assert.equal((await invoke('list_missions'))[0].status, 'doing');
  assert.ok((await invoke('list_agents')).some((a: any) => a.name === 'Mine'));
  assert.equal((await invoke('list_notes'))[0].title, 'Old note');
  assert.ok((await invoke('list_plugins')).some((p: any) => p.command === 'poem-maker'));
  const s = await invoke('get_settings');
  assert.equal(s.mode, 'advanced');
  assert.equal(s.model_openrouter, 'old/model');
  assert.equal(s.url_custom1, 'https://c1.example/v1');
  assert.equal(s.cloud_url, 'https://cloud.example');
  assert.match(s.order, /^custom1,nexai/);
  const keys = await invoke('key_status');
  assert.deepEqual([keys.openrouter, keys.custom1, keys.nexai], [true, true, true]);
  assert.equal((await setup({ store, legacy }).invoke('list_missions')).length, 1);
});
