/*
 * Write Sign & Stamp items into the PDF with pdf-lib.
 * Item positions are in "display" points: top-left origin, on the page as the viewer shows it
 * (after /Rotate and inside the crop box). They are mapped back to raw PDF coordinates here,
 * so stamps land in the right place on rotated pages too.
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFImage, type PDFPage } from 'pdf-lib';
import { textImage } from './signArt';

interface Item { page: number; kind: string; x: number; y: number; w: number; h: number; src?: string; text?: string; size?: number; color?: string }

const hex = (c = '#111111') => rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);
const dataUrlBytes = (u: string) => Uint8Array.from(atob(u.split(',')[1]), (c) => c.charCodeAt(0));

/** Map a display point (top-left origin) to raw PDF user space for this page. */
function mapper(page: PDFPage) {
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const box = page.getCropBox();
  const cw = box.width, ch = box.height;
  const to = (dx: number, dy: number): [number, number] => {
    switch (rot) {
      case 90: return [box.x + dy, box.y + dx];
      case 180: return [box.x + cw - dx, box.y + dy];
      case 270: return [box.x + cw - dy, box.y + ch - dx];
      default: return [box.x + dx, box.y + ch - dy];
    }
  };
  return { to, rot };
}

export async function writeSigned(bytes: Uint8Array, items: Item[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const images = new Map<string, Promise<PDFImage>>();
  const img = (src: string) => {
    let p = images.get(src);
    if (!p) images.set(src, (p = doc.embedPng(dataUrlBytes(src))));
    return p;
  };

  for (const it of items) {
    const page = doc.getPage(it.page);
    const { to, rot } = mapper(page);
    if (it.src) {
      const [x, y] = to(it.x, it.y + it.h); // image anchor = its bottom-left as displayed
      page.drawImage(await img(it.src), { x, y, width: it.w, height: it.h, rotate: degrees(rot) });
      continue;
    }
    const text = it.text ?? '';
    if (!text.trim()) continue;
    const size = it.size ?? 11;
    let encodable = true;
    try { font.encodeText(text); } catch { encodable = false; }
    if (encodable) {
      const [x, y] = to(it.x, it.y + size * 0.955); // baseline
      page.drawText(text, { x, y, size, font, color: hex(it.color), rotate: degrees(rot) });
    } else {
      // Characters outside the standard PDF font (e.g. Cyrillic): place the text as an image.
      const [x, y] = to(it.x, it.y + it.h);
      page.drawImage(await img(textImage(text, size, it.color ?? '#111111')), { x, y, width: it.w, height: it.h, rotate: degrees(rot) });
    }
  }
  return doc.save();
}
