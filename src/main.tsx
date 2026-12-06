import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

// Keep the atom splash visible for at least ~2.2 s, then fade it out.
const splash = document.getElementById('splash');
if (splash) {
  const wait = Math.max(0, 2200 - performance.now());
  setTimeout(() => { splash.classList.add('out'); setTimeout(() => splash.remove(), 700); }, wait);
}
