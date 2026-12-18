import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../src/web/store.ts';
import { adoptPlainData, encryptedStore, accountPrefs } from '../src/web/secureStore.ts';

const key = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const text = (v: unknown) => new TextDecoder().decode((v as { data: ArrayBuffer }).data);

test('records are unreadable where they are kept and come back unchanged', async () => {
  const inner = memoryStore(), secure = encryptedStore(inner, await key());
  const value = { notes: [{ content: 'my secret note' }], n: 3 };
  await secure.set('db', value);
  assert.ok(!text(await inner.get('db')).includes('secret'));
  assert.deepEqual(await secure.get('db'), value);
  assert.equal(await secure.get('missing'), undefined);
  await secure.del('db');
  assert.equal(await inner.get('db'), undefined);
});

test('another key cannot read them, and a record cannot be moved to another name', async () => {
  const inner = memoryStore(), secure = encryptedStore(inner, await key());
  await secure.set('keys', { openrouter: 'sk-test' });
  await assert.rejects(encryptedStore(inner, await key()).get('keys'));
  await inner.set('db', await inner.get('keys'));
  await assert.rejects(secure.get('db'));
});

test('data saved before accounts existed is moved into the first account', async () => {
  const plain = memoryStore(), secure = encryptedStore(memoryStore(), await key());
  const db = { attachments: [{ id: 7 }], images: [{ id: 9 }], notes: ['kept'] };
  await plain.set('db', db); await plain.set('keys', { openrouter: 'sk-test' });
  await plain.set('att:7', 'file'); await plain.set('img:9', 'picture');
  await adoptPlainData(plain, secure);
  assert.deepEqual(await secure.get('db'), db);
  assert.deepEqual(await secure.get('keys'), { openrouter: 'sk-test' });
  assert.equal(await secure.get('att:7'), 'file');
  assert.equal(await secure.get('img:9'), 'picture');
  for (const name of ['db', 'keys', 'att:7', 'img:9']) assert.equal(await plain.get(name), undefined);
});

test('nothing is deleted if copying fails', async () => {
  const plain = memoryStore();
  await plain.set('db', { attachments: [], images: [] });
  const broken = { ...memoryStore(), set: async () => { throw new Error('out of space'); } };
  await assert.rejects(adoptPlainData(plain, broken));
  assert.ok(await plain.get('db'));
});

test('an account keeps its own personas, encrypted', async () => {
  const inner = memoryStore(), k = await key();
  const prefs = await accountPrefs(encryptedStore(inner, k));
  prefs.setItem('p', 'my private persona');
  assert.equal(prefs.getItem('p'), 'my private persona');
  await prefs.saved();
  assert.ok(!text(await inner.get('prefs')).includes('private'));
  assert.equal((await accountPrefs(encryptedStore(inner, k))).getItem('p'), 'my private persona');
  assert.equal(prefs.getItem('other'), null);
});
