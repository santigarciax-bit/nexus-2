import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';
import { autoUpdate } from './autoUpdate';
import { MOBILE } from './device';
if (MOBILE) document.documentElement.classList.add('mobile');
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

// Keep the atom splash visible for at least ~2.2 s (longer while an update installs), then fade it out.
const splash = document.getElementById('splash');
if (splash) {
  const shown = new Promise(done => setTimeout(done, Math.max(0, 2200 - performance.now())));
  const put = (selector: string, text: string) => { const el = splash.querySelector(selector); if (el) el.textContent = text; };
  const updated = autoUpdate({
    start: version => { splash.classList.add('updating'); put('h1', '0%'); put('p', `UPDATING TO ${version}`); put('.up', 'Downloading…'); },
    progress: percent => {
      const ring = splash.querySelector<SVGElement>('.ring .fill');
      if (ring) ring.style.strokeDashoffset = `${100 - percent}`;
      put('h1', `${percent}%`);
      if (percent === 100) put('.up', 'Installing, N.E.X.U.S. will reopen…');
    },
  });
  Promise.all([shown, updated]).then(() => { if (splash.classList.contains('updating')) { splash.classList.remove('updating'); put('h1', 'N.E.X.U.S.'); put('p', 'INTELLIGENCE SYSTEM'); }  splash.classList.add('out'); setTimeout(() => splash.remove(), 700); });
}
