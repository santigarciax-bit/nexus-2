import { useCallback, useEffect, useState } from 'react';
import { AudioLines, Blocks, Bot, BrainCircuit, ImageIcon, Cpu, Database, Gauge, LayoutDashboard, ListTodo, LockKeyhole, MessageSquare, MessageSquarePlus, Network, Send, Settings2, ShieldCheck, Sparkles, Zap, Menu } from 'lucide-react';
import { api, errText, inTauri, PROVIDERS, VAULT, type Conversation, type Mission, type Stats } from './api';
import { localStamp } from './when';
import { systemStatus } from './status';
import Chat from './Chat';
import Agents from './Agents';
import Knowledge from './Knowledge';
import Images from './Images';
import Plugins from './Plugins';
import VoiceMode from './VoiceMode';
import Missions from './Missions';
import Settings from './Settings';
import UpdateBanner from './UpdateBanner';
import Feedback from './Feedback';
import RemoteMenu from './RemoteMenu';
import { MOBILE } from './device';
import { WEB, WEB_MODEL } from './platform';
import ConfirmBox from './ConfirmBox';
import { useBack } from './useBack';

const nav = [['Command center', LayoutDashboard], ['Conversations', MessageSquare], ['Missions', ListTodo], ['Agents', Bot], ['Knowledge base', Database], ['Voice', AudioLines], ['Images', ImageIcon], ['Plug-ins', Blocks], ['Settings', Settings2]] as const;
type Page = typeof nav[number][0];
const pct = (n: number) => Math.round(n);

export default function App() {
  const [page, setPage] = useState<Page>('Command center');
  const [stats, setStats] = useState<Stats | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [prompt, setPrompt] = useState('');
  const [pending, setPending] = useState('');
  const [startAgent, setStartAgent] = useState<number | null>(null);
  const [basic, setBasic] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { if (basic && page === 'Command center') api.basicStatus().then(setSignedIn).catch(() => setSignedIn(false)); }, [basic, page]);
  const [feedback, setFeedback] = useState(false);
  // Phones and narrow tablets show the sidebar as a slide-out menu.
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [page]);
  useBack(page !== 'Command center', () => setPage('Command center'));
  useBack(menu, () => setMenu(false));
  useBack(feedback, () => setFeedback(false));
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    Promise.all([api.stats(), api.conversations(), api.missions(), api.keyStatus(), api.getSettings()])
      .then(([s, c, m, k, set]) => { setBasic(set.mode === 'basic'); setStats(s); setConvs(c); setMissions(m); setKeys(k); setError(''); })
      .catch(e => setError(errText(e)));
  }, []);
  useEffect(() => { if (!inTauri()) { setError('Run inside the desktop app: npm run tauri dev'); return; } refresh(); const t = setInterval(refresh, WEB ? 10000 : 3000); return () => clearInterval(t); }, [refresh]);

  function submit(e: React.FormEvent) { e.preventDefault(); if (prompt.trim()) { setPending(prompt.trim()); setPrompt(''); setPage('Conversations'); } }
  const connected = PROVIDERS.filter(p => keys[p.id]);
  const status = systemStatus(basic ? 'basic' : 'advanced', signedIn, connected.length, WEB, WEB_MODEL);
  const date = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date()).toUpperCase();

  return <div className={'app-shell' + (menu ? ' menu-open' : '')}>{menu && <div className="menu-shade" onClick={() => setMenu(false)} />}<aside className="sidebar">
    <div className="brand"><div className="brand-mark"><Network size={19} /></div><div><b>N.E.X.U.S.</b><span>INTELLIGENCE SYSTEM</span></div></div>
    <div className="nav-label">WORKSPACE</div>
    <nav>{nav.filter(([name]) => !(basic && name === 'Agents')).map(([name, Icon]) => <button key={name} onClick={() => { setPage(name); setMenu(false); }} className={'nav-item ' + (page === name ? 'selected' : '')}><Icon size={17} />{name}{name === 'Missions' && !!stats?.missions_open && <span className="nav-count">{stats.missions_open}</span>}</button>)}</nav>
    <div className="side-bottom"><button className="nav-item feedback-btn" onClick={() => { setFeedback(true); setMenu(false); }}><MessageSquarePlus size={17} />Feedback</button>{(!MOBILE || WEB) && <RemoteMenu />}<div className="secure-note"><ShieldCheck size={16} /><div><b>Private by design</b><small>Keys live in {VAULT}</small></div></div></div>
  </aside><main className="main">
    <UpdateBanner />
    <ConfirmBox />
    {feedback && <Feedback onClose={() => setFeedback(false)} />}
    <header className="topbar">{(MOBILE || WEB) && <button className="icon-btn menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(open => !open)}><Menu size={18} /></button>}<div className="crumb"><span>Workspace</span><span className="slash">/</span><b>{page}</b></div>
      <div className="top-actions"><div className={'system-pill' + (status.ready ? '' : ' off')}><i />{status.pill}</div></div></header>
    <div className="content">
      {error && <div className="error-note">{error}</div>}
      {page === 'Conversations' && <Chat initialPrompt={pending} onConsumed={() => setPending('')} onChanged={refresh} startAgent={startAgent} onStartConsumed={() => setStartAgent(null)} />}
      {page === 'Missions' && <Missions onChanged={refresh} />}
      {page === 'Agents' && <Agents onChat={id => { setStartAgent(id); setPage('Conversations'); }} />}
      {page === 'Voice' && <VoiceMode onChanged={refresh} />}
      {page === 'Images' && <Images />}
      {page === 'Plug-ins' && <Plugins />}
      {page === 'Knowledge base' && <Knowledge onChanged={refresh} />}
      {page === 'Settings' && <Settings onChanged={refresh} />}
      {page === 'Command center' && <>
        <div className="welcome-row"><div><div className="eyebrow"><span className="live-dot" /> {date}</div><h1>Your command center<span>.</span></h1><p>Welcome back. Here's your workspace at a glance.</p></div></div>
        <section className="hero"><div className="hero-glow" /><div className="hero-copy">
          <div className="eyebrow purple"><Sparkles size={13} /> NEXUS INTELLIGENCE</div>
          <h2>Think bigger.<br /><em>Move with clarity.</em></h2><p>What are we working on today?</p>
          <form className="prompt-box" onSubmit={submit}><Sparkles size={17} /><input value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Ask anything, or describe a mission..." /><button aria-label="Send prompt"><Send size={16} /></button></form>
          <div className="suggestions"><span>TRY</span>{['Summarize my missions', 'Research an idea', 'Plan my week'].map(s => <button key={s} onClick={() => setPrompt(s)}>{s}</button>)}</div>
        </div>
        <div className="core-visual"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="orbit orbit-three" /><div className="core"><BrainCircuit size={35} /></div><div className="orbit-dot dot-a" /><div className="orbit-dot dot-b" /><div className="orbit-dot dot-c" /><div className="core-caption"><span>CORE SYSTEM</span><b>{status.core}</b></div></div>
        <div className="hero-footer">{basic ? <div><span className="foot-label">BASIC MODE</span><div className="provider"><b>Nexus account</b>{signedIn ? <span className="configured green">Signed in</span> : <span className="offline">{signedIn === null ? 'Checking…' : 'Not signed in'}</span>}</div></div> : PROVIDERS.map(p => <div key={p.id}><span className="foot-label">{p.name.toUpperCase()}</span><div className="provider"><b>{p.name}</b>{keys[p.id] ? <span className="configured green">Connected</span> : <span className="offline">Not connected</span>}</div></div>)}
          <button className="connect-link" onClick={() => setPage('Settings')}><LockKeyhole size={14} /> {basic ? (signedIn ? 'Open Settings' : 'Sign in') : 'Configure providers'}</button></div></section>
        <div className="section-heading"><div><h3>Live overview</h3><p>Real data from your workspace and this device</p></div></div>
        <section className="stats-grid">{([
          basic ? ['Nexus account', signedIn ? 'On' : 'Off', signedIn ? 'signed in' : '', <Zap />] as const : ['Providers connected', stats?.providers_connected ?? 0, 'of ' + PROVIDERS.length, <Zap />] as const, ['Missions open', stats?.missions_open ?? 0, 'of ' + (stats?.missions_total ?? 0), <ListTodo />],
          ['Conversations', stats?.conversations ?? 0, (stats?.messages ?? 0) + ' messages', <Database />], ...(MOBILE ? [] : [['CPU load', pct(stats?.cpu ?? 0) + '%', '', <Gauge />] as const])] as const)
          .map(([label, value, sub, icon]) => <div className="stat-card" key={label}><div className="stat-top"><span>{label}</span>{icon}</div><div className="stat-value">{value}{sub && <small> {sub}</small>}</div></div>)}</section>
        <div className="lower-grid">
          <section className="panel"><div className="panel-heading"><div><h3>Recent conversations</h3><p>Pick up where you left off</p></div></div>
            {convs.slice(0, 5).map(c => <div className="feed-event" key={c.id}><div className="event-info"><b>{c.title}</b><span>{localStamp(c.created)}</span></div></div>)}
            {!convs.length && <small className="muted">Nothing yet — ask something above.</small>}
            <button className="panel-link" onClick={() => setPage('Conversations')}>Open conversations →</button></section>
          <section className="panel"><div className="panel-heading"><div><h3>Open missions</h3><p>What's on your plate</p></div></div>
            {missions.filter(m => m.status !== 'done').slice(0, 5).map(m => <div className="timeline-row" key={m.id}><div className={'timeline-mark ' + (m.status === 'doing' ? 'current' : '')}><i /></div><div><b>{m.title}</b></div></div>)}
            {!missions.some(m => m.status !== 'done') && <small className="muted">No open missions.</small>}
            <button className="panel-link" onClick={() => setPage('Missions')}>Manage missions →</button></section>
        </div>
        <section className="panel monitor" style={{ marginTop: 13 }}><div className="panel-heading"><div><h3>System monitor</h3><p>This device, live</p></div><Cpu size={17} /></div>
          {([['Processor', stats?.cpu ?? 0, ''], ['Memory', stats?.memory ?? 0, 'meter-cyan'], ['Storage', stats?.storage ?? 0, 'meter-blue']] as const).filter(([label]) => !(MOBILE && label === 'Processor')).map(([label, v, k]) => <div className="monitor-item" key={label}><span>{label}</span><div className="meter"><i className={k} style={{ width: `${v}%` }} /></div><b>{pct(v)}%</b></div>)}</section>
      </>}
    </div></main></div>;
}
