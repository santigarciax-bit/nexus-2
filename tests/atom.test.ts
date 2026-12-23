import { test } from 'node:test';
import assert from 'node:assert/strict';

(globalThis as any).__ATOM_URL__ = 'https://atom.example.workers.dev/';
const { atom, ATOM_URL, ATOM_MODEL_KEY, atomModels, atomTranscribe } = await import('../src/web/ai.ts');

const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
const history = [{ role: 'user', content: 'who won the match today?' }];
/** A fetch that keeps what it was asked. */
function recorder(answer: () => Response = () => ok('from atom')) {
  const calls: { url: string; body: any; headers: Headers }[] = [];
  const fetch = (async (url: string, init: any = {}) => { calls.push({ url, body: init.body && JSON.parse(init.body), headers: new Headers(init.headers) }); return answer(); }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

test('Atom URL has no trailing slash', () => {
  assert.equal(ATOM_URL, 'https://atom.example.workers.dev');
});

test('a chat goes to Atom with the instructions and the chat so far, and no key', async () => {
  const { fetch, calls } = recorder();
  assert.equal(await atom(fetch, 'sys', history), 'from atom');
  assert.deepEqual(calls.map(c => c.url), ['https://atom.example.workers.dev/v1/chat/completions']);
  assert.deepEqual(calls[0].body.messages, [{ role: 'system', content: 'sys' }, ...history]);
  assert.equal(calls[0].headers.get('Authorization'), null);
  assert.equal('search' in calls[0].body, false);
});

test('when Atom cannot answer, the error shows: no other service is asked', async () => {
  const { fetch, calls } = recorder(() => new Response('{"error":{"message":"down"}}', { status: 502 }));
  await assert.rejects(atom(fetch, 'sys', history), /down/);
  assert.equal(calls.length, 1);
});

test('after a look-up in a connected account, Atom is told not to search the web with it', async () => {
  const { fetch, calls } = recorder();
  await atom(fetch, 'sys', history, [], true);
  assert.equal(calls[0].body.search, false);
});

test('the model picked in the app is sent to Atom, and the list of models is loaded', async () => {
  const store = new Map<string, string>([[ATOM_MODEL_KEY, 't-rex']]);
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null };
  const { fetch, calls } = recorder();
  await atom(fetch, 'sys', history);
  assert.equal(calls[0].body.model, 't-rex');
  delete (globalThis as any).localStorage;

  const models = [{ id: 'bigbang', name: 'Atom 1 BigBang', blurb: 'x', vision: false }];
  const list = recorder(() => new Response(JSON.stringify({ models })));
  assert.deepEqual(await atomModels(list.fetch), models);
  assert.equal(list.calls[0].url, 'https://atom.example.workers.dev/v1/models');
});

test('speech is turned into words by Atom', async () => {
  const { fetch, calls } = recorder(() => new Response(JSON.stringify({ text: ' hello ' })));
  assert.equal(await atomTranscribe(fetch, 'QUJD'), 'hello');
  assert.deepEqual([calls[0].url, calls[0].body], ['https://atom.example.workers.dev/v1/audio/transcriptions', { audio: 'QUJD' }]);
});
