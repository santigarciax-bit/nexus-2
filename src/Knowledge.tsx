import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { api, errText, type Note } from './api';
import { localDay } from './when';
import { askConfirm } from './confirm';

const MAX_BYTES = 200_000;

export default function Knowledge({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<Note[]>([]);
  const [form, setForm] = useState<{ id: number | null; title: string; content: string } | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const refresh = () => api.notes().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);
  const done = () => { refresh(); onChanged(); };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    try { await api.saveNote(form.id, form.title, form.content); setForm(null); setError(''); done(); } catch (err) { setError(errText(err)); }
  }

  async function importFiles(files: FileList | null) {
    if (!files) return;
    const problems: string[] = [];
    for (const f of Array.from(files)) {
      if (!/\.(txt|md|markdown|csv|json)$/i.test(f.name)) { problems.push(`${f.name}: unsupported type (use .txt, .md, .csv or .json)`); continue; }
      if (f.size > MAX_BYTES) { problems.push(`${f.name}: larger than 200 KB`); continue; }
      try { await api.saveNote(null, f.name.replace(/\.[^.]+$/, ''), await f.text()); } catch (e) { problems.push(`${f.name}: ${errText(e)}`); }
    }
    setError(problems.join(' · '));
    if (file.current) file.current.value = '';
    done();
  }

  const shown = items.filter(n => (n.title + ' ' + n.content).toLowerCase().includes(q.toLowerCase()));

  return <div className="page">
    <div className="page-head"><h1 className="page-title">Knowledge base</h1>
      <div className="form-row">
        <button className="button-secondary" onClick={() => file.current?.click()}><Upload size={15} /> Import files</button>
        <button className="button-secondary" onClick={() => setForm({ id: null, title: '', content: '' })}><Plus size={15} /> New note</button>
        <input ref={file} type="file" multiple hidden accept=".txt,.md,.markdown,.csv,.json" onChange={e => importFiles(e.target.files)} /></div></div>
    <p className="muted">Notes stay on this device. In chat, the most relevant notes are shared with the AI provider you use for that message — turn off “Use knowledge base” in a chat to prevent that.</p>
    {error && <div className="error-note">{error}</div>}
    {form && <form className="panel form-panel" onSubmit={save}>
      <input placeholder="Title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} autoFocus />
      <textarea placeholder="Write or paste anything you want your agents to know…" rows={10} value={form.content} onChange={e => setForm({ ...form, content: e.target.value })} />
      <div className="form-row"><button className="button-secondary">Save note</button><button type="button" className="button-secondary" onClick={() => setForm(null)}>Cancel</button></div>
    </form>}
    <div className="prompt-box"><Search size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${items.length} note${items.length === 1 ? '' : 's'}…`} /></div>
    <section className="panel list-panel">
      {shown.map(n => <div className="note-row" key={n.id}>
        <div className="note-text"><b>{n.title}</b><small>{n.content.slice(0, 160) || 'Empty note'}</small></div>
        <time>{localDay(n.created)}</time>
        <button className="icon-btn" aria-label="Edit note" onClick={() => setForm({ id: n.id, title: n.title, content: n.content })}><Pencil size={15} /></button>
        <button className="icon-btn" aria-label="Delete note" onClick={async () => { if (await askConfirm(`Delete “${n.title}”?`)) api.deleteNote(n.id).then(done).catch(e => setError(errText(e))); }}><Trash2 size={15} /></button>
      </div>)}
      {!shown.length && <small className="muted">{items.length ? 'No notes match.' : 'No notes yet. Add one or import files.'}</small>}
    </section>
  </div>;
}
