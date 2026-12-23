import { useEffect, useRef, useState } from 'react';
import { FileText, Mic, Paperclip, Plus, Send, Square, Trash2, Volume2, X } from 'lucide-react';
import { api, errText, providerName, type Agent, type AttachmentMeta, type Conversation, type Message, type Plugin } from './api';
import { MAX_FILES, readAttachment, type Pending } from './attach';
import { filesThatFit, restoreDraft, isSendKey, showsSend, type Pos } from './chatLogic';
import { HOOK_RULE, safeHookUrl } from './webhookUrl';
import ReplyText from './ReplyText';
import { canReadHere, loadTts, setTtsErrorHandler, speak, startRecording, stopSpeaking } from './voice';
import { MOBILE } from './device';
import { WEB } from './platform';
import AtomModelSelect from './AtomModelSelect';
import AtomPicker from './AtomPicker';

// The folder and computer tools are in the installed computer app; the screen and mouse ones on Windows only.
const CAN_WORK = !WEB && !MOBILE;
const CAN_CONTROL = CAN_WORK && navigator.userAgent.includes('Windows');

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
  const [useFolder, setUseFolder] = useState(() => CAN_WORK && localStorage.getItem('nexus.atomFolder') === '1');
  const [useComputer, setUseComputer] = useState(false);
  const [folder, setFolder] = useState('');
  useEffect(() => { if (CAN_WORK) api.getSettings().then(s => { setFolder(s.atom_folder ?? ''); if (!s.atom_folder) setUseFolder(false); }).catch(() => {}); }, []);
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [aloud, setAloud] = useState(canReadHere);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const rec = useRef<{ stop: () => Promise<string> } | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // Which chat is on screen, so a reply that arrives late never pulls the person away from another one.
  const view = useRef(0);
  const onScreenId = useRef<number | null>(null);
  const here = (): Pos => ({ view: view.current, conv: onScreenId.current });
  const [waiting, setWaiting] = useState<Pos | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);
  useEffect(() => { if (confirming === null) return; const t = setTimeout(() => setConfirming(null), 4000); return () => clearTimeout(t); }, [confirming]);
  const goTo = (id: number | null) => { view.current += 1; onScreenId.current = id; setCurrent(id); };
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const refresh = () => api.conversations().then(setConvs).catch(e => setError(errText(e)));
  useEffect(() => { loadTts().then(() => setAloud(canReadHere())); setTtsErrorHandler(setError); return () => setTtsErrorHandler(null); }, []);
  useEffect(() => { refresh(); api.agents().then(setAgents).catch(() => {}); api.plugins().then(setPlugins).catch(() => {}); }, []);
  useEffect(() => { if (startAgent !== null) { goTo(null); setMsgs([]); setAgentId(startAgent); onStartConsumed(); } }, [startAgent]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);
  useEffect(() => { if (initialPrompt) { setText(initialPrompt); onConsumed(); } }, [initialPrompt]);

  async function open(id: number | null) {
    goTo(id); setError('');
    setAgentId(id === null ? null : convs.find(c => c.id === id)?.agent_id ?? null);
    const asked = view.current;
    const loaded = id === null ? [] : await api.messages(id).catch(e => { setError(errText(e)); return []; });
    if (view.current === asked) setMsgs(loaded);
  }

  // "/command text" -> prompt template, or the reply of a web-hook plug-in.
  async function expand(raw: string): Promise<string> {
    const m = raw.match(/^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i);
    const p = m && plugins.find(x => x.enabled && x.command === m[1].toLowerCase());
    if (!m || !p) return raw;
    const input = (m[2] ?? '').trim();
    if (!input) throw new Error(`Add some text after /${p.command}`);
    if (p.kind === 'prompt') return p.target.includes('{{input}}') ? p.target.split('{{input}}').join(input) : p.target + '\n\n' + input;
    if (!safeHookUrl(p.target)) throw new Error(`/${p.command} was not run. ${HOOK_RULE}`);
    const out = await api.runWebhook(p.command, input);
    return `Result from the “${p.name}” plug-in:\n${out}\n\nUser request: ${input}`;
  }

  async function switchFolder(on: boolean) {
    setError('');
    if (on && !folder) {
      try {
        const chosen = await api.agentPickFolder();
        if (!chosen) return;
        setFolder(chosen);
      } catch (e) { setError(errText(e)); return; }
    }
    setUseFolder(on); localStorage.setItem('nexus.atomFolder', on ? '1' : '0');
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
    const { take, skipped } = filesThatFit(pending.length, list, MAX_FILES);
    if (skipped) setError(`You can attach up to ${MAX_FILES} files per message; ${skipped} left out.`);
    for (const f of take) {
      try { const p = await readAttachment(f); setPending(cur => cur.length < MAX_FILES ? [...cur, p] : cur); } catch (e) { setError(errText(e)); }
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const pics = Array.from(e.clipboardData.files).filter(f => f.type.startsWith('image/'));
    if (pics.length) { e.preventDefault(); addFiles(pics); }
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const typed = text.trim();
    if ((!typed && !pending.length) || busy) return;
    setError(''); setBusy(true);
    const from = here();
    const onScreen = () => showsSend(from, here());
    setWaiting(from);
    let content: string;
    try { content = await expand(typed); } catch (err) { setError(errText(err)); setBusy(false); setWaiting(null); return; }
    const sending = pending;
    setText(''); setPending([]);
    const work = { folder: useFolder, computer: useComputer };
    setUseComputer(false);   // computer control is switched on for one message at a time
    setMsgs(m => [...m, { id: -Date.now(), role: 'user', content: typed, provider: null, created: '', attachments: sending.map((p, i) => ({ id: -1 - i, name: p.name, mime: p.mime })) }]);
    try {
      const r = await api.send(current, content, current === null ? agentId : null, useKb, false, '', sending.map(({ name, mime, data }) => ({ name, mime, data })), typed === content ? undefined : typed, work);
      if (onScreen()) {
        onScreenId.current = r.conversation_id; setCurrent(r.conversation_id);
        if (autoSpeak) speak(r.message.content);
        const loaded = await api.messages(r.conversation_id);
        if (onScreen()) setMsgs(loaded);
      }
    } catch (err) {
      setError((onScreen() ? '' : 'A message in another chat was not sent. ') + errText(err));
      setPending(cur => [...sending, ...cur].slice(0, 6)); setText(cur => restoreDraft(typed, cur));   // put the message back so it can be sent again
      if (onScreen()) {
        const loaded = from.conv !== null ? await api.messages(from.conv).catch(() => msgs) : [];
        if (onScreen()) setMsgs(loaded);
      }
    } finally { setBusy(false); setWaiting(null); refresh(); onChanged(); }
  }

  async function remove(id: number) {
    await api.deleteConversation(id).catch(e => setError(errText(e)));
    if (current === id) open(null);
    refresh(); onChanged();
  }

  const speaker = agents.find(a => a.id === agentId)?.name || 'N.E.X.U.S.';

  return <div className="chat-layout">
    <div className="chat-list">
      <button className="button-secondary" onClick={() => { open(null); }}><Plus size={15} /> New chat</button>
      {convs.map(c => <div key={c.id} className={'chat-item ' + (c.id === current ? 'selected' : '')} onClick={() => open(c.id)}>
        <span>{c.agent_id ? (agents.find(a => a.id === c.agent_id)?.name ?? '') + ' · ' : ''}{c.title}</span><button className={'icon-btn small' + (confirming === c.id ? ' danger' : '')} aria-label={confirming === c.id ? 'Confirm delete' : 'Delete conversation'} title={confirming === c.id ? `${MOBILE ? 'Tap' : 'Click'} again to delete` : 'Delete'}
          onClick={e => { e.stopPropagation(); if (confirming !== c.id) { setConfirming(c.id); return; } setConfirming(null); remove(c.id); }}>{confirming === c.id ? 'Delete?' : <Trash2 size={14} />}</button>
      </div>)}
      {!convs.length && <small className="muted">No conversations yet.</small>}
    </div>
    <div className={'chat-main' + (dragging ? ' dragging' : '')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}>
      <div className="chat-head">
        <label>Agent <select value={agentId ?? ''} disabled={current !== null} onChange={e => setAgentId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">None (general assistant)</option>
          {agents.map(a => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}
        </select></label>
        <div className="chat-tools">
          <label className="check"><input type="checkbox" checked={useKb} onChange={e => setUseKb(e.target.checked)} /> Use knowledge base</label>
          {CAN_WORK && <label className="check" title={folder ? `Atom can read ${folder}, and asks before it changes or runs anything. No web search while this is on.` : 'Choose a folder Atom may work in.'}><input type="checkbox" checked={useFolder} onChange={e => switchFolder(e.target.checked)} /> Use my folder</label>}
          {CAN_CONTROL && <label className="check" title="For your next message: Atom sees your screen and can use the mouse and keyboard. It asks before each click or typing. No web search for that message."><input type="checkbox" checked={useComputer} onChange={e => setUseComputer(e.target.checked)} /> Use my computer</label>}
          {aloud && <label className="check"><input type="checkbox" checked={autoSpeak} onChange={e => { setAutoSpeak(e.target.checked); if (!e.target.checked) stopSpeaking(); }} /> Read replies aloud</label>}
        </div>
      </div>
      <div className="chat-scroll">
        {!msgs.length && <div className="chat-empty"><h2>What are we working on?</h2><p>Ask anything. Attach pictures or text files with the paperclip, or drop them here.</p></div>}
        {msgs.map(m => <div key={m.id} className={'bubble ' + m.role}>
          <div className="bubble-meta">{m.role === 'user' ? 'You' : speaker}{m.provider && <span> · {providerName(m.provider)}</span>}</div>
          {(m.content || !m.attachments?.length) && (m.role === 'assistant' ? <div className="bubble-body md"><ReplyText text={m.content} /></div> : <div className="bubble-body">{m.content}</div>)}
          {!!m.attachments?.length && <div className="att-row">{m.attachments.map(a => a.mime.startsWith('image/') && a.id > 0 ? <Picture key={a.id} a={a} /> : <span key={a.id} className="att-chip"><FileText size={12} /> {a.name}</span>)}</div>}
          {m.role === 'assistant' && aloud && <button className="speak-btn" aria-label="Read aloud" onClick={() => speak(m.content)}><Volume2 size={13} /></button>}
        </div>)}
        {busy && waiting && showsSend(waiting, here()) && <div className="bubble assistant"><div className="bubble-meta">{speaker}</div><div className="bubble-body muted">Thinking…</div></div>}
        <div ref={endRef} />
      </div>
      {error && <div className="error-note">{error}</div>}
      {text.startsWith('/') && !/\s/.test(text) && <div className="slash-hint">
        {plugins.filter(p => p.enabled && p.command.startsWith(text.slice(1).toLowerCase())).map(p => <button key={p.id} type="button" onClick={() => setText('/' + p.command + ' ')} title={p.description}>/{p.command}</button>)}
      </div>}
      {!!pending.length && <div className="att-pending">{pending.map((p, i) => <span key={i} className="att-chip">{p.preview ? <img src={p.preview} alt="" /> : <FileText size={14} />}<em>{p.name}</em><button type="button" aria-label={`Remove ${p.name}`} onClick={() => setPending(cur => cur.filter((_, j) => j !== i))}><X size={12} /></button></span>)}</div>}
      <form className="prompt-box chat-input" onSubmit={send}>
        {WEB ? <AtomPicker /> : <AtomModelSelect />}
        <input ref={fileInput} type="file" multiple hidden onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" className="mic" aria-label="Attach files" title="Attach pictures or text files" disabled={busy} onClick={() => fileInput.current?.click()}><Paperclip size={16} /></button>
        <textarea rows={Math.min(6, text.split('\n').length)} value={text} onChange={e => setText(e.target.value)} onPaste={onPaste} aria-label="Message" title={MOBILE ? undefined : 'Enter sends. Shift+Enter starts a new line.'}
          onKeyDown={e => { if (isSendKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }, MOBILE)) { e.preventDefault(); send(); } }} placeholder={recording ? `Listening… ${MOBILE ? 'tap' : 'click'} the mic to stop` : transcribing ? 'Transcribing…' : 'Ask anything, or type / for plug-ins…'} autoFocus />
        <button type="button" className={'mic' + (recording ? ' rec' : '')} aria-label={recording ? 'Stop dictation' : 'Start dictation'} title="Dictate" disabled={busy || transcribing} onClick={toggleMic}>{recording ? <Square size={14} /> : <Mic size={16} />}</button>
        <button aria-label="Send" disabled={busy}><Send size={16} /></button>
      </form>
    </div>
  </div>;
}
