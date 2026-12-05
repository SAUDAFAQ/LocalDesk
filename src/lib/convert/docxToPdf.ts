/*
 * Word (.docx) → PDF, entirely in the browser.
 *
 * 1. docx-preview turns the .docx into HTML pages (one <section> per page or section).
 * 2. Every font is swapped for a metric-compatible font we can also embed in the PDF,
 *    and list numbers/bullets (CSS ::before counters) are turned into real text.
 * 3. We measure where the browser put every word, image, background and border,
 *    split pages that overflow at line boundaries, and draw it all with pdf-lib.
 * The result has real, selectable and searchable text.
 */
import { renderAsync } from 'docx-preview';
import { PDFDocument, rgb, beginText, endText, setTextMatrix, setFontAndSize, showText, setFillingRgbColor, type PDFFont, type PDFImage, type PDFPage, type PDFName } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { cssFamily, pickFamily, PdfFonts, registerBrowserFonts, variantOf, type Family, type Variant } from './fonts';

const K = 0.75; // CSS px → PDF points

type RGBA = { r: number; g: number; b: number; a: number };
function parseColor(c: string): RGBA | null {
  const m = c.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
  if (!m) return null;
  let a = m[4] === undefined ? 1 : parseFloat(m[4]);
  if (m[4]?.endsWith('%')) a /= 100;
  return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a };
}

interface Box { top: number; bottom: number; zone: 'body' | 'header' | 'footer' }
interface Word extends Box { kind: 'text'; keep: boolean; x: number; h: number; width: number; text: string; family: Family; variant: Variant; size: number; color: RGBA; underline: boolean; strike: boolean }
interface Fill extends Box { kind: 'fill'; x: number; w: number; color: RGBA }
interface Line extends Box { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; color: RGBA }
interface Img extends Box { kind: 'img'; x: number; w: number; el: HTMLImageElement }
type Item = Word | Fill | Line | Img;

export interface ConvertResult { bytes: Uint8Array; pages: number; warnings: string[] }

export async function docxToPdf(file: File, progress: (msg: string) => void = () => {}): Promise<ConvertResult> {
  if (/\.doc$/i.test(file.name)) throw new Error('Old .doc files are not supported. Open it in Word or LibreOffice and save it as .docx first.');
  const warnings: string[] = [];
  await registerBrowserFonts();

  // Off-screen, but laid out for real (display:none would give no measurements).
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-30000px;top:0;width:max-content;background:#fff;color:#000;contain:layout style;';
  host.className = 'hk-render-host';
  const styles = document.createElement('div');
  const body = document.createElement('div');
  // The PDF draws plain glyph advances (no kerning or ligatures), so lay out the same way:
  // otherwise "ti"/"fi" ligatures and kerning make the measured widths drift from the PDF's.
  const flat = document.createElement('style');
  flat.textContent = '.hk-render-host *{font-kerning:none!important;font-variant-ligatures:none!important;font-feature-settings:"liga" 0,"clig" 0,"kern" 0!important;hyphens:manual!important;-webkit-hyphens:manual!important}';
  host.append(flat, styles, body);
  document.body.appendChild(host);

  try {
    progress('Reading the document…');
    try {
      await renderAsync(file, body, styles, {
        inWrapper: false,
        className: 'docx',
        breakPages: true,
        ignoreLastRenderedPageBreak: true,
        experimental: true, // tab stops
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        renderChanges: false,
        renderComments: false,
        useBase64URL: false,
      });
    } catch (e) {
      console.error(e);
      throw new Error("This file couldn't be read as a Word document. It may be damaged, password-protected or not a .docx.");
    }

    progress('Laying out pages…');
    swapFonts(body);
    materializeMarkers(body);
    await Promise.all([...body.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
    await document.fonts.ready;

    const sections = [...body.querySelectorAll<HTMLElement>('section.docx')];
    if (!sections.length) throw new Error('The document appears to be empty.');

    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const fonts = new PdfFonts(pdf);
    const imgCache = new Map<HTMLImageElement, Promise<PDFImage | null>>();
    let replaced = false;

    for (let s = 0; s < sections.length; s++) {
      progress(`Writing section ${s + 1} of ${sections.length}…`);
      const sec = sections[s];
      const items = collect(sec);
      const secRect = sec.getBoundingClientRect();
      const cs = getComputedStyle(sec);
      const padT = parseFloat(cs.paddingTop), padB = parseFloat(cs.paddingBottom);
      const W = secRect.width;
      const H = nominalHeight(sec) || W * 1.4142;
      const pages = paginate(items, secRect.height, H, padT, padB);

      for (const [pi, range] of pages.entries()) {
        const page = pdf.addPage([W * K, H * K]);
        const shift = pi === 0 ? 0 : range.start - padT;
        const place = (it: Item): number | null => {
          if (it.zone === 'header') return 0;
          if (it.zone === 'footer') return secRect.height - H; // pin to the bottom of every page
          return it.top >= range.start && it.top < range.end ? shift : null;
        };
        const draw = async (kinds: Item['kind'][]) => {
          for (const it of items) {
            if (!kinds.includes(it.kind)) continue;
            const dy = place(it);
            if (dy === null) continue;
            await drawItem(page, it, dy, H, imgCache);
          }
        };
        await draw(['fill']);
        await draw(['img']);
        await draw(['line']);
        const words: { w: Word; dy: number }[] = [];
        for (const it of items) {
          if (it.kind !== 'text') continue;
          const dy = place(it);
          if (dy !== null) words.push({ w: it, dy });
        }
        if (await drawWords(page, words, H, fonts)) replaced = true;
      }
    }

    if (replaced) warnings.push('Some characters are in scripts this converter has no font for yet and were replaced with "?".');
    progress('Saving…');
    const bytes = await pdf.save();
    return { bytes, pages: pdf.getPageCount(), warnings };
  } finally {
    host.remove();
  }
}

/* ---------- step 2: fonts and list markers ---------- */

function swapFonts(root: HTMLElement) {
  const els = [root, ...root.querySelectorAll<HTMLElement>('*')];
  const families = els.map((el) => getComputedStyle(el).fontFamily); // read everything first…
  els.forEach((el, i) => el.style.setProperty('font-family', `"${cssFamily(pickFamily(families[i]))}"`, 'important')); // …then write
}

// Word's Symbol/Wingdings bullets use private-use code points.
const PUA: Record<number, string> = { 0xf0b7: '•', 0xf0a7: '▪', 0xf0a8: '□', 0xf076: '❖', 0xf0d8: '➢', 0xf0fc: '✓', 0xf06e: '■', 0xf06f: '□', 0xf0e0: '➢' };
const fixPua = (s: string) => s.replace(/[-]/g, (c) => PUA[c.charCodeAt(0)] ?? '•');

function formatCounter(n: number, style: string): string {
  const alpha = (n: number) => { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
  const roman = (n: number) => { const t: [number, string][] = [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']]; let s = ''; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s; };
  switch (style) {
    case 'lower-alpha': case 'lower-latin': return alpha(n);
    case 'upper-alpha': case 'upper-latin': return alpha(n).toUpperCase();
    case 'lower-roman': return roman(n);
    case 'upper-roman': return roman(n).toUpperCase();
    case 'decimal-leading-zero': return String(n).padStart(2, '0');
    case 'disc': return '•';
    case 'circle': return '◦';
    case 'square': return '▪';
    case 'none': return '';
    default: return String(n);
  }
}

function parseCounterList(v: string, dflt: number): [string, number][] {
  if (!v || v === 'none') return [];
  const out: [string, number][] = [];
  const parts = v.trim().split(/\s+/);
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i];
    const num = parts[i + 1] !== undefined && /^-?\d+$/.test(parts[i + 1]) ? parseInt(parts[++i]) : dflt;
    out.push([name, num]);
  }
  return out;
}

/** Replace CSS ::before list markers (bullets, "1.", "a)") with real spans the PDF writer can see. */
function materializeMarkers(root: HTMLElement) {
  const counters = new Map<string, number>();
  const style = document.createElement('style');
  style.textContent = '.hk-nomarker::before{content:none!important}';
  root.prepend(style);
  const pending: [HTMLElement, string, CSSStyleDeclaration][] = [];

  for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
    const cs = getComputedStyle(el);
    for (const [n, v] of parseCounterList(cs.counterReset, 0)) counters.set(n, v);
    for (const [n, v] of parseCounterList((cs as unknown as { counterSet: string }).counterSet, 0)) counters.set(n, v);
    const before = getComputedStyle(el, '::before');
    const content = before.content;
    if (!content || content === 'none' || content === 'normal') continue;
    for (const [n, v] of parseCounterList(before.counterIncrement, 1)) counters.set(n, (counters.get(n) ?? 0) + v);
    let text = '';
    const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|counters?\(\s*([\w-]+)\s*(?:,\s*(?:"[^"]*"\s*,\s*)?([\w-]+))?\s*\)/g;
    for (let m; (m = re.exec(content)); ) {
      if (m[1] !== undefined || m[2] !== undefined) text += (m[1] ?? m[2]).replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1');
      else text += formatCounter(counters.get(m[3]) ?? 0, m[4] ?? 'decimal');
    }
    if (!text.trim()) continue;
    pending.push([el, fixPua(text), before]);
  }

  // Write after reading, so the counter walk above saw the untouched document.
  for (const [el, text, before] of pending) {
    const span = document.createElement('span');
    const css: string[] = [];
    for (let i = 0; i < before.length; i++) {
      const p = before[i];
      if (p === 'content' || p.startsWith('counter')) continue;
      css.push(`${p}:${before.getPropertyValue(p)}`);
    }
    span.style.cssText = css.join(';');
    span.style.setProperty('font-family', before.fontFamily.includes('HK ') ? before.fontFamily : `"${cssFamily(pickFamily(before.fontFamily))}"`, 'important');
    span.style.whiteSpace = 'pre';
    // Word puts a tab after the number/bullet, which jumps to the hanging indent.
    // Recreate that by making the marker exactly as wide as the hanging indent.
    const hang = -parseFloat(getComputedStyle(el).textIndent);
    if (/\t/.test(text) && hang > 0) {
      span.style.display = 'inline-block';
      span.style.minWidth = `${hang}px`;
      span.style.textIndent = '0';
      span.textContent = text.replace(/\t/g, '');
    } else {
      span.textContent = text.replace(/\t/g, ' ');
    }
    el.classList.add('hk-nomarker');
    el.prepend(span);
  }

  // Word's list styles use "contextual spacing": no gap between items of the same list.
  for (const p of root.querySelectorAll<HTMLElement>('p[class*="docx-num-"]')) {
    const next = p.nextElementSibling as HTMLElement | null;
    if (next?.tagName === 'P' && /docx-num-/.test(next.className)) {
      p.style.marginBottom = '0';
      next.style.marginTop = '0';
    }
  }
}

/* ---------- step 3: measure ---------- */

function nominalHeight(sec: HTMLElement): number {
  const v = sec.style.minHeight;
  if (!v) return 0;
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;visibility:hidden;height:${v}`;
  sec.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}

function zoneOf(el: Element, sec: HTMLElement): Box['zone'] {
  for (let p: Element | null = el; p && p !== sec; p = p.parentElement) {
    if (p.tagName === 'HEADER') return 'header';
    if (p.tagName === 'FOOTER') return 'footer';
  }
  return 'body';
}

function collect(sec: HTMLElement): Item[] {
  const items: Item[] = [];
  const o = sec.getBoundingClientRect();

  // Backgrounds and borders
  for (const el of [sec, ...sec.querySelectorAll<HTMLElement>('*')]) {
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const zone = zoneOf(el, sec);
    const x = r.left - o.left, y = r.top - o.top;
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a > 0.05 && !(el === sec && bg.r > 0.99 && bg.g > 0.99 && bg.b > 0.99)) {
      items.push({ kind: 'fill', x, top: y, bottom: y + r.height, w: r.width, color: bg, zone });
    }
    const sides: [string, number, number, number, number][] = [
      ['Top', x, y, x + r.width, y],
      ['Bottom', x, y + r.height, x + r.width, y + r.height],
      ['Left', x, y, x, y + r.height],
      ['Right', x + r.width, y, x + r.width, y + r.height],
    ];
    for (const [side, x1, y1, x2, y2] of sides) {
      const w = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
      const st = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
      const col = parseColor(cs.getPropertyValue(`border-${side.toLowerCase()}-color`));
      if (!(w > 0.2) || st === 'none' || st === 'hidden' || !col || col.a < 0.05) continue;
      const inset = side === 'Top' || side === 'Left' ? w / 2 : -w / 2;
      const horizontal = side === 'Top' || side === 'Bottom';
      items.push({
        kind: 'line', width: w, color: col, zone,
        x1: horizontal ? x1 : x1 + inset, y1: horizontal ? y1 + inset : y1,
        x2: horizontal ? x2 : x2 + inset, y2: horizontal ? y2 + inset : y2,
        top: Math.min(y1, y2), bottom: Math.max(y1, y2),
      });
    }
  }

  // Images
  for (const img of sec.querySelectorAll('img')) {
    const r = img.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || !img.naturalWidth) continue;
    const y = r.top - o.top;
    items.push({ kind: 'img', el: img, x: r.left - o.left, w: r.width, top: y, bottom: y + r.height, zone: zoneOf(img, sec) });
  }

  // Words
  const range = document.createRange();
  const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const el = node.parentElement;
    if (!el || !node.data.trim() || el.tagName === 'STYLE') continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden') continue;
    const base = {
      kind: 'text' as const,
      family: pickFamily(cs.fontFamily),
      variant: variantOf(cs.fontWeight, cs.fontStyle),
      size: parseFloat(cs.fontSize),
      color: parseColor(cs.color) ?? { r: 0, g: 0, b: 0, a: 1 },
      underline: cs.textDecorationLine.includes('underline'),
      strike: cs.textDecorationLine.includes('line-through'),
      zone: zoneOf(el, sec),
      // Headings and titles stay on the same page as the paragraph after them.
      keep: /heading|title/i.test(el.closest('p,h1,h2,h3,h4,h5,h6')?.className ?? '') || /^H[1-6]$/.test(el.closest('h1,h2,h3,h4,h5,h6')?.tagName ?? ''),
    };
    const push = (text: string, r: DOMRect) =>
      items.push({ ...base, text, x: r.left - o.left, top: r.top - o.top, bottom: r.bottom - o.top, h: r.height, width: r.width });

    for (const m of node.data.matchAll(/\S+/g)) {
      range.setStart(node, m.index!);
      range.setEnd(node, m.index! + m[0].length);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (rects.length === 1) push(m[0], rects[0]);
      else if (rects.length > 1) {
        // The word wraps (or mixes directions): place it character by character.
        let cur = '', curRect: DOMRect | null = null;
        for (let i = 0; i < m[0].length; ) {
          const cp = m[0].codePointAt(i)!;
          const len = cp > 0xffff ? 2 : 1;
          range.setStart(node, m.index! + i);
          range.setEnd(node, m.index! + i + len);
          const r = range.getClientRects()[0];
          if (r && curRect && Math.abs(r.top - curRect.top) < 1) cur += m[0].slice(i, i + len);
          else {
            if (cur && curRect) push(cur, curRect);
            cur = m[0].slice(i, i + len);
            curRect = r ?? curRect;
          }
          i += len;
        }
        if (cur && curRect) push(cur, curRect);
      }
    }
  }
  return items;
}

/** Split a section that is taller than one page at line boundaries. */
function paginate(items: Item[], secH: number, H: number, padT: number, padB: number) {
  if (secH <= H + 2) return [{ start: 0, end: Infinity }];
  const blocks = items.filter((i) => i.zone === 'body' && (i.kind === 'text' || i.kind === 'img'));
  const contentEnd = Math.max(...blocks.map((b) => b.bottom), 0);
  const pages: { start: number; end: number }[] = [];
  let start = 0;
  let limit = H - padB;
  for (let guard = 0; guard < 500; guard++) {
    if (contentEnd <= limit) {
      pages.push({ start, end: Infinity });
      break;
    }
    const straddle = blocks.filter((b) => b.top < limit && b.bottom > limit && b.top > start + 1);
    let cut = straddle.length ? Math.min(...straddle.map((b) => b.top)) : limit;
    if (cut <= start + 1) cut = limit;
    // Don't end a page on a heading: move it (and any heading right above it) to the next page.
    for (let k = 0; k < 3; k++) {
      const above = blocks.filter((b) => b.bottom <= cut + 0.5 && b.top > start + 1);
      if (!above.length) break;
      const lastTop = Math.max(...above.map((b) => b.top));
      const lastLine = above.filter((b) => Math.abs(b.top - lastTop) < 2);
      if (!lastLine.every((b) => b.kind === 'text' && b.keep)) break;
      cut = Math.min(...lastLine.map((b) => b.top));
    }
    pages.push({ start, end: cut });
    start = cut;
    limit = start + (H - padT - padB);
  }
  return pages;
}

/* ---------- draw ---------- */

async function drawItem(page: PDFPage, it: Item, dy: number, H: number, imgCache: Map<HTMLImageElement, Promise<PDFImage | null>>) {
  const Y = (y: number) => (H - (y - dy)) * K;
  const col = (c: RGBA) => rgb(c.r, c.g, c.b);
  switch (it.kind) {
    case 'fill':
      page.drawRectangle({ x: it.x * K, y: Y(it.bottom), width: it.w * K, height: (it.bottom - it.top) * K, color: col(it.color), opacity: it.color.a });
      return false;
    case 'line':
      page.drawLine({ start: { x: it.x1 * K, y: Y(it.y1) }, end: { x: it.x2 * K, y: Y(it.y2) }, thickness: it.width * K, color: col(it.color), opacity: it.color.a });
      return false;
    case 'img': {
      let p = imgCache.get(it.el);
      if (!p) imgCache.set(it.el, (p = embedImage(page.doc, it.el)));
      const img = await p;
      if (img) page.drawImage(img, { x: it.x * K, y: Y(it.bottom), width: it.w * K, height: (it.bottom - it.top) * K });
      return false;
    }
    case 'text':
      return false;
  }
}

/**
 * Draw words one text line at a time, inside a single text object per line, with a real space
 * glyph after each word. Each word is still placed at the exact position the browser measured,
 * but copy/paste and search see normal sentences instead of one word per line.
 */
async function drawWords(page: PDFPage, words: { w: Word; dy: number }[], H: number, fonts: PdfFonts): Promise<boolean> {
  const fontKeys = new Map<PDFFont, PDFName>();
  const key = (f: PDFFont) => {
    let k = fontKeys.get(f);
    if (!k) {
      k = (page as unknown as { node: { newFontDictionary: (n: string, r: unknown) => PDFName } }).node.newFontDictionary(f.name, f.ref);
      fontKeys.set(f, k);
    }
    return k;
  };
  // Resolve baselines first, then group into lines.
  const placed: { w: Word; base: number }[] = [];
  for (const { w, dy } of words) {
    const b = await fonts.base(w.family, w.variant);
    placed.push({ w, base: w.top + b.ascentRatio * w.h - dy });
  }
  placed.sort((a, b) => a.base - b.base || a.w.x - b.w.x);
  const lines: { w: Word; base: number }[][] = [];
  for (const p of placed) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].base - p.base) < Math.max(1, p.w.size * 0.25)) line.push(p);
    else lines.push([p]);
  }

  let replaced = false;
  for (const line of lines) {
    line.sort((a, b) => a.w.x - b.w.x);
    const ops = [beginText()];
    for (let i = 0; i < line.length; i++) {
      const { w, base } = line[i];
      const runs = await fonts.runs(w.text, w.family, w.variant);
      if (runs.some((r) => r.text.includes('?')) && !w.text.includes('?')) replaced = true;
      const size = w.size * K;
      ops.push(setFillingRgbColor(w.color.r, w.color.g, w.color.b));
      ops.push(setTextMatrix(1, 0, 0, 1, w.x * K, (H - base) * K));
      for (const r of runs) {
        ops.push(setFontAndSize(key(r.font), size));
        ops.push(showText(r.font.encodeText(r.text)));
      }
      // A space after the word (unless the next word touches it), so extracted text has word gaps.
      const next = line[i + 1];
      const last = runs[runs.length - 1];
      if (next && last && next.w.x - (w.x + w.width) > w.size * 0.1 && last.font.getCharacterSet().includes(32)) {
        ops.push(showText(last.font.encodeText(' ')));
      }
      const t = Math.max(0.5, w.size * 0.06) * K;
      if (w.underline || w.strike) {
        const yOff = w.underline ? w.size * 0.12 : -w.size * 0.3;
        page.drawLine({ start: { x: w.x * K, y: (H - base - yOff) * K }, end: { x: (w.x + w.width) * K, y: (H - base - yOff) * K }, thickness: t, color: rgb(w.color.r, w.color.g, w.color.b) });
      }
    }
    ops.push(endText());
    page.pushOperators(...ops);
  }
  return replaced;
}

async function embedImage(pdf: PDFDocument, el: HTMLImageElement): Promise<PDFImage | null> {
  try {
    const blob = await (await fetch(el.currentSrc || el.src)).blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (blob.type === 'image/jpeg' || (bytes[0] === 0xff && bytes[1] === 0xd8)) return await pdf.embedJpg(bytes);
    if (blob.type === 'image/png' || (bytes[0] === 0x89 && bytes[1] === 0x50)) return await pdf.embedPng(bytes);
    const c = document.createElement('canvas');
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    c.getContext('2d')!.drawImage(el, 0, 0);
    const png = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return png ? await pdf.embedPng(new Uint8Array(await png.arrayBuffer())) : null;
  } catch {
    return null;
  }
}
