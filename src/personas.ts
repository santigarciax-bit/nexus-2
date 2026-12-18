import { listVoices } from './voice';
import { prefs } from './userPrefs';

export type Persona = { id: string; name: string; tagline: string; style: string; gender: 'any' | 'male' | 'female'; rate: number; pitch: number; voice?: string; custom?: boolean };

export const BUILTIN: Persona[] = [
  { id: 'classic', name: 'Classic', tagline: 'Neutral and concise', style: '', gender: 'any', rate: 1, pitch: 1 },
  { id: 'nova', name: 'Nova', tagline: 'Warm and friendly', style: 'Warm, upbeat and encouraging, like a good friend. Use casual, natural phrasing.', gender: 'female', rate: 1.03, pitch: 1.08 },
  { id: 'atlas', name: 'Atlas', tagline: 'Calm and steady', style: 'Calm, measured and reassuring. Speak plainly with a grounded, confident tone and never rush.', gender: 'male', rate: 0.93, pitch: 0.88 },
  { id: 'spark', name: 'Spark', tagline: 'Energetic and playful', style: 'Energetic, witty and playful. Show enthusiasm, add a light joke now and then, keep it snappy.', gender: 'female', rate: 1.17, pitch: 1.18 },
  { id: 'sage', name: 'Sage', tagline: 'Thoughtful and wise', style: 'Thoughtful and wise, like a patient mentor. Reflect briefly before answering and offer one useful insight.', gender: 'male', rate: 0.9, pitch: 0.95 },
  { id: 'ace', name: 'Ace', tagline: 'Direct and professional', style: 'Direct, efficient and professional. Lead with the answer, no filler, no small talk.', gender: 'male', rate: 1.12, pitch: 1 },
  { id: 'luna', name: 'Luna', tagline: 'Soft and soothing', style: 'Soft, gentle and soothing, with a relaxed pace. Be kind and calming.', gender: 'female', rate: 0.88, pitch: 1.0 },
];

const KEY = 'nexus-personas', SEL = 'nexus-persona';
/** What an account takes over from before there were accounts. */
export const PERSONA_KEYS = [KEY, SEL];
export function loadCustom(): Persona[] {
  try {
    const v = JSON.parse(prefs.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string').slice(0, 20).map(p => ({ ...p, custom: true })) : [];
  } catch { return []; }
}
export const saveCustom = (list: Persona[]) => prefs.setItem(KEY, JSON.stringify(list.slice(0, 20)));
export const allPersonas = () => [...BUILTIN, ...loadCustom()];
export const getSelected = () => prefs.getItem(SEL) ?? 'classic';
export const setSelected = (id: string) => prefs.setItem(SEL, id);

const MALE = /guy|davis|david|mark|ryan|christopher|eric|roger|steffan|andrew|brian|james|george|richard|male/i;
const FEMALE = /aria|jenny|zira|michelle|emma|ava|sonia|libby|natasha|clara|hazel|susan|heera|female/i;

/** Windows voice for a personality: its own pick, else one matching its gender, else the global choice. */
export function personaVoice(p: Persona, fallback: string): string {
  const all = listVoices();
  if (p.voice && all.some(v => v.name === p.voice)) return p.voice;
  if (p.gender !== 'any') {
    const lang = navigator.language.toLowerCase().split('-')[0];
    const mine = all.filter(v => v.lang.toLowerCase().startsWith(lang) && (p.gender === 'male' ? MALE : FEMALE).test(v.name));
    const best = mine.find(v => /natural/i.test(v.name)) ?? mine.find(v => /online/i.test(v.name)) ?? mine[0];
    if (best) return best.name;
  }
  return fallback;
}

export const styleOf = (p: Persona) => (p.style ? `${p.name}: ${p.style}` : '');
