import { useEffect, useState } from 'react';
import { ATOM_MODEL_KEY, ATOM_URL, atomModels, type AtomInfo } from './web/ai';

/** Chooses which Atom 1 model answers in Basic mode (web app only). */
export default function AtomPicker() {
  const [models, setModels] = useState<AtomInfo[]>([]);
  const [choice, setChoice] = useState(() => localStorage.getItem(ATOM_MODEL_KEY) ?? 'bigbang');

  useEffect(() => { atomModels(fetch.bind(globalThis)).then(setModels).catch(() => {}); }, []);

  if (!ATOM_URL || !models.length) return <span className="mode-tag" title="Change in Settings">Basic</span>;
  const current = models.find(m => m.id === choice) ?? models[0];
  return <select value={current.id} title={current.blurb} aria-label="Atom model" onChange={e => { setChoice(e.target.value); localStorage.setItem(ATOM_MODEL_KEY, e.target.value); }}>
    {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
  </select>;
}
