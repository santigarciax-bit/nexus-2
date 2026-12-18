// An account's saved data on the web: every record encrypted with the account's key.
import type { Store } from './store.ts';
import type { Db } from './db.ts';

type Sealed = { iv: Uint8Array; data: ArrayBuffer };

export function encryptedStore(inner: Store, key: CryptoKey): Store {
  // The record's name is part of the check, so one record cannot be swapped in for another.
  const params = (name: string, iv: Uint8Array) => ({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) });
  return {
    get: async <T>(name: string) => {
      const sealed = await inner.get<Sealed>(name);
      if (!sealed) return undefined;
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(params(name, sealed.iv), key, sealed.data))) as T;
    },
    set: async (name, value) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      await inner.set(name, { iv, data: await crypto.subtle.encrypt(params(name, iv), key, new TextEncoder().encode(JSON.stringify(value))) });
    },
    del: name => inner.del(name),
    lock: fn => inner.lock(fn),
  };
}

/** Moves data saved before there were accounts into one. Nothing is deleted until everything is copied. */
export async function adoptPlainData(plain: Store, secure: Store): Promise<void> {
  await plain.lock(async () => {
    const db = await plain.get<Db>('db');
    if (!db) return;
    const names = ['db', 'keys', ...(db.attachments ?? []).map(a => `att:${a.id}`), ...(db.images ?? []).map(i => `img:${i.id}`)];
    for (const name of names) {
      const value = await plain.get(name);
      if (value !== undefined) await secure.set(name, value);
    }
    for (const name of names) await plain.del(name);
  });
}

/** Small settings that are read at once (custom personas): held in memory, saved encrypted. */
export async function accountPrefs(secure: Pick<Store, 'get' | 'set'>) {
  const values = (await secure.get<Record<string, string>>('prefs')) ?? {};
  let saving: Promise<unknown> = Promise.resolve();
  return {
    getItem: (name: string): string | null => values[name] ?? null,
    setItem: (name: string, value: string) => {
      values[name] = value;
      saving = saving.then(() => secure.set('prefs', values)).catch(() => {});
    },
    saved: () => saving,
  };
}
