import { AccountPanel } from './AuthGate';
import { useEffect, useState } from 'react';
import { api, errText, type ProviderId } from './api';
import { WEB } from './platform';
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
  return <div className="page">
    <h1 className="page-title">Settings</h1>
    <AccountPanel />
    <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Atom 1</h3><p>Atom answers every chat, with no keys or setup. Pick its model next to the message box; if that one is busy, another Atom model answers. It can make pictures: just ask. What you send, with any pictures, attached files and notes, goes to Atom’s service and the free AI providers and web search behind it, which may keep it.</p></div></div>
    </section>
    {!WEB && !MOBILE && <section className="panel list-panel">
      <div className="panel-heading"><div><h3>Atom’s folder</h3><p>With “Use my folder” on in a chat, Atom can read what is in this folder, and asks you before it writes, moves, deletes or runs anything. What it reads goes to the free AI providers, which may keep it. Atom does not search the web while the switch is on.</p></div></div>
      <div className="provider-row">
        <input className="model-input" placeholder="C:\Users\you\Documents\Atom" defaultValue={settings.atom_folder} key={'af' + (settings.atom_folder ?? '')} aria-label="Atom’s folder" onBlur={e => e.target.value !== (settings.atom_folder ?? '') && run(api.setSetting('atom_folder', e.target.value), 'Folder saved.')} />
        <button className="button-secondary" onClick={() => run(api.agentPickFolder(), chosen => chosen ? 'Folder saved.' : '')}>Choose…</button>
        {settings.atom_folder && <button className="button-secondary" onClick={() => run(api.setSetting('atom_folder', ''), 'Atom has no folder now.')}>Remove</button>}
      </div>
    </section>}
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
      <div className="panel-heading"><div><h3>Voice</h3><p>{(settings.tts_source ?? 'windows') === 'openrouter' ? 'Replies are read aloud by an OpenRouter voice, so the reply text is sent to OpenRouter.' : canSpeak() ? 'Replies are read aloud with your system voices (free, offline).' : 'This device has no system voice, so choose an OpenRouter voice to have replies read aloud.'} {WEB ? 'Speech is turned into words by the service chosen here.' : 'Atom turns your speech into words.'}</p></div></div>
      {WEB && <div className="provider-row"><b>Speech to words</b>
        <select value={settings.stt_source === 'browser' ? 'browser' : 'atom'} onChange={e => run(api.setSetting('stt_source', e.target.value), 'Speech source saved.')} aria-label="Speech recognition source">
          <option value="browser">This browser</option><option value="atom">Atom</option></select>
      </div>}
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
      {(settings.tts_source ?? 'windows') === 'openrouter' && <>
        <div className="provider-row"><b>OpenRouter key</b>
          <span className={status.openrouter ? 'green' : 'muted'}>{status.openrouter ? '● Saved' : 'Not saved'}</span>
          <input type="password" autoComplete="off" placeholder={status.openrouter ? 'Replace key…' : 'Paste OpenRouter API key…'} value={keys.openrouter ?? ''} onChange={e => setKeys({ ...keys, openrouter: e.target.value })} aria-label="OpenRouter API key" />
          <button className="button-secondary" disabled={!keys.openrouter?.trim()} onClick={() => saveKey('openrouter', 'OpenRouter')}>Save key</button>
          {status.openrouter && <button className="button-secondary" onClick={() => run(api.deleteKey('openrouter'), 'OpenRouter key removed.')}>Remove</button>}
        </div>
        <p className="muted">The key is only for this voice, never for chat. The :free model costs nothing but may be rate-limited or unavailable; if it fails, {canSpeak() ? 'your system voice is used and ' : ''}the reason is shown.</p>
      </>}
    </section>
    {note && <div className="demo-note settings-note" role="status">{note}</div>}
  </div>;
}
