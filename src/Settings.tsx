import { AccountPanel } from './AuthGate';
import { useEffect, useState } from 'react';
import { api, errText, PROVIDERS, type ProviderId } from './api';
import { MOBILE } from './device';
import { addressNote } from './status';
import { canSpeak, loadTts, setTtsErrorHandler, speakAsync } from './voice';

export default function Settings({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<Record<string, boolean>>({});
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const load = () => { api.keyStatus().then(setStatus); api.getSettings().then(setSettings); };
  useEffect(() => { load(); }, []);
  const run = <T,>(p: Promise<T>, ok: string | ((result: T) => string)) =>
    p.then(result => { setNote(typeof ok === 'function' ? ok(result) : ok); load(); onChanged(); }).catch(e => setNote(errText(e)));
  // The box is emptied only once the key is safely stored, so a failed save loses nothing.
  const saveKey = (id: ProviderId, label: string) => run(api.setKey(id, keys[id]).then(() => setKeys(k => ({ ...k, [id]: '' }))), `${label} key saved.`);
  const saved = (settings.order ?? '').split(',').filter(id => PROVIDERS.some(p => p.id === id)) as ProviderId[];
  const order = [...saved, ...PROVIDERS.map(p => p.id).filter(id => !saved.includes(id))];
  const [cloudUrl, setCloudUrl] = useState<string | null>(null);
  const url = cloudUrl ?? settings.cloud_url ?? '';
  const mode = settings.mode;
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [signing, setSigning] = useState(false);
  useEffect(() => { if (mode === 'basic') api.basicStatus().then(setSignedIn).catch(() => setSignedIn(false)); }, [mode]);
  const signIn = () => {
    setSigning(true); setNote('');
    api.basicSignIn().then(() => { setSignedIn(true); setNote('Signed in. Basic mode is ready.'); }).catch(e => setNote(errText(e))).finally(() => setSigning(false));
  };
  const move = (id: ProviderId, d: number) => {
    const o = [...order]; const i = o.indexOf(id); const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    run(api.setSetting('order', o.join(',')), 'Fallback order saved.');
  };

  return <div className="page">
    <h1 className="page-title">Settings</h1>
    <AccountPanel />
    {MOBILE ? <p className="muted">Phones and tablets use your own API keys. Basic mode, which needs no key, is only on computers.</p>
    : <div className="mode-pick">
      {([['basic', 'Basic', 'No keys. Just sign in and chat.'], ['advanced', 'Advanced', 'Use your own API keys and models.']] as const).map(([id, name, hint]) =>
        <button key={id} className={mode === id ? 'on' : ''} onClick={() => mode !== id && run(api.setSetting('mode', id), `${name} mode on.`)}><b>{name}</b><small>{hint}</small></button>)}
    </div>}
    {mode === 'basic' && <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Basic mode</h3><p>Your questions are sent to project-nexus-ai.base44.app and its answers come back here. Sign in once; no API keys needed. Connectors and speech recognition need Advanced mode.</p></div></div>
      <div className="provider-row"><b>Nexus account</b>
        <span className={signedIn ? 'green' : 'muted'}>{signedIn === null ? 'Checking…' : signedIn ? '● Signed in' : 'Not signed in'}</span>
        <button className="button-secondary" disabled={signing} onClick={signIn}>{signing ? 'Finish in the sign-in window…' : signedIn ? 'Open sign-in window' : 'Sign in'}</button>
      </div>
    </section>}
    {mode === 'advanced' && <>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>NexAi Cloud</h3><p>Your own hosted service (agent memory, reminders, its own AI key). Enter its URL, then connect this device — no API key needed here.</p></div></div>
      <div className="provider-row"><b>NexAi Cloud</b>
        <span className={status.nexai ? 'green' : 'muted'}>{status.nexai ? '● Connected' : 'Not connected'}</span>
        <input placeholder="https://your-service.workers.dev" value={url} onChange={e => setCloudUrl(e.target.value)} aria-label="NexAi Cloud URL" />
        <button className="button-secondary" disabled={!url.trim()} onClick={() => run(api.setSetting('cloud_url', url).then(() => api.cloudConnect()), 'Connected to NexAi Cloud.')}>{status.nexai ? 'Reconnect' : 'Connect'}</button>
        {status.nexai && <button className="button-secondary" onClick={() => run(api.deleteKey('nexai'), 'Disconnected from NexAi Cloud.')}>Disconnect</button>}
      </div>
    </section>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>OpenRouter</h3><p>Its own key and model, separate from Cloud 2 and 3. Get a key at openrouter.ai/keys. Models ending in <code>:free</code> cost nothing.</p></div></div>
      <div className="provider-row"><b>OpenRouter</b>
        <span className={status.openrouter ? 'green' : 'muted'}>{status.openrouter ? '● Connected' : 'Not connected'}</span>
        <input type="password" autoComplete="off" placeholder={status.openrouter ? 'Replace key…' : 'Paste OpenRouter API key…'} value={keys.openrouter ?? ''} onChange={e => setKeys({ ...keys, openrouter: e.target.value })} aria-label="OpenRouter API key" />
        <button className="button-secondary" disabled={!keys.openrouter?.trim()} onClick={() => saveKey('openrouter', 'OpenRouter')}>Save key</button>
        {status.openrouter && <button className="button-secondary" onClick={() => run(api.deleteKey('openrouter'), 'OpenRouter key removed.')}>Remove</button>}
      </div>
      <div className="provider-row"><b>Model</b>
        <input placeholder="e.g. nvidia/nemotron-3.5-super-vl:free" defaultValue={settings.model_openrouter} key={'mo' + (settings.model_openrouter ?? '')} aria-label="OpenRouter model"
          onBlur={e => e.target.value.trim() && e.target.value !== (settings.model_openrouter ?? '') && run(api.setSetting('model_openrouter', e.target.value), 'OpenRouter model saved.')} />
      </div>
    </section>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Additional cloud services</h3><p>Any OpenAI-compatible endpoint (OpenRouter, Groq, Together, your own server, or {MOBILE ? 'Ollama on a computer on your network, such as http://192.168.1.20:11434/v1' : 'local Ollama at http://localhost:11434/v1'}). URL is the API root. A key is needed, except for servers on your own {MOBILE ? 'network' : 'computer or network'} (like Ollama).</p></div></div>
      {(['custom1', 'custom2'] as const).map((id, n) => <div className="provider-row" key={id}>
        <b>Cloud {n + 2}</b>
        <span className={status[id] ? 'green' : 'muted'}>{status[id] ? '● Ready' : settings['url_' + id]?.trim() ? 'Needs a key' : 'Not set'}</span>
        <input placeholder="https://api.example.com/v1" defaultValue={settings['url_' + id]} key={'u' + id + (settings['url_' + id] ?? '')} aria-label={`Cloud ${n + 2} URL`}
          onBlur={e => e.target.value !== (settings['url_' + id] ?? '') && run(api.setSetting('url_' + id, e.target.value), removed => addressNote(`Cloud ${n + 2} URL`, removed))} />
        <input className="model-input" placeholder="model name" defaultValue={settings['model_' + id]} key={'m' + id + (settings['model_' + id] ?? '')} aria-label={`Cloud ${n + 2} model`}
          onBlur={e => e.target.value !== (settings['model_' + id] ?? '') && run(api.setSetting('model_' + id, e.target.value), `Cloud ${n + 2} model saved.`)} />
        <input type="password" autoComplete="off" className="model-input" placeholder="API key" value={keys[id] ?? ''} onChange={e => setKeys({ ...keys, [id]: e.target.value })} aria-label={`Cloud ${n + 2} key`} />
        <button className="button-secondary" disabled={!keys[id]?.trim()} onClick={() => saveKey(id, `Cloud ${n + 2}`)}>Save key</button>
        {status[id] && <button className="button-secondary" onClick={() => run(api.deleteKey(id), `Cloud ${n + 2} has no saved key now.`)}>Remove</button>}
      </div>)}
    </section>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Image generation</h3><p>“Free” needs no key but sends your prompt to image.pollinations.ai. “Custom” uses any OpenAI-compatible images endpoint (URL ends before /images/generations).</p></div></div>
      <div className="provider-row">
        <select value={settings.img_mode ?? 'pollinations'} onChange={e => run(api.setSetting('img_mode', e.target.value), 'Image mode saved.')} aria-label="Image mode">
          <option value="pollinations">Free (Pollinations)</option><option value="compat">Custom service</option></select>
        {settings.img_mode === 'compat' && <>
          <input placeholder="https://api.example.com/v1" defaultValue={settings.img_url} key={'iu' + (settings.img_url ?? '')} aria-label="Image service URL" onBlur={e => e.target.value !== (settings.img_url ?? '') && run(api.setSetting('img_url', e.target.value), removed => addressNote('Image URL', removed))} />
          <input className="model-input" placeholder="model" defaultValue={settings.img_model} key={'im' + (settings.img_model ?? '')} aria-label="Image model" onBlur={e => e.target.value !== (settings.img_model ?? '') && run(api.setSetting('img_model', e.target.value), 'Image model saved.')} />
          <input type="password" autoComplete="off" className="model-input" placeholder={status.image ? 'Replace key…' : 'API key (optional)'} value={keys.image ?? ''} onChange={e => setKeys({ ...keys, image: e.target.value })} aria-label="Image key" />
          <button className="button-secondary" disabled={!keys.image?.trim()} onClick={() => saveKey('image', 'Image')}>Save key</button></>}
      </div>
    </section>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Voice</h3><p>{(settings.tts_source ?? 'windows') === 'openrouter' ? 'Replies are read aloud by an OpenRouter voice, so the reply text is sent to OpenRouter.' : canSpeak() ? 'Replies are read aloud with your system voices (free, offline).' : 'This device has no system voice, so choose an OpenRouter voice to have replies read aloud.'} Speech recognition sends your recording to the service chosen here.</p></div></div>
      <div className="provider-row">
        <select value={settings.stt_source ?? 'nexai'} onChange={e => run(api.setSetting('stt_source', e.target.value), 'Speech source saved.')} aria-label="Speech recognition source">
          <option value="nexai">NexAi Cloud</option><option value="openrouter">OpenRouter</option><option value="custom1">Cloud 2</option><option value="custom2">Cloud 3</option></select>
        {(settings.stt_source ?? 'nexai') !== 'nexai' && <input placeholder="audio-capable model, e.g. google/gemini-2.5-flash" defaultValue={settings.stt_model} key={'sm' + (settings.stt_model ?? '')} aria-label="Speech model"
          onBlur={e => e.target.value.trim() && e.target.value !== (settings.stt_model ?? '') && run(api.setSetting('stt_model', e.target.value), 'Speech model saved.')} />}
      </div>
      <div className="provider-row"><b>Reply voice</b>
        <select value={settings.tts_source ?? 'windows'} onChange={e => run(api.setSetting('tts_source', e.target.value).then(loadTts), 'Reply voice saved.')} aria-label="Reply voice">
          <option value="windows">{canSpeak() ? 'System voice (free, offline)' : 'System voice (not on this device)'}</option><option value="openrouter">OpenRouter voice (e.g. Fish Audio S3 Pro)</option></select>
        {(settings.tts_source ?? 'windows') === 'openrouter' && <>
          <input placeholder="fish-audio/s3-pro:free" defaultValue={settings.tts_model} key={'tm' + (settings.tts_model ?? '')} aria-label="Voice model"
            onBlur={e => e.target.value.trim() && e.target.value !== (settings.tts_model ?? '') && run(api.setSetting('tts_model', e.target.value), 'Voice model saved.')} />
          <input className="model-input" placeholder="voice id (optional)" defaultValue={settings.tts_voice} key={'tv' + (settings.tts_voice ?? '')} aria-label="Voice id"
            onBlur={e => e.target.value !== (settings.tts_voice ?? '') && run(api.setSetting('tts_voice', e.target.value), 'Voice id saved.')} />
          <input className="model-input" style={{ flex: '0 0 110px' }} placeholder="44100" title="Sample rate in Hz, only used if the service sends raw audio" defaultValue={settings.tts_rate} key={'tr' + (settings.tts_rate ?? '')} aria-label="Sample rate"
            onBlur={e => e.target.value.trim() && e.target.value !== (settings.tts_rate ?? '') && run(api.setSetting('tts_rate', e.target.value), 'Sample rate saved.')} /></>}
        <button className="button-secondary" onClick={() => { setTtsErrorHandler(setNote); loadTts().then(() => speakAsync('Hello! This is how I will sound.')); }}>Test voice</button>
      </div>
      {(settings.tts_source ?? 'windows') === 'openrouter' && <p className="muted">Uses your OpenRouter key (Settings → OpenRouter). The :free model costs nothing but may be rate-limited or unavailable; if it fails, {canSpeak() ? 'your system voice is used and ' : ''}the reason is shown.</p>}
      {(settings.stt_source ?? 'nexai') !== 'nexai' && <p className="muted">The model must accept audio input. On OpenRouter this uses paid credits (a few cents per hour of speech with Gemini Flash), not the free models.</p>}
    </section>
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Fallback order</h3><p>“Auto” tries providers top to bottom and uses the first that answers.</p></div></div>
      {order.map((id, i) => <div className="provider-row" key={id}><b>{i + 1}. {PROVIDERS.find(p => p.id === id)?.name}</b>
        <button className="button-secondary" disabled={i === 0} onClick={() => move(id, -1)}>↑</button>
        <button className="button-secondary" disabled={i === order.length - 1} onClick={() => move(id, 1)}>↓</button></div>)}
    </section>
    </>}
    {note && <div className="demo-note settings-note" role="status">{note}</div>}
  </div>;
}
