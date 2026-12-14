// Where the web app keeps its data: a few named records in the browser's database.
export type Store = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** Runs one change at a time, so two changes never overwrite each other. */
  lock<T>(fn: () => Promise<T>): Promise<T>;
};

function queue() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>) => {
    const next = last.then(fn, fn);
    last = next.catch(() => {});
    return next;
  };
}

export function memoryStore(): Store {
  const data = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    set: async (key, value) => { data.set(key, structuredClone(value)); },
    del: async key => { data.delete(key); },
    lock: queue(),
  };
}

export function browserStore(name = 'nexus-web'): Store {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('data');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = null; reject(new Error('This browser would not open its storage. Private windows may block it.')); };
  });
  const run = async <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest) => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('data', mode);
      const req = work(tx.objectStore('data'));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = tx.onabort = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? 'This browser is out of space for the app. Delete some pictures or chats.' : 'Saving in this browser failed.'));
    });
  };
  const inTab = queue();
  return {
    get: <T>(key: string) => run<T | undefined>('readonly', s => s.get(key)),
    set: async (key, value) => { await run('readwrite', s => s.put(value, key)); },
    del: async key => { await run('readwrite', s => s.delete(key)); },
    // Web Locks also keep two open tabs apart.
    lock: <T>(fn: () => Promise<T>) => inTab(() => navigator.locks ? navigator.locks.request(name, fn) as Promise<T> : fn()),
  };
}
