// Bugs reported in voice, plug-ins, missions, times and the updater.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localDay, localStamp, parseUtc } from '../src/when.ts';
import { HOOK_RULE, safeHookUrl } from '../src/webhookUrl.ts';
import { speakPieces } from '../src/speakPieces.ts';
import { unlessStalled } from '../src/stall.ts';

test('saved times are read as UTC and shown in local time', () => {
  assert.equal(parseUtc('2026-12-13 18:05:00').toISOString(), '2026-12-13T18:05:00.000Z');
  const d = new Date(Date.UTC(2026, 11, 13, 18, 5));
  const two = (n: number) => String(n).padStart(2, '0');
  assert.equal(localStamp('2026-12-13 18:05:00'), `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`);
  assert.equal(localDay('2026-12-13 18:05:00'), localStamp('2026-12-13 18:05:00').slice(0, 10));
  assert.equal(localStamp(''), '');
});

test('web hooks may only use https, or http on this computer', () => {
  for (const ok of ['https://hooks.example.com/x', 'http://localhost:5000/a', 'http://127.0.0.1/a']) assert.equal(safeHookUrl(ok), true, ok);
  for (const bad of ['http://localhost.evil.com/x', 'http://127.0.0.1.evil.net', 'http://localhost@evil.com', 'http://example.com', 'ftp://localhost', 'not a url', '']) {
    assert.equal(safeHookUrl(bad), false, bad);
  }
});

test('when the cloud voice fails partway, only the unread part is left for the system voice', async () => {
  const played: string[] = [];
  const failed = await speakPieces(['one', 'two', 'three', 'four'], async p => { if (p === 'three') throw 'rate limited'; return 'audio:' + p; }, async url => { played.push(url); }, () => true);
  assert.deepEqual(played, ['audio:one', 'audio:two']);
  assert.deepEqual(failed, { rest: 'three four', error: 'rate limited' });
});

test('speech that finishes reports nothing left, and stopping it stops asking for audio', async () => {
  const asked: string[] = [];
  let on = true;
  assert.equal(await speakPieces(['a', 'b'], async p => p, async () => {}, () => true), null);
  assert.equal(await speakPieces(['a', 'b', 'c'], async p => { asked.push(p); return p; }, async () => { on = false; }, () => on), null);
  assert.ok(!asked.includes('c'));
});

test('a slow but moving update is waited for; a stuck one is given up on', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let alive!: () => void, done!: () => void, outcome = 'waiting';
  const run = unlessStalled(1000, tick => { alive = tick; return new Promise<void>(ok => { done = ok; }); }).then(() => { outcome = 'finished'; }, () => { outcome = 'gave up'; });
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(800); alive(); }
  await Promise.resolve();
  assert.equal(outcome, 'waiting', '4 seconds in total, but never 1 second without progress');
  done(); await run;
  assert.equal(outcome, 'finished');

  const stuck = unlessStalled(1000, () => new Promise<void>(() => {})).then(() => 'finished', () => 'gave up');
  t.mock.timers.tick(1001);
  assert.equal(await stuck, 'gave up');
});

const file = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('"Make shorter" asks for a shorter text', () => {
  assert.doesNotMatch(file('src/Plugins.tsx'), /at least half as long/);
});

test('no catalog plug-in repeats the name of a built-in one under another command', () => {
  const built = [...file('src-tauri/src/lib.rs').matchAll(/\("([^"]+)", "([a-z0-9_-]+)", "[^"]*", "[^"]*\{\{input\}\}"\)/g)].map(m => ({ name: m[1], command: m[2] }));
  assert.ok(built.length >= 4, 'found the built-in plug-ins');
  for (const [, name, command] of file('src/Plugins.tsx').matchAll(/name: '([^']+)', command: '([a-z0-9_-]+)'/g)) {
    const twin = built.find(b => b.name === name);
    assert.ok(!twin || twin.command === command, `"${name}" would appear twice (/${twin?.command} and /${command})`);
  }
});

test('the web hook rule makes sense on a phone too', () => {
  assert.match(HOOK_RULE, /this device/);
});
