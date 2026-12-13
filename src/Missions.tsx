import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, errText, type Mission } from './api';
import { localStamp } from './when';

const NEXT: Record<Mission['status'], Mission['status']> = { todo: 'doing', doing: 'done', done: 'todo' };
const LABEL: Record<Mission['status'], string> = { todo: 'To do', doing: 'In progress', done: 'Done' };

export default function Missions({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<Mission[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [asking, setAsking] = useState('');
  useEffect(() => { if (!asking) return; const t = setTimeout(() => setAsking(''), 4000); return () => clearTimeout(t); }, [asking]);
  const refresh = () => api.missions().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);
  const run = (p: Promise<unknown>) => p.then(() => { refresh(); onChanged(); }).catch(e => setError(errText(e)));

  // Reopening finished work and deleting both take a second click.
  const confirmed = (what: string, act: () => void) => { if (asking !== what) { setAsking(what); return; } setAsking(''); act(); };
  function add(e: React.FormEvent) {
    e.preventDefault();
    const typed = title;
    if (!typed.trim()) return;
    setTitle('');
    api.addMission(typed).then(() => { setError(''); refresh(); onChanged(); })
      .catch(err => { setTitle(now => now || typed); setError(errText(err)); });
  }

  return <div className="page">
    <h1 className="page-title">Missions</h1>
    <form className="prompt-box" onSubmit={add}>
      <Plus size={17} /><input value={title} onChange={e => setTitle(e.target.value)} placeholder="Add a mission…" /><button aria-label="Add mission"><Plus size={16} /></button>
    </form>
    {error && <div className="error-note">{error}</div>}
    <section className="panel list-panel">
      {items.map(m => <div className="timeline-row" key={m.id}>
        <div className={'timeline-mark ' + (m.status === 'done' ? 'done' : m.status === 'doing' ? 'current' : '')}><i /></div>
        <div><b className={m.status === 'done' ? 'struck' : ''}>{m.title}</b><small>{localStamp(m.created)}</small></div>
        <button className="status-btn" onClick={() => { const move = () => run(api.setMissionStatus(m.id, NEXT[m.status])); if (m.status === 'done') confirmed('reopen:' + m.id, move); else move(); }}>{asking === 'reopen:' + m.id ? 'Reopen?' : LABEL[m.status]}</button>
        <button className={'icon-btn small' + (asking === 'delete:' + m.id ? ' danger' : '')} aria-label={asking === 'delete:' + m.id ? 'Confirm delete' : 'Delete mission'} onClick={() => confirmed('delete:' + m.id, () => run(api.deleteMission(m.id)))}>{asking === 'delete:' + m.id ? 'Delete?' : <Trash2 size={14} />}</button>
      </div>)}
      {!items.length && <small className="muted">No missions yet. Add one above.</small>}
    </section>
  </div>;
}
