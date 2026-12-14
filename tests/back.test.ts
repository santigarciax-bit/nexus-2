import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackStack } from '../src/backStack.ts';

function setup() {
  const log: string[] = [];
  const jobs: (() => void)[] = [];
  const stack = createBackStack({ pushState: () => { log.push('push'); }, go: (n?: number) => { log.push(`go ${n}`); } }, fn => { jobs.push(fn); });
  const flush = () => { while (jobs.length) jobs.shift()!(); };
  return { stack, log, flush };
}

test('Back closes what is open, newest first, and then has nothing left to close', () => {
  const { stack, log, flush } = setup();
  const closed: string[] = [];
  stack.open(() => closed.push('page')); flush();
  stack.open(() => closed.push('menu')); flush();
  assert.deepEqual(log, ['push', 'push']);
  stack.popped(); flush();
  stack.popped(); flush();
  stack.popped(); flush();
  assert.deepEqual(closed, ['menu', 'page']);
  assert.deepEqual(log, ['push', 'push']);
});

test('closing on screen takes its history entry away without closing anything else', () => {
  const { stack, log, flush } = setup();
  const closed: string[] = [];
  stack.open(() => closed.push('page')); flush();
  const menuClosed = stack.open(() => closed.push('menu')); flush();
  menuClosed(); flush();
  assert.deepEqual(log, ['push', 'push', 'go -1']);
  stack.popped(); flush(); // the browser reporting our own go
  assert.deepEqual(closed, []);
  stack.popped(); flush(); // the real Back button
  assert.deepEqual(closed, ['page']);
});

test('the menu closing as a page opens leaves the history alone', () => {
  const { stack, log, flush } = setup();
  const menuClosed = stack.open(() => {}); flush();
  menuClosed();
  stack.open(() => {});
  flush();
  assert.deepEqual(log, ['push']);
});

test('something opened while our own go is still on its way gets its entry afterwards', () => {
  const { stack, log, flush } = setup();
  const closed: string[] = [];
  const first = stack.open(() => closed.push('first')); flush();
  first(); flush();
  stack.open(() => closed.push('second')); flush();
  assert.deepEqual(log, ['push', 'go -1']);
  stack.popped(); flush();
  assert.deepEqual(log, ['push', 'go -1', 'push']);
  stack.popped(); flush();
  assert.deepEqual(closed, ['second']);
});
