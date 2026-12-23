import { useEffect, useState } from 'react';
import { api } from './api';
import type { AtomInfo } from './web/ai';

/** Installed app: chooses which Atom 1 model answers. */
export default function AtomModelSelect() {
  const [models, setModels] = useState<AtomInfo[]>([]);
  const [choice, setChoice] = useState('bigbang');

  useEffect(() => {
    api.atomModels().then(setModels).catch(() => {});
    api.getSettings().then(s => setChoice(s.model_atom || 'bigbang')).catch(() => {});
  }, []);

  const allowed = models.length;
  const locked = models.findIndex(m => m.id === choice) >= allowed;
  useEffect(() => { if (models.length && locked) { setChoice(models[0].id); api.setSetting('model_atom', models[0].id); } }, [models, locked]);

  // Without the list (offline, say) the chat still goes to the saved model.
  if (!models.length) return <span className="mode-tag">Atom 1</span>;
  return <select value={choice} title={models.find(m => m.id === choice)?.blurb} aria-label="Atom model"
    onChange={e => { setChoice(e.target.value); api.setSetting('model_atom', e.target.value); }}>
    {models.map((m, i) => i < allowed
      ? <option key={m.id} value={m.id}>{m.name}</option>
      : null)}
  </select>;
}
