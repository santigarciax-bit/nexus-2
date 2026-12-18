export interface AtomModel { id: string; name: string; model: string; blurb: string; vision?: boolean }

/** The Atom 1 family: every free model on OpenRouter, each under its own name. */
export const ATOM_MODELS: AtomModel[] = [
  { id: 'bigbang', name: 'Atom 1 BigBang', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', blurb: 'The flagship. 550B NVIDIA Nemotron Ultra, best answers.' },
  { id: 't-rex', name: 'Atom 1 T-Rex', model: 'z-ai/glm-5.3:free', blurb: 'Big and strong all-rounder (GLM 5.3).' },
  { id: 'raptor', name: 'Atom 1 Raptor', model: 'nvidia/nemotron-3.5-lightning:free', blurb: 'Fast. NVIDIA Nemotron Lightning.' },
  { id: 'pterodactyl', name: 'Atom 1 Pterodactyl', model: 'nvidia/nemotron-3.5-super-vl:free', blurb: 'Sees pictures and video. NVIDIA Nemotron Super VL.', vision: true },
  { id: 'supernova', name: 'Atom 1 Supernova', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', blurb: 'Thinks step by step. NVIDIA Nemotron Nano Omni.', vision: true },
  { id: 'stegosaurus', name: 'Atom 1 Stegosaurus', model: 'google/gemma-4-31b-it:free', blurb: 'Google Gemma 4 31B. Careful and balanced.', vision: true },
  { id: 'nebula', name: 'Atom 1 Nebula', model: 'google/gemma-4-26b-a4b-it:free', blurb: 'Google Gemma 4 26B. Quick and capable.', vision: true },
  { id: 'spinosaurus', name: 'Atom 1 Spinosaurus', model: 'recursive/flint-v1.1:free', blurb: 'Recursive Flint 1.1.' },
  { id: 'galaxy', name: 'Atom 1 Galaxy', model: 'scaledown/toolcall:free', blurb: 'Huge memory (1M tokens), built for tool use.' },
  { id: 'comet', name: 'Atom 1 Comet', model: 'scaledown/toolcall-fast:free', blurb: 'Fast tool-use model.' },
  { id: 'compy', name: 'Atom 1 Compy', model: 'liquid/lfm-3-1.7b:free', blurb: 'Tiny and very fast. Best for simple questions.' },
];

export const DEFAULT_ID = 'bigbang';

/** Match by id, full name, or the part after "Atom 1 ", ignoring case. Unknown values give the default. */
export function pickModel(requested: unknown): AtomModel {
  const key = typeof requested === 'string' ? requested.trim().toLowerCase().replace(/^atom 1 /, '').replace(/\s+/g, '-') : '';
  return ATOM_MODELS.find(m => m.id === key) ?? ATOM_MODELS[0];
}

/** The chosen model first, then the dependable ones, so a busy free model still gets an answer. */
export function modelChain(chosen: AtomModel): AtomModel[] {
  const backups = ['bigbang', 'raptor', 'stegosaurus'].map(id => ATOM_MODELS.find(m => m.id === id)!);
  return [chosen, ...backups.filter(m => m.id !== chosen.id)];
}
