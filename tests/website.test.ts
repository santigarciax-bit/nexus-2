import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const page = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/mobile.yml', import.meta.url), 'utf8');
/** The script that picks the main download button (the first plain <script> on the page). */
const script = page.match(/<script>([\s\S]*?)<\/script>/)![1];
const RELEASE = 'https://github.com/santigarciax-bit/nexus-2/releases/download/phones/';

/** Runs the page's script as a visitor's browser would, before GitHub has answered. */
async function visit(userAgent: string, platform: string, maxTouchPoints: number) {
  const elements: Record<string, { innerHTML: string; textContent: string }> = {};
  const byId = (id: string) => (elements[id] ??= { innerHTML: '', textContent: '' });
  vm.runInNewContext(script, {
    document: { getElementById: byId, createElement: () => ({ getContext: () => null }) },
    navigator: { userAgent, platform, maxTouchPoints },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => new Promise(() => {}),
  });
  await new Promise(done => setImmediate(done));
  return { button: byId('cta').innerHTML, note: byId('dl-sub').innerHTML + byId('dl-sub').textContent };
}

test('an Android visitor gets a button that downloads the app', async () => {
  const { button } = await visit('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140.0 Mobile', 'Linux armv81', 5);
  assert.match(button, new RegExp(`href="${RELEASE}NEXUS-android\\.apk"`));
});

test('an iPhone visitor is sent to the web app, with no iOS file to download', async () => {
  const { button } = await visit('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', 'iPhone', 5);
  assert.match(button, /href="\.\/app\/"/);
  assert.match(button, /iPhone and iPad/);
  assert.doesNotMatch(button, /\.ipa/);
});

test('an iPad that calls itself a Mac is still sent to the web app', async () => {
  const { button, note } = await visit('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', 'MacIntel', 5);
  assert.match(button, /href="\.\/app\/"/);
  assert.doesNotMatch(button + note, /Apple Silicon/);
});

test('a Mac is still offered the Mac downloads', async () => {
  const { button } = await visit('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', 'MacIntel', 0);
  assert.match(button, /Apple Silicon/);
});

test('the page offers no iPhone or iPad file', () => {
  assert.doesNotMatch(page, /NEXUS-ios|\.ipa/);
});

test('the phone downloads are listed outside the table that gets rebuilt with desktop files', () => {
  const desktopTable = page.match(/<table id="tbl">[\s\S]*?<\/table>/)![0];
  for (const file of ['NEXUS-android.apk']) {
    assert.ok(page.includes(`href="${RELEASE}${file}"`), `no link to ${file}`);
    assert.ok(!desktopTable.includes(file), `${file} would be wiped when the table is rebuilt`);
  }
});

test('every file the website links to is one the phone build makes', () => {
  const linked = [...page.matchAll(/releases\/download\/phones\/([^"'<]+)/g)].map(m => m[1]);
  assert.ok(linked.length > 0, 'no phone links on the page');
  for (const file of linked) assert.ok(workflow.includes(`out/${file}`), `the build does not make ${file}`);
});

test('the top of the page links to the web app, for any device', () => {
  const html = readFileSync('docs/index.html', 'utf8');
  assert.match(html, /<header[\s\S]*href="\.\/app\/"[\s\S]*<\/header>/);
});
