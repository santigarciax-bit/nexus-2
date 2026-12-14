import { useEffect, useState } from 'react';
import { MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errText, PROVIDERS, providerName, type Agent } from './api';
import { askConfirm } from './confirm';

const blank = { id: null as number | null, name: '', role: '', instructions: '', provider: 'auto' };

export default function Agents({ onChat }: { onChat: (id: number) => void }) {
  const [items, setItems] = useState<Agent[]>([]);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [error, setError] = useState('');
  const refresh = () => api.agents().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    try { await api.saveAgent(form); setForm(null); setError(''); refresh(); } catch (err) { setError(errText(err)); }
  }
  async function remove(a: Agent) {
    if (!await askConfirm(`Delete agent “${a.name}”? Its past chats are kept.`)) return;
    api.deleteAgent(a.id).then(refresh).catch(e => setError(errText(e)));
  }

  return <div className="page">
    <div className="page-head"><h1 className="page-title">Agents</h1>
      <button className="button-secondary" onClick={() => setForm({ ...blank })}><Plus size={15} /> New agent</button></div>
    <p className="muted">Agents are specialists with their own instructions and preferred AI provider. Start a chat with one to use it.</p>
    {error && <div className="error-note">{error}</div>}
    {form && <form className="panel form-panel" onSubmit={save}>
      <div className="form-row"><input placeholder="Name" value={form.name} maxLength={40} onChange={e => setForm({ ...form, name: e.target.value })} autoFocus />
        <input placeholder="Role (e.g. Research)" value={form.role} maxLength={40} onChange={e => setForm({ ...form, role: e.target.value })} />
        <select value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })}>
          <option value="auto">Auto (fallback)</option>{PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <textarea placeholder="Instructions — how should this agent behave?" rows={6} value={form.instructions} onChange={e => setForm({ ...form, instructions: e.target.value })} />
      <div className="form-row"><button className="button-secondary">Save agent</button><button type="button" className="button-secondary" onClick={() => setForm(null)}>Cancel</button></div>
    </form>}
    <div className="card-grid">{items.map(a => <section className="panel agent-card" key={a.id}>
      <div className="agent-row"><div className={'agent-avatar a' + (a.id % 3)}>{a.name[0]}</div>
        <div className="agent-info"><b>{a.name} <span className="agent-role">{a.role}</span></b><small>{a.provider === 'auto' ? 'Auto provider' : providerName(a.provider)}</small></div></div>
      <p className="agent-desc">{a.instructions || 'No instructions.'}</p>
      <div className="card-actions">
        <button className="button-secondary" onClick={() => onChat(a.id)}><MessageSquare size={14} /> Chat</button>
        <button className="icon-btn" aria-label="Edit agent" onClick={() => setForm({ id: a.id, name: a.name, role: a.role, instructions: a.instructions, provider: a.provider })}><Pencil size={15} /></button>
        <button className="icon-btn" aria-label="Delete agent" onClick={() => remove(a)}><Trash2 size={15} /></button></div>
    </section>)}</div>
    {!items.length && <small className="muted">No agents yet.</small>}
  </div>;
}
