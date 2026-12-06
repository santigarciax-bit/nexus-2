import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, errText, type Mission } from './api';

const NEXT: Record<Mission['status'], Mission['status']> = { todo: 'doing', doing: 'done', done: 'todo' };
const LABEL: Record<Mission['status'], string> = { todo: 'To do', doing: 'In progress', done: 'Done' };

export default function Missions({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<Mission[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const refresh = () => api.missions().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);
  const run = (p: Promise<unknown>) => p.then(() => { refresh(); onChanged(); }).catch(e => setError(errText(e)));

  return <div className="page">
    <h1 className="page-title">Missions</h1>
    <form className="prompt-box" onSubmit={e => { e.preventDefault(); if (title.trim()) { run(api.addMission(title)); setTitle(''); } }}>
      <Plus size={17} /><input value={title} onChange={e => setTitle(e.target.value)} placeholder="Add a mission…" /><button aria-label="Add mission"><Plus size={16} /></button>
    </form>
    {error && <div className="error-note">{error}</div>}
    <section className="panel list-panel">
      {items.map(m => <div className="timeline-row" key={m.id}>
        <div className={'timeline-mark ' + (m.status === 'done' ? 'done' : m.status === 'doing' ? 'current' : '')}><i /></div>
        <div><b className={m.status === 'done' ? 'struck' : ''}>{m.title}</b><small>{m.created}</small></div>
        <button className="status-btn" onClick={() => run(api.setMissionStatus(m.id, NEXT[m.status]))}>{LABEL[m.status]}</button>
        <button className="icon-btn small" aria-label="Delete mission" onClick={() => run(api.deleteMission(m.id))}><Trash2 size={14} /></button>
      </div>)}
      {!items.length && <small className="muted">No missions yet. Add one above.</small>}
    </section>
  </div>;
}
