// Run: node --experimental-strip-types worker/atom/test.ts   (add --live to hit the real web)
import assert from 'node:assert/strict';
import { shouldSearch, parseDuckDuckGo, parseBing, parseDuckDuckGoLite, unwrapBing, toQuery, webSearch, clean } from './src/search.ts';
import { sanitize, buildMessages, withSources, extractText, searchText } from './src/chat.ts';
import worker from './src/index.ts';
import { ATOM_MODELS, pickModel, modelChain } from './src/models.ts';

const RAPTOR = 'nvidia/nemotron-3.5-lightning:free', STEGO = 'google/gemma-4-31b-it:free', TREX = 'z-ai/glm-5.3:free', COMPY = 'liquid/lfm-3-1.7b:free';

// shouldSearch
assert.equal(shouldSearch('hi'), false);
assert.equal(shouldSearch('thanks!'), false);
assert.equal(shouldSearch('Write a poem about the sea'), false);
assert.equal(shouldSearch('what is the weather in Miami'), true);
assert.equal(shouldSearch('nvidia stock price'), true);
assert.equal(shouldSearch('Who won the 2026 world cup?'), true);

// clean + parseDuckDuckGo on a fixture shaped like html.duckduckgo.com output
assert.equal(clean('<b>Tom</b> &amp; Jerry&#x27;s &quot;show&quot;'), `Tom & Jerry's "show"`);
const fixture = `
<div class="result results_links">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1&amp;rut=abc">Example <b>A</b></a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">First &amp; best <b>snippet</b></a>
</div>
<div class="result">
  <h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/y.js?ad_provider=x">Ad</a></h2>
  <a class="result__snippet" href="#">ad snippet</a>
</div>
<div class="result">
  <h2><a rel="nofollow" class="result__a" href="https://b.example.org/page">Page B</a></h2>
  <a class="result__snippet" href="https://b.example.org/page">Second snippet</a>
</div>`;
const hits = parseDuckDuckGo(fixture);
assert.deepEqual(hits, [
  { title: 'Example A', url: 'https://example.com/a?x=1', snippet: 'First & best snippet' },
  { title: 'Page B', url: 'https://b.example.org/page', snippet: 'Second snippet' },
]);

// questions become keyword queries (a whole sentence makes Bing return generic news pages)
assert.equal(toQuery('What is the latest news about Nvidia stock?'), 'Nvidia stock latest news');
assert.equal(toQuery('Can you please tell me who won the world cup in 2022?'), 'who won the world cup in 2022');
assert.equal(toQuery('search the web for best pizza in Rome'), 'best pizza in Rome');
assert.equal(toQuery('Who is the president of France?'), 'president of France');
assert.equal(toQuery('weather in Paris'), 'weather in Paris');
assert.equal(toQuery('latest iPhone release date'), 'iPhone release date latest', 'a leading "latest" makes Bing return news portals, so it goes last');
assert.equal(toQuery('please?'), 'please?', 'never reduce a query to nothing');

// DuckDuckGo Lite: the regular DDG page is captcha-blocked from datacenters, the lite one is not
const liteFixture = `<table><tr><td valign="top">1.&nbsp;</td><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.elysee.fr%2F&amp;rut=af9a" class='result-link'>Official site</a></td></tr><tr><td>&nbsp;</td><td class='result-snippet'>
  President of France &amp; more
</td></tr><tr><td><span class='link-text'>www.elysee.fr</span></td></tr><tr><td valign="top">2.&nbsp;</td><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FPresident_of_France&amp;rut=7d10" class='result-link'>President of France - Wikipedia</a></td></tr><tr><td class='result-snippet'>The president of France is the head of state.</td></tr><tr><td><a rel="nofollow" href="//duckduckgo.com/y.js?ad_domain=x" class='result-link'>Sponsored</a></td></tr></table>`;
assert.deepEqual(parseDuckDuckGoLite(liteFixture), [
  { title: 'Official site', url: 'https://www.elysee.fr/', snippet: 'President of France & more' },
  { title: 'President of France - Wikipedia', url: 'https://en.wikipedia.org/wiki/President_of_France', snippet: 'The president of France is the head of state.' },
]);
assert.deepEqual(parseDuckDuckGoLite('<html>captcha</html>'), []);

// Bing: links are bing.com/ck/a redirects carrying the real address as base64 in u=a1...
assert.equal(unwrapBing('https://www.bing.com/ck/a?!&amp;&amp;p=x&amp;u=a1aHR0cHM6Ly9maW5hbmNlLnlhaG9vLmNvbS9xdW90ZS9OVkRBL25ld3Mv&amp;ntb=1'), 'https://finance.yahoo.com/quote/NVDA/news/');
assert.equal(unwrapBing('https://example.com/x'), 'https://example.com/x');
assert.equal(unwrapBing('https://www.bing.com/ck/a?u=notbase'), null);
assert.equal(unwrapBing('javascript:alert(1)'), null);
const bingFixture = `<ol id="b_results"><li class="b_algo" data-id iid=SERP.5288><link rel="stylesheet" href="https://r.bing.com/x.css"/><h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=db2b&amp;ptn=3&amp;u=a1aHR0cHM6Ly9maW5hbmNlLnlhaG9vLmNvbS9xdW90ZS9OVkRBL25ld3Mv&amp;ntb=1" h="ID=SERP,5127.2"><strong>NVIDIA Corporation (NVDA) Latest Stock News</strong> &amp; Headlines ...</a></h2><div class="b_caption"><p class="b_lineclamp2" data-rslinkclamp-iid="">Get the latest NVIDIA stock news &amp; headlines.</p></div></li><li class="b_algo" data-id><h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=7d43&amp;u=a1aHR0cHM6Ly93d3cuYmxvb21iZXJnLmNvbS9sYXRlc3QvbnZpZGlh&amp;ntb=1"><strong>Nvidia</strong>: Trending <strong>News</strong></a></h2><div class="b_caption"><p class="b_lineclamp2"><span class="news_dt">2 days ago</span>&nbsp;&#0183;&#32;See the latest on Nvidia.</p></div></li><li class="b_ad"><h2><a href="https://ads.example">Ad</a></h2></li></ol>`;
assert.deepEqual(parseBing(bingFixture), [
  { title: 'NVIDIA Corporation (NVDA) Latest Stock News & Headlines ...', url: 'https://finance.yahoo.com/quote/NVDA/news/', snippet: 'Get the latest NVIDIA stock news & headlines.' },
  { title: 'Nvidia: Trending News', url: 'https://www.bloomberg.com/latest/nvidia', snippet: '2 days ago · See the latest on Nvidia.' },
]);

// sanitize + buildMessages
const s = sanitize([
  { role: 'system', content: 'be nice' },
  { role: 'tool', content: 'ignored' },
  { role: 'user', content: 'hello there friend' },
  { role: 'assistant', content: 'hi' },
  { role: 'user', content: 'what is new today?' },
  { role: 'user', content: '   ' },
]);
assert.equal(s.turns.length, 3);
assert.equal(s.clientSystem, 'be nice');
const msgs = buildMessages(s.turns, s.clientSystem, hits, new Date('2026-12-17T00:00:00Z'));
assert.equal(msgs[0].role, 'system');
assert.match(msgs[0].content, /Atom 1 BigBang/);
assert.match(msgs[0].content, /2026-12-17/);
assert.match(msgs[0].content, /\[2\] Page B/);
assert.match(msgs[0].content, /be nice/);
assert.equal(withSources('See [2].', hits), 'See [2].\n\nSources:\n- [2] Page B: https://b.example.org/page');
{
  const three = [{ title: 'A', url: 'https://a.example.org/', snippet: '' }, { title: 'B', url: 'https://b.example.org/', snippet: '' }, { title: 'C', url: 'https://c.example.org/', snippet: '' }];
  assert.equal(withSources('x [1] y [3]', three), 'x [1] y [3]\n\nSources:\n- [1] A: https://a.example.org/\n- [3] C: https://c.example.org/', 'cited sources keep their real numbers');
  assert.equal(withSources('x [1, 3] y', three), 'x [1, 3] y\n\nSources:\n- [1] A: https://a.example.org/\n- [3] C: https://c.example.org/', 'grouped citations count');
  assert.equal(withSources('no cites', three), 'no cites\n\nSources:\n- [1] A: https://a.example.org/\n- [2] B: https://b.example.org/\n- [3] C: https://c.example.org/');
}
assert.equal(withSources('No cites.', []), 'No cites.');
assert.equal(extractText({ choices: [{ message: { content: 'b' } }] }), 'b');
assert.equal(extractText({ choices: [{ message: { content: '<think>hmm</think>\nanswer' } }] }), 'answer');
assert.equal(extractText({}), '');
assert.equal(extractText({ response: 'cf' }), 'cf');
// some models cite as 【1†L1-L3】: that becomes the [1] the app links; a mark without a number goes
const reply = (content: string) => extractText({ choices: [{ message: { content } }] });
assert.equal(reply('Spain won【1†L1-L3】.'), 'Spain won[1].');
assert.equal(reply('the 2026 final【1】.'), 'the 2026 final[1].');
assert.equal(reply('Both【2†source】【3†L4】 agree.'), 'Both[2][3] agree.');
assert.equal(reply('Unknown【†L1-L3】.'), 'Unknown.');
assert.equal(reply('【重要】 read this'), '【重要】 read this');

// handler with a stubbed NVIDIA endpoint, search off then on (fetch stubbed for search too)
const realFetch = globalThis.fetch;
const seen: { url: string; auth: string | null; model: string; system: string; last: any }[] = [];
const failModels = new Set<string>();
let upstreamStatus = 500;
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url);
  if (u.startsWith('https://openrouter.ai/')) {
    const payload = JSON.parse(init.body);
    seen.push({ url: u, auth: init.headers.Authorization, model: payload.model, system: payload.messages[0].content, last: payload.messages.at(-1).content });
    if (failModels.has(payload.model)) return new Response(JSON.stringify({ error: { message: 'upstream busy' } }), { status: upstreamStatus });
    const text = `echo:${payload.messages.length}:${payload.messages[0].content.includes('Web search results')}`;
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }));
  }
  return new Response(fixture);
}) as typeof fetch;
const env = { AI_API_KEY: 'sk-test' };
let ipCounter = 0;
const call = (body: unknown, extra: Record<string, string> = {}) => worker.fetch(new Request('https://x.test/v1/chat/completions', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://santigarciax-bit.github.io', 'CF-Connecting-IP': `1.1.1.${++ipCounter}`, ...extra }, body: JSON.stringify(body),
}), env);

let r = await call({ messages: [{ role: 'user', content: 'hi' }] });
let j = await r.json() as any;
assert.equal(r.status, 200);
assert.equal(j.choices[0].message.content, 'echo:2:false');
assert.equal(j.searched, false);
assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://santigarciax-bit.github.io');

r = await call({ messages: [{ role: 'user', content: 'what is the weather in Miami today' }] });
j = await r.json() as any;
assert.equal(j.searched, true);
assert.match(j.choices[0].message.content, /echo:2:true/);
assert.match(j.choices[0].message.content, /Sources:/);

// model family: the key is sent, the chosen model is used and named in the reply. The default is BigBang, which runs
// on Cloudflare, so here (no Cloudflare) its backup Raptor answers
assert.equal(seen[0].url, 'https://openrouter.ai/api/v1/chat/completions');
assert.equal(seen[0].auth, 'Bearer sk-test');
assert.equal(seen[0].model, RAPTOR);
assert.equal(j.model, 'Atom 1 Raptor');
seen.length = 0;
for (const [asked, model, name] of [['t-rex', TREX, 'Atom 1 T-Rex'], ['Atom 1 Compy', COMPY, 'Atom 1 Compy'], ['no-such-model', RAPTOR, 'Atom 1 Raptor']]) {
  r = await call({ model: asked, messages: [{ role: 'user', content: 'hi' }] });
  j = await r.json() as any;
  assert.equal(seen.at(-1)!.model, model, asked);
  assert.equal(j.model, name);
  assert.match(seen.at(-1)!.system, new RegExp('You are ' + name));
}
seen.length = 0;

// a failing chosen model falls through to the dependable ones, and the reply names the model that answered
failModels.add(TREX);
r = await call({ model: 't-rex', messages: [{ role: 'user', content: 'hi' }] });
j = await r.json() as any;
assert.equal(r.status, 200);
assert.deepEqual(seen.map(s => s.model), [TREX, RAPTOR]);
assert.equal(j.model, 'Atom 1 Raptor');
failModels.clear();
seen.length = 0;

// a model that hangs is given up on sooner when it is the chosen one, so the backup starts earlier
const waits: number[] = [], realTimeout = AbortSignal.timeout;
AbortSignal.timeout = ms => { waits.push(ms); return realTimeout.call(AbortSignal, ms); };
failModels.add(TREX);
await call({ search: false, model: 't-rex', messages: [{ role: 'user', content: 'hi' }] });
assert.deepEqual(waits, [25_000, 40_000]);
AbortSignal.timeout = realTimeout;
failModels.clear();
seen.length = 0;

// why a model gave no answer is logged, without anything that was asked
const logged: string[] = [], realWarn = console.warn;
console.warn = (...parts: unknown[]) => { logged.push(parts.join(' ')); };
failModels.add(TREX);
upstreamStatus = 429;
await call({ search: false, model: 't-rex', messages: [{ role: 'user', content: 'my private question' }] });
console.warn = realWarn;
assert.equal(logged.length, 1);
assert.match(logged[0], /z-ai\/glm-5\.3:free.*429.*upstream busy/);
assert.doesNotMatch(logged[0], /private question/);
failModels.clear(); upstreamStatus = 500; seen.length = 0;

// every model failing: busy gives 429, bad key gives 502, no key gives 503
for (const m of [TREX, RAPTOR, STEGO]) failModels.add(m);
upstreamStatus = 429;
r = await call({ model: 't-rex', messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 429);
upstreamStatus = 401;
r = await call({ messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 502);
assert.match(((await r.json()) as any).error.message, /key was rejected/);
failModels.clear(); upstreamStatus = 500;
const noKey = await worker.fetch(new Request('https://x.test/v1/chat/completions', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
}), {});
assert.equal(noKey.status, 503);

// Cloudflare's free pool is the backup when OpenRouter is capped, has a rejected key, or has no key at all
const cfCalls: any[] = [];
let cfBroken = false;
const AI = { run: async (model: string, input: any) => { cfCalls.push({ model, name: input.messages[0].content.slice(0, 40), last: input.messages.at(-1).content }); if (cfBroken) throw new Error('over the daily limit'); return { response: 'cf answer' }; } };
const cfEnv = { AI_API_KEY: 'sk-test', AI };
const callCf = (e: any, body: unknown) => worker.fetch(new Request('https://x.test/v1/chat/completions', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://santigarciax-bit.github.io', 'CF-Connecting-IP': '5.5.5.5' }, body: JSON.stringify(body),
}), e);

seen.length = 0;
for (const m of [TREX, RAPTOR, STEGO]) failModels.add(m);
upstreamStatus = 429;
r = await callCf(cfEnv, { model: 't-rex', messages: [{ role: 'user', content: 'hi' }] });
j = await r.json() as any;
assert.equal(r.status, 200);
assert.equal(j.via, 'cloudflare');
assert.equal(j.model, 'Atom 1 Comet');
assert.equal(j.choices[0].message.content, 'cf answer');
assert.deepEqual(seen.map(s => s.model), [TREX, RAPTOR]);
assert.match(cfCalls.at(-1).name, /Atom 1 Comet/);

seen.length = 0;
upstreamStatus = 401;
r = await callCf(cfEnv, { model: 't-rex', messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 200);
assert.equal(seen.length, 1, 'a rejected key stops the OpenRouter attempts');
assert.equal(((await r.json()) as any).via, 'cloudflare');

seen.length = 0;
r = await callCf({ AI }, { messages: [{ role: 'user', content: 'hi' }] });
assert.equal(((await r.json()) as any).via, 'cloudflare');
assert.equal(seen.length, 0, 'with no OpenRouter key it goes straight to Cloudflare');

cfBroken = true;
upstreamStatus = 429;
r = await callCf(cfEnv, { messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 429, 'when every free pool is capped the answer is a clear busy message');
r = await callCf({ AI }, { messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 429);
cfBroken = false; failModels.clear(); upstreamStatus = 500; seen.length = 0;
assert.equal(((await (await call({ messages: [{ role: 'user', content: 'hi' }] })).json()) as any).via, 'openrouter');

// a name with its own model on Cloudflare uses it: when OpenRouter has none (Galaxy) or its free one is busy (Nebula)
const GEMMA26 = 'google/gemma-4-26b-a4b-it:free', CF_GEMMA = '@cf/google/gemma-4-26b-a4b-it', CF_GALAXY = '@cf/meta/llama-4-scout-17b-16e-instruct';
const ask = async (model: string) => (await (await callCf(cfEnv, { model, search: false, messages: [{ role: 'user', content: 'hi' }] })).json()) as any;
seen.length = 0; cfCalls.length = 0;
j = await ask('galaxy');
assert.deepEqual([j.model, j.via], ['Atom 1 Galaxy', 'cloudflare']);
assert.equal(seen.length, 0);
assert.deepEqual(cfCalls.map(c => c.model), [CF_GALAXY]);

failModels.add(GEMMA26); upstreamStatus = 429; cfCalls.length = 0;
j = await ask('nebula');
assert.deepEqual([j.model, j.via], ['Atom 1 Nebula', 'cloudflare']);
assert.deepEqual(seen.map(s => s.model), [GEMMA26]);
assert.deepEqual(cfCalls.map(c => c.model), [CF_GEMMA]);

// its own model failing everywhere: the backups answer, under their own names
cfBroken = true; seen.length = 0;
j = await ask('nebula');
assert.deepEqual([j.model, j.via], ['Atom 1 Raptor', 'openrouter']);
assert.deepEqual(seen.map(s => s.model), [GEMMA26, RAPTOR]);
cfBroken = false; failModels.clear(); upstreamStatus = 500; seen.length = 0;

// the flagship runs on Cloudflare, so ordinary chats do not use up OpenRouter's daily requests
seen.length = 0; cfCalls.length = 0;
j = await ask('no-such-model');
assert.deepEqual([j.model, j.via], ['Atom 1 BigBang', 'cloudflare']);
assert.equal(seen.length, 0);
assert.deepEqual(cfCalls.map(c => c.model), ['@cf/openai/gpt-oss-120b']);
seen.length = 0;

// pictures: only a model that can see them answers, and nothing is searched
const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
const PTERO = 'nvidia/nemotron-3.5-super-vl:free', SUPER = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
const image = (url: string) => ({ type: 'image_url', image_url: { url } });
const picture = async (e: any, model: string, content: unknown[]) => {
  const res = await worker.fetch(new Request('https://x.test/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `7.7.7.${++ipCounter}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content }] }),
  }), e);
  return { status: res.status, body: (await res.json()) as any };
};
const asked = [{ type: 'text', text: 'what is the weather in this picture today' }, image(PICTURE)];
const sent = [{ type: 'text', text: 'what is the weather in this picture today' }, image(PICTURE)];

seen.length = 0; cfCalls.length = 0;
let got = await picture(env, 'pterodactyl', asked);
assert.deepEqual([got.status, got.body.model, got.body.searched], [200, 'Atom 1 Pterodactyl', false]);
assert.deepEqual(seen.map(s => s.model), [PTERO]);
assert.deepEqual(seen[0].last, sent);

// BigBang cannot see: Nebula answers on Cloudflare, or Pterodactyl when there is no Cloudflare
seen.length = 0;
got = await picture(cfEnv, 'bigbang', asked);
assert.deepEqual([got.body.model, got.body.via], ['Atom 1 Nebula', 'cloudflare']);
assert.equal(seen.length, 0);
assert.deepEqual(cfCalls.map(c => c.model), [CF_GEMMA]);
assert.deepEqual(cfCalls[0].last, sent);
got = await picture(env, 'bigbang', asked);
assert.equal(got.body.model, 'Atom 1 Pterodactyl');

// a picture with no words still gets an answer
seen.length = 0;
got = await picture(env, 'pterodactyl', [image(PICTURE)]);
assert.equal(got.status, 200);
assert.deepEqual(seen[0].last, [{ type: 'text', text: 'What is in this picture?' }, image(PICTURE)]);

// anything that is not a picture sent in the message itself is refused, not skipped
seen.length = 0;
for (const bad of ['https://example.com/cat.png', 'data:text/html;base64,PGI+', 'data:image/png;base64,not base64!']) {
  got = await picture(env, 'pterodactyl', [{ type: 'text', text: 'hi' }, image(bad)]);
  assert.equal(got.status, 400, bad);
}
got = await picture(env, 'pterodactyl', [{ type: 'text', text: 'hi' }, ...Array(7).fill(image(PICTURE))]);
assert.equal(got.status, 400);
got = await picture(env, 'pterodactyl', [image('data:image/jpeg;base64,' + 'A'.repeat(17_000_000))]);
assert.match(got.body.error.message, /too big/);
assert.equal(seen.length, 0);

// every seeing model failing: an error, never an answer from a model that cannot see the picture
for (const m of [PTERO, SUPER, GEMMA26]) failModels.add(m);
upstreamStatus = 429; cfBroken = true; seen.length = 0; cfCalls.length = 0;
got = await picture(cfEnv, 'bigbang', asked);
assert.equal(got.status, 429);
assert.deepEqual(seen.map(s => s.model), [PTERO, SUPER]);
assert.deepEqual(cfCalls.map(c => c.model), [CF_GEMMA]);
cfBroken = false; failModels.clear(); upstreamStatus = 500; seen.length = 0;

// only Atom models ever answer: with everything else failing, each try is one of the family's own
const family = new Set(ATOM_MODELS.flatMap(m => [m.model, m.cloudflare]));
failModels.add(TREX); upstreamStatus = 429; cfBroken = true; seen.length = 0; cfCalls.length = 0;
for (const m of [RAPTOR, STEGO]) failModels.add(m);
assert.equal((await callCf(cfEnv, { model: 't-rex', search: false, messages: [{ role: 'user', content: 'hi' }] })).status, 429);
assert.deepEqual(cfCalls.map(c => c.model), ['@cf/zai-org/glm-4.7-flash', CF_GALAXY, CF_GEMMA]);
assert.ok([...seen.map(s => s.model), ...cfCalls.map(c => c.model)].every(m => family.has(m)));
cfBroken = false; failModels.clear(); upstreamStatus = 500; seen.length = 0;

// Atom is the app's only AI, so attached files and long instructions have to fit
const long = 'x'.repeat(40_000), rules = 'y'.repeat(12_000);
const fit = sanitize([{ role: 'system', content: rules }, { role: 'user', content: 'z'.repeat(9000) }, { role: 'assistant', content: 'ok' }, { role: 'user', content: long }]);
assert.equal(fit.turns.at(-1)!.content.length, 40_000);
assert.equal(fit.turns[0].content.length, 6000);
assert.equal(fit.clientSystem.length, 12_000);

// what is inside an attached file is never sent to a search engine, and a long question is cut for searching
assert.equal(searchText('what changed today?\n\n[Attached file: a.txt]\nsecret numbers\n[End of file]'), 'what changed today?');
assert.equal(searchText('q '.repeat(900)).length, 400);

// speech to words, with Atom's own transcriber
const heard: any[] = [];
const voiceEnv = { AI: { run: async (model: string, input: any) => { heard.push({ model, input }); return { text: ' hello there ' }; } } };
const transcribe = (e: any, body: unknown, ip = '8.8.8.8') => worker.fetch(new Request('https://x.test/v1/audio/transcriptions', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://santigarciax-bit.github.io', 'CF-Connecting-IP': ip }, body: JSON.stringify(body),
}), e);
let spoken = await transcribe(voiceEnv, { audio: 'UklGRg==' });
assert.equal(spoken.status, 200);
assert.equal(spoken.headers.get('Access-Control-Allow-Origin'), 'https://santigarciax-bit.github.io');
assert.deepEqual(await spoken.json(), { text: 'hello there' });
assert.deepEqual(heard, [{ model: '@cf/openai/whisper-large-v3-turbo', input: { audio: 'UklGRg==' } }]);
for (const bad of [{}, { audio: 'not base64!' }, { audio: 'A'.repeat(5_000_000) }]) assert.equal((await transcribe(voiceEnv, bad)).status, 400);
assert.equal((await transcribe({}, { audio: 'UklGRg==' })).status, 503);
assert.equal((await transcribe({ AI: { run: async () => { throw new Error('daily limit'); } } }, { audio: 'UklGRg==' })).status, 502);
assert.equal(heard.length, 1);
let voiceLast = 0;
for (let i = 0; i < 22; i++) voiceLast = (await transcribe(voiceEnv, { audio: 'UklGRg==' }, '8.8.4.4')).status;
assert.equal(voiceLast, 429);
// talking does not use up the chat limit
assert.equal((await call({ messages: [{ role: 'user', content: 'hi' }] }, { 'CF-Connecting-IP': '8.8.4.4' })).status, 200);

// the family list
const listed = await (await worker.fetch(new Request('https://x.test/v1/models'), env)).json() as any;
assert.equal(listed.models.length, 11);
assert.equal(new Set(listed.models.map((m: any) => m.id)).size, 11);
assert.ok(listed.models.every((m: any) => m.name.startsWith('Atom 1 ') && m.blurb));
assert.equal(listed.models[0].id, 'bigbang');
assert.ok(ATOM_MODELS.every(m => (m.model ? m.model.endsWith(':free') : m.cloudflare?.startsWith('@cf/'))), 'every Atom model runs on something free');
assert.equal(pickModel('  ATOM 1 t-rex ').id, 't-rex');
assert.equal(pickModel(undefined).id, 'bigbang');
assert.deepEqual(modelChain(pickModel('raptor')).map(m => m.id), ['raptor', 'comet', 'galaxy', 'stegosaurus']);
assert.deepEqual(modelChain(pickModel('bigbang')).map(m => m.id), ['bigbang', 'raptor', 'comet', 'galaxy', 'stegosaurus']);

r = await call({ messages: [] });
assert.equal(r.status, 400);
r = await call({ messages: [{ role: 'assistant', content: 'x' }] });
assert.equal(r.status, 400);
const bad = await worker.fetch(new Request('https://x.test/v1/chat/completions', { method: 'POST', body: '{nope' }), env);
assert.equal(bad.status, 400);
assert.equal((await worker.fetch(new Request('https://x.test/nope'), env)).status, 404);

// rate limit: 12 per minute per IP
let last = 0;
for (let i = 0; i < 14; i++) last = (await call({ messages: [{ role: 'user', content: 'hi' }] }, { 'CF-Connecting-IP': '9.9.9.9' })).status;
assert.equal(last, 429);

globalThis.fetch = realFetch;
console.log('unit tests passed');

if (process.argv.includes('--live')) {
  const live = await webSearch('Cloudflare Workers AI pricing');
  console.log(`live search returned ${live.length} hits`);
  live.slice(0, 3).forEach(h => console.log(` - ${h.title} | ${h.url}`));
  assert.ok(live.length > 0, 'live search returned nothing');
}
