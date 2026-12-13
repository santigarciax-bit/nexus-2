import { Fragment, type ReactNode } from 'react';
import { parseMarkdown, type Inline, type Item } from './markdown';

const inline = (parts: Inline[]): ReactNode => parts.map((x, i) =>
  x.t === 'text' ? <Fragment key={i}>{x.v}</Fragment>
    : x.t === 'code' ? <code key={i}>{x.v}</code>
      : x.t === 'bold' ? <strong key={i}>{inline(x.c)}</strong>
        : <em key={i}>{inline(x.c)}</em>);

const items = (list: Item[]) => list.map((it, i) => <li key={i} style={it.depth ? { marginLeft: it.depth * 16 } : undefined}>{inline(it.c)}</li>);

/** An AI reply with its formatting shown. Text only: no links, pictures or HTML are ever created. */
export default function ReplyText({ text }: { text: string }) {
  return <>{parseMarkdown(text).map((b, i) => {
    if (b.t === 'code') return <pre key={i}><code>{b.v}</code></pre>;
    if (b.t === 'ul') return <ul key={i}>{items(b.items)}</ul>;
    if (b.t === 'ol') return <ol key={i} start={b.start}>{items(b.items)}</ol>;
    if (b.t === 'h') return b.level <= 2 ? <h3 key={i}>{inline(b.c)}</h3> : <h4 key={i}>{inline(b.c)}</h4>;
    return <p key={i}>{inline(b.c)}</p>;
  })}</>;
}
