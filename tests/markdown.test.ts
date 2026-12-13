import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parseMarkdown } from '../src/markdown.ts';

const t = (v: string) => ({ t: 'text', v });

test('bold, italic and inline code become formatting, not symbols', () => {
  assert.deepEqual(parseMarkdown('a **big** *small* `x*y` end'), [{ t: 'p', c: [
    t('a '), { t: 'bold', c: [t('big')] }, t(' '), { t: 'italic', c: [t('small')] }, t(' '), { t: 'code', v: 'x*y' }, t(' end'),
  ] }]);
});

test('arithmetic and names with underscores are left alone', () => {
  assert.deepEqual(parseMarkdown('2 * 3 * 4 and my_file_name'), [{ t: 'p', c: [t('2 * 3 * 4 and my_file_name')] }]);
});

test('headings, lists and paragraphs', () => {
  assert.deepEqual(parseMarkdown('## Plan\n\n- one\n  - two\n\n3. three\n4. four\nafter'), [
    { t: 'h', level: 2, c: [t('Plan')] },
    { t: 'ul', items: [{ depth: 0, c: [t('one')] }, { depth: 1, c: [t('two')] }] },
    { t: 'ol', start: 3, items: [{ depth: 0, c: [t('three')] }, { depth: 0, c: [t('four')] }] },
    { t: 'p', c: [t('after')] },
  ]);
});

test('line breaks inside a paragraph are kept', () => {
  assert.deepEqual(parseMarkdown('one\ntwo'), [{ t: 'p', c: [t('one\ntwo')] }]);
});

test('code blocks keep their contents exactly, even when unfinished', () => {
  assert.deepEqual(parseMarkdown('```js\n**not bold**\n  indented\n```'), [{ t: 'code', v: '**not bold**\n  indented' }]);
  assert.deepEqual(parseMarkdown('```\nstill typing'), [{ t: 'code', v: 'still typing' }]);
});

test('tables stay lined up as a block', () => {
  assert.deepEqual(parseMarkdown('| a | b |\n|---|---|\n| 1 | 2 |'), [{ t: 'code', v: '| a | b |\n|---|---|\n| 1 | 2 |' }]);
});

test('links and pictures are shown as text with the address, never loaded or clickable', () => {
  assert.deepEqual(parseMarkdown('[docs](https://x.test/a) ![pic](https://x.test/p.png?q=1) <img src=x>'), [{ t: 'p', c: [
    t('docs (https://x.test/a) pic (https://x.test/p.png?q=1) <img src=x>'),
  ] }]);
});

test('no screen code uses a text pattern that older Mac web views cannot read', () => {
  const src = new URL('../src/', import.meta.url);
  for (const name of readdirSync(src).filter(n => /\.tsx?$/.test(n))) {
    assert.doesNotMatch(readFileSync(new URL(name, src), 'utf8'), /\(\?<[=!]/, `${name} uses lookbehind (needs macOS 13.3)`);
  }
});
