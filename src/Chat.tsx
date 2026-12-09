import { useEffect, useRef, useState } from 'react';
import { FileText, Mic, Paperclip, Plus, Send, Square, Trash2, Volume2, X } from 'lucide-react';
import { api, errText, providerName, PROVIDERS, type Agent, type AttachmentMeta, type Conversation, type Message, type Plugin } from './api';
import { MAX_FILES, readAttachment, type Pending } from './attach';
import { canSpeak, loadTts, setTtsErrorHandler, speak, startRecording, stopSpeaking } from './voice';

/** A picture from the chat, fetched when it scrolls into use. */
function Picture({ a }: { a: AttachmentMeta }) {
  const [src, setSrc] = useState('');
  useEffect(() => { api.attachment(a.id).then(setSrc).catch(() => {}); }, [a.id]);
  return src ? <img className="att-img" src={src} alt={a.name} title={a.name} /> : <span className="att-chip">{a.name}</span>;
}

export default function Chat({ initialPrompt, onConsumed, onChanged, startAgent, onStartConsumed }: { initialPrompt: string; onConsumed: () => void; onChanged: () => void; startAgent: number | null; onStartConsumed: () => void }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState<number | null>(null);
  const [useKb, setUseKb] = useState(true);
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const rec = useRef<{ stop: () => Promise<string> } | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [provider, setProvider] = useState('auto');
  const [basic, setBasic] = useState(false);
  useEffect(() => { api.getSettings().then(s => setBasic(s.mode === 'basic')).catch(() => {}); }, []);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const refresh = () => api.conversations().then(setConvs).catch(e => setError(errText(e)));
  useEffect(() => { loadTts(); setTtsErrorHandler(setError); return () => setTtsErrorHandler(null); }, []);
  useEffect(() => { refresh(); api.agents().then(setAgents).catch(() => {}); api.plugins().then(setPlugins).catch(() => {}); }, []);
  useEffect(() => { if (startAgent !== null) { setCurrent(null); setMsgs([]); setAgentId(startAgent); onStartConsumed(); } }, [startAgent]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);
  useEffect(() => { if (initialPrompt) { setText(initialPrompt); onConsumed(); } }, [initialPrompt]);

  async function open(id: number | null) {
    setCurrent(id); setError('');
    setAgentId(id === null ? null : convs.find(c => c.id === id)?.agent_id ?? null);
    setMsgs(id === null ? [] : await api.messages(id).catch(e => { setError(errText(e)); return []; }));
  }

  // "/command text" -> prompt template, or the reply of a web-hook plug-in.
  async function expand(raw: string): Promise<string> {
    const m = raw.match(/^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i);
    const p = m && plugins.find(x => x.enabled && x.command === m[1].toLowerCase());
    if (!m || !p) return raw;
    const input = (m[2] ?? '').trim();
    if (!input) throw new Error(`Add some text after /${p.command}`);
    if (p.kind === 'prompt') return p.target.includes('{{input}}') ? p.target.split('{{input}}').join(input) : p.target + '\n\n' + input;
    const out = await api.runWebhook(p.command, input);
    return `Result from the “${p.name}” plug-in:\n${out}\n\nUser request: ${input}`;
  }

  async function toggleMic() {
    if (recording && rec.current) {
      setRecording(false); setTranscribing(true);
      try {
        const t = await api.transcribe(await rec.current.stop());
        if (t) setText(x => (x ? x + ' ' : '') + t); else setError('No speech detected.');
      } catch (e) { setError(errText(e)); } finally { rec.current = null; setTranscribing(false); }
      return;
    }
    try { setError(''); rec.current = await startRecording(); setRecording(true); }
    catch (e) { setError('Microphone unavailable: ' + errText(e)); }
  }

  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setError('');
    for (const f of list) {
      if (pending.length + 1 > MAX_FILES) { setError(`You can attach up to ${MAX_FILES} files per message.`); break; }
      try { const p = await readAttachment(f); setPending(cur => cur.length < MAX_FILES ? [...cur, p] : cur); } catch (e) { setError(errText(e)); }
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const pics = Array.from(e.clipboardData.files).filter(f => f.type.startsWith('image/'));
    if (pics.length) { e.preventDefault(); addFiles(pics); }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const typed = text.trim();
    if ((!typed && !pending.length) || busy) return;
    setError(''); setBusy(true);
    let content: string;
    try { content = await expand(typed); } catch (err) { setError(errText(err)); setBusy(false); return; }
    const sending = pending;
    setText(''); setPending([]);
    setMsgs(m => [...m, { id: -Date.now(), role: 'user', content: typed === content ? content : typed + '  (plug-in)', provider: null, created: '', attachments: sending.map((p, i) => ({ id: -1 - i, name: p.name, mime: p.mime })) }]);
    try {
      const r = await api.send(current, content, provider, current === null && !basic ? agentId : null, useKb, false, '', sending.map(({ name, mime, data }) => ({ name, mime, data })));
      setCurrent(r.conversation_id);
      if (autoSpeak) speak(r.message.content);
      setMsgs(await api.messages(r.conversation_id));
    } catch (err) {
      setError(errText(err));
      setPending(sending); setText(typed);   // put the message back so it can be sent again
      if (current !== null) setMsgs(await api.messages(current).catch(() => msgs)); else setMsgs([]);
    } finally { setBusy(false); refresh(); onChanged(); }
  }

  async function remove(id: number) {
    await api.deleteConversation(id).catch(e => setError(errText(e)));
    if (current === id) open(null);
    refresh(); onChanged();
  }

  // Agents are an Advanced-mode feature: the Basic website only ever answers as Nexus.
  const speaker = (!basic && agents.find(a => a.id === agentId)?.name) || 'N.E.X.U.S.';

  return <div className="chat-layout">
    <div className="chat-list">
      <button className="button-secondary" onClick={() => { open(null); }}><Plus size={15} /> New chat</button>
      {convs.map(c => <div key={c.id} className={'chat-item ' + (c.id === current ? 'selected' : '')} onClick={() => open(c.id)}>
        <span>{!basic && c.agent_id ? (agents.find(a => a.id === c.agent_id)?.name ?? '') + ' · ' : ''}{c.title}</span><button className="icon-btn small" aria-label="Delete conversation" onClick={e => { e.stopPropagation(); remove(c.id); }}><Trash2 size={14} /></button>
      </div>)}
      {!convs.length && <small className="muted">No conversations yet.</small>}
    </div>
    <div className={'chat-main' + (dragging ? ' dragging' : '')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}>
      <div className="chat-head">
        {!basic && <label>Agent <select value={agentId ?? ''} disabled={current !== null} onChange={e => setAgentId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">None (general assistant)</option>
          {agents.map(a => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}
        </select></label>}
        <div className="chat-tools">
          <label className="check"><input type="checkbox" checked={useKb} onChange={e => setUseKb(e.target.checked)} /> Use knowledge base</label>
          {canSpeak() && <label className="check"><input type="checkbox" checked={autoSpeak} onChange={e => { setAutoSpeak(e.target.checked); if (!e.target.checked) stopSpeaking(); }} /> Read replies aloud</label>}
        </div>
      </div>
      <div className="chat-scroll">
        {!msgs.length && <div className="chat-empty"><h2>What are we working on?</h2><p>{basic ? 'Ask anything. Attach text files with the paperclip, or drop them here.' : 'Messages go to your configured AI providers. “Auto” tries them in your fallback order. Attach pictures and text files with the paperclip, paste, or drop them here.'}</p></div>}
        {msgs.map(m => <div key={m.id} className={'bubble ' + m.role}>
          <div className="bubble-meta">{m.role === 'user' ? 'You' : speaker}{m.provider && <span> · {providerName(m.provider)}</span>}</div>
          {(m.content || !m.attachments?.length) && <div className="bubble-body">{m.content}</div>}
          {!!m.attachments?.length && <div className="att-row">{m.attachments.map(a => a.mime.startsWith('image/') && a.id > 0 ? <Picture key={a.id} a={a} /> : <span key={a.id} className="att-chip"><FileText size={12} /> {a.name}</span>)}</div>}
          {m.role === 'assistant' && canSpeak() && <button className="speak-btn" aria-label="Read aloud" onClick={() => speak(m.content)}><Volume2 size={13} /></button>}
        </div>)}
        {busy && <div className="bubble assistant"><div className="bubble-meta">{speaker}</div><div className="bubble-body muted">Thinking…</div></div>}
        <div ref={endRef} />
      </div>
      {error && <div className="error-note">{error}</div>}
      {text.startsWith('/') && !text.includes(' ') && <div className="slash-hint">
        {plugins.filter(p => p.enabled && p.command.startsWith(text.slice(1).toLowerCase())).map(p => <button key={p.id} type="button" onClick={() => setText('/' + p.command + ' ')} title={p.description}>/{p.command}</button>)}
      </div>}
      {!!pending.length && <div className="att-pending">{pending.map((p, i) => <span key={i} className="att-chip">{p.preview ? <img src={p.preview} alt="" /> : <FileText size={14} />}<em>{p.name}</em><button type="button" aria-label={`Remove ${p.name}`} onClick={() => setPending(cur => cur.filter((_, j) => j !== i))}><X size={12} /></button></span>)}</div>}
      <form className="prompt-box chat-input" onSubmit={send}>
        {basic ? <span className="mode-tag" title="Change in Settings">Basic</span> : <select value={provider} onChange={e => setProvider(e.target.value)} aria-label="Provider">
          <option value="auto">Auto (fallback)</option>
          {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <input ref={fileInput} type="file" multiple hidden onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" className="mic" aria-label="Attach files" title={basic ? 'Attach text files' : 'Attach pictures or text files'} disabled={busy} onClick={() => fileInput.current?.click()}><Paperclip size={16} /></button>
        <input value={text} onChange={e => setText(e.target.value)} onPaste={onPaste} placeholder={recording ? 'Listening… click the mic to stop' : transcribing ? 'Transcribing…' : 'Ask anything, or type / for plug-ins…'} autoFocus />
        <button type="button" className={'mic' + (recording ? ' rec' : '')} aria-label={recording ? 'Stop dictation' : 'Start dictation'} title="Dictate (uses the speech service in Settings → Voice)" disabled={busy || transcribing} onClick={toggleMic}>{recording ? <Square size={14} /> : <Mic size={16} />}</button>
        <button aria-label="Send" disabled={busy}><Send size={16} /></button>
      </form>
    </div>
  </div>;
}
