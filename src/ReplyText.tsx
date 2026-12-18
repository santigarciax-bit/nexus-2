import { Fragment, type ReactNode } from 'react';
import { parseMarkdown, type Inline, type Item } from './markdown';
import { linkCitations, logoUrl, siteName, splitSources, type Source } from './citations';

const rel = 'noopener noreferrer nofollow';

/** The site's logo. It hides itself if it cannot load (the desktop app only allows its own pictures). */
const Logo = ({ url }: { url: string }) => {
  const src = logoUrl(url);
  return src ? <img className="logo" src={src} alt="" width={14} height={14} loading="lazy" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = 'none'; }} /> : null;
};

/** A clickable site chip with its logo, next to the sentence it backs up, like ChatGPT's. */
const Cite = ({ s }: { s: Source }) => <a className="cite" href={s.url} target="_blank" rel={rel} title={`${s.title}\n${s.url}`}><Logo url={s.url} />{siteName(s.url)}</a>;

const inline = (parts: Inline[], sources: Source[]): ReactNode => parts.map((x, i) =>
  x.t === 'text' ? <Fragment key={i}>{linkCitations(x.v, sources).map((p, j) => typeof p === 'string' ? p : <Cite key={j} s={p} />)}</Fragment>
    : x.t === 'code' ? <code key={i}>{x.v}</code>
      : x.t === 'bold' ? <strong key={i}>{inline(x.c, sources)}</strong>
        : <em key={i}>{inline(x.c, sources)}</em>);

const items = (list: Item[], sources: Source[]) => list.map((it, i) => <li key={i} style={it.depth ? { marginLeft: it.depth * 16 } : undefined}>{inline(it.c, sources)}</li>);

/**
 * An AI reply with its formatting shown. Text only: no HTML is ever created, and the only links and
 * pictures are the site logos and web addresses of the Sources block that a searched answer ends with
 * (see citations.ts). Nothing else a reply says can make the app load an address.
 */
export default function ReplyText({ text }: { text: string }) {
  const { body, sources } = splitSources(text);
  return <>
    {parseMarkdown(body).map((b, i) => {
      if (b.t === 'code') return <pre key={i}><code>{b.v}</code></pre>;
      if (b.t === 'ul') return <ul key={i}>{items(b.items, sources)}</ul>;
      if (b.t === 'ol') return <ol key={i} start={b.start}>{items(b.items, sources)}</ol>;
      if (b.t === 'h') return b.level <= 2 ? <h3 key={i}>{inline(b.c, sources)}</h3> : <h4 key={i}>{inline(b.c, sources)}</h4>;
      return <p key={i}>{inline(b.c, sources)}</p>;
    })}
    {sources.length > 0 && <div className="sources" aria-label="Sources">
      <div className="sources-label">Sources</div>
      {sources.map(s => <a key={s.n} className="source" href={s.url} target="_blank" rel={rel}>
        <Logo url={s.url} /><span className="source-site">{siteName(s.url)}</span>
        <span className="source-title">{s.title}</span>
      </a>)}
    </div>}
  </>;
}
