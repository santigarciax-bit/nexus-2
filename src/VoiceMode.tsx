import { useEffect, useRef, useState } from 'react';
import { Mic, Play, Plus, Square, Trash2 } from 'lucide-react';
import { api, errText } from './api';
import { askConfirm } from './confirm';
import { allPersonas, getSelected, loadCustom, personaVoice, saveCustom, setSelected, styleOf, type Persona } from './personas';
import { findVoice, listenOnce, listVoices, loadTts, setTtsErrorHandler, speakAsync, stopSpeaking } from './voice';
import { recognizerClass, startHearing, type Hearing } from './hear';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
const LABEL: Record<Phase, string> = { idle: 'Tap to start talking', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking… tap to skip' };

export default function VoiceMode({ onChanged }: { onChanged: () => void }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [level, setLevel] = useState(0);
  const [log, setLog] = useState<{ who: 'you' | 'ai' | 'you-interim'; text: string }[]>([]);
  const [error, setError] = useState('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [useBrowserStt, setUseBrowserStt] = useState(false);
  const useBrowserSttRef = useRef(false);
  const hearingRef = useRef<Hearing | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voice, setVoice] = useState(localStorage.getItem('nexus-voice') ?? '');
  const [personas, setPersonas] = useState<Persona[]>(allPersonas());
  const [pid, setPid] = useState(getSelected());
  const [draft, setDraft] = useState<Persona | null>(null);
  const persona = personas.find(p => p.id === pid) ?? personas[0];
  const personaRef = useRef(persona);
  personaRef.current = persona;
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const conv = useRef<number | null>(null);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  useEffect(() => {
    Promise.all([api.keyStatus(), api.getSettings()]).then(([k, s]) => {
      const source = s.stt_source ?? 'nexai';
      const browserMode = source === 'browser';
      setUseBrowserStt(browserMode); useBrowserSttRef.current = browserMode;
      if (browserMode) {
        setReady(recognizerClass() !== null);
      } else {
        setReady(!!(k as Record<string, boolean>)[source] && (source !== 'nexai' || !!s.cloud_url));
      }
    }).catch(() => setReady(false));
    loadTts(); setTtsErrorHandler(setError);
    const load = () => setVoices(listVoices());
    load();
    window.speechSynthesis?.addEventListener('voiceschanged', load);
    return () => { window.speechSynthesis?.removeEventListener('voiceschanged', load); setTtsErrorHandler(null); stop(); };
  }, []);

  function stop() { running.current = false; abort.current?.abort(); hearingRef.current?.cancel(); stopSpeaking(); }

  async function loop() {
    running.current = true; setError('');
    let silent = 0;
    try {
      while (running.current) {
        setPhase('listening');
        let text = '';
        if (useBrowserSttRef.current) {
          // Browser speech recognition (no key, works in Basic mode).
          const Rec = recognizerClass();
          if (!Rec) { setError('Speech recognition is not available in this browser. Try Chrome, Edge, or Safari.'); break; }
          const h = startHearing(Rec, navigator.language, interim => { if (interim) setLog(l => { const last = l[l.length - 1]; return last?.who === 'you-interim' ? [...l.slice(0, -1), { who: 'you-interim' as const, text: interim }] : [...l, { who: 'you-interim' as const, text: interim }]; }); });
          hearingRef.current = h;
          const heard = await h.done;
          hearingRef.current = null;
          setLog(l => l.filter(m => m.who !== ('you-interim' as any)));
          if (!running.current) break;
          if (!heard) { if (++silent >= 2) break; continue; }
          silent = 0; text = heard;
        } else {
          abort.current = new AbortController();
          const audio = await listenOnce(abort.current.signal, setLevel);
          setLevel(0);
          if (!running.current) break;
          if (!audio) { if (++silent >= 2) break; continue; }
          silent = 0;
          setPhase('thinking');
          text = (await api.transcribe(audio)).trim();
          if (!running.current) break;
          if (!text) continue;
        }
        setLog(l => [...l.filter(m => m.who !== ('you-interim' as any)), { who: 'you', text }]);
        setPhase('thinking');
        const r = await api.send(conv.current, text, 'auto', null, true, true, styleOf(personaRef.current));
        conv.current = r.conversation_id;
        onChanged();
        setLog(l => [...l, { who: 'ai', text: r.message.content }]);
        if (!running.current) break;
        setPhase('speaking');
        await speakAsync(r.message.content, personaVoice(personaRef.current, voiceRef.current), { rate: personaRef.current.rate, pitch: personaRef.current.pitch });
      }
    } catch (e) {
      const msg = errText(e);
      setError(/Permission|NotAllowed|NotFound|microphone/i.test(msg) ? 'Microphone unavailable. Allow microphone access for this page in your browser settings.' : msg);
    } finally { running.current = false; setPhase('idle'); setLevel(0); }
  }

  function orb() {
    if (phase === 'idle') loop();
    else if (phase === 'speaking') stopSpeaking();   // skip the rest of the answer and listen again
    else stop();
  }

  const pick = (id: string) => { setPid(id); setSelected(id); };
  const preview = (p: Persona) => { stopSpeaking(); void speakAsync(`Hi, I'm ${p.name}. ${p.tagline}.`, personaVoice(p, voiceRef.current), { rate: p.rate, pitch: p.pitch }); };
  const saveDraft = () => {
    if (!draft || !draft.name.trim()) return;
    const mine = loadCustom().filter(p => p.id !== draft.id);
    saveCustom([...mine, { ...draft, name: draft.name.trim().slice(0, 24), tagline: draft.tagline.trim().slice(0, 40) || 'Custom', style: draft.style.trim().slice(0, 400), custom: true }]);
    setPersonas(allPersonas()); pick(draft.id); setDraft(null);
  };
  const removeCustom = async (id: string, name: string) => {
    if (!await askConfirm(`Delete the “${name}” personality?`)) return;
    saveCustom(loadCustom().filter(p => p.id !== id)); setPersonas(allPersonas()); if (pid === id) pick('classic');
  };
  const sorted = [...voices].sort((a, b) => Number(/natural/i.test(b.name)) - Number(/natural/i.test(a.name)));
  const chosen = findVoice(voice)?.name ?? '';

  return <div className="page voice-page">
    <h1 className="page-title">Voice</h1>
    <p className="muted">Talk naturally. It listens until you pause, answers out loud, then listens again. Your speech is sent to the service chosen in Settings → Voice to be transcribed.</p>
    {ready === false && <div className="error-note">{useBrowserStt ? 'Speech recognition is not available in this browser. Try Chrome, Edge, or Safari. On iPhone and iPad, open in Safari (not from the Home Screen icon).' : 'Voice conversation needs a speech recognition service. Connect NexAi Cloud, or choose OpenRouter or Cloud 2/3 in Settings → Voice.'}</div>}
    {useBrowserStt && ready && <div className="info-note">Basic voice: your speech is sent to your browser's speech service (Google in Chrome, Apple in Safari). Replies are spoken aloud using your device's voices.</div>}
    {error && <div className="error-note">{error}</div>}
    <div className="orb-wrap">
      <button className={'orb ' + phase} style={{ transform: `scale(${1 + level * 0.35})` }} onClick={orb} disabled={ready === false} aria-label={LABEL[phase]}>
        <Mic size={44} />
      </button>
      <div className="orb-label">{LABEL[phase]}</div>
      {phase !== 'idle' && <button className="button-secondary" onClick={stop}><Square size={13} /> End conversation</button>}
    </div>
    <section className="persona-bar">
      <div className="persona-row">
        {personas.map(p => <button key={p.id} className={'persona' + (p.id === pid ? ' on' : '')} onClick={() => pick(p.id)}>
          <b>{p.name}</b><small>{p.tagline}</small>
          <span className="persona-act">
            <span role="button" aria-label={`Preview ${p.name}`} title="Hear this voice" onClick={e => { e.stopPropagation(); preview(p); }}><Play size={12} /></span>
            {p.custom && <span role="button" aria-label={`Delete ${p.name}`} title="Delete" onClick={e => { e.stopPropagation(); removeCustom(p.id, p.name); }}><Trash2 size={12} /></span>}
          </span>
        </button>)}
        <button className="persona add" onClick={() => setDraft({ id: 'c' + Date.now(), name: '', tagline: '', style: '', gender: 'any', rate: 1, pitch: 1, custom: true })}><Plus size={14} /> New personality</button>
      </div>
      {draft && <div className="panel form-panel">
        <div className="form-row"><input placeholder="Name" value={draft.name} maxLength={24} onChange={e => setDraft({ ...draft, name: e.target.value })} autoFocus />
          <input placeholder="Short description" value={draft.tagline} maxLength={40} onChange={e => setDraft({ ...draft, tagline: e.target.value })} />
          <select value={draft.gender} onChange={e => setDraft({ ...draft, gender: e.target.value as Persona['gender'] })}><option value="any">Any voice</option><option value="female">Female voice</option><option value="male">Male voice</option></select></div>
        <textarea rows={3} maxLength={400} placeholder="How should it talk? e.g. A laid-back surfer who explains things with beach metaphors." value={draft.style} onChange={e => setDraft({ ...draft, style: e.target.value })} />
        <div className="form-row">
          <label className="check">Speed {draft.rate.toFixed(2)} <input type="range" min="0.6" max="1.6" step="0.01" value={draft.rate} onChange={e => setDraft({ ...draft, rate: Number(e.target.value) })} /></label>
          <label className="check">Pitch {draft.pitch.toFixed(2)} <input type="range" min="0.6" max="1.5" step="0.01" value={draft.pitch} onChange={e => setDraft({ ...draft, pitch: Number(e.target.value) })} /></label>
        </div>
        <div className="form-row"><button className="button-secondary" onClick={() => preview(draft)}><Play size={13} /> Preview</button><button className="button-secondary" disabled={!draft.name.trim()} onClick={saveDraft}>Save personality</button><button className="button-secondary" onClick={() => setDraft(null)}>Cancel</button></div>
      </div>}
      <small className="muted">A personality changes how the AI talks and, with system voices, how it sounds (voice type, speed, pitch). With an OpenRouter voice, only the speaking style changes.</small>
    </section>
    <div className="voice-opts">
      {sorted.length > 0 && <label>Default voice <select value={chosen} onChange={e => { setVoice(e.target.value); localStorage.setItem('nexus-voice', e.target.value); }}>
        {sorted.map(v => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}</select></label>}
      <button className="button-secondary" onClick={() => { stop(); conv.current = null; setLog([]); }}>New conversation</button>
    </div>
    <section className="panel list-panel voice-log">
      {log.map((m, i) => <div key={i} className={'bubble ' + (m.who === 'ai' ? 'assistant' : 'user') + (m.who === 'you-interim' ? ' interim' : '')}><div className="bubble-meta">{m.who === 'ai' ? 'N.E.X.U.S.' : 'You'}</div><div className="bubble-body">{m.text}</div></div>)}
      {!log.length && <small className="muted">Your conversation appears here and is also saved in Conversations.</small>}
    </section>
  </div>;
}
