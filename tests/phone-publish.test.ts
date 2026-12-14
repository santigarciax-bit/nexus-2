import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const workflow = read('../.github/workflows/mobile.yml');
const page = read('../docs/index.html');
/** One job of the workflow: everything from its key up to the next job. */
const job = (name: string) => workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z]+:\\n|$)`))?.[1] ?? '';

test('every file the website links to is uploaded when the apps are published', () => {
  const upload = job('publish').match(/gh release upload phones [^\n]*/)?.[0] ?? '';
  const linked = [...page.matchAll(/releases\/download\/phones\/([^"'<]+)/g)].map(m => m[1]);
  assert.ok(linked.length > 0, 'no phone links on the page');
  for (const file of linked) assert.ok(upload.includes(`files/${file}`), `${file} is not uploaded`);
  assert.match(upload, /--clobber/);
});

test('nothing is published unless both builds passed', () => {
  assert.match(job('publish'), /^    needs: \[android, ios\]$/m);
  assert.doesNotMatch(job('publish'), /always\(\)|!cancelled\(\)|failure\(\)/);
});

test('publishing happens for a published version release, or a run from main that asks for it', () => {
  assert.match(workflow, /\n  release:\n    types: \[published\]\n/);
  assert.match(job('publish'), /^    if: github\.event_name == 'release' \|\| \(inputs\.publish && github\.ref == 'refs\/heads\/main'\)$/m);
  // A pre-release (such as the "phones" one itself) or another kind of tag builds nothing.
  for (const name of ['android', 'ios']) {
    assert.match(job(name), /^    if: github\.event_name != 'release' \|\| \(!github\.event\.release\.prerelease && startsWith\(github\.event\.release\.tag_name, 'v'\)\)$/m);
  }
});

test('only the publishing job may change the repository', () => {
  assert.equal(workflow.match(/contents: write/g)?.length, 1);
  assert.match(job('publish'), /contents: write/);
});
