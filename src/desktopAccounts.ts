// The installed app keeps accounts and their encrypted databases on the Rust side (src-tauri/src/vault.rs).
import type { Session, Store } from './auth.ts';
import type { Store as Records } from './web/store.ts';

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export async function desktopAccountStore(invoke: Invoke): Promise<Store> {
  let text = await invoke<string>('accounts_load');
  return {
    getItem: () => text || null,
    setItem: async (_key, value) => { await invoke('accounts_save', { text: value }); text = value; },
  };
}

export const openDesktopAccount = (invoke: Invoke, { id, raw, first }: Session) =>
  invoke<void>('open_account', { id, key: Array.from(raw), first });

/** Where the account's small choices are kept: a row in its own database. */
export const desktopPrefs = (invoke: Invoke): Pick<Records, 'get' | 'set'> => ({
  get: async <T>() => {
    const text = await invoke<string>('prefs_load');
    return text ? (JSON.parse(text) as T) : undefined;
  },
  set: async (_name, value) => { await invoke('prefs_save', { text: JSON.stringify(value) }); },
});
