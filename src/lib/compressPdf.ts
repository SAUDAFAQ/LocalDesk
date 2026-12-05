/*
 * PDF compression in the browser.
 *
 * "images" mode keeps the PDF as it is (text stays real, selectable text) and only re-encodes
 * the pictures inside it: oversized images are scaled down to the chosen resolution and saved
 * as JPEG at the chosen quality. Most large office PDFs are large because of photos and scans,
 * so this usually gives the biggest win with no visible loss.
 *
 * "raster" mode redraws every page as a JPEG image. Strongest, but text is no longer selectable.
 * Meant for scans, which are images anyway.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib';
import { unzlibSync } from 'fflate';

export interface CompressOptions {
  mode: 'images' | 'raster';
  dpi: number;
  quality: number; // 0..1
  grayscale?: boolean;
  stripMetadata?: boolean;
}

export interface CompressResult { bytes: Uint8Array; imagesChanged: number; imagesTotal: number }

const A4_LONG_PT = 842;

export async function compressPdf(input: Uint8Array, opts: CompressOptions, progress: (m: string) => void = () => {}): Promise<CompressResult> {
  return opts.mode === 'raster' ? rasterize(input, opts, progress) : recompressImages(input, opts, progress);
}

/* ---------- mode 1: recompress embedded images ---------- */

async function recompressImages(input: Uint8Array, opts: CompressOptions, progress: (m: string) => void): Promise<CompressResult> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(String(e))) throw new Error('This PDF is password-protected. Remove the password first.');
    throw new Error("This file couldn't be read as a PDF.");
  }
  const ctx = doc.context;
  const maxSide = Math.round((opts.dpi / 72) * A4_LONG_PT);
  const images = ctx.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && name(o.dict.get(PDFName.of('Subtype'))) === 'Image') as [PDFRef, PDFRawStream][];
  let changed = 0;

  for (let i = 0; i < images.length; i++) {
    const [ref, stream] = images[i];
    progress(`Optimising image ${i + 1} of ${images.length}…`);
    try {
      const out = await recompressOne(ctx.lookup.bind(ctx), stream, maxSide, opts);
      if (!out) continue;
      const d = stream.dict;
      const dict: Record<string, PDFObject | string | number> = {
        Type: 'XObject', Subtype: 'Image', Width: out.width, Height: out.height,
        ColorSpace: out.gray ? 'DeviceGray' : 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode',
      };
      const smask = d.get(PDFName.of('SMask'));
      if (smask) dict.SMask = smask;
      ctx.assign(ref, ctx.stream(out.jpeg, dict));
      changed++;
    } catch (e) {
      console.warn('image skipped', e);
    }
  }

  if (opts.stripMetadata) {
    doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setProducer(''); doc.setCreator('');
    doc.catalog.delete(PDFName.of('Metadata'));
  }
  progress('Saving…');
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, imagesChanged: changed, imagesTotal: images.length };
}

const name = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** Number of colour channels, or null for colour spaces we don't touch (CMYK, Indexed, Lab, …). */
function channels(cs: PDFObject | undefined, lookup: (o: PDFObject) => PDFObject | undefined): number | null {
  if (cs instanceof PDFRef) cs = lookup(cs);
  const n = name(cs);
  if (n === 'DeviceRGB' || n === 'CalRGB') return 3;
  if (n === 'DeviceGray' || n === 'CalGray') return 1;
  if (cs instanceof PDFArray && name(cs.get(0)) === 'ICCBased') {
    let s: PDFObject | undefined = cs.get(1);
    if (s instanceof PDFRef) s = lookup(s);
    const N = s && 'dict' in (s as object) ? num((s as PDFRawStream).dict.get(PDFName.of('N'))) : undefined;
    return N === 3 || N === 1 ? N : null;
  }
  return null;
}

async function recompressOne(
  lookup: (o: PDFObject) => PDFObject | undefined,
  stream: PDFRawStream,
  maxSide: number,
  opts: CompressOptions
): Promise<{ jpeg: Uint8Array; width: number; height: number; gray: boolean } | null> {
  const d = stream.dict;
  if (d.get(PDFName.of('ImageMask')) || d.get(PDFName.of('Decode')) || d.get(PDFName.of('Mask'))) return null;
  const w = num(d.get(PDFName.of('Width'))), h = num(d.get(PDFName.of('Height')));
  const bpc = num(d.get(PDFName.of('BitsPerComponent')));
  if (!w || !h || w * h < 40_000) return null; // tiny images: not worth it
  const n = channels(d.get(PDFName.of('ColorSpace')), lookup);
  if (!n) return null;

  // Decode the filter chain, e.g. [/ASCII85Decode /DCTDecode] or [/FlateDecode].
  const fobj = d.get(PDFName.of('Filter'));
  const filters = fobj instanceof PDFArray ? fobj.asArray().map(name) : [name(fobj)];
  const pobj = d.get(PDFName.of('DecodeParms'));
  const parms = pobj instanceof PDFArray ? pobj.asArray() : [pobj];
  const raw = stream.contents;
  let data: Uint8Array = raw;
  let jpeg: Uint8Array | null = null;
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i];
    if (f === 'ASCII85Decode') data = ascii85(data);
    else if (f === 'ASCIIHexDecode') data = asciiHex(data);
    else if (f === 'FlateDecode') {
      if (bpc !== 8) return null;
      data = unzlibSync(data);
      const pr = parms[i] instanceof PDFDict ? num((parms[i] as PDFDict).get(PDFName.of('Predictor'))) ?? 1 : 1;
      if (pr >= 10) data = unPng(data, w, n);
      else if (pr !== 1) return null;
    } else if (f === 'DCTDecode' && i === filters.length - 1) jpeg = data;
    else if (f !== undefined || filters.length > 1) return null; // JBIG2, JPX, LZW, …: leave untouched
  }
  if (filters.length === 1 && filters[0] === undefined) return null; // uncompressed raw: rare, skip

  let source: CanvasImageSource;
  if (jpeg) {
    source = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
  } else {
    if (data.length < w * h * n) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let p = 0, q = 0; p < w * h; p++, q += n) {
      rgba[p * 4] = data[q]; rgba[p * 4 + 1] = data[n === 3 ? q + 1 : q]; rgba[p * 4 + 2] = data[n === 3 ? q + 2 : q]; rgba[p * 4 + 3] = 255;
    }
    source = await createImageBitmap(new ImageData(rgba, w, h));
  }

  const hasMask = !!d.get(PDFName.of('SMask'));
  const scale = hasMask ? 1 : Math.min(1, maxSide / Math.max(w, h)); // an SMask must keep matching dimensions
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  if (opts.grayscale) g.filter = 'grayscale(1)';
  g.drawImage(source, 0, 0, W, H);
  if ('close' in source) (source as ImageBitmap).close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', opts.quality));
  if (!blob) return null;
  const encoded = new Uint8Array(await blob.arrayBuffer());
  if (encoded.length > raw.length * 0.9) return null; // no real gain: keep the original image
  return { jpeg: encoded, width: W, height: H, gray: n === 1 || !!opts.grayscale };
}

function ascii85(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let tuple = 0, count = 0;
  let i = 0;
  if (src[0] === 0x3c && src[1] === 0x7e) i = 2; // optional "<~"
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === 0x7e) break; // "~>"
    if (c <= 0x20) continue;
    if (c === 0x7a && count === 0) { out.push(0, 0, 0, 0); continue; } // "z"
    tuple = tuple * 85 + (c - 33);
    if (++count === 5) { out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255); tuple = 0; count = 0; }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
    const bytes = [(tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255];
    out.push(...bytes.slice(0, count - 1));
  }
  return new Uint8Array(out);
}

function asciiHex(src: Uint8Array): Uint8Array {
  const hex = new TextDecoder().decode(src).replace(/[^0-9a-fA-F>]/g, '').split('>')[0];
  const s = hex.length % 2 ? hex + '0' : hex;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

/** Undo PNG row predictors (PDF Predictor 10–15). */
function unPng(data: Uint8Array, width: number, n: number): Uint8Array {
  // PNG predictor rows: [filter type byte][stride bytes]
  const stride = width * n;
  const rows = Math.floor(data.length / (stride + 1));
  const out = new Uint8Array(rows * stride);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (stride + 1)];
    const src = r * (stride + 1) + 1, dst = r * stride, prev = dst - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= n ? out[dst + x - n] : 0;
      const b = r > 0 ? out[prev + x] : 0;
      const c = r > 0 && x >= n ? out[prev + x - n] : 0;
      let v = data[src + x];
      if (type === 1) v += a;
      else if (type === 2) v += b;
      else if (type === 3) v += (a + b) >> 1;
      else if (type === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = v & 255;
    }
  }
  return out;
}

/* ---------- mode 2: pages as images ---------- */

async function rasterize(input: Uint8Array, opts: CompressOptions, progress: (m: string) => void): Promise<CompressResult> {
  const { renderPages } = await import('./pdfjs');
  const out = await PDFDocument.create();
  let pages = 0;
  try {
    await renderPages(input, { dpi: opts.dpi, maxSide: 5000 }, async (canvas, i, total, size) => {
      progress(`Compressing page ${i + 1} of ${total}…`);
      let c = canvas;
      if (opts.grayscale) {
        c = document.createElement('canvas');
        c.width = canvas.width; c.height = canvas.height;
        const g = c.getContext('2d')!;
        g.filter = 'grayscale(1)';
        g.drawImage(canvas, 0, 0);
      }
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', opts.quality));
      const img = await out.embedJpg(new Uint8Array(await blob!.arrayBuffer()));
      const page = out.addPage([size.width, size.height]);
      page.drawImage(img, { x: 0, y: 0, width: size.width, height: size.height });
      pages++;
    });
  } catch (e) {
    if (/password/i.test(String((e as Error)?.name ?? e))) throw new Error('This PDF is password-protected. Remove the password first.');
    throw new Error("This file couldn't be read as a PDF.");
  }
  progress('Saving…');
  return { bytes: await out.save({ useObjectStreams: true }), imagesChanged: pages, imagesTotal: pages };
}

/* ---------- presets ---------- */

export const PRESETS: Record<'light' | 'balanced' | 'strong' | 'max', CompressOptions & { label: string; note: string }> = {
  light: { label: 'Light', note: 'Best quality. Images up to 200 dpi.', mode: 'images', dpi: 200, quality: 0.82 },
  balanced: { label: 'Balanced', note: 'Recommended. Images up to 150 dpi.', mode: 'images', dpi: 150, quality: 0.7 },
  strong: { label: 'Strong', note: 'Smallest with selectable text. 110 dpi.', mode: 'images', dpi: 110, quality: 0.55 },
  max: { label: 'Maximum', note: 'Pages become images (text not selectable). For scans.', mode: 'raster', dpi: 110, quality: 0.5 },
};

/** Try progressively stronger settings until the file fits under `target` bytes. */
export async function compressToFit(input: Uint8Array, target: number, allowRaster: boolean, grayscale: boolean, progress: (m: string) => void) {
  const steps: CompressOptions[] = [
    { mode: 'images', dpi: 200, quality: 0.8 },
    { mode: 'images', dpi: 150, quality: 0.68 },
    { mode: 'images', dpi: 110, quality: 0.52 },
    { mode: 'images', dpi: 80, quality: 0.42 },
    ...(allowRaster ? ([
      { mode: 'raster', dpi: 130, quality: 0.6 },
      { mode: 'raster', dpi: 100, quality: 0.5 },
      { mode: 'raster', dpi: 75, quality: 0.4 },
    ] as CompressOptions[]) : []),
  ];
  let best: (CompressResult & { opts: CompressOptions }) | null = null;
  for (const [i, s] of steps.entries()) {
    const r = await compressPdf(input, { ...s, grayscale }, (m) => progress(`Attempt ${i + 1}: ${m}`));
    if (!best || r.bytes.length < best.bytes.length) best = { ...r, opts: s };
    if (r.bytes.length <= target) return { ...best, fits: true };
  }
  return { ...best!, fits: best!.bytes.length <= target };
}
