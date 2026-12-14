import { api } from './api';
import { speakPieces } from './speakPieces';
import { canReadAloud } from './chatLogic';

// Replies are spoken with Windows voices (free, offline) or an OpenRouter voice such as Fish Audio S3 Pro.
export const canSpeak = () => 'speechSynthesis' in window;
let current: HTMLAudioElement | null = null;
let token = 0;
let tts = { source: 'windows' };
let onTtsError: ((m: string) => void) | null = null;
export const setTtsErrorHandler = (fn: ((m: string) => void) | null) => { onTtsError = fn; };
/** Reads which reply voice is chosen in Settings. */
export async function loadTts() { try { tts = { source: (await api.getSettings()).tts_source ?? 'windows' }; } catch { /* keep current */ } }
export function speak(text: string) { void speakAsync(text); }
/** Whether a "read aloud" button can do anything here. Call after loadTts(). */
export const canReadHere = () => canReadAloud(canSpeak(), tts.source);
export function stopSpeaking() {
  token++;
  current?.pause(); current = null;
  if (canSpeak()) window.speechSynthesis.cancel();
}

// Dictation: record the microphone, convert to 16 kHz mono WAV (what the cloud service expects).
export const MAX_SECONDS = 60;
export async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  rec.ondataavailable = e => chunks.push(e.data);
  const done = new Promise<Blob>(resolve => {
    rec.onstop = () => { clearTimeout(timer); stream.getTracks().forEach(t => t.stop()); resolve(new Blob(chunks)); };
  });
  const timer = setTimeout(() => rec.state === 'recording' && rec.stop(), MAX_SECONDS * 1000);
  rec.start();
  return { stop: async () => { if (rec.state === 'recording') rec.stop(); return toWavBase64(await done); } };
}

export async function toWavBase64(blob: Blob): Promise<string> {
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close();
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const src = off.createBufferSource();
  src.buffer = decoded; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const wav = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); wav.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
  w(36, 'data'); wav.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  const bytes = new Uint8Array(wav.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- hands-free conversation helpers ----------

export const listVoices = () => (canSpeak() ? window.speechSynthesis.getVoices() : []);
/** Prefer natural-sounding voices (Windows/Edge "Natural" or online voices), then the system language. */
export function findVoice(name?: string): SpeechSynthesisVoice | undefined {
  const all = listVoices();
  const byName = name ? all.find(v => v.name === name) : undefined;
  if (byName) return byName;
  const lang = navigator.language.toLowerCase().split('-')[0];
  const mine = all.filter(v => v.lang.toLowerCase().startsWith(lang));
  return mine.find(v => /natural/i.test(v.name)) ?? mine.find(v => /online/i.test(v.name)) ?? mine[0] ?? all[0];
}

/** Speaks text and resolves when it has finished (or was cancelled). Long text is spoken in sentence chunks. */
export type SpeakOpts = { rate?: number; pitch?: number };
function speakNative(text: string, voiceName?: string, opts: SpeakOpts = {}): Promise<void> {
  return new Promise(resolve => {
    if (!canSpeak()) { onTtsError?.('This device has no system voice, so this reply is not read aloud. You can choose an OpenRouter voice in Settings → Voice.'); return resolve(); }
    const synth = window.speechSynthesis;
    synth.cancel();
    const clean = text.replace(/```[\s\S]*?```/g, ' code block ').replace(/[*_#`>~]/g, '').trim().slice(0, 4000);
    const parts = clean.match(/[^.!?\n]+[.!?]*\s*/g) ?? [clean];
    const chunks: string[] = [];
    let cur = '';
    for (const p of parts) { if (cur && (cur + p).length > 180) { chunks.push(cur); cur = p; } else cur += p; }
    if (cur.trim()) chunks.push(cur);
    const voice = findVoice(voiceName);
    let i = 0;
    const next = () => {
      if (i >= chunks.length) return resolve();
      const u = new SpeechSynthesisUtterance(chunks[i++].trim());
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = opts.rate ?? 1; u.pitch = opts.pitch ?? 1;
      u.onend = next;
      u.onerror = () => resolve();
      synth.speak(u);
    };
    next();
  });
}

/**
 * Listens through the microphone until you stop talking (about 1.3 s of silence),
 * then returns the recording as base64 WAV. Returns null if nobody spoke or it was aborted.
 */
export async function listenOnce(signal: AbortSignal, onLevel: (v: number) => void): Promise<string | null> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const rec = new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  rec.ondataavailable = e => chunks.push(e.data);
  const stopped = new Promise<void>(res => { rec.onstop = () => res(); });
  rec.start();

  const buf = new Float32Array(analyser.fftSize);
  const t0 = Date.now();
  let speechStart = 0, lastVoice = 0, floor = 0.01;
  await new Promise<void>(resolve => {
    const tick = () => {
      if (signal.aborted) return resolve();
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      onLevel(Math.min(1, rms * 8));
      const now = Date.now();
      if (rms > Math.max(0.02, floor * 3)) { if (!speechStart) speechStart = now; lastVoice = now; }
      else if (!speechStart) floor = floor * 0.95 + rms * 0.05;
      if (speechStart && now - lastVoice > 1300) return resolve();
      if (speechStart && now - speechStart > 30000) return resolve();
      if (!speechStart && now - t0 > 20000) return resolve();
      setTimeout(tick, 50);
    };
    tick();
  });

  const spoke = !signal.aborted && speechStart > 0 && lastVoice - speechStart > 250;
  if (rec.state === 'recording') rec.stop();
  await stopped;
  stream.getTracks().forEach(t => t.stop());
  ctx.close();
  return spoke ? toWavBase64(new Blob(chunks)) : null;
}

function sentenceChunks(text: string, max: number): string[] {
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) { if (cur && (cur + p).length > max) { out.push(cur); cur = p; } else cur += p; }
  if (cur.trim()) out.push(cur);
  return out;
}

function playUrl(url: string, my: number): Promise<void> {
  return new Promise(resolve => {
    if (my !== token) return resolve();
    const a = new Audio(url);
    current = a;
    const kind = url.slice(5, url.indexOf(';'));
    const fail = (why: string) => { if (my === token) onTtsError?.(`The voice audio (${kind}) could not be played: ${why}.`); resolve(); };
    a.onended = () => resolve();
    a.onerror = () => fail('unsupported audio');
    a.play().catch(e => fail(e instanceof Error ? e.message : 'blocked'));
  });
}

/** Speaks with the voice chosen in Settings; resolves when finished or cancelled. Falls back to Windows voices on error. */
export async function speakAsync(text: string, voiceName?: string, opts: SpeakOpts = {}): Promise<void> {
  stopSpeaking();
  if (tts.source !== 'openrouter') return speakNative(text, voiceName, opts);
  const my = token;
  const clean = text.replace(/```[\s\S]*?```/g, ' code block ').replace(/[*_#`>~]/g, '').trim().slice(0, 4000);
  const chunks = sentenceChunks(clean, 300).map(c => c.trim()).filter(Boolean);
  const failed = await speakPieces(chunks, c => api.synthesize(c), url => playUrl(url, my), () => my === token);
  if (!failed) return;
  const { error } = failed;
  const why = typeof error === 'string' ? error : error instanceof Error ? error.message : 'Voice failed';
  if (!canSpeak()) { onTtsError?.(why); return; }
  onTtsError?.(why + ' — using your system voice for the rest.');
  return speakNative(failed.rest, voiceName, opts);
}
