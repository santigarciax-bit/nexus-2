/**
 * Per-phone-number conversation threads, stored in conversations.json next to this file.
 * Each caller gets a persistent 5-digit ID like 45690 and their own message history.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const FILE = join(dir, 'conversations.json');

export interface Turn { role: 'user' | 'assistant'; content: string }

interface Thread {
  id: number;       // generated 5-digit-ish ID, e.g. 45690
  phone: string;
  turns: Turn[];
  updated: string;
}

interface Store { threads: Thread[]; nextId: number }

function load(): Store {
  if (!existsSync(FILE)) return { threads: [], nextId: 10000 };
  try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return { threads: [], nextId: 10000 }; }
}

function save(store: Store) {
  writeFileSync(FILE, JSON.stringify(store, null, 2));
}

export function getThread(phone: string): Thread {
  const store = load();
  let thread = store.threads.find(t => t.phone === phone);
  if (!thread) {
    thread = { id: store.nextId++, phone, turns: [], updated: new Date().toISOString() };
    store.threads.push(thread);
    save(store);
  }
  return thread;
}

export function addTurn(phone: string, role: 'user' | 'assistant', content: string): Thread {
  const store = load();
  let thread = store.threads.find(t => t.phone === phone);
  if (!thread) {
    thread = { id: store.nextId++, phone, turns: [], updated: new Date().toISOString() };
    store.threads.push(thread);
  }
  thread.turns.push({ role, content });
  // Keep the last 20 turns to stay within AI context limits
  if (thread.turns.length > 20) thread.turns = thread.turns.slice(-20);
  thread.updated = new Date().toISOString();
  save(store);
  return thread;
}

export function clearThread(phone: string) {
  const store = load();
  const thread = store.threads.find(t => t.phone === phone);
  if (thread) { thread.turns = []; thread.updated = new Date().toISOString(); save(store); }
}
