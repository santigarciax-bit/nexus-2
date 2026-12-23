/** `model` is the name's free model on OpenRouter; `cloudflare` is its own model on Cloudflare's free AI. */
export interface AtomModel { id: string; name: string; model?: string; cloudflare?: string; blurb: string; vision?: boolean }

/** The Atom 1 family: free models, each under its own name. */
export const ATOM_MODELS: AtomModel[] = [
  { id: 'bigbang', name: 'Atom 1 BigBang', cloudflare: '@cf/openai/gpt-oss-120b', blurb: 'The flagship. OpenAI gpt-oss 120B.' },
  { id: 't-rex', name: 'Atom 1 T-Rex', model: 'z-ai/glm-5.3:free', blurb: 'Big and strong all-rounder (GLM 5.3).' },
  { id: 'raptor', name: 'Atom 1 Raptor', model: 'nvidia/nemotron-3.5-lightning:free', blurb: 'Fast. NVIDIA Nemotron Lightning.' },
  { id: 'pterodactyl', name: 'Atom 1 Pterodactyl', model: 'nvidia/nemotron-3.5-super-vl:free', blurb: 'Sees pictures and video. NVIDIA Nemotron Super VL.', vision: true },
  { id: 'supernova', name: 'Atom 1 Supernova', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', blurb: 'Thinks step by step. NVIDIA Nemotron Nano Omni.', vision: true },
  { id: 'stegosaurus', name: 'Atom 1 Stegosaurus', model: 'google/gemma-4-31b-it:free', cloudflare: '@cf/google/gemma-4-26b-a4b-it', blurb: 'Google Gemma 4 31B (26B when busy). Careful and balanced.', vision: true },
  { id: 'nebula', name: 'Atom 1 Nebula', model: 'google/gemma-4-26b-a4b-it:free', cloudflare: '@cf/google/gemma-4-26b-a4b-it', blurb: 'Google Gemma 4 26B. Quick and capable.', vision: true },
  { id: 'spinosaurus', name: 'Atom 1 Spinosaurus', model: 'recursive/flint-v1.1:free', blurb: 'Recursive Flint 1.1.' },
  { id: 'galaxy', name: 'Atom 1 Galaxy', cloudflare: '@cf/meta/llama-4-scout-17b-16e-instruct', blurb: 'Long documents. Meta Llama 4 Scout.' },
  { id: 'comet', name: 'Atom 1 Comet', cloudflare: '@cf/zai-org/glm-4.7-flash', blurb: 'Fast. GLM 4.7 Flash.' },
  { id: 'compy', name: 'Atom 1 Compy', model: 'liquid/lfm-3-1.7b:free', blurb: 'Tiny and very fast. Best for simple questions.' },
];

export const DEFAULT_ID = 'bigbang';

/** Match by id, full name, or the part after "Atom 1 ", ignoring case. Unknown values give the default. */
export function pickModel(requested: unknown): AtomModel {
  const key = typeof requested === 'string' ? requested.trim().toLowerCase().replace(/^atom 1 /, '').replace(/\s+/g, '-') : '';
  return ATOM_MODELS.find(m => m.id === key) ?? ATOM_MODELS[0];
}

/**
 * Who can look at a picture, in order: the chosen name if it sees (otherwise Nebula), then the others that see.
 * Nebula also has a Cloudflare model that sees, for when OpenRouter can't.
 */
export function pictureChain(chosen: AtomModel): AtomModel[] {
  const byId = (id: string) => ATOM_MODELS.find(m => m.id === id)!;
  const first = chosen.vision ? chosen : byId('nebula');
  return [first, ...['pterodactyl', 'supernova', 'nebula'].map(byId).filter(m => m.id !== first.id)];
}

/** The chosen model first, then other Atom models on both free services, so one that is busy or down is covered by another. */
export function modelChain(chosen: AtomModel): AtomModel[] {
  const backups = ['raptor', 'comet', 'galaxy', 'stegosaurus'].map(id => ATOM_MODELS.find(m => m.id === id)!);
  return [chosen, ...backups.filter(m => m.id !== chosen.id)];
}
