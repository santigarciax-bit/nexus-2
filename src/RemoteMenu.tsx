import { useEffect, useRef, useState } from 'react';
import { ChevronUp, MonitorSmartphone } from 'lucide-react';
import { api } from './api';

// The developer's Remote test menu (only shown where the hidden switch is on).
// Each item opens the fixed link for that system's always-on test machine.
const MACHINES: [string, string, string][] = [
  ['windows', 'Windows', 'Windows Server, with Edge'],
  ['mac-27', 'macOS', 'macOS 27 (Apple Silicon), with Safari'],
  ['linux-x64', 'Linux', 'Ubuntu, with Chrome'],
];

export default function RemoteMenu() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const go = (system?: string) => {
    setError('');
    api.openTestMachines(system).then(() => setOpen(false)).catch(e => setError(String(e)));
  };

  return <div className="remote-menu" ref={box}>
    {open && <div className="remote-pop" role="menu">
      <div className="remote-head">Remote test machines</div>
      {MACHINES.map(([id, name, note]) => <button key={id} role="menuitem" className="remote-item" onClick={() => go(id)}>
        <b>{name}</b><small>{note}</small>
      </button>)}
      <button role="menuitem" className="remote-item remote-all" onClick={() => go()}>See all machines</button>
      {error && <div className="remote-error">{error}</div>}
    </div>}
    <button className={'nav-item feedback-btn' + (open ? ' selected' : '')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <MonitorSmartphone size={17} />Remote test<ChevronUp size={14} className={'remote-chev' + (open ? '' : ' down')} />
    </button>
  </div>;
}
