import type { AttachmentIn } from './api';

export type Pending = AttachmentIn & { preview?: string };

export const MAX_FILES = 6;
const MAX_TEXT = 400_000;
const PICTURES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const dataUrl = (blob: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('could not read the file')); r.readAsDataURL(blob); });

/** Shrinks big pictures so they upload fast; the AI doesn't need more than ~1600 px. */
async function picture(file: File): Promise<Pending> {
  const original = await dataUrl(file);
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(`${file.name} isn't a picture this app can read`)); i.src = original; });
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('could not prepare the picture');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // transparent areas would turn black as JPEG
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const jpeg = canvas.toDataURL('image/jpeg', 0.85);
  return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', mime: 'image/jpeg', data: jpeg.split(',')[1], preview: jpeg };
}

async function textFile(file: File): Promise<Pending> {
  if (file.size > MAX_TEXT) throw new Error(`${file.name} is too big (text files up to 400 KB)`);
  try { new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error(`${file.name} isn't a text file. Pictures and text-based files (txt, md, code, csv, json…) work.`); }
  return { name: file.name, mime: 'text/plain', data: (await dataUrl(file)).split(',')[1] ?? '' };
}

export const readAttachment = (file: File): Promise<Pending> =>
  PICTURES.includes(file.type) || file.type.startsWith('image/') ? picture(file) : textFile(file);
