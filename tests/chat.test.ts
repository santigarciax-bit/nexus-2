import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canReadAloud, filesThatFit, restoreDraft, isSendKey, showsSend } from '../src/chatLogic.ts';

test('a reply is shown when you stayed on the chat that sent it', () => {
  assert.equal(showsSend({ view: 1, conv: 7 }, { view: 1, conv: 7 }), true);
  assert.equal(showsSend({ view: 1, conv: null }, { view: 1, conv: null }), true);
});

test('a reply does not pull you back after you opened another chat', () => {
  assert.equal(showsSend({ view: 1, conv: 7 }, { view: 2, conv: 3 }), false);
  assert.equal(showsSend({ view: 1, conv: null }, { view: 2, conv: null }), false);
});

test('a reply is shown when you came back to the chat that sent it', () => {
  assert.equal(showsSend({ view: 1, conv: 7 }, { view: 3, conv: 7 }), true);
});

test('files past the limit are left out and counted', () => {
  assert.deepEqual(filesThatFit(0, [1, 2, 3, 4, 5, 6, 7, 8], 6), { take: [1, 2, 3, 4, 5, 6], skipped: 2 });
  assert.deepEqual(filesThatFit(5, [1, 2], 6), { take: [1], skipped: 1 });
  assert.deepEqual(filesThatFit(6, [1], 6), { take: [], skipped: 1 });
  assert.deepEqual(filesThatFit(1, [1], 6), { take: [1], skipped: 0 });
});

test('Enter sends; Shift+Enter and typing-method composition do not', () => {
  assert.equal(isSendKey({ key: 'Enter', shiftKey: false }), true);
  assert.equal(isSendKey({ key: 'Enter', shiftKey: true }), false);
  assert.equal(isSendKey({ key: 'Enter', shiftKey: false, isComposing: true }), false);
  assert.equal(isSendKey({ key: 'a', shiftKey: false }), false);
});

test('a message that failed goes back in the box without overwriting a newer draft', () => {
  assert.equal(restoreDraft('the failed one', ''), 'the failed one');
  assert.equal(restoreDraft('the failed one', '  '), 'the failed one');
  assert.equal(restoreDraft('the failed one', 'typed since'), 'the failed one\n\ntyped since');
});

test('on a phone Return starts a new line, because the keyboard has no Shift+Enter; the send button sends', () => {
  assert.equal(isSendKey({ key: 'Enter', shiftKey: false }, true), false);
  assert.equal(isSendKey({ key: 'Enter', shiftKey: false }, false), true);
});

test('reading aloud is offered when there is a system voice or an OpenRouter voice', () => {
  assert.equal(canReadAloud(true, 'windows'), true);
  assert.equal(canReadAloud(false, 'openrouter'), true); // Android: no system voice in the web view
  assert.equal(canReadAloud(false, 'windows'), false);
});
