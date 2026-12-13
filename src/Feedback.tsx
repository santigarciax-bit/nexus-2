import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { X } from 'lucide-react';
import { api, errText } from './api';
import { fitForEmail } from './feedbackText';

const KINDS = ['Problem', 'Idea', 'Question', 'Other'];

/** Feedback form. Sending opens the person's own mail app; nothing is sent from here. */
export default function Feedback({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState('Problem');
  const [text, setText] = useState('');
  const [withInfo, setWithInfo] = useState(true);
  const [address, setAddress] = useState('');
  const [version, setVersion] = useState('');
  const [mode, setMode] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    api.feedbackAddress().then(setAddress).catch(() => {});
    getVersion().then(setVersion).catch(() => {});
    api.getSettings().then(s => setMode(s.mode ?? '')).catch(() => {});
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const info = `\n\n---\nN.E.X.U.S. ${version}${mode ? ` · ${mode} mode` : ''} · ${navigator.userAgent.match(/\(([^)]*)\)/)?.[1] ?? navigator.platform}`;
  const subject = `N.E.X.U.S. feedback: ${kind}`;
  const body = text.trim() + (withInfo ? info : '');
  const mail = fitForEmail(text.trim(), withInfo ? info : '');

  async function send() {
    setNote('');
    try { await api.feedbackSend(subject, mail.body); setNote('Your mail app should open with the message ready. Press send there. If nothing opened, use “Copy”.'); }
    catch (e) { setNote(errText(e)); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(`To: ${address}\nSubject: ${subject}\n\n${body}`); setNote(`Copied. Paste it into an email to ${address}.`); }
    catch { setNote(`Copy failed. Write to ${address}.`); }
  }

  return <div className="modal-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className="modal" role="dialog" aria-label="Send feedback">
      <div className="modal-head"><h3>Send feedback</h3><button className="icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
      <p className="muted">Tell us what happened or what you'd like. It's sent by email from your own mail app.</p>
      <div className="fb-kinds">{KINDS.map(k => <button key={k} className={k === kind ? 'on' : ''} onClick={() => setKind(k)}>{k}</button>)}</div>
      <textarea autoFocus rows={7} placeholder="What's on your mind?" value={text} onChange={e => setText(e.target.value)} aria-label="Feedback" />
      <label className="check"><input type="checkbox" checked={withInfo} onChange={e => setWithInfo(e.target.checked)} /> Include the app version and system (never your chats, keys or files)</label>
      {mail.cut && <div className="demo-note">This is too long to send whole by email, so the end will be cut off. To send all of it, use “Copy” and paste it into an email.</div>}
      {note && <div className="demo-note">{note}</div>}
      <div className="form-row"><button className="conn-signin" disabled={!text.trim()} onClick={send}>Send by email</button>
        <button className="button-secondary" disabled={!text.trim()} onClick={copy}>Copy</button></div>
    </div>
  </div>;
}
