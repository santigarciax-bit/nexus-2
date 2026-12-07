import { useEffect, useState } from 'react';
import { api, errText, inTauri } from './api';

/** Checks for a new version on start and every few hours, and offers to install it. */
export default function UpdateBanner() {
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [later, setLater] = useState('');

  useEffect(() => {
    if (!inTauri()) return;
    const check = () => api.updateCheck().then(u => setVersion(u?.version ?? '')).catch(() => {});   // offline: stay quiet
    check();
    const t = setInterval(check, 4 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  if (!version || version === later) return null;
  return <div className="update-banner" role="status">
    <div><b>N.E.X.U.S. {version} is available</b><small>{error || (busy ? 'Downloading… the app will restart by itself.' : 'Your chats and settings are kept.')}</small></div>
    <button className="conn-signin" disabled={busy} onClick={() => { setBusy(true); setError(''); api.updateInstall().catch(e => { setError(errText(e)); setBusy(false); }); }}>{busy ? 'Updating…' : 'Update now'}</button>
    {!busy && <button className="update-later" onClick={() => setLater(version)}>Later</button>}
  </div>;
}
