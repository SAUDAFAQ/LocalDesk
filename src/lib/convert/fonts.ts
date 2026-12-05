/*
 * Fonts used by Word → PDF. The same font files are used twice:
 *   1. in the browser, to lay the document out (FontFace, split by unicode-range), and
 *   2. embedded in the PDF, so the text there has exactly the widths the browser measured.
 * They are metric-compatible with Office's standard fonts, so line breaks match Word closely:
 *   Carlito ≈ Calibri, Arimo ≈ Arial, Tinos ≈ Times New Roman, Cousine ≈ Courier New.
 */
import type { PDFDocument, PDFFont } from 'pdf-lib';
import { SUBSET_RANGES } from './fontRanges';
import { woffToSfnt } from './woff';

export type Family = 'carlito' | 'arimo' | 'tinos' | 'cousine';
export type Variant = '400-normal' | '400-italic' | '700-normal' | '700-italic';

export const SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'greek', 'vietnamese'] as const;
type Subset = (typeof SUBSETS)[number];

// Every subset file of every family and style, as a URL (fetched only when needed).
const FILES = import.meta.glob(
  '/node_modules/@fontsource/{carlito,arimo,tinos,cousine}/files/*-{latin,latin-ext,cyrillic,greek,vietnamese}-{400,700}-{normal,italic}.woff',
  { query: '?url', import: 'default', eager: true }
) as Record<string, string>;

function fileUrl(family: Family, subset: Subset, variant: Variant) {
  const key = `/node_modules/@fontsource/${family}/files/${family}-${subset}-${variant}.woff`;
  return FILES[key];
}

export const cssFamily = (f: Family) => `HK ${f[0].toUpperCase()}${f.slice(1)}`;

/** Map any font name found in a Word document to one of our four families. */
export function pickFamily(cssFamilies: string): Family {
  const s = cssFamilies.toLowerCase();
  const hk = s.match(/hk (carlito|arimo|tinos|cousine)/);
  if (hk) return hk[1] as Family;
  if (/courier|consolas|mono|menlo|lucida console|source code/.test(s)) return 'cousine';
  if (/arial|helvetica|verdana|tahoma|segoe|liberation sans|arimo|roboto|open sans|trebuchet/.test(s)) return 'arimo';
  if (/times|georgia|cambria|garamond|book antiqua|palatino|constantia|tinos|(^|[ ,"'])serif/.test(s) && !/sans-serif/.test(s.split(',')[0])) return 'tinos';
  return 'carlito'; // Calibri, Aptos and anything unknown
}

export const variantOf = (weight: string, style: string): Variant =>
  `${parseInt(weight) >= 600 ? 700 : 400}-${/italic|oblique/.test(style) ? 'italic' : 'normal'}` as Variant;

let registered: Promise<void> | null = null;

/** Register all font faces with the browser (each subset loads only when a character needs it). */
export function registerBrowserFonts(): Promise<void> {
  if (registered) return registered;
  registered = (async () => {
    for (const family of ['carlito', 'arimo', 'tinos', 'cousine'] as Family[]) {
      for (const variant of ['400-normal', '400-italic', '700-normal', '700-italic'] as Variant[]) {
        const [weight, style] = variant.split('-');
        for (const subset of SUBSETS) {
          const url = fileUrl(family, subset, variant);
          if (!url) continue;
          const face = new FontFace(cssFamily(family), `url(${url}) format('woff')`, {
            weight,
            style,
            unicodeRange: SUBSET_RANGES[subset],
          });
          document.fonts.add(face);
        }
      }
    }
  })();
  return registered;
}

/* ---------- PDF side ---------- */

function parseRanges(r: string): [number, number][] {
  return r.split(',').map((part) => {
    const [a, b] = part.trim().replace(/^U\+/i, '').split('-');
    const lo = parseInt(a, 16);
    return [lo, b ? parseInt(b, 16) : lo];
  });
}
const RANGES = Object.fromEntries(SUBSETS.map((s) => [s, parseRanges(SUBSET_RANGES[s])])) as Record<Subset, [number, number][]>;

export function subsetFor(cp: number): Subset | null {
  for (const s of SUBSETS) if (RANGES[s].some(([lo, hi]) => cp >= lo && cp <= hi)) return s;
  return null;
}

interface Embedded {
  font: PDFFont;
  chars: Set<number>;
  ascentRatio: number; // ascent / (ascent + descent): where the baseline sits inside a text box
}

/** Embeds font files into one PDF on demand and picks the right file for each character. */
export class PdfFonts {
  private cache = new Map<string, Promise<Embedded | null>>();
  constructor(private pdf: PDFDocument) {}

  private load(family: Family, variant: Variant, subset: Subset) {
    const key = `${family}/${variant}/${subset}`;
    let p = this.cache.get(key);
    if (!p) {
      p = (async () => {
        const url = fileUrl(family, subset, variant) ?? fileUrl(family, subset, '400-normal');
        if (!url) return null;
        const woff = new Uint8Array(await (await fetch(url)).arrayBuffer());
        // PDFs need plain TrueType, so unpack the WOFF. Embedded whole (subset:false):
        // fontkit's subsetter crashes on several of these files.
        // No ligatures or kerning, to match the browser layout (see docxToPdf) and keep text extractable.
        const font = await this.pdf.embedFont(woffToSfnt(woff), { subset: false, features: { liga: false, clig: false, dlig: false, kern: false, calt: false } });
        const raw = (font as unknown as { embedder: { font: { ascent: number; descent: number } } }).embedder.font;
        const ascentRatio = raw.ascent / (raw.ascent - raw.descent);
        return { font, chars: new Set(font.getCharacterSet()), ascentRatio };
      })();
      this.cache.set(key, p);
    }
    return p;
  }

  /** The base (latin) font of a style, used for metrics. */
  base(family: Family, variant: Variant) {
    return this.load(family, variant, 'latin') as Promise<Embedded>;
  }

  /** Split text into runs that each use one embedded font file. Unknown characters become '?'. */
  async runs(text: string, family: Family, variant: Variant): Promise<{ text: string; font: PDFFont }[]> {
    const base = await this.base(family, variant);
    const out: { text: string; font: PDFFont }[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      let e: Embedded | null = base.chars.has(cp) ? base : null;
      if (!e) {
        const sub = subsetFor(cp);
        const cand = sub ? await this.load(family, variant, sub) : null;
        e = cand && cand.chars.has(cp) ? cand : null;
      }
      const font = e ? e.font : base.font;
      const t = e ? ch : base.chars.has(63) ? '?' : '';
      const last = out[out.length - 1];
      if (last && last.font === font) last.text += t;
      else if (t) out.push({ text: t, font });
    }
    return out;
  }
}
