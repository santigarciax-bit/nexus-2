import { useEffect, useState } from 'react';
import { api, errText, inTauri } from './api';

/** Only for updates that can't install silently (or whose silent install failed): offers a button. */
export default function UpdateBanner() {
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [later, setLater] = useState(() => localStorage.getItem('nexus-update-later') ?? '');
  const [percent, setPercent] = useState(0);

  useEffect(() => {
    if (!inTauri()) return;
    const check = () => api.updateCheck().then(u => setVersion(u && !u.silent ? u.version : '')).catch(() => {});   // offline: stay quiet
    check();
    const t = setInterval(check, 4 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  if (!version || version === later) return null;
  return <div className="update-banner" role="status">
    <div><b>N.E.X.U.S. {version} is available</b><small>{error || (busy ? `Downloading… ${percent}%. The app will restart by itself.` : 'Your chats and settings are kept.')}</small></div>
    <button className="conn-signin" disabled={busy} onClick={() => { setBusy(true); setError(''); setPercent(0); api.updateInstall(setPercent).catch(e => { setError(errText(e)); setBusy(false); }); }}>{busy ? 'Updating…' : 'Update now'}</button>
    {!busy && <button className="update-later" onClick={() => { localStorage.setItem('nexus-update-later', version); setLater(version); }}>Later</button>}
  </div>;
}
