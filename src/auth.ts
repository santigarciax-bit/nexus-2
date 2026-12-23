// Accounts kept on this device: no server. Used by the web app and the installed app alike.
// Each account has a random data key. It is stored twice, locked with the password and with a recovery code
// (both through a slow hash), so neither is ever saved and a forgotten password does not lose the data.

/** localStorage on the web; in the installed app, a file the app writes, so saving can take a moment. */
export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void | Promise<void> }
/** `raw` is the data key itself, which the installed app's database side needs. */
export interface Session { id: string; name: string; key: CryptoKey; raw: Uint8Array; first: boolean }
type Locked = { salt: string; iv: string; data: string };
type Account = { id: string; name: string; first: boolean; password: Locked; recovery: Locked };
type Result = { ok: true; session: Session } | { ok: false; error: string };

const ACCOUNTS = 'nexus_accounts';
const WRONG = 'Wrong name or password.';
const NO_MATCH = 'That name and recovery code do not match.';
const UNSAFE = 'This page cannot check passwords. Open the app over https.';
const UNSAVED = 'This device would not save the account.';
/** 32 characters without the look-alikes I, O, 0 and 1: 20 of them are 100 bits. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function lockKey(secret: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function lock(secret: string, raw: Uint8Array): Promise<Locked> {
  const salt = random(16), iv = random(12);
  return { salt: b64(salt), iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await lockKey(secret, salt), raw)) };
}

/** The data key, or null when the secret is wrong. */
async function unlock(secret: string, box: Locked): Promise<Uint8Array | null> {
  const key = await lockKey(secret, bytes(box.salt));
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.data))); }
  catch { return null; }
}

const session = async (a: Account, raw: Uint8Array): Promise<Session> =>
  ({ id: a.id, name: a.name, first: a.first, raw, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) });

function read(store: Store): Account[] {
  try {
    const v = JSON.parse(store.getItem(ACCOUNTS) ?? '[]');
    return Array.isArray(v) ? v.filter(a => a && typeof a.id === 'string' && typeof a.name === 'string' && a.password && a.recovery) : [];
  } catch { return []; }
}

const find = (accounts: Account[], name: string) => accounts.find(a => a.name.toLowerCase() === name.trim().toLowerCase());
const short = (password: string) => password.length < 8;
const SHORT = 'Use a password of at least 8 characters.';
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const hasAccount = (store: Store): boolean => read(store).length > 0;

export const listAccounts = (store: Store) => read(store).map(({ id, name, first }) => ({ id, name, first }));

/** For the admin. The first account is the admin's own, so it stays. */
export async function removeAccount(store: Store, id: string) {
  await store.setItem(ACCOUNTS, JSON.stringify(read(store).filter(a => a.first || a.id !== id)));
}

export async function createAccount(store: Store, rawName: string, password: string): Promise<{ ok: true; recoveryCode: string; session: Session } | { ok: false; error: string }> {
  const name = rawName.trim();
  if (!name) return { ok: false, error: 'Enter a name.' };
  if (short(password)) return { ok: false, error: SHORT };
  const accounts = read(store);
  if (find(accounts, name)) return { ok: false, error: 'That name is taken on this device. Sign in instead.' };
  try {
    const raw = random(32);
    const code = [...random(20)].map(n => ALPHABET[n % 32]).join('');
    const account: Account = { id: [...random(8)].map(n => n.toString(16).padStart(2, '0')).join(''), name, first: accounts.length === 0, password: await lock(password, raw), recovery: await lock(code, raw) };
    await store.setItem(ACCOUNTS, JSON.stringify([...accounts, account]));
    return { ok: true, session: await session(account, raw), recoveryCode: code.match(/.{5}/g)!.join('-') };
  } catch { return { ok: false, error: UNSAVED }; }
}

export async function signIn(store: Store, name: string, password: string): Promise<Result> {
  const account = find(read(store), name);
  if (!account) return { ok: false, error: WRONG };
  try {
    const raw = await unlock(password, account.password);
    return raw ? { ok: true, session: await session(account, raw) } : { ok: false, error: WRONG };
  } catch { return { ok: false, error: UNSAFE }; }
}

export async function resetPassword(store: Store, name: string, code: string, password: string): Promise<Result> {
  const accounts = read(store), account = find(accounts, name);
  if (short(password)) return { ok: false, error: SHORT };
  if (!account) return { ok: false, error: NO_MATCH };
  try {
    const raw = await unlock(tidy(code), account.recovery);
    if (!raw) return { ok: false, error: NO_MATCH };
    account.password = await lock(password, raw);
    try { await store.setItem(ACCOUNTS, JSON.stringify(accounts)); } catch { return { ok: false, error: UNSAVED }; }
    return { ok: true, session: await session(account, raw) };
  } catch { return { ok: false, error: UNSAFE }; }
}
