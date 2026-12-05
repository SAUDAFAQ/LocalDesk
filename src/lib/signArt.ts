/* Graphics for Sign & Stamp, all drawn on canvases and returned as PNG data URLs. */
import '@fontsource/caveat/600.css';
import '@fontsource/dancing-script/600.css';

export type Ink = '#111111' | '#1a3a8f';

/** Crop a canvas to its non-transparent pixels (plus padding). */
export function trimCanvas(src: HTMLCanvasElement, pad = 6): string | null {
  const ctx = src.getContext('2d')!;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

export const SCRIPT_FONTS = [
  { id: 'Caveat', label: 'Handwritten' },
  { id: 'Dancing Script', label: 'Elegant' },
];

export async function typedSignature(text: string, font: string, ink: Ink): Promise<string | null> {
  if (!text.trim()) return null;
  await document.fonts.load(`600 120px "${font}"`);
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = `600 120px "${font}"`;
  c.width = Math.ceil(g.measureText(text).width) + 60;
  c.height = 200;
  g.font = `600 120px "${font}"`;
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.fillText(text, 30, 100);
  return trimCanvas(c);
}

/** Make near-white pixels of an uploaded signature photo transparent and tint the rest. */
export async function cleanUpload(file: File, ink: Ink | null): Promise<string | null> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const [ir, ig, ib] = ink ? [parseInt(ink.slice(1, 3), 16), parseInt(ink.slice(3, 5), 16), parseInt(ink.slice(5, 7), 16)] : [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const a = Math.max(0, Math.min(255, (225 - lum) * 2.2)); // paper → transparent, ink → opaque
    d[i + 3] = Math.min(d[i + 3], a);
    if (ink) { d[i] = ir; d[i + 1] = ig; d[i + 2] = ib; }
  }
  g.putImageData(img, 0, 0);
  return trimCanvas(c);
}

/* ---------- stamps ---------- */

export interface StampPreset { en: string; de: string; color: string }
export const STAMPS: StampPreset[] = [
  { en: 'APPROVED', de: 'GENEHMIGT', color: '#1f7a43' },
  { en: 'RECEIVED', de: 'EINGEGANGEN', color: '#1a3a8f' },
  { en: 'CHECKED', de: 'GEPRÜFT', color: '#1a3a8f' },
  { en: 'PAID', de: 'BEZAHLT', color: '#1f7a43' },
  { en: 'COPY', de: 'KOPIE', color: '#555555' },
  { en: 'DRAFT', de: 'ENTWURF', color: '#c2410c' },
  { en: 'CONFIDENTIAL', de: 'VERTRAULICH', color: '#b91c1c' },
  { en: 'REJECTED', de: 'ABGELEHNT', color: '#b91c1c' },
];

export async function stampImage(label: string, color: string, sub?: string): Promise<string> {
  await document.fonts.load('600 64px "IBM Plex Sans"');
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = '600 64px "IBM Plex Sans", Arial, sans-serif';
  g.font = font;
  const tw = g.measureText(label).width;
  g.font = '500 30px "IBM Plex Sans", Arial, sans-serif';
  const sw = sub ? g.measureText(sub).width : 0;
  const w = Math.max(tw, sw) + 80, h = sub ? 150 : 110;
  const angle = -6 * Math.PI / 180;
  c.width = Math.ceil(w + h * Math.abs(Math.sin(angle)) + 20);
  c.height = Math.ceil(h + w * Math.abs(Math.sin(angle)) + 20);
  g.translate(c.width / 2, c.height / 2);
  g.rotate(angle);
  g.strokeStyle = color; g.fillStyle = color;
  const r = 14;
  const rect = (inset: number, lw: number) => {
    g.lineWidth = lw;
    g.beginPath();
    g.roundRect(-w / 2 + inset, -h / 2 + inset, w - inset * 2, h - inset * 2, r - inset / 2);
    g.stroke();
  };
  rect(0, 6); rect(11, 2.5);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = font;
  g.fillText(label, 0, sub ? -18 : 2);
  if (sub) { g.font = '500 30px "IBM Plex Sans", Arial, sans-serif'; g.fillText(sub, 0, 38); }
  // a slightly worn, inked look
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 260; i++) {
    g.globalAlpha = Math.random() * 0.35;
    g.beginPath();
    g.arc((Math.random() - 0.5) * w, (Math.random() - 0.5) * h, Math.random() * 2.2, 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL('image/png');
}

export function markImage(kind: 'check' | 'cross', color = '#111111'): string {
  const c = document.createElement('canvas');
  c.width = c.height = 120;
  const g = c.getContext('2d')!;
  g.strokeStyle = color; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (kind === 'check') { g.moveTo(18, 64); g.lineTo(48, 94); g.lineTo(102, 26); }
  else { g.moveTo(24, 24); g.lineTo(96, 96); g.moveTo(96, 24); g.lineTo(24, 96); }
  g.stroke();
  return c.toDataURL('image/png');
}

/** Render text to a PNG (fallback when the PDF's standard font can't encode a character). */
export function textImage(text: string, sizePx: number, color: string): string {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const f = `${sizePx * 4}px Arial, Helvetica, sans-serif`;
  g.font = f;
  c.width = Math.ceil(g.measureText(text).width) + 8;
  c.height = Math.ceil(sizePx * 4 * 1.25);
  g.font = f; g.fillStyle = color; g.textBaseline = 'alphabetic';
  g.fillText(text, 4, sizePx * 4 * 0.955);
  return c.toDataURL('image/png');
}
