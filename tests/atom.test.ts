import { test } from 'node:test';
import assert from 'node:assert/strict';

(globalThis as any).__ATOM_URL__ = 'https://atom.example.workers.dev/';
const { free, ATOM_URL, FREE_URL } = await import('../src/web/ai.ts');

const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
const history = [{ role: 'user', content: 'who won the match today?' }];
const wait = async () => {};

test('Atom URL has no trailing slash', () => {
  assert.equal(ATOM_URL, 'https://atom.example.workers.dev');
});

test('Basic mode asks Atom 1 BigBang first', async () => {
  const urls: string[] = [];
  const fetch = (async (url: string) => { urls.push(url); return ok('from atom'); }) as unknown as typeof globalThis.fetch;
  assert.equal(await free(fetch, 'sys', history, wait), 'from atom');
  assert.deepEqual(urls, ['https://atom.example.workers.dev/v1/chat/completions']);
});

test('Basic mode falls back to the public free AI when Atom is down', async () => {
  const urls: string[] = [];
  const fetch = (async (url: string) => {
    urls.push(url);
    return url === FREE_URL ? ok('from free ai') : new Response('{"error":{"message":"down"}}', { status: 502 });
  }) as unknown as typeof globalThis.fetch;
  assert.equal(await free(fetch, 'sys', history, wait), 'from free ai');
  assert.deepEqual(urls, ['https://atom.example.workers.dev/v1/chat/completions', FREE_URL]);
});

test('the model picked in the app is sent to Atom, and the list of models is loaded', async () => {
  const { ATOM_MODEL_KEY, atomModels } = await import('../src/web/ai.ts');
  const store = new Map<string, string>([[ATOM_MODEL_KEY, 't-rex']]);
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null };
  let sent: any = null;
  const fetch = (async (_url: string, init: any) => { sent = JSON.parse(init.body); return ok('ok'); }) as unknown as typeof globalThis.fetch;
  await free(fetch, 'sys', history, wait);
  assert.equal(sent.model, 't-rex');

  const models = [{ id: 'bigbang', name: 'Atom 1 BigBang', blurb: 'x', vision: false }];
  const listFetch = (async (url: string) => { assert.equal(url, 'https://atom.example.workers.dev/v1/models'); return new Response(JSON.stringify({ models })); }) as unknown as typeof globalThis.fetch;
  assert.deepEqual(await atomModels(listFetch), models);
  delete (globalThis as any).localStorage;
});
