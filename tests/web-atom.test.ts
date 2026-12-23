// Atom 1 is the only AI in the web and phone app, pictures included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../src/web/store.ts';

(globalThis as any).__ATOM_URL__ = 'https://atom.example.workers.dev/';
const { createEngine } = await import('../src/web/engine.ts');

const CHAT = 'https://atom.example.workers.dev/v1/chat/completions';
const PICTURE = { name: 'a.jpg', mime: 'image/jpeg', data: 'AQID' };

type Sent = { url: string; headers: Headers; body: any };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const say = (text: string) => json({ choices: [{ message: { content: text } }] });

function setup(answer: (sent: Sent) => Response = () => say('from atom')) {
  const calls: Sent[] = [];
  const fetch = (async (url: unknown, init: RequestInit = {}) => {
    const sent = { url: String(url), headers: new Headers(init.headers), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
    calls.push(sent);
    return answer(sent);
  }) as typeof globalThis.fetch;
  const invoke = createEngine({ fetch, open: () => {}, wait: async () => {}, store: memoryStore() });
  return { invoke, calls };
}
const ask = (content: string, more: Record<string, unknown> = {}) => ({ conversationId: null, content, provider: 'auto', agentId: null, useKnowledge: false, voice: false, style: null, attachments: [], shown: null, ...more });
const parts = (text: string) => [{ type: 'text', text: `${text}\n[Picture attached: a.jpg]` }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQID' } }];

test('whatever an old chat or agent asks for, Atom answers with the chosen model', async () => {
  (globalThis as any).localStorage = { getItem: () => 't-rex' };
  const { invoke, calls } = setup();
  await invoke('set_key', { provider: 'openrouter', key: 'sk-test' });
  for (const provider of ['auto', 'openrouter', 'atom']) {
    const reply = await invoke('send_message', ask('hello', { provider }));
    assert.deepEqual([reply.message.content, reply.message.provider], ['from atom', 'atom'], provider);
  }
  delete (globalThis as any).localStorage;
  assert.ok(calls.every(call => call.url === CHAT && call.body.model === 't-rex' && !call.headers.get('Authorization')));
});

test('Atom is sent the picture', async () => {
  const { invoke, calls } = setup();
  await invoke('send_message', ask('what is this?', { attachments: [PICTURE] }));
  assert.deepEqual(calls.map(call => call.url), [CHAT]);
  assert.deepEqual(calls[0].body.messages.at(-1).content, parts('what is this?'));
});

test('a picture that gets no answer shows the error and is taken back', async () => {
  const { invoke, calls } = setup(() => json({ error: { message: 'busy' } }, 429));
  await assert.rejects(invoke('send_message', ask('what is this?', { attachments: [PICTURE] })), /busy/);
  assert.deepEqual(calls.map(call => call.url), [CHAT]);
  assert.deepEqual(await invoke('list_conversations'), []);
});

// ---------- pictures made in the chat ----------

const call = (name: string, args: unknown) => say(`<tool>${JSON.stringify({ name, args })}</tool>`);
const PNG = () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } });
/** Atom answers with each reply in turn; the picture service always draws. */
function script(...replies: Response[]) {
  return setup(sent => sent.url.startsWith('https://image.pollinations.ai/') ? PNG() : sent.url === CHAT ? replies.shift() ?? say('done') : json({}));
}

test('a picture Atom makes is shown under its reply', async () => {
  const { invoke, calls } = script(call('make_picture', { prompt: 'a red fox' }), say('Here is your fox.'));
  const reply = await invoke('send_message', ask('draw a fox'));
  assert.equal(reply.message.content, 'Here is your fox.');
  assert.equal(reply.message.attachments.length, 1);
  assert.equal(await invoke('get_attachment', { id: reply.message.attachments[0].id }), 'data:image/png;base64,iVBORw==');
  assert.equal((await invoke('list_images')).length, 1);
  const chats = calls.filter(c => c.url === CHAT);
  assert.ok(chats[0].body.messages[0].content.includes('make_picture'));
  assert.equal(chats[1].body.search, false, 'what a tool said is never searched for');
});

test('voice is offered no tools', async () => {
  const { invoke, calls } = script(say('hi'));
  await invoke('send_message', ask('hello', { voice: true }));
  assert.ok(!calls[0].body.messages[0].content.includes('make_picture'));
});

test('a broken tool request is sent back, and a failure after a picture keeps the picture', async () => {
  const broken = script(say('<tool>{"name": "make_picture", oops</tool>'), say('Sorry, here you go.'));
  assert.equal((await broken.invoke('send_message', ask('draw'))).message.content, 'Sorry, here you go.');
  const fails = script(call('make_picture', { prompt: 'x' }), json({ error: { message: 'busy' } }, 429));
  const reply = await fails.invoke('send_message', ask('draw x'));
  assert.equal(reply.message.attachments.length, 1);
  assert.match(reply.message.content, /busy/);
});

test('after reading an account, no picture description is sent anywhere', async () => {
  const { invoke, calls } = script(call('github_my_repos', {}), call('make_picture', { prompt: 'what was read' }), say('No picture.'));
  await invoke('connector_set_token', { id: 'github', token: 'ghp_test_only' });
  await invoke('set_setting', { key: 'connectors_auto', value: '1' });
  const reply = await invoke('send_message', ask('draw my notifications'));
  assert.equal((reply.message.attachments ?? []).length, 0);
  assert.ok(calls.some(c => c.url.startsWith('https://api.github.com/')), 'the account was read');
  assert.ok(!calls.some(c => c.url.startsWith('https://image.pollinations.ai/')));
});

test('a request tagged with the tool name draws the picture too', async () => {
  const { invoke } = script(say('<make_picture>{"prompt":"a red fox"}</make_picture>'), say('Here is your fox.'));
  const reply = await invoke('send_message', ask('draw a fox'));
  assert.equal(reply.message.content, 'Here is your fox.');
  assert.equal(reply.message.attachments.length, 1);
});
