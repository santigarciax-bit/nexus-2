// The small part of Markdown that AI replies use, turned into plain data. Nothing here produces
// HTML, links or images, so a reply cannot run code or make the app load an address.
export type Inline = { t: 'text'; v: string } | { t: 'code'; v: string } | { t: 'bold'; c: Inline[] } | { t: 'italic'; c: Inline[] };
export type Item = { depth: number; c: Inline[] };
export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'ul'; items: Item[] }
  | { t: 'ol'; start: number; items: Item[] }
  | { t: 'code'; v: string };

// `code` | **bold** | *italic* (the stars must touch the words, so 2 * 3 stays arithmetic).
// The character before an italic star is captured: older Mac web views have no lookbehind.
const MARKS = /`([^`\n]+)`|\*\*(?=\S)([\s\S]*?\S)\*\*|(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g;

function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  const plain = (s: string) => {
    if (s) out.push({ t: 'text', v: s.replace(/!?\[([^\]\n]*)\]\(([^)\s]+)\)/g, (_, label, url) => (label && label !== url ? `${label} (${url})` : url)) });
  };
  for (const m of text.matchAll(MARKS)) {
    plain(text.slice(at, m.index! + (m[3] ?? '').length));
    if (m[1] !== undefined) out.push({ t: 'code', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'bold', c: inline(m[2]) });
    else out.push({ t: 'italic', c: inline(m[4]) });
    at = m.index! + m[0].length;
  }
  plain(text.slice(at));
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const NUMBER = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const TABLE = /^\s*\|/;

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) out.push({ t: 'p', c: inline(para.join('\n')) }); para = []; };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i]);
      out.push({ t: 'code', v: body.join('\n') });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (TABLE.test(line)) {   // kept as written, in a fixed-width block, so the columns line up
      flush();
      const rows = [line];
      while (i + 1 < lines.length && TABLE.test(lines[i + 1])) rows.push(lines[++i]);
      out.push({ t: 'code', v: rows.join('\n') });
      continue;
    }
    const head = line.match(HEADING);
    if (head) { flush(); out.push({ t: 'h', level: head[1].length, c: inline(head[2]) }); continue; }
    const bullet = line.match(BULLET), number = bullet ? null : line.match(NUMBER);
    if (bullet || number) {
      flush();
      const t = bullet ? 'ul' : 'ol';
      const spaces = (bullet ?? number!)[1].length;
      const item: Item = { depth: Math.min(3, Math.ceil(spaces / 3)), c: inline(bullet ? bullet[2] : number![3]) };
      const last = out[out.length - 1];
      // a list carries on across blank lines and nested lines of either kind
      if (last && (last.t === 'ul' || last.t === 'ol') && (last.t === t || item.depth > 0)) last.items.push(item);
      else if (t === 'ul') out.push({ t, items: [item] });
      else out.push({ t, start: Number(number![2]), items: [item] });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}
