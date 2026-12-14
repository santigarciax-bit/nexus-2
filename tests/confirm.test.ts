import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { askConfirm, onQuestion, type Question } from '../src/confirm.ts';

function box() {
  let showing: Question | null = null;
  const close = onQuestion(q => { showing = q; });
  return { now: () => showing as Question | null, close };
}

test('the answer given in the box is the answer the screen gets', async () => {
  const b = box();
  const yes = askConfirm('Delete it?');
  assert.equal(b.now()?.message, 'Delete it?');
  assert.equal(b.now()?.action, 'Delete');
  b.now()!.answer(true);
  assert.equal(await yes, true);
  assert.equal(b.now(), null);
  const no = askConfirm('Import it?', 'Import');
  assert.equal(b.now()?.action, 'Import');
  b.now()!.answer(false);
  assert.equal(await no, false);
  b.close();
});

test('a new question answers the earlier one with no', async () => {
  const b = box();
  const first = askConfirm('First?');
  const second = askConfirm('Second?');
  assert.equal(await first, false);
  assert.equal(b.now()?.message, 'Second?');
  b.now()!.answer(true);
  assert.equal(await second, true);
  b.close();
});

test('nothing is deleted when there is no box to ask in, or it goes away', async () => {
  assert.equal(await askConfirm('Delete it?'), false);
  const b = box();
  const open = askConfirm('Delete it?');
  b.close();
  assert.equal(await open, false);
});

// The iPhone, iPad and Mac web view never shows these, and answers "no" by itself.
test('no screen uses the web view confirm, alert or prompt boxes', () => {
  const src = new URL('../src/', import.meta.url);
  const using = readdirSync(src).filter(f => /\.tsx?$/.test(f))
    .filter(f => /\bwindow\.(confirm|alert|prompt)\s*\(/.test(readFileSync(new URL(f, src), 'utf8')));
  assert.deepEqual(using, []);
});
