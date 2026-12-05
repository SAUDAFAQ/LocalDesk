/*
 * PDF → Word (.docx), entirely in the browser.
 *
 * A PDF only knows "draw these letters at this position", so the structure is rebuilt:
 * text pieces → lines → paragraphs, with headings guessed from font size, bold/italic from
 * the font, bullets kept, and images placed between paragraphs where they appear.
 * Best for letters, reports and contracts. Multi-column layouts and complex tables come out
 * as plain paragraphs, and scanned pages (no text) come out as page pictures.
 */
import * as pdfjs from 'pdfjs-dist';
import { AlignmentType, Document, HeadingLevel, ImageRun, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import '../pdfjs'; // worker setup

interface Piece { str: string; x: number; y: number; w: number; size: number; bold: boolean; italic: boolean; font: string }
interface Line { y: number; x: number; right: number; size: number; pieces: Piece[] }
interface Pic { y: number; w: number; h: number; png: Uint8Array }
type Block = { kind: 'para'; lines: Line[] } | { kind: 'pic'; pic: Pic };

export interface PdfToDocxResult { blob: Blob; pages: number; warnings: string[] }

const BULLET = /^([•◦▪▫■□●○‣⁃∙·–—-]|\d{1,3}[.)]|[a-zA-Z][.)]|[ivxIVX]{1,4}[.)])$/;

/** Turn an embedded font name like "ABCDEF+TimesNewRomanPS-BoldMT" into "Times New Roman". */
function cleanFontName(raw: string): string {
  let n = raw.replace(/^[A-Z]{6}\+/, '').replace(/[-,](Bold|Italic|Oblique|Regular|Roman|Medium|Light|Semibold|Black|BoldItalic|BoldOblique)+.*$/i, '');
  n = n.replace(/(PSMT|MT|PS)$/, '');
  const known: [RegExp, string][] = [
    [/^arial/i, 'Arial'], [/^helvetica/i, 'Arial'], [/^times/i, 'Times New Roman'], [/^calibri/i, 'Calibri'],
    [/^cambria/i, 'Cambria'], [/^courier/i, 'Courier New'], [/^georgia/i, 'Georgia'], [/^verdana/i, 'Verdana'],
    [/^garamond/i, 'Garamond'], [/^segoe/i, 'Segoe UI'], [/^aptos/i, 'Aptos'], [/^carlito/i, 'Calibri'],
    [/^arimo/i, 'Arial'], [/^caladea/i, 'Cambria'], [/^liberation ?sans/i, 'Arial'], [/^liberation ?serif/i, 'Times New Roman'], [/^liberation ?mono/i, 'Courier New'], [/^tinos/i, 'Times New Roman'], [/^cousine/i, 'Courier New'],
  ];
  for (const [re, name] of known) if (re.test(n)) return name;
  return n.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Calibri';
}

async function fontInfo(page: pdfjs.PDFPageProxy, fontName: string) {
  try {
    const f = page.commonObjs.get(fontName) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | undefined;
    const name = f?.name ?? '';
    return {
      bold: !!(f?.bold || f?.black) || /bold|black|heavy|semibold/i.test(name),
      italic: !!f?.italic || /italic|oblique/i.test(name),
      font: cleanFontName(name),
    };
  } catch {
    return { bold: false, italic: false, font: 'Calibri' };
  }
}

/* ---------- images ---------- */

type ImgObj = { bitmap?: ImageBitmap; data?: Uint8ClampedArray | Uint8Array; width: number; height: number; kind?: number };

function objGet(page: pdfjs.PDFPageProxy, id: string): Promise<ImgObj | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 3000);
    try {
      page.objs.get(id, (o: ImgObj) => { clearTimeout(t); resolve(o); });
    } catch {
      clearTimeout(t);
      resolve(null);
    }
  });
}

async function toPng(o: ImgObj): Promise<Uint8Array | null> {
  const c = document.createElement('canvas');
  c.width = o.width;
  c.height = o.height;
  const ctx = c.getContext('2d')!;
  if (o.bitmap) ctx.drawImage(o.bitmap, 0, 0);
  else if (o.data) {
    const px = o.width * o.height;
    const rgba = new Uint8ClampedArray(px * 4);
    if (o.kind === 3 || o.data.length === px * 4) rgba.set(o.data);
    else if (o.kind === 2 || o.data.length === px * 3) for (let i = 0, j = 0; i < px; i++) { rgba[j++] = o.data[i * 3]; rgba[j++] = o.data[i * 3 + 1]; rgba[j++] = o.data[i * 3 + 2]; rgba[j++] = 255; }
    else return null; // 1-bit masks: skip
    ctx.putImageData(new ImageData(rgba, o.width, o.height), 0, 0);
  } else return null;
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

const mul = (m: number[], n: number[]) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

async function pageImages(page: pdfjs.PDFPageProxy, ops: { fnArray: number[]; argsArray: unknown[][] }, pageW: number, pageH: number): Promise<Pic[]> {
  const out: Pic[] = [];
  const stack: number[][] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === pdfjs.OPS.save) stack.push(ctm);
    else if (fn === pdfjs.OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === pdfjs.OPS.transform) ctm = mul(ctm, args as number[]);
    else if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject) {
      const w = Math.hypot(ctm[0], ctm[1]);
      const h = Math.hypot(ctm[2], ctm[3]);
      if (w < 24 || h < 24) continue; // icons, rules, specks
      const obj = fn === pdfjs.OPS.paintImageXObject ? await objGet(page, args[0] as string) : (args[0] as ImgObj);
      if (!obj) continue;
      const png = await toPng(obj);
      if (!png) continue;
      const top = Math.max(ctm[5], ctm[5] + ctm[3]);
      out.push({ y: top, w: Math.min(w, pageW), h: Math.min(h, pageH) * (Math.min(w, pageW) / w), png });
      if (out.length > 60) break;
    }
  }
  return out;
}

/* ---------- text → lines → paragraphs ---------- */

function buildLines(pieces: Piece[]): Line[] {
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const p of pieces) {
    const line = lines.find((l) => Math.abs(l.y - p.y) < Math.max(2, Math.min(l.size, p.size) * 0.5));
    if (line) line.pieces.push(p);
    else lines.push({ y: p.y, x: 0, right: 0, size: 0, pieces: [p] });
  }
  for (const l of lines) {
    l.pieces.sort((a, b) => a.x - b.x);
    l.x = l.pieces[0].x;
    l.right = Math.max(...l.pieces.map((p) => p.x + p.w));
    const chars = l.pieces.reduce((n, p) => n + p.str.length, 0) || 1;
    l.size = l.pieces.reduce((s, p) => s + p.size * p.str.length, 0) / chars;
  }
  return lines.sort((a, b) => b.y - a.y);
}

const lineText = (l: Line) => l.pieces.map((p) => p.str).join('');

function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function toParagraphs(lines: Line[], body: number, rightEdge: number): Line[][] {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y;
    if (Math.abs(lines[i].size - body) < 0.6 && g > 0 && g < body * 2.5) gaps.push(g);
  }
  const lead = median(gaps) || body * 1.2;
  const paras: Line[][] = [];
  let cur: Line[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const prev = cur[cur.length - 1];
    let brk = !prev;
    if (prev) {
      const gap = prev.y - l.y;
      const firstWord = lineText(l).trim().split(/\s+/)[0] ?? '';
      if (gap > lead * 1.45) brk = true; // blank space between paragraphs
      else if (Math.abs(l.size - prev.size) > 0.9) brk = true; // size change (heading ↔ body)
      else if (BULLET.test(firstWord)) brk = true; // new list item
      else if (prev.right < rightEdge - body * 4 && /[.!?:;”"]\s*$/.test(lineText(prev))) brk = true; // short line that ends a sentence
      else if (l.x > prev.x + body * 1.5 && cur.length > 1) brk = true; // first-line indent of a new paragraph
    }
    if (brk && cur.length) {
      paras.push(cur);
      cur = [];
    }
    cur.push(l);
  }
  if (cur.length) paras.push(cur);
  return paras;
}

/* ---------- main ---------- */

export async function pdfToDocx(file: File, progress: (msg: string) => void = () => {}, keepPageBreaks = true): Promise<PdfToDocxResult> {
  const warnings: string[] = [];
  progress('Opening the PDF…');
  let doc: pdfjs.PDFDocumentProxy;
  // fontExtraProperties exposes real font names ("Calibri-Bold"), our source for bold/italic and the font.
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), fontExtraProperties: true });
  try {
    doc = await task.promise;
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new Error(name === 'PasswordException' ? 'This PDF is password-protected. Unlock it first.' : "This file couldn't be opened as a PDF.");
  }

  const children: Paragraph[] = [];
  let firstW = 612, firstH = 792, minX = Infinity, maxRight = 0, scanned = 0;

  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progress(`Reading page ${n} of ${doc.numPages}…`);
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      if (n === 1) { firstW = vp.width; firstH = vp.height; }
      const ops = await page.getOperatorList(); // also loads fonts, so names/bold/italic are known
      const tc = await page.getTextContent();

      const pieces: Piece[] = [];
      const infoCache = new Map<string, Awaited<ReturnType<typeof fontInfo>>>();
      for (const it of tc.items as { str: string; transform: number[]; width: number; fontName: string }[]) {
        if (!it.str) continue;
        const [a, b, c, d, e, f] = it.transform;
        if (Math.abs(b) > Math.abs(a) * 0.2) continue; // rotated text (stamps, margins)
        let info = infoCache.get(it.fontName);
        if (!info) infoCache.set(it.fontName, (info = await fontInfo(page, it.fontName)));
        const size = Math.round(Math.hypot(c, d) * 2) / 2 || Math.abs(a);
        pieces.push({ str: it.str, x: e - vp.viewBox[0], y: f - vp.viewBox[1], w: it.width, size, ...info });
      }

      // Rebuild spaces that PDFs leave out between pieces on the same line.
      const lines = buildLines(pieces.filter((p) => p.str.length));
      for (const l of lines) {
        const merged: Piece[] = [];
        for (const p of l.pieces) {
          const last = merged[merged.length - 1];
          if (last) {
            const gap = p.x - (last.x + last.w);
            if (gap > p.size * 0.18 && !/\s$/.test(last.str) && !/^\s/.test(p.str)) last.str += ' ';
            if (last.bold === p.bold && last.italic === p.italic && Math.abs(last.size - p.size) < 0.6 && last.font === p.font) {
              last.str += p.str;
              last.w = p.x + p.w - last.x;
              continue;
            }
          }
          merged.push({ ...p });
        }
        l.pieces = merged;
      }

      const pics = await pageImages(page, ops as unknown as { fnArray: number[]; argsArray: unknown[][] }, vp.width, vp.height);
      const textChars = lines.reduce((s, l) => s + lineText(l).trim().length, 0);
      if (textChars < 5) scanned++;

      if (n > 1 && keepPageBreaks && children.length) children.push(new Paragraph({ children: [new PageBreak()] }));

      const body = median(lines.flatMap((l) => l.pieces.flatMap((p) => Array(Math.min(p.str.length, 50)).fill(p.size)))) || 11;
      const right = Math.max(...lines.map((l) => l.right), 0);
      for (const l of lines) { minX = Math.min(minX, l.x); maxRight = Math.max(maxRight, l.right); }
      const paras = toParagraphs(lines, body, right);

      // Interleave images and paragraphs by vertical position.
      const blocks: (Block & { y: number })[] = [
        ...paras.map((p) => ({ kind: 'para' as const, lines: p, y: p[0].y })),
        ...pics.map((pic) => ({ kind: 'pic' as const, pic, y: pic.y })),
      ].sort((a, b) => b.y - a.y);

      const contentW = (maxRight > minX ? maxRight - minX : vp.width * 0.8) || vp.width * 0.8;
      for (const blk of blocks) {
        if (blk.kind === 'pic') {
          const scale = Math.min(1, contentW / blk.pic.w);
          children.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new ImageRun({ type: 'png', data: blk.pic.png, transformation: { width: Math.round(blk.pic.w * scale * 4 / 3), height: Math.round(blk.pic.h * scale * 4 / 3) } })],
          }));
          continue;
        }
        children.push(paragraphFrom(blk.lines, body, vp.width));
      }
    }
  } finally {
    await task.destroy();
  }

  if (scanned === doc.numPages) warnings.push('This PDF has no text layer (it looks like a scan), so the Word file contains the page images only. OCR is needed to get editable text.');
  else if (scanned > 0) warnings.push(`${scanned} page${scanned > 1 ? 's have' : ' has'} no text layer (scanned), so only images were kept for ${scanned > 1 ? 'them' : 'it'}.`);

  progress('Writing the Word file…');
  const tw = (pt: number) => Math.round(pt * 20);
  const left = isFinite(minX) ? Math.max(36, Math.min(minX, 108)) : 72;
  const rightM = maxRight ? Math.max(36, Math.min(firstW - maxRight, 108)) : 72;
  const docx = new Document({
    creator: 'Localdesk',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{
      properties: { page: { size: { width: tw(firstW), height: tw(firstH) }, margin: { top: tw(54), bottom: tw(54), left: tw(left), right: tw(rightM) } } },
      children: children.length ? children : [new Paragraph('')],
    }],
  });
  const blob = await Packer.toBlob(docx);
  return { blob, pages: doc.numPages, warnings };
}

function paragraphFrom(lines: Line[], body: number, pageW: number): Paragraph {
  const size = lines[0].size;
  const allBold = lines.every((l) => l.pieces.every((p) => p.bold || !p.str.trim()));
  const ratio = size / body;
  const heading = ratio >= 1.6 ? HeadingLevel.HEADING_1 : ratio >= 1.3 ? HeadingLevel.HEADING_2 : ratio >= 1.1 && allBold && lines.length <= 2 ? HeadingLevel.HEADING_3 : undefined;

  // Join lines: keep words, repair hyphenation at line ends.
  const runs: TextRun[] = [];
  lines.forEach((l, li) => {
    l.pieces.forEach((p, pi) => {
      let text = p.str;
      const lastOfLine = pi === l.pieces.length - 1;
      if (lastOfLine && li < lines.length - 1) {
        const next = lineText(lines[li + 1]).trimStart();
        if (/[a-zäöüß]-$/i.test(text) && /^[a-zäöüß]/.test(next)) text = text.slice(0, -1);
        else if (!/\s$/.test(text)) text += ' ';
      }
      runs.push(new TextRun({ text, bold: p.bold, italics: p.italic, size: Math.round(p.size * 2), font: p.font, ...(heading ? { color: '000000' } : {}) }));
    });
  });

  const first = lineText(lines[0]).trim().split(/\s+/)[0] ?? '';
  const isBullet = BULLET.test(first);
  const single = lines.length === 1;
  const mid = (lines[0].x + lines[0].right) / 2;
  const centered = single && Math.abs(mid - pageW / 2) < pageW * 0.04 && lines[0].x > pageW * 0.2;

  return new Paragraph({
    children: runs,
    heading,
    alignment: centered ? AlignmentType.CENTER : undefined,
    spacing: { after: heading ? 120 : 160, line: 264 },
    indent: isBullet ? { left: 360, hanging: 360 } : undefined,
  });
}
