import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';
import { autoUpdate } from './autoUpdate';
import { MOBILE } from './device';
import { WEB } from './platform';

if (MOBILE || (WEB && window.innerWidth < 900)) document.documentElement.classList.add('mobile');

// On the web: wire up the browser engine so api.ts's invoke() calls it.
if (WEB) {
  const [{ browserStore }, { createEngine }, { initWebEngine }] = await Promise.all([
    import('./web/store'),
    import('./web/engine'),
    import('./web/tauriCore'),
  ]);
  const engine = createEngine({
    store: browserStore(),
    fetch: globalThis.fetch.bind(globalThis),
    open: url => { window.open(url, '_blank', 'noopener,noreferrer'); },
    usage: async () => {
      try {
        const est = await navigator.storage?.estimate();
        return est?.quota ? Math.round(((est.usage ?? 0) / est.quota) * 100) : 0;
      } catch { return 0; }
    },
    legacy: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
    wait: (ms: number) => new Promise(r => setTimeout(r, ms)),
  });
  initWebEngine(engine);

  // Register the service worker so the app caches and works offline.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

// Keep the atom splash visible for at least ~2.2 s (longer while an update installs), then fade it out.
const splash = document.getElementById('splash');
if (splash) {
  const shown = new Promise(done => setTimeout(done, Math.max(0, 2200 - performance.now())));
  const put = (selector: string, text: string) => { const el = splash.querySelector(selector); if (el) el.textContent = text; };
  const updated = WEB ? Promise.resolve() : autoUpdate({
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
