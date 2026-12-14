import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Code2, Download, Globe, Languages, Lightbulb, ListChecks, Mail, Pencil, Plus, Puzzle, Search, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react';
import { api, errText, type Plugin } from './api';
import { MOBILE } from './device';
import { HOOK_RULE, safeHookUrl } from './webhookUrl';
import Connectors from './Connectors';
import { askConfirm } from './confirm';
import { useBack } from './useBack';

type Draft = { id: number | null; name: string; command: string; description: string; kind: string; target: string };
const blank: Draft = { id: null, name: '', command: '', description: '', kind: 'prompt', target: '' };

// Ready-made plug-ins that can be added in one click (prompt templates only — they never run code).
const CATALOG: (Draft & { category: string })[] = [
  { id: null, category: 'Writing', name: 'Proofread', command: 'proofread', description: 'Fix spelling, grammar and punctuation without changing the meaning.', kind: 'prompt', target: 'Proofread the text below. Fix spelling, grammar and punctuation, keep my wording and tone, and list what you changed.\n\n{{input}}' },
  { id: null, category: 'Writing', name: 'Email draft', command: 'email', description: 'Turn rough notes into a clear, polite email.', kind: 'prompt', target: 'Write a clear, polite, concise email from these notes. Include a subject line.\n\n{{input}}' },
  { id: null, category: 'Writing', name: 'Make shorter', command: 'shorten', description: 'Cut text to the essentials.', kind: 'prompt', target: 'Rewrite the following text to be at most half as long while keeping every key point.\n\n{{input}}' },
  { id: null, category: 'Learning', name: 'Explain like I’m five', command: 'eli5', description: 'Explain anything as if to a curious beginner.', kind: 'prompt', target: 'Explain the following in very simple words, with one everyday analogy.\n\n{{input}}' },
  { id: null, category: 'Learning', name: 'Quiz me', command: 'quiz', description: 'Make a short quiz with answers on any topic.', kind: 'prompt', target: 'Create a 5-question quiz about the topic or text below. Put the answers at the end.\n\n{{input}}' },
  { id: null, category: 'Learning', name: 'Study plan', command: 'plan', description: 'Break a goal into a step-by-step plan.', kind: 'prompt', target: 'Turn this goal into a realistic step-by-step plan with time estimates.\n\n{{input}}' },
  { id: null, category: 'Code', name: 'Code review', command: 'review', description: 'Find bugs and suggest improvements.', kind: 'prompt', target: 'Review this code. List bugs first, then risks, then small improvements. Be specific.\n\n{{input}}' },
  { id: null, category: 'Code', name: 'Explain code', command: 'codex', description: 'Walk through what code does, line by line.', kind: 'prompt', target: 'Explain what this code does, step by step, in plain language.\n\n{{input}}' },
  { id: null, category: 'Code', name: 'Write tests', command: 'tests', description: 'Generate unit tests for a function.', kind: 'prompt', target: 'Write thorough unit tests for the code below, covering normal, edge and error cases.\n\n{{input}}' },
  { id: null, category: 'Everyday', name: 'Brainstorm', command: 'ideas', description: 'Get ten creative ideas on any subject.', kind: 'prompt', target: 'Brainstorm 10 varied, creative ideas for the following. One line each.\n\n{{input}}' },
  { id: null, category: 'Everyday', name: 'Pros & cons', command: 'proscons', description: 'Weigh a decision with a clear verdict.', kind: 'prompt', target: 'List the pros and cons of the following decision, then give a short recommendation.\n\n{{input}}' },
  { id: null, category: 'Everyday', name: 'Translate to Spanish', command: 'es', description: 'Translate into natural Spanish.', kind: 'prompt', target: 'Translate the following into natural Spanish.\n\n{{input}}' },
];

const ICONS: Record<string, typeof Puzzle> = { proofread: Check, email: Mail, shorten: Wand2, eli5: Lightbulb, quiz: ListChecks, plan: BookOpen, review: Code2, codex: Code2, tests: Code2, ideas: Sparkles, proscons: ListChecks, es: Languages, translate: Languages, summarize: BookOpen, explain: Lightbulb, rewrite: Wand2 };
const iconFor = (p: { command: string; kind: string }) => ICONS[p.command] ?? (p.kind === 'webhook' ? Globe : Puzzle);
const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

export default function Plugins() {
  const [items, setItems] = useState<Plugin[]>([]);
  const [tab, setTab] = useState<'connectors' | 'discover' | 'installed'>('connectors');
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<(Draft & { category?: string }) | null>(null);
  const [error, setError] = useState('');
  useBack(detail !== null, () => setDetail(null));
  useBack(form !== null, () => setForm(null));
  const file = useRef<HTMLInputElement>(null);
  const refresh = () => api.plugins().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);

  const installedByCmd = useMemo(() => new Map(items.map(p => [p.command, p])), [items]);
  const cats = ['All', ...Array.from(new Set(CATALOG.map(c => c.category)))];
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const catalog = CATALOG.filter(c => (cat === 'All' || c.category === cat) && (!q.trim() || match(c.name + ' ' + c.command + ' ' + c.description)));
  const mine = items.filter(p => !q.trim() || match(p.name + ' ' + p.command + ' ' + p.description));

  async function add(c: Draft) {
    try { await api.savePlugin({ ...c, id: null }); setError(''); await refresh(); } catch (err) { setError(errText(err)); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (form.kind === 'webhook' && !safeHookUrl(form.target)) { setError(HOOK_RULE); return; }
    try { await api.savePlugin(form); setForm(null); setError(''); refresh(); } catch (err) { setError(errText(err)); }
  }
  function exportAll() {
    const data = JSON.stringify(items.map(({ name, command, description, kind, target }) => ({ name, command, description, kind, target })), null, 2);
    const a = document.createElement('a');
    a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(data);
    a.download = 'nexus-plugins.json'; a.click();
  }
  async function importFile(files: FileList | null) {
    const f = files?.[0]; if (!f) return;
    try {
      const list = JSON.parse(await f.text());
      if (!Array.isArray(list) || list.length > 50) throw new Error('Expected a list of up to 50 plug-ins');
      const hooks = list.filter((p: { kind?: string }) => p.kind === 'webhook');
      if (hooks.length && !await askConfirm(`This file contains ${hooks.length} web-hook plug-in(s). They send your message text to the URLs inside. Only import files you trust. Continue?`, 'Import')) {
        if (file.current) file.current.value = '';
        return;
      }
      const problems: string[] = [];
      for (const p of list) {
        if (p.kind === 'webhook' && !safeHookUrl(String(p.target ?? ''))) { problems.push(`/${p.command}: ${HOOK_RULE}`); continue; }
        try { await api.savePlugin({ id: null, name: String(p.name ?? ''), command: String(p.command ?? ''), description: String(p.description ?? ''), kind: String(p.kind ?? ''), target: String(p.target ?? '') }); }
        catch (e) { problems.push(`/${p.command}: ${errText(e)}`); }
      }
      setError(problems.join(' · '));
    } catch (e) { setError('Could not import: ' + errText(e)); }
    if (file.current) file.current.value = '';
    refresh();
  }

  const Tile = ({ p }: { p: { command: string; kind: string } }) => {
    const Icon = iconFor(p); const h = hue(p.command);
    return <div className="pl-icon" style={{ background: `hsl(${h} 45% 20%)`, color: `hsl(${h} 90% 78%)` }}><Icon size={20} /></div>;
  };

  return <div className="page">
    <div className="page-head"><h1 className="page-title">Plug-ins</h1>
      <div className="form-row">
        {!MOBILE && <button className="button-secondary" onClick={exportAll}><Download size={15} /> Export</button>}
        <button className="button-secondary" onClick={() => file.current?.click()}><Upload size={15} /> Import</button>
        <button className="button-secondary" onClick={() => setForm({ ...blank })}><Plus size={15} /> Create</button>
        <input ref={file} type="file" hidden accept=".json" onChange={e => importFile(e.target.files)} /></div></div>
    <p className="muted">Add commands to chat — type <code>/</code> in any conversation to use them. Plug-ins only reshape your message or call a web address you choose; they never run code on your device.</p>
    {error && <div className="error-note">{error}</div>}

    <div className="pl-bar">
      <div className="pl-tabs">
        <button className={tab === 'connectors' ? 'on' : ''} onClick={() => setTab('connectors')}>Connectors</button>
        <button className={tab === 'discover' ? 'on' : ''} onClick={() => setTab('discover')}>Discover</button>
        <button className={tab === 'installed' ? 'on' : ''} onClick={() => setTab('installed')}>Installed <span>{items.length}</span></button>
      </div>
      {tab !== 'connectors' && <label className="pl-search"><Search size={14} /><input placeholder="Search plug-ins" value={q} onChange={e => setQ(e.target.value)} aria-label="Search plug-ins" /></label>}
    </div>

    {form && <form className="panel form-panel" onSubmit={save}>
      <div className="form-row"><input placeholder="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} autoFocus />
        <input placeholder="command (e.g. summarize)" value={form.command} onChange={e => setForm({ ...form, command: e.target.value })} />
        <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}><option value="prompt">Prompt template</option><option value="webhook">Web hook</option></select></div>
      <input placeholder="Description (optional)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
      <textarea rows={form.kind === 'prompt' ? 5 : 2} value={form.target} onChange={e => setForm({ ...form, target: e.target.value })}
        placeholder={form.kind === 'prompt' ? 'Template — use {{input}} where your text goes' : 'https://example.com/hook  (receives {"command","input"} as JSON; reply with text or {"text":"…"})'} />
      <div className="form-row"><button className="button-secondary">Save plug-in</button><button type="button" className="button-secondary" onClick={() => setForm(null)}>Cancel</button></div>
    </form>}

    {tab === 'connectors' && <Connectors />}

    {tab === 'discover' && <>
      <div className="pl-chips">{cats.map(c => <button key={c} className={c === cat ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      <div className="pl-grid">
        {catalog.map(c => {
          const have = installedByCmd.get(c.command);
          return <div className="pl-card" key={c.command} onClick={() => setDetail(c)}>
            <Tile p={c} />
            <div className="pl-body"><b>{c.name}</b><small>{c.description}</small><em>/{c.command} · {c.category}</em></div>
            {have ? <span className="pl-added"><Check size={13} /> Added</span>
              : <button className="pl-add" aria-label={`Add ${c.name}`} onClick={e => { e.stopPropagation(); add(c); }}><Plus size={15} /></button>}
          </div>;
        })}
        {!catalog.length && <small className="muted">Nothing matches your search.</small>}
      </div>
    </>}

    {tab === 'installed' && <div className="pl-grid">
      {mine.map(p => <div className="pl-card" key={p.id} onClick={() => setDetail(p)}>
        <Tile p={p} />
        <div className="pl-body"><b>{p.name}</b><small>{p.description || p.target}</small><em>/{p.command} · {p.kind === 'prompt' ? 'Prompt' : 'Web hook'}</em></div>
        <label className="pl-switch" onClick={e => e.stopPropagation()} title={p.enabled ? 'On' : 'Off'}>
          <input type="checkbox" checked={p.enabled} onChange={e => api.setPluginEnabled(p.id, e.target.checked).then(refresh)} aria-label={`Enable ${p.name}`} /><span /></label>
      </div>)}
      {!mine.length && <small className="muted">{items.length ? 'Nothing matches your search.' : 'No plug-ins installed. Browse Discover to add some.'}</small>}
    </div>}

    {detail && (() => {
      const have = installedByCmd.get(detail.command);
      return <div className="pl-modal" onClick={() => setDetail(null)}>
        <div className="pl-sheet" onClick={e => e.stopPropagation()}>
          <button className="icon-btn pl-x" aria-label="Close" onClick={() => setDetail(null)}><X size={16} /></button>
          <div className="pl-head"><Tile p={detail} /><div><h2>{detail.name}</h2><small>/{detail.command} · {detail.kind === 'prompt' ? 'Prompt template' : 'Web hook'}</small></div></div>
          <p>{detail.description || 'No description.'}</p>
          <h4>{detail.kind === 'prompt' ? 'Template' : 'Sends your text to'}</h4>
          <pre>{detail.target}</pre>
          <p className="muted">{detail.kind === 'prompt' ? 'Type /' + detail.command + ' followed by your text in any chat. {{input}} is replaced by what you type.' : 'Your text is sent to this address, and its reply is given to the AI.'}</p>
          <div className="form-row">
            {have ? <>
              <button className="button-secondary" onClick={() => { setForm({ id: have.id, name: have.name, command: have.command, description: have.description, kind: have.kind, target: have.target }); setDetail(null); setTab('installed'); }}><Pencil size={14} /> Edit</button>
              <button className="button-secondary" onClick={async () => { if (await askConfirm(`Remove /${have.command}?`, 'Remove')) api.deletePlugin(have.id).then(() => { setDetail(null); refresh(); }); }}><Trash2 size={14} /> Remove</button>
            </> : <button className="button-secondary" onClick={() => add(detail).then(() => setDetail(null))}><Plus size={14} /> Add plug-in</button>}
          </div>
        </div>
      </div>;
    })()}
  </div>;
}
