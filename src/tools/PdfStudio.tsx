import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PDFDocument, degrees } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import { DropZone, Field, Notice, ToolHeader } from '../components/ui';
import { renderThumbnails } from '../lib/pdfjs';
import { baseName, downloadBlob, downloadZip, moveItem, uid } from '../lib/files';
import { useDragSort } from '../lib/useDragSort';
import { setHandoff, takeHandoff } from '../lib/handoff';

interface Source { name: string; bytes: Uint8Array }
interface Page {
  id: string;
  src: number;
  pageIndex: number;
  rotation: number; // extra rotation added by the user
  thumb: string;
}

/** "1-3, 5, 8-" → 0-based positions (out-of-range numbers are ignored). */
function parseRange(input: string, count: number): number[] | null {
  const out = new Set<number>();
  for (const part of input.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/) ?? part.match(/^(\d+)$/);
    if (!m) return null;
    const a = m[1] ? parseInt(m[1]) : 1;
    const b = m.length > 2 ? (m[2] ? parseInt(m[2]) : count) : a;
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) if (n >= 1 && n <= count) out.add(n - 1);
  }
  return [...out].sort((x, y) => x - y);
}

export default function PdfStudio() {
  const nav = useNavigate();
  const [sources, setSources] = useState<Source[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [outName, setOutName] = useState('combined');
  const [range, setRange] = useState('');
  const [rangeErr, setRangeErr] = useState('');
  const [imgFormat, setImgFormat] = useState<'png' | 'jpg'>('png');
  const [dpi, setDpi] = useState(150);
  const bind = useDragSort(pages, setPages);
  const sourcesRef = useRef<Source[]>([]);

  // Files dropped on the home page arrive here.
  useEffect(() => {
    const h = takeHandoff();
    if (h) addFiles(h.files);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function addFiles(files: File[]) {
    setError('');
    const pdfs = files.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length < files.length) setError('Some files were skipped because they are not PDFs.');
    for (const f of pdfs) {
      setBusy(`Reading ${f.name}…`);
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const srcIdx = sourcesRef.current.length;
        sourcesRef.current = [...sourcesRef.current, { name: f.name, bytes }];
        setSources(sourcesRef.current);
        if (srcIdx === 0) setOutName(baseName(f.name));
        await renderThumbnails(bytes, 260, (p) => {
          const id = uid();
          setPages((prev) => [...prev, { id, src: srcIdx, pageIndex: p.pageIndex, rotation: 0, thumb: p.thumb }]);
          setSelected((s) => new Set(s).add(id)); // new pages start selected
        });
      } catch (e) {
        setError(`Couldn't open ${f.name}. It may be damaged or password-protected.`);
        console.error(e);
      }
    }
    setBusy('');
  }

  const chosen = pages.filter((p) => selected.has(p.id)); // in display order

  async function build(list: Page[]) {
    const out = await PDFDocument.create();
    const loaded = new Map<number, PDFDocument>();
    for (const p of list) {
      let doc = loaded.get(p.src);
      if (!doc) {
        doc = await PDFDocument.load(sources[p.src].bytes, { ignoreEncryption: true });
        loaded.set(p.src, doc);
      }
      const [copied] = await out.copyPages(doc, [p.pageIndex]);
      const current = copied.getRotation().angle;
      copied.setRotation(degrees((((current + p.rotation) % 360) + 360) % 360));
      out.addPage(copied);
    }
    return out.save();
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      console.error(e);
      setError('Something went wrong while building the file.');
    }
    setBusy('');
  }

  const name = () => outName.trim() || 'document';
  const exportPdf = () => run('Building PDF…', async () => downloadBlob(await build(chosen), `${name()}.pdf`, 'application/pdf'));

  const splitZip = () =>
    run('Splitting…', async () => {
      const entries = [];
      for (let i = 0; i < chosen.length; i++) entries.push({ name: `${name()}-page-${String(i + 1).padStart(3, '0')}.pdf`, data: await build([chosen[i]]) });
      await downloadZip(entries, `${name()}-pages.zip`);
    });

  /** Open each source with pdf.js once and hand pages to a callback, in display order. */
  async function withPdfjs(fn: (page: pdfjs.PDFPageProxy, p: Page, i: number) => Promise<void>) {
    const tasks = new Map<number, pdfjs.PDFDocumentLoadingTask>();
    try {
      for (let i = 0; i < chosen.length; i++) {
        const p = chosen[i];
        let t = tasks.get(p.src);
        if (!t) tasks.set(p.src, (t = pdfjs.getDocument({ data: sources[p.src].bytes.slice() })));
        const doc = await t.promise;
        await fn(await doc.getPage(p.pageIndex + 1), p, i);
      }
    } finally {
      for (const t of tasks.values()) await t.destroy();
    }
  }

  const exportImages = () =>
    run('Rendering images…', async () => {
      const entries: { name: string; data: Blob }[] = [];
      await withPdfjs(async (page, p, i) => {
        setBusy(`Rendering page ${i + 1} of ${chosen.length}…`);
        const vp = page.getViewport({ scale: dpi / 72, rotation: (page.rotate + p.rotation + 360) % 360 });
        const c = document.createElement('canvas');
        c.width = Math.ceil(vp.width);
        c.height = Math.ceil(vp.height);
        const g = c.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvas: c, viewport: vp }).promise;
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), imgFormat === 'png' ? 'image/png' : 'image/jpeg', 0.9));
        entries.push({ name: `${name()}-page-${String(i + 1).padStart(3, '0')}.${imgFormat}`, data: blob });
      });
      if (entries.length === 1) downloadBlob(entries[0].data, entries[0].name);
      else await downloadZip(entries, `${name()}-images.zip`);
    });

  const extractText = () =>
    run('Extracting text…', async () => {
      const parts: string[] = [];
      await withPdfjs(async (page, _p, i) => {
        const tc = await page.getTextContent();
        let text = '';
        for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) text += (it.str ?? '') + (it.hasEOL ? '\n' : '');
        parts.push(`--- Page ${i + 1} ---\n${text.trim()}`);
      });
      const all = parts.join('\n\n');
      if (!all.replace(/--- Page \d+ ---/g, '').trim()) {
        setError('No text found: these pages look like scans. Use “Read text (OCR)” below instead.');
        return;
      }
      downloadBlob(new Blob([all], { type: 'text/plain' }), `${name()}.txt`);
    });

  const continueIn = (slug: string) =>
    run('Preparing…', async () => {
      const bytes = await build(chosen);
      setHandoff([new File([bytes as BlobPart], `${name()}.pdf`, { type: 'application/pdf' })], slug === 'convert' ? 'p2w' : undefined);
      nav(`/${slug}`);
    });

  const applyRange = () => {
    const r = parseRange(range, pages.length);
    if (!r) return setRangeErr('Use page numbers like 1-3, 5');
    setRangeErr('');
    setSelected(new Set(r.map((i) => pages[i].id)));
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const rotate = (id: string) => setPages((ps) => ps.map((p) => (p.id === id ? { ...p, rotation: p.rotation + 90 } : p)));
  const remove = (id: string) => {
    setPages((ps) => ps.filter((p) => p.id !== id));
    setSelected((s) => { const n = new Set(s); n.delete(id); return n; });
  };
  const move = (i: number, to: number) => { if (to >= 0 && to < pages.length) setPages(moveItem(pages, i, to)); };
  const reset = () => { sourcesRef.current = []; setSources([]); setPages([]); setSelected(new Set()); setError(''); setRange(''); };

  const addInput = useRef<HTMLInputElement>(null);
  const none = chosen.length === 0 || !!busy;

  if (pages.length === 0) {
    return (
      <div>
        <ToolHeader title="PDF Studio" intro="Combine PDFs, put pages in a new order, rotate or remove pages, and export exactly the pages you need: as one PDF, single pages, images or plain text." />
        <DropZone accept="application/pdf,.pdf" onFiles={addFiles} label="Drop PDFs here or click to choose" hint="Add as many as you like" />
        {busy && <div style={{ marginTop: 16 }}><Notice>{busy}</Notice></div>}
        {error && <div style={{ marginTop: 16 }}><Notice kind="error">{error}</Notice></div>}
      </div>
    );
  }

  return (
    <div>
      <ToolHeader title="PDF Studio" intro="Combine PDFs, put pages in a new order, rotate or remove pages, and export exactly the pages you need: as one PDF, single pages, images or plain text." />
      <input ref={addInput} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />

      <div className="ps-layout">
        <section className="ps-pages">
          <div className="ps-bar">
            <span className="ps-count"><b>{chosen.length}</b> of {pages.length} pages selected · Drag to reorder</span>
            <div className="ps-bar-actions">
              <button className="btn ghost small" onClick={() => addInput.current?.click()}>+ Add PDF</button>
              <button className="linkbtn" onClick={() => setSelected(new Set(pages.map((p) => p.id)))}>Select all</button>
              <button className="linkbtn" onClick={() => setSelected(new Set())}>Select none</button>
              <button className="linkbtn" onClick={reset}>Clear</button>
            </div>
          </div>

          {busy && <Notice>{busy}</Notice>}
          {error && <Notice kind="error">{error}</Notice>}

          <div className="ps-grid">
            {pages.map((p, i) => {
              const d = bind(i);
              const on = selected.has(p.id);
              const src = sources[p.src]?.name ?? '';
              return (
                <div key={p.id} {...d} className={`ps-card ${d.className} ${on ? 'on' : ''}`} onClick={() => toggle(p.id)}>
                  <div className="ps-thumb">
                    <span className="ps-num">{i + 1}</span>
                    <button
                      className="ps-check"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`Include page ${i + 1}`}
                      onClick={(e) => { e.stopPropagation(); toggle(p.id); }}
                    >
                      {on && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                    </button>
                    <img src={p.thumb} alt={`Page ${i + 1}`} draggable={false} style={{ transform: `rotate(${p.rotation}deg) scale(${Math.abs(p.rotation / 90) % 2 === 1 ? 0.75 : 1})` }} />
                  </div>
                  <div className="ps-meta">
                    <b title={src}>{src}</b>
                    <span>Source p.{p.pageIndex + 1}{p.rotation % 360 ? ` · rotated ${((p.rotation % 360) + 360) % 360}°` : ''}</span>
                  </div>
                  <div className="ps-acts" onClick={(e) => e.stopPropagation()}>
                    <button title="Move left" aria-label="Move left" disabled={i === 0} onClick={() => move(i, i - 1)}>
                      <svg viewBox="0 0 24 24"><path d="M14.5 6l-6 6 6 6" /></svg>
                    </button>
                    <button title="Move right" aria-label="Move right" disabled={i === pages.length - 1} onClick={() => move(i, i + 1)}>
                      <svg viewBox="0 0 24 24"><path d="M9.5 6l6 6-6 6" /></svg>
                    </button>
                    <button title="Rotate" aria-label="Rotate 90° clockwise" onClick={() => rotate(p.id)}>
                      <svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.05-4.95M19 4.5V9h-4.5" /></svg>
                    </button>
                    <span className="spacer" />
                    <button title="Remove page" aria-label="Remove page" onClick={() => remove(p.id)}>
                      <svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17" /></svg>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <aside className="ps-side">
          <h2>Export options</h2>

          <Field label="Select pages by number">
            <div className="ps-inline">
              <input type="text" placeholder="e.g. 1-3, 5" value={range} onChange={(e) => { setRange(e.target.value); setRangeErr(''); }} onKeyDown={(e) => e.key === 'Enter' && applyRange()} />
              <button className="btn ghost small" onClick={applyRange} disabled={!range.trim()}>Apply</button>
            </div>
          </Field>
          {rangeErr && <span className="ps-err">{rangeErr}</span>}

          <Field label="File name">
            <input type="text" value={outName} onChange={(e) => setOutName(e.target.value)} />
          </Field>

          <hr />
          <button className="btn wide" onClick={exportPdf} disabled={none}>Save {chosen.length === pages.length ? 'as one PDF' : `${chosen.length} selected as one PDF`}</button>
          <button className="btn ghost wide" onClick={splitZip} disabled={none}>Split into single pages (.zip)</button>

          <hr />
          <div className="label">Pages as images</div>
          <div className="ps-inline">
            <select value={imgFormat} onChange={(e) => setImgFormat(e.target.value as 'png' | 'jpg')} aria-label="Image format">
              <option value="png">PNG</option><option value="jpg">JPG</option>
            </select>
            <select value={dpi} onChange={(e) => setDpi(+e.target.value)} aria-label="Resolution">
              <option value={72}>72 DPI (screen)</option><option value={150}>150 DPI</option><option value={300}>300 DPI (print)</option>
            </select>
          </div>
          <button className="btn ghost wide" onClick={exportImages} disabled={none}>Export selected as images</button>
          <button className="linkbtn center" onClick={extractText} disabled={none}>Extract text (.txt)</button>

          <hr />
          <div className="label">Continue with the selected pages</div>
          <div className="ps-continue">
            <button onClick={() => continueIn('compress')} disabled={none}>Compress <span aria-hidden>→</span></button>
            <button onClick={() => continueIn('pdf-sign')} disabled={none}>Sign &amp; Stamp <span aria-hidden>→</span></button>
            <button onClick={() => continueIn('ocr')} disabled={none}>Read text (OCR) <span aria-hidden>→</span></button>
            <button onClick={() => continueIn('convert')} disabled={none}>To Word <span aria-hidden>→</span></button>
          </div>
        </aside>
      </div>
    </div>
  );
}
