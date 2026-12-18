// Web citations, ChatGPT style. The Atom Worker ends a searched answer with a block like
//   Sources:
//   - [1] Yahoo Finance: https://finance.yahoo.com/...
// and the answer text cites them as [1]. Here that block is read back, so each [1] can become a
// link next to the sentence. Only http(s) addresses from such a block are ever turned into links.

export interface Source { n: number; title: string; url: string }

const SOURCE_LINE = /^\s*[-*•]\s*(?:\[(\d{1,2})\]\s*)?(.*?):\s*(\S+)\s*$/;

/** The answer without its trailing Sources block, and the sources that block listed. */
export function splitSources(text: string): { body: string; sources: Source[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let head = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*Sources:\s*$/.test(lines[i])) { head = i; break; }
  if (head < 0) return { body: text, sources: [] };
  const rest = lines.slice(head + 1).filter(l => l.trim());
  const parsed = rest.map(l => SOURCE_LINE.exec(l));
  if (!rest.length || parsed.some(m => !m)) return { body: text, sources: [] };
  const sources: Source[] = [];
  parsed.forEach((m, i) => {
    const url = m![3];
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return;
    sources.push({ n: m![1] ? Number(m![1]) : i + 1, title: m![2].trim(), url });
  });
  return { body: lines.slice(0, head).join('\n').trimEnd(), sources };
}

/** Splits text into plain strings and the sources its [1], [2, 3] markers point at. */
export function linkCitations(text: string, sources: Source[]): (string | Source)[] {
  if (!sources.length) return [text];
  const byNumber = new Map(sources.map(s => [s.n, s]));
  const out: (string | Source)[] = [];
  let plain = '';
  let at = 0;
  const flush = () => { if (plain) { out.push(plain); plain = ''; } };
  for (const m of text.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g)) {
    const found = [...new Set(m[1].split(',').map(n => Number(n)))].map(n => byNumber.get(n)).filter((s): s is Source => !!s);
    plain += text.slice(at, m.index!);
    at = m.index! + m[0].length;
    if (!found.length) { plain += m[0]; continue; }
    flush();
    out.push(...found);
  }
  plain += text.slice(at);
  flush();
  return out;
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'gov', 'ac', 'net', 'edu']);

/** A short site name for a chip: finance.yahoo.com -> Yahoo, www.bbc.co.uk -> BBC. */
export function siteName(url: string): string {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return 'Source'; }
  const labels = host.split('.');
  const last = labels[labels.length - 1];
  const name = last.length === 2 && labels.length >= 3 && SECOND_LEVEL.has(labels[labels.length - 2]) ? labels[labels.length - 3] : labels[labels.length - 2] ?? labels[0];
  if (!name) return 'Source';
  return name.length <= 3 ? name.toUpperCase() : name[0].toUpperCase() + name.slice(1);
}

/**
 * The address of a site's logo: its host name goes to DuckDuckGo's icon service, nothing else.
 * Private and local addresses are never sent out.
 */
export function logoUrl(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^\d+(\.\d+){3}$/.test(host) || /\.(local|internal|localhost|test)$/.test(host)) return null;
  return `https://icons.duckduckgo.com/ip3/${host}.ico`;
}
