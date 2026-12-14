import { Attachment } from '../types';

let counter = 0;
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_DIMENSION = 1568;
const MAX_BYTES = 8 * 1024 * 1024;

async function downscaleImage(file: File): Promise<{ dataUrl: string; mime: string }> {
  // Большие картинки уменьшаем до max 1568px по длинной стороне и пережимаем в JPEG —
  // иначе dataUrl на мегабайты уезжает в стор и в каждый следующий запрос истории.
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1 && file.size <= 1500 * 1024) {
      bitmap.close?.();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('read failed'));
        r.readAsDataURL(file);
      });
      return { dataUrl, mime: file.type || 'image/png' };
    }
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), mime: 'image/jpeg' };
  } catch {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('read failed'));
      r.readAsDataURL(file);
    });
    return { dataUrl, mime: file.type || 'image/png' };
  }
}

export async function fileToAttachment(file: File): Promise<Attachment | null> {
  if (!file.type.startsWith('image/')) return null;
  if (file.size > MAX_BYTES) return null;
  try {
    const { dataUrl, mime } = await downscaleImage(file);
    if (!dataUrl || dataUrl.length > 3 * 1024 * 1024) return null;
    return {
      id: `att_${Date.now()}_${++counter}`,
      kind: 'image',
      name: file.name || 'image.png',
      mime,
      dataUrl,
    };
  } catch {
    return null;
  }
}

export async function filesToAttachments(files: FileList | File[]): Promise<Attachment[]> {
  const list = Array.from(files as ArrayLike<File>);
  const out: Attachment[] = [];
  for (const f of list) {
    if (out.length >= MAX_ATTACHMENTS_PER_MESSAGE) break;
    const att = await fileToAttachment(f);
    if (att) out.push(att);
  }
  return out;
}
