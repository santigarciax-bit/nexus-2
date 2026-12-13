// The website's own scripts, run against a tiny stand-in for the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const page = (name: string) => readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8');

type El = { textContent: string; innerHTML: string; className: string; href: string; children: El[] };
function el(): El {
  const e: any = { textContent: '', innerHTML: '', className: '', href: '', children: [] as El[] };
  e.append = (...kids: any[]) => e.children.push(...kids);
  e.appendChild = (kid: any) => { e.children.push(kid); return kid; };
  e.replaceChildren = (...kids: any[]) => { e.children = kids; e.innerHTML = ''; e.textContent = ''; };
  return e;
}
/** Everything that was ever parsed as HTML, anywhere under these elements. */
const html = (e: any): string => e.innerHTML + (e.children ?? []).map(html).join('');

const issue = (system: string, status: string, link = '', ends = '') => ({ labels: [{ name: 'remote-desktop-' + system }], body: `STATUS: ${status}\nLINK: ${link}\nENDS: ${ends}\n` });

async function open(search: string, reply: { status?: number; issues?: unknown[] }) {
  const calls: string[] = [], waits: number[] = [], opened: string[] = [];
  const ids: Record<string, El> = {};
  const context = {
    document: { getElementById: (id: string) => (ids[id] ??= el()), createElement: () => el(), createTextNode: (v: string) => ({ ...el(), textContent: v }) },
    location: { search, replace: (u: string) => opened.push(u) },
    URL, URLSearchParams,
    fetch: async (url: string) => {
      calls.push(url);
      const status = reply.status ?? 200;
      return { ok: status === 200, status, json: async () => reply.issues ?? [] };
    },
    setTimeout: (_fn: unknown, ms: number) => { waits.push(ms); },
  };
  runInNewContext(page('remote.html').split('<script>')[1].split('</script>')[0], context);
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
  return { calls, waits, opened, ids };
}

const running = [
  issue('windows', 'running', 'https://a-b.trycloudflare.com/vnc.html', '10:00'),
  issue('mac-27', 'starting'),
  issue('linux-x64', 'stopped'),
];

test('the list of all machines asks GitHub once per refresh, slowly enough for its hourly limit', async () => {
  const p = await open('', { issues: running });
  assert.equal(p.calls.length, 1);
  assert.ok(p.waits[0] >= 70_000, `refreshes every ${p.waits[0]} ms`);
});

test('a single machine also stays under the hourly limit while it starts', async () => {
  const p = await open('?system=mac', { issues: running });
  assert.equal(p.calls.length, 1);
  assert.ok(p.waits[0] >= 70_000);
});

test('a running machine is opened', async () => {
  const p = await open('?system=windows', { issues: running });
  assert.deepEqual(p.opened, ['https://a-b.trycloudflare.com/vnc.html']);
});

test('when GitHub says slow down, the page waits several minutes', async () => {
  const p = await open('', { status: 403 });
  assert.ok(p.waits[0] >= 300_000, `waits ${p.waits[0]} ms`);
});

test('text from the machine record is never turned into page markup', async () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const p = await open('?system=windows', { issues: [issue('windows', 'running', 'https://a.trycloudflare.com/' + bad, bad)] });
  const all = await open('', { issues: [issue('windows', bad)] });
  for (const e of [...Object.values(p.ids), ...Object.values(all.ids)]) assert.ok(!html(e).includes('<img'), html(e));
});

test('a link to any other site is not opened', async () => {
  const p = await open('?system=windows', { issues: [issue('windows', 'running', 'https://evil.example/https://a.trycloudflare.com/')] });
  assert.deepEqual(p.opened, []);
});

test('download links never point at an old version', () => {
  assert.doesNotMatch(page('index.html'), /releases\/download\/v\d/);
});
