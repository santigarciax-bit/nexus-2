import { useEffect, useRef, useState } from 'react';
import { ChevronUp, KeyRound, MonitorSmartphone } from 'lucide-react';
import { api } from './api';

// The Remote test menu: each item opens the fixed link for that system's always-on test machine.
// The machines are locked with a password, which people ask for by email (with their name).
const MACHINES: [string, string, string][] = [
  ['windows', 'Windows', 'Windows Server, with Edge'],
  ['mac-27', 'macOS', 'macOS 27 (Apple Silicon), with Safari'],
  ['linux-x64', 'Linux', 'Ubuntu, with Chrome'],
];

export default function RemoteMenu() {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { api.remotePasswordAddress().then(setAddress).catch(() => {}); }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const go = (system?: string) => {
    setError(''); setNote('');
    api.openTestMachines(system).then(() => setOpen(false)).catch(e => setError(String(e)));
  };

  const ask = () => {
    setError(''); setNote('');
    if (!/\p{L}/u.test(name)) { setError('Please type your name first.'); return; }
    api.remotePasswordRequest(name.trim())
      .then(() => { setNote('Your mail app opened with the request. Send it, and the password will come back by email.'); setAsking(false); })
      .catch(e => setError(String(e)));
  };

  return <div className="remote-menu" ref={box}>
    {open && <div className="remote-pop" role="menu">
      <div className="remote-head">Remote test machines</div>
      {MACHINES.map(([id, label, desc]) => <button key={id} role="menuitem" className="remote-item" onClick={() => go(id)}>
        <b>{label}</b><small>{desc}</small>
      </button>)}
      <button role="menuitem" className="remote-item remote-all" onClick={() => go()}>See all machines</button>
      <div className="remote-pass">
        <KeyRound size={13} />
        <span>The machines need a password. To get it, email {address || 'the developer'} with your name.</span>
      </div>
      {asking
        ? <form className="remote-ask" onSubmit={e => { e.preventDefault(); ask(); }}>
            <input autoFocus maxLength={80} placeholder="Your name" aria-label="Your name" value={name} onChange={e => setName(e.target.value)} />
            <button type="submit" className="remote-send" disabled={!name.trim()}>Write the email</button>
          </form>
        : <button role="menuitem" className="remote-item remote-all" onClick={() => { setAsking(true); setError(''); setNote(''); }}>Ask for the password</button>}
      {note && <div className="remote-note">{note}</div>}
      {error && <div className="remote-error">{error}</div>}
    </div>}
    <button className={'nav-item feedback-btn' + (open ? ' selected' : '')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <MonitorSmartphone size={17} />Remote test<ChevronUp size={14} className={'remote-chev' + (open ? '' : ' down')} />
    </button>
  </div>;
}
