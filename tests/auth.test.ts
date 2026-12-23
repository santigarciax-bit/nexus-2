import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccount, hasAccount, listAccounts, removeAccount, resetPassword, signIn, type Store } from '../src/auth.ts';

function memory(): Store & { all(): string } {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, all: () => [...m.values()].join() };
}
const open = async (r: Awaited<ReturnType<typeof createAccount>>) => { assert.ok(r.ok, r.ok ? '' : r.error); return r; };
const seal = async (key: CryptoKey, text: string) => crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, new TextEncoder().encode(text));
const unseal = async (key: CryptoKey, data: ArrayBuffer) => new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, data));

test('the first account takes over what is already on the device; later ones start empty', async () => {
  const store = memory();
  assert.equal(hasAccount(store), false);
  const ada = await open(await createAccount(store, ' Ada ', 'correct horse'));
  const bob = await open(await createAccount(store, 'Bob', 'battery staple'));
  assert.equal(ada.session.name, 'Ada');
  assert.equal(ada.session.first, true);
  assert.equal(bob.session.first, false);
  assert.notEqual(ada.session.id, bob.session.id);
});

test('signing in gives the same data key back, and one account cannot read another', async () => {
  const store = memory();
  const ada = await open(await createAccount(store, 'Ada', 'correct horse'));
  await open(await createAccount(store, 'Bob', 'battery staple'));
  const sealed = await seal(ada.session.key, 'secret');
  const again = await signIn(store, 'ada', 'correct horse');
  assert.ok(again.ok);
  assert.equal(await unseal(again.session.key, sealed), 'secret');
  const bob = await signIn(store, 'Bob', 'battery staple');
  assert.ok(bob.ok);
  await assert.rejects(unseal(bob.session.key, sealed));
});

test('a wrong password or name is refused with the same message', async () => {
  const store = memory();
  await createAccount(store, 'Ada', 'correct horse');
  const no = { ok: false, error: 'Wrong name or password.' };
  assert.deepEqual(await signIn(store, 'Ada', 'wrong horse'), no);
  assert.deepEqual(await signIn(store, 'Bob', 'correct horse'), no);
});

test('the recovery code sets a new password and keeps the data', async () => {
  const store = memory();
  const ada = await open(await createAccount(store, 'Ada', 'correct horse'));
  assert.match(ada.recoveryCode, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  const sealed = await seal(ada.session.key, 'secret');
  const reset = await resetPassword(store, 'Ada', ada.recoveryCode.toLowerCase().replaceAll('-', ' '), 'new password 9');
  assert.ok(reset.ok);
  assert.equal(await unseal(reset.session.key, sealed), 'secret');
  assert.equal((await signIn(store, 'Ada', 'correct horse')).ok, false);
  assert.ok((await signIn(store, 'Ada', 'new password 9')).ok);
});

test('a wrong recovery code changes nothing', async () => {
  const store = memory();
  await createAccount(store, 'Ada', 'correct horse');
  assert.deepEqual(await resetPassword(store, 'Ada', 'AAAAA-AAAAA-AAAAA-AAAAA', 'new password 9'), { ok: false, error: 'That name and recovery code do not match.' });
  assert.ok((await signIn(store, 'Ada', 'correct horse')).ok);
});

test('neither the password nor the recovery code is stored', async () => {
  const store = memory();
  const ada = await open(await createAccount(store, 'Ada', 'correct horse'));
  assert.ok(!store.all().includes('correct horse'));
  assert.ok(!store.all().includes(ada.recoveryCode));
  assert.ok(!store.all().includes(ada.recoveryCode.replaceAll('-', '')));
});

test('names must be new, and a name and 8 characters are required', async () => {
  const store = memory();
  assert.deepEqual(await createAccount(store, '   ', 'correct horse'), { ok: false, error: 'Enter a name.' });
  assert.deepEqual(await createAccount(store, 'Ada', 'short'), { ok: false, error: 'Use a password of at least 8 characters.' });
  await createAccount(store, 'Ada', 'correct horse');
  assert.deepEqual(await createAccount(store, 'ADA', 'let me in please'), { ok: false, error: 'That name is taken on this device. Sign in instead.' });
});

test('it says so when the device will not save the account', async () => {
  const full: Store = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  assert.deepEqual(await createAccount(full, 'Ada', 'correct horse'), { ok: false, error: 'This device would not save the account.' });
});

test('it says so when a save that takes a moment fails, also on password reset', async () => {
  const failing = { ok: false, error: 'This device would not save the account.' };
  const full: Store = { getItem: () => null, setItem: async () => { throw new Error('disk full'); } };
  assert.deepEqual(await createAccount(full, 'Ada', 'correct horse'), failing);
  const store = memory();
  const ada = await open(await createAccount(store, 'Ada', 'correct horse'));
  const readOnly: Store = { getItem: store.getItem, setItem: async () => { throw new Error('disk full'); } };
  assert.deepEqual(await resetPassword(readOnly, 'Ada', ada.recoveryCode, 'new password 9'), failing);
});

test('the session carries the 32-byte data key, the same after sign-in and reset', async () => {
  const store = memory();
  const ada = await open(await createAccount(store, 'Ada', 'correct horse'));
  assert.equal(ada.session.raw.length, 32);
  const again = await signIn(store, 'Ada', 'correct horse');
  const reset = await resetPassword(store, 'Ada', ada.recoveryCode, 'new password 9');
  assert.ok(again.ok && reset.ok);
  assert.deepEqual(again.session.raw, ada.session.raw);
  assert.deepEqual(reset.session.raw, ada.session.raw);
});

test('the admin list shows names and who came first, and nothing secret', async () => {
  const store = memory();
  await createAccount(store, 'Ada', 'correct horse');
  await createAccount(store, 'Bob', 'let me in please');
  const list = listAccounts(store);
  assert.deepEqual(list.map(a => [a.name, a.first]), [['Ada', true], ['Bob', false]]);
  assert.deepEqual(Object.keys(list[0]).sort(), ['first', 'id', 'name']);
});

test('removing an account takes its sign-in away, but never the first account', async () => {
  const store = memory();
  await createAccount(store, 'Ada', 'correct horse');
  await createAccount(store, 'Bob', 'let me in please');
  const [ada, bob] = listAccounts(store);
  await removeAccount(store, bob.id);
  await removeAccount(store, ada.id);
  assert.deepEqual(listAccounts(store).map(a => a.name), ['Ada']);
  assert.equal((await signIn(store, 'Bob', 'let me in please')).ok, false);
  assert.equal((await signIn(store, 'Ada', 'correct horse')).ok, true);
});
