import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitForEmail, linkLength } from '../src/feedbackText.ts';

const info = '\n\n---\nN.E.X.U.S. 0.1.7 · advanced mode · Windows NT 10.0';

test('a short message goes through unchanged', () => {
  assert.deepEqual(fitForEmail('hello', info), { body: 'hello' + info, cut: false });
});

test('a long message is shortened so the version details still arrive', () => {
  const r = fitForEmail('a'.repeat(3000), info);
  assert.equal(r.cut, true);
  assert.ok(Array.from(r.body).length <= 1500, 'the app keeps only 1500 characters');
  assert.ok(r.body.endsWith(info));
  assert.ok(r.body.includes('[cut'));
});

test('text in other alphabets is cut to what a mail link can carry, without splitting a character', () => {
  const r = fitForEmail('漢😀'.repeat(600), info);
  assert.equal(r.cut, true);
  assert.ok(linkLength(r.body) <= 1900);
  assert.ok(r.body.endsWith(info));
  assert.doesNotThrow(() => encodeURIComponent(r.body));
});
