import { useEffect, useState } from 'react';
import { ATOM_MODEL_KEY, atomModels, type AtomInfo } from './web/ai';

/** Chooses which Atom 1 model answers (web app only). */
export default function AtomPicker() {
  const [models, setModels] = useState<AtomInfo[]>([]);
  const [choice, setChoice] = useState(() => localStorage.getItem(ATOM_MODEL_KEY) ?? 'bigbang');

  useEffect(() => { atomModels(fetch.bind(globalThis)).then(setModels).catch(() => {}); }, []);

  const allowed = models.length;
  // A model the plan no longer includes (for example after a license is removed) is dropped back to the first one.
  const picked = models.findIndex(m => m.id === choice);
  const locked = picked >= allowed;
  useEffect(() => { if (models.length && locked) { setChoice(models[0].id); localStorage.setItem(ATOM_MODEL_KEY, models[0].id); } }, [models, locked]);

  if (!models.length) return <span className="mode-tag">Atom 1</span>;
  const current = locked || picked < 0 ? models[0] : models[picked];
  return <select value={current.id} title={current.blurb} aria-label="Atom model" onChange={e => { setChoice(e.target.value); localStorage.setItem(ATOM_MODEL_KEY, e.target.value); }}>
    {models.map((m, i) => i < allowed
      ? <option key={m.id} value={m.id}>{m.name}</option>
      : null)}
  </select>;
}
