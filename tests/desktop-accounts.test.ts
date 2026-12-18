import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccount, signIn } from '../src/auth.ts';
import { desktopAccountStore, desktopPrefs, openDesktopAccount } from '../src/desktopAccounts.ts';

/** Stands in for the app's Rust side. */
function app() {
  const calls: [string, unknown][] = [];
  const saved = { accounts: '', prefs: '' };
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    calls.push([command, args]);
    if (command === 'accounts_save') saved.accounts = args!.text as string;
    if (command === 'prefs_save') saved.prefs = args!.text as string;
    return (command === 'accounts_load' ? saved.accounts : command === 'prefs_load' ? saved.prefs : undefined) as T;
  };
  return { invoke, calls, saved };
}

test('accounts made in the app are kept by the app and found again after a restart', async () => {
  const rust = app();
  const first = await createAccount(await desktopAccountStore(rust.invoke), 'Ada', 'correct horse');
  assert.ok(first.ok);
  assert.ok(rust.saved.accounts.includes('Ada'));
  const afterRestart = await signIn(await desktopAccountStore(rust.invoke), 'Ada', 'correct horse');
  assert.ok(afterRestart.ok);
});

test('opening an account sends its id, key and whether it is the first', async () => {
  const rust = app();
  await openDesktopAccount(rust.invoke, { id: 'abc', name: 'Ada', first: true, raw: new Uint8Array([1, 2, 3]), key: undefined as unknown as CryptoKey });
  assert.deepEqual(rust.calls, [['open_account', { id: 'abc', key: [1, 2, 3], first: true }]]);
});

test('saved choices go into the account database', async () => {
  const rust = app();
  const prefs = desktopPrefs(rust.invoke);
  assert.equal(await prefs.get('prefs'), undefined);
  await prefs.set('prefs', { 'nexus-persona': 'sage' });
  assert.deepEqual(await prefs.get('prefs'), { 'nexus-persona': 'sage' });
});
