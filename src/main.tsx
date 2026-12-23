import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import AuthGate from './AuthGate';
import type { Session } from './auth';
import { invoke } from '@tauri-apps/api/core';
import { desktopPrefs, openDesktopAccount } from './desktopAccounts';
import { accountPrefs } from './web/secureStore';
import { PERSONA_KEYS } from './personas';
import { useAccountPrefs } from './userPrefs';
import './style.css';
import { autoUpdate } from './autoUpdate';
import { MOBILE } from './device';
import { WEB } from './platform';

// Small screens get the compact layout: phones and tablets always, and any window narrower than 900 px
// (small laptops, a half-width window), following the window as it is resized.
const compact = () => document.documentElement.classList.toggle('mobile', MOBILE || window.innerWidth < 900);
compact();
window.addEventListener('resize', compact);

// Custom personas saved before there were accounts move into the first one.
async function takePersonas(own: Awaited<ReturnType<typeof accountPrefs>>) {
  for (const key of PERSONA_KEYS) {
    const value = localStorage.getItem(key);
    if (value === null) continue;
    own.setItem(key, value);
    await own.saved();
    localStorage.removeItem(key);
  }
}

// Runs once someone has signed in: opens their own encrypted data. On the web it also starts the engine.
async function open(session: Session) {
  if (!WEB) {
    await openDesktopAccount(invoke, session);
    const own = await accountPrefs(desktopPrefs(invoke));
    if (session.first) await takePersonas(own);
    useAccountPrefs(own);
    return;
  }
  const [{ browserStore }, { encryptedStore, adoptPlainData }, { createEngine }, { initWebEngine }] = await Promise.all([
    import('./web/store'),
    import('./web/secureStore'),
    import('./web/engine'),
    import('./web/tauriCore'),
  ]);
  const store = encryptedStore(browserStore(`nexus-web-account-${session.id}`), session.key);
  const own = await accountPrefs(store);
  // Only the first account takes over what was saved here before there were accounts.
  if (session.first) {
    await adoptPlainData(browserStore(), store);
    await takePersonas(own);
  }
  useAccountPrefs(own);
  const engine = createEngine({
    store,
    fetch: globalThis.fetch.bind(globalThis),
    open: url => { window.open(url, '_blank', 'noopener,noreferrer'); },
    usage: async () => {
      try {
        const est = await navigator.storage?.estimate();
        return est?.quota ? Math.round(((est.usage ?? 0) / est.quota) * 100) : 0;
      } catch { return 0; }
    },
    legacy: (k: string) => { try { return session.first ? localStorage.getItem(k) : null; } catch { return null; } },
    wait: (ms: number) => new Promise(r => setTimeout(r, ms)),
  });
  initWebEngine(engine);
}

// Register the service worker so the web app caches and works offline.
if (WEB && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

createRoot(document.getElementById('root')!).render(<React.StrictMode><AuthGate onSignedIn={open}><App /></AuthGate></React.StrictMode>);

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
