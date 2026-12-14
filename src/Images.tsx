import { useEffect, useRef, useState } from 'react';
import { Download, Trash2, Wand2 } from 'lucide-react';
import { api, errText, type ImageMeta } from './api';
import { MOBILE, dataUrlFile } from './device';

function Thumb({ meta, onDelete }: { meta: ImageMeta; onDelete: () => void }) {
  const [src, setSrc] = useState('');
  const card = useRef<HTMLElement>(null);
  const [failed, setFailed] = useState('');
  // Every picture is listed, so each one is only fetched when it comes near the screen.
  useEffect(() => {
    const load = () => { api.image(meta.id).then(setSrc).catch(() => {}); };
    if (!card.current || !('IntersectionObserver' in window)) { load(); return; }
    const seen = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { seen.disconnect(); load(); } }, { rootMargin: '600px' });
    seen.observe(card.current);
    return () => seen.disconnect();
  }, [meta.id]);
  return <figure className="image-card" ref={card}>
    {src ? <img src={src} alt={meta.prompt} /> : <div className="image-ph" />}
    <figcaption>{meta.prompt}</figcaption>
    <div className="card-actions">
      {src && !MOBILE && <a className="button-secondary" href={src} download={`nexus-${meta.id}.png`}><Download size={14} /> Save</a>}
      {/* Phones cannot download from inside an app; iOS offers "Save Image" in its share sheet. */}
      {src && MOBILE && typeof navigator.share === 'function' && <button className="button-secondary" onClick={() => navigator.share({ files: [dataUrlFile(src, `nexus-${meta.id}.png`)] }).catch(e => { if (e?.name !== 'AbortError') setFailed('Could not open the share sheet.'); })}><Download size={14} /> Save</button>}
      <button className="icon-btn" aria-label="Delete image" onClick={onDelete}><Trash2 size={15} /></button>
    </div>
    {failed && <small className="muted">{failed}</small>}
  </figure>;
}

export default function Images() {
  const [items, setItems] = useState<ImageMeta[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = () => api.images().then(setItems).catch(e => setError(errText(e)));
  useEffect(() => { refresh(); }, []);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || busy) return;
    setBusy(true); setError('');
    try { await api.generateImage(prompt); setPrompt(''); await refresh(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  return <div className="page wide">
    <h1 className="page-title">Images</h1>
    <form className="prompt-box" onSubmit={generate}>
      <Wand2 size={17} /><input value={prompt} maxLength={500} onChange={e => setPrompt(e.target.value)} placeholder="Describe the image you want…" autoFocus />
      <button aria-label="Generate" disabled={busy}><Wand2 size={16} /></button>
    </form>
    <p className="muted">{busy ? 'Generating… this can take up to a minute.' : 'Your prompt is sent to the image service chosen in Settings → Image generation.'}</p>
    {error && <div className="error-note">{error}</div>}
    <div className="image-grid">{items.map(m => <Thumb key={m.id} meta={m} onDelete={() => api.deleteImage(m.id).then(refresh).catch(e => setError(errText(e)))} />)}</div>
    {!items.length && <small className="muted">No images yet.</small>}
  </div>;
}
