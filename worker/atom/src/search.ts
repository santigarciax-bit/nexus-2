export interface Hit { title: string; url: string; snippet: string }

const SKIP_START = /^(write|rewrite|translate|summari[sz]e|fix|debug|refactor|proofread|paraphrase|continue|explain this)\b/i;
const CHAT_ONLY = /^(hi|hello|hey|yo|thanks|thank you|ok|okay|lol|cool|nice|good (morning|night|evening)|bye)\b/i;

/** Search for questions about the world; skip greetings and pure writing or coding tasks. */
export function shouldSearch(text: string): boolean {
  const t = text.trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  if (!t || CHAT_ONLY.test(t) && words < 6) return false;
  if (SKIP_START.test(t)) return false;
  if (/```/.test(t)) return false;
  if (/\b(latest|today|now|current|currently|news|price|score|weather|who is|who won|when did|when is|where is|release|202\d)\b/i.test(t)) return true;
  return t.includes('?') || words >= 4;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function clean(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parses the result list of html.duckduckgo.com/html. */
export function parseDuckDuckGo(html: string, max = 5): Hit[] {
  const hits: Hit[] = [];
  const blocks = html.split(/class="result__a"/).slice(1);
  for (const block of blocks) {
    const href = /href="([^"]+)"/.exec(block)?.[1];
    const title = /^[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1];
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1] ?? '';
    if (!href || !title) continue;
    let url = href.replace(/&amp;/g, '&');
    try {
      const u = new URL(url, 'https://duckduckgo.com');
      url = u.searchParams.get('uddg') ?? u.href;
    } catch { continue; }
    if (!/^https?:\/\//.test(url) || url.includes('duckduckgo.com/y.js')) continue;
    hits.push({ title: clean(title), url, snippet: clean(snippet) });
    if (hits.length >= max) break;
  }
  return hits;
}

async function duckDuckGo(query: string, max: number): Promise<Hit[]> {
  const resp = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 (compatible; Atom1BigBang/1.0)' },
    body: new URLSearchParams({ q: query }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`DuckDuckGo ${resp.status}`);
  const hits = parseDuckDuckGo(await resp.text(), max);
  if (!hits.length) throw new Error('DuckDuckGo returned no results');
  return hits;
}

/** Parses lite.duckduckgo.com/lite: links are duckduckgo.com/l/?uddg=<real address>, snippets are separate cells. */
export function parseDuckDuckGoLite(html: string, max = 5): Hit[] {
  const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)];
  const hits: Hit[] = [];
  for (let i = 0; i < links.length; i++) {
    const m = links[i];
    let url: string;
    try {
      const u = new URL(m[1].replace(/&amp;/g, '&'), 'https://duckduckgo.com');
      url = u.searchParams.get('uddg') ?? u.href;
    } catch { continue; }
    if (!/^https?:\/\//.test(url) || url.includes('duckduckgo.com/y.js')) continue;
    const after = html.slice(m.index! + m[0].length, links[i + 1]?.index ?? html.length);
    const snippet = /class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/.exec(after)?.[1] ?? '';
    hits.push({ title: clean(m[2]), url, snippet: clean(snippet) });
    if (hits.length >= max) break;
  }
  return hits;
}

async function duckDuckGoLite(query: string, max: number): Promise<Hit[]> {
  const resp = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Atom1BigBang/1.0)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`DuckDuckGo Lite ${resp.status}`);
  const hits = parseDuckDuckGoLite(await resp.text(), max);
  if (!hits.length) throw new Error('DuckDuckGo Lite returned no results');
  return hits;
}

async function tavily(query: string, key: string, max: number): Promise<Hit[]> {
  const resp = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key, query, max_results: max }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`Tavily ${resp.status}`);
  const body = await resp.json() as { results?: { title: string; url: string; content: string }[] };
  return (body.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: clean(r.content).slice(0, 400) }));
}

async function wikipedia(query: string, max: number): Promise<Hit[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${max}&srsearch=${encodeURIComponent(query)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error(`Wikipedia ${resp.status}`);
  const body = await resp.json() as { query?: { search?: { title: string; snippet: string }[] } };
  return (body.query?.search ?? []).map(r => ({
    title: r.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
    snippet: clean(r.snippet),
  }));
}

/** Turns a chat question into a keyword query: search engines do better without the filler words around it. */
export function toQuery(text: string): string {
  let q = text.replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:hey|hi|please|can you|could you|would you|will you|tell me|give me|show me|search(?: the (?:web|internet))?(?: for)?|look up|find(?: me)?|google|bing)\b[ ,]*)+/i, '')
    .replace(/^(?:what|which)(?: is| are| was| were)?\s+(?:the |a |an )?/i, '')
    .replace(/^who (?:is|are|was|were)\s+(?:the |a |an )?/i, '')
    .replace(/\b(?:about|please)\b\s*/gi, '')
    .replace(/[?!.\s]+$/, '')
    .trim();
  // A leading "latest news ..." makes Bing return news portals; the same words at the end keep the topic.
  const lead = /^((?:latest|newest|recent|current|breaking)(?: news)?)\s+(.+)$/i.exec(q);
  if (lead) q = `${lead[2]} ${lead[1]}`;
  return q || text.trim();
}

/** Bing wraps result links as bing.com/ck/a?...&u=a1<base64url of the real address>. */
export function unwrapBing(href: string): string | null {
  let url: URL;
  try { url = new URL(href.replace(/&amp;/g, '&')); } catch { return null; }
  if (!url.hostname.endsWith('bing.com')) return /^https?:\/\//.test(url.href) ? url.href : null;
  const u = url.searchParams.get('u');
  if (!u?.startsWith('a1')) return null;
  try {
    const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return /^https?:\/\//.test(decoded) ? decoded : null;
  } catch { return null; }
}

/** Parses the result list of bing.com/search. */
export function parseBing(html: string, max = 5): Hit[] {
  const hits: Hit[] = [];
  for (const block of html.split('class="b_algo"').slice(1)) {
    const link = /<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!link) continue;
    const url = unwrapBing(link[1]);
    if (!url) continue;
    const snippet = /<p[^>]*class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(block)?.[1] ?? /<div class="b_caption"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '';
    hits.push({ title: clean(link[2]), url, snippet: clean(snippet) });
    if (hits.length >= max) break;
  }
  return hits;
}

async function bing(query: string, max: number): Promise<Hit[]> {
  const resp = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&cc=US`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`Bing ${resp.status}`);
  const hits = parseBing(await resp.text(), max);
  if (!hits.length) throw new Error('Bing returned no results');
  return hits;
}

/** Google's official Programmable Search JSON API (free tier: 100 searches a day). */
async function google(query: string, key: string, cx: string, max: number): Promise<Hit[]> {
  const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&num=${Math.min(max, 10)}&q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error(`Google ${resp.status}`);
  const body = await resp.json() as { items?: { title: string; link: string; snippet?: string }[] };
  return (body.items ?? []).map(r => ({ title: clean(r.title), url: r.link, snippet: clean(r.snippet ?? '') }));
}

export interface SearchKeys { tavily?: string; googleKey?: string; googleCx?: string }

/** Tavily or Google's API when keys are set, then Bing, DuckDuckGo, Wikipedia. Never throws. */
export async function webSearch(query: string, keys: SearchKeys = {}, max = 5): Promise<Hit[]> {
  const q = toQuery(query).slice(0, 300);
  const sources: (() => Promise<Hit[]>)[] = [];
  if (keys.tavily) sources.push(() => tavily(q, keys.tavily!, max));
  if (keys.googleKey && keys.googleCx) sources.push(() => google(q, keys.googleKey!, keys.googleCx!, max));
  sources.push(() => bing(q, max), () => duckDuckGoLite(q, max), () => duckDuckGo(q, max), () => wikipedia(q, max));
  for (const source of sources) {
    try {
      const hits = await source();
      if (hits.length) return hits;
    } catch { /* try the next source */ }
  }
  return [];
}
