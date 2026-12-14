// Speech to words with the browser's own recogniser: no key needed. Chrome sends the sound to Google and
// Safari to Apple to do it. Used by the web app; the desktop and phone apps record and send sound instead.
type Heard = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
export type Recognizer = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: Heard) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
export type RecognizerClass = new () => Recognizer;

export function recognizerClass(): RecognizerClass | null {
  const w = globalThis as unknown as { SpeechRecognition?: RecognizerClass; webkitSpeechRecognition?: RecognizerClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'Microphone unavailable. Allow microphone access for this page in your browser.',
  'audio-capture': 'No microphone was found.',
  'service-not-allowed': 'This browser would not start speech recognition. On iPhone and iPad it works in Safari, not from the Home Screen icon; also check that Dictation is on in Settings → General → Keyboard.',
  'network': "Your browser couldn't reach its speech service. Check your connection.",
  'language-not-supported': 'Your browser can’t recognise your language.',
};

export type Hearing = {
  /** Finish now and keep what was heard. */
  stop(): void;
  /** Give up; nothing comes back. */
  cancel(): void;
  /** The words, or null if nothing was said. */
  done: Promise<string | null>;
};

/** Listens for one spoken sentence. */
export function startHearing(Rec: RecognizerClass, lang: string, onText: (text: string) => void = () => {}): Hearing {
  const rec = new Rec();
  let words = '', problem = '', cancelled = false;
  const done = new Promise<string | null>((resolve, reject) => {
    rec.lang = lang; rec.interimResults = true; rec.continuous = false;
    rec.onresult = e => {
      words = Array.from(e.results, r => r[0].transcript.trim()).filter(Boolean).join(' ');
      onText(words);
    };
    rec.onerror = e => { problem = e.error; };
    rec.onend = () => {
      if (cancelled || problem === 'aborted') return resolve(null);
      if (problem && problem !== 'no-speech') return reject(new Error(PROBLEMS[problem] ?? `Speech recognition failed (${problem}).`));
      resolve(words || null);
    };
    try { rec.start(); } catch (e) { reject(e); }
  });
  return { stop: () => rec.stop(), cancel: () => { cancelled = true; rec.abort(); }, done };
}
