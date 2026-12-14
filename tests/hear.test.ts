// Voice without a key: the browser turns speech into words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startHearing, type RecognizerClass } from '../src/hear.ts';

let last: Fake;
class Fake {
  lang = ''; interimResults = false; continuous = true; aborted = false; stopped = false;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() { last = this; }
  start() {}
  stop() { this.stopped = true; this.onend?.(); }
  abort() { this.aborted = true; this.onerror?.({ error: 'aborted' }); this.onend?.(); }
  hear(...parts: [string, boolean][]) { this.onresult?.({ results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
  fail(error: string) { this.onerror?.({ error }); this.onend?.(); }
}
const Rec = Fake as unknown as RecognizerClass;

test('the words heard come back when the sentence ends', async () => {
  const shown: string[] = [];
  const h = startHearing(Rec, 'en-US', t => shown.push(t));
  assert.equal(last.lang, 'en-US');
  assert.equal(last.continuous, false);
  last.hear(['what time', false]);
  last.hear(['what time is it', true]);
  last.onend?.();
  assert.equal(await h.done, 'what time is it');
  assert.deepEqual(shown, ['what time', 'what time is it']);
});

test('words not yet marked final are not lost', async () => {
  const h = startHearing(Rec, 'en-US');
  last.hear(['open the', true], ['pod bay doors', false]);
  h.stop();
  assert.equal(await h.done, 'open the pod bay doors');
});

test('silence and cancelling give nothing', async () => {
  const quiet = startHearing(Rec, 'en-US');
  last.fail('no-speech');
  assert.equal(await quiet.done, null);
  const gone = startHearing(Rec, 'en-US');
  last.hear(['half a', false]);
  gone.cancel();
  assert.equal(await gone.done, null);
  assert.equal(last.aborted, true);
});

test('problems are explained in plain words', async () => {
  for (const [error, expected] of [['not-allowed', /microphone/i], ['service-not-allowed', /Safari/], ['network', /reach/], ['language-not-supported', /language/]] as const) {
    const h = startHearing(Rec, 'en-US');
    last.fail(error);
    await assert.rejects(h.done, expected, error);
  }
});

test('a browser that refuses to start says so', async () => {
  class Broken extends Fake { start() { throw new Error('already started'); } }
  await assert.rejects(startHearing(Broken as unknown as RecognizerClass, 'en-US').done, /already started/);
});
