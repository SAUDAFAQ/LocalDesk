import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import '../lib/pdfjs';
import { DropZone, Field, Notice, Tabs, ToolHeader } from '../components/ui';
import { baseName, downloadBlob, uid } from '../lib/files';
import { takeHandoff } from '../lib/handoff';
import { cleanUpload, markImage, SCRIPT_FONTS, stampImage, STAMPS, trimCanvas, typedSignature, type Ink } from '../lib/signArt';

type Kind = 'sig' | 'initials' | 'stamp' | 'mark' | 'text' | 'date';
interface Item { id: string; page: number; kind: Kind; x: number; y: number; w: number; h: number; src?: string; text?: string; size?: number; color?: string }
interface PageSize { w: number; h: number }

const SIG_KEY = 'hk-signature', INI_KEY = 'hk-initials';
const load = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k: string, v: string | null) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } };

const measure = (text: string, size: number) => {
  const g = document.createElement('canvas').getContext('2d')!;
  g.font = `${size}px Arial, Helvetica, sans-serif`;
  return g.measureText(text).width + 2;
};
const imgSize = (src: string) => new Promise<{ w: number; h: number }>((r) => { const i = new Image(); i.onload = () => r({ w: i.naturalWidth, h: i.naturalHeight }); i.src = src; });

const DATE_FORMATS = [
  { id: 'de', label: '03.12.2026', fmt: (d: Date) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) },
  { id: 'iso', label: '2026-12-03', fmt: (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` },
  { id: 'en', label: 'December 3, 2026', fmt: (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) },
  { id: 'delong', label: '3. Dezember 2026', fmt: (d: Date) => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }) },
];

export default function SignStamp() {
  const [file, setFile] = useState<File | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [pageImg, setPageImg] = useState<Record<number, string>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'sig' | 'initials'>(null);
  const [lang, setLang] = useState<'de' | 'en'>('de');
  const [stampDate, setStampDate] = useState(true);
  const [custom, setCustom] = useState('');
  const [dateFmt, setDateFmt] = useState('de');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [savedSig, setSavedSig] = useState(load(SIG_KEY));
  const [savedIni, setSavedIni] = useState(load(INI_KEY));
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const taskRef = useRef<pdfjs.PDFDocumentLoadingTask | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = useState(700);

  /* ---------- open ---------- */
  const open = useCallback(async (f: File) => {
    setError(''); setItems([]); setSel(null); setPage(0); setPageImg({}); setThumbs([]);
    await taskRef.current?.destroy();
    try {
      const b = new Uint8Array(await f.arrayBuffer());
      const task = pdfjs.getDocument({ data: b.slice() });
      taskRef.current = task;
      const doc = await task.promise;
      docRef.current = doc;
      const s: PageSize[] = [];
      const t: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const vp = p.getViewport({ scale: 1 });
        s.push({ w: vp.width, h: vp.height });
        const tv = p.getViewport({ scale: 90 / vp.width });
        const c = document.createElement('canvas'); c.width = Math.ceil(tv.width); c.height = Math.ceil(tv.height);
        await p.render({ canvas: c, viewport: tv }).promise;
        t.push(c.toDataURL('image/jpeg', 0.7));
      }
      setSizes(s); setThumbs(t); setBytes(b); setFile(f);
    } catch (e) {
      console.error(e);
      setError(/password/i.test(String((e as Error)?.name)) ? 'This PDF is password-protected. Remove the password first.' : "This file couldn't be opened as a PDF.");
    }
  }, []);

  useEffect(() => { const h = takeHandoff(); if (h?.files[0]) open(h.files[0]); }, [open]);
  useEffect(() => () => { taskRef.current?.destroy(); }, []);

  // Render the current page sharply for the stage width.
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !sizes[page] || pageImg[page]) return;
    let alive = true;
    (async () => {
      const p = await doc.getPage(page + 1);
      const scale = Math.min(3, (Math.max(stageW, 400) * (window.devicePixelRatio || 1)) / sizes[page].w);
      const vp = p.getViewport({ scale });
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await p.render({ canvas: c, viewport: vp }).promise;
      if (alive) setPageImg((m) => ({ ...m, [page]: c.toDataURL('image/jpeg', 0.88) }));
    })();
    return () => { alive = false; };
  }, [page, sizes, stageW, pageImg]);

  useEffect(() => {
    if (!stage.current) return;
    const ro = new ResizeObserver(([e]) => setStageW(e.contentRect.width));
    ro.observe(stage.current);
    return () => ro.disconnect();
  }, [file]);

  const ps = sizes[page];
  const k = ps ? stageW / ps.w : 1; // screen px per PDF point

  /* ---------- items ---------- */
  const place = (it: Omit<Item, 'id' | 'page' | 'x' | 'y'>, at?: { x: number; y: number }) => {
    if (!ps) return;
    const id = uid();
    const w = Math.min(it.w, ps.w * 0.8);
    const h = it.h * (w / it.w);
    // Drop new items in the middle of the part of the page you can currently see.
    let cy = ps.h * 0.5;
    const r = stage.current?.getBoundingClientRect();
    if (r) {
      const top = Math.max(r.top, 64), bottom = Math.min(r.bottom, window.innerHeight);
      if (bottom > top) cy = ((top + bottom) / 2 - r.top) / k;
    }
    let x = at?.x ?? (ps.w - w) / 2, y = at?.y ?? cy - h / 2;
    // If it would cover another item, slide it down into free space (wrapping to the top if needed).
    x = Math.max(0, Math.min(ps.w - w, x)); y = Math.max(0, Math.min(ps.h - h, y));
    const hit = (yy: number) => items.find((o) => o.page === page && x < o.x + o.w && x + w > o.x && yy < o.y + o.h && yy + h > o.y);
    for (let n = 0, o = hit(y); o && n < 20; n++, o = hit(y)) {
      y = o.y + o.h + 6;
      if (y + h > ps.h) y = 12;
    }
    setItems((xs) => [...xs, { ...it, w, h, id, page, x, y }]);
    setSel(id);
  };

  const addImage = async (kind: Kind, src: string, widthPt: number) => {
    const s = await imgSize(src);
    place({ kind, src, w: widthPt, h: widthPt * (s.h / s.w) });
  };
  const addText = (kind: 'text' | 'date', text: string) => {
    const size = 11;
    place({ kind, text, size, color: '#111111', w: measure(text, size), h: size * 1.25 });
  };
  const today = () => DATE_FORMATS.find((d) => d.id === dateFmt)!.fmt(new Date());

  const update = (id: string, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const selected = items.find((i) => i.id === sel) ?? null;

  const setText = (it: Item, text: string, size = it.size!) => update(it.id, { text, size, w: measure(text || ' ', size), h: size * 1.25 });

  const copyToAll = (it: Item) => {
    const copies = sizes.map((s, p) => (p === it.page ? null : { ...it, id: uid(), page: p, x: Math.min(it.x, s.w - it.w), y: Math.min(it.y, s.h - it.h) })).filter(Boolean) as Item[];
    setItems((xs) => [...xs, ...copies]);
  };

  // Drag and resize with pointer events (mouse, touch, pen).
  const drag = (e: React.PointerEvent, it: Item, mode: 'move' | 'resize') => {
    e.preventDefault(); e.stopPropagation();
    setSel(it.id);
    const sx = e.clientX, sy = e.clientY, start = { ...it };
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      if (mode === 'move') {
        update(it.id, { x: Math.max(0, Math.min(ps.w - start.w, start.x + dx)), y: Math.max(0, Math.min(ps.h - start.h, start.y + dy)) });
      } else {
        const w = Math.max(12, Math.min(ps.w - start.x, start.w + dx));
        const ratio = w / start.w;
        if (start.kind === 'text' || start.kind === 'date') {
          const size = Math.max(5, Math.round(start.size! * ratio * 10) / 10);
          update(it.id, { size, w: measure(start.text!, size), h: size * 1.25 });
        } else update(it.id, { w, h: start.h * ratio });
      }
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Keyboard: delete and nudge the selected item.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!selected || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'Delete' || e.key === 'Backspace') { setItems((xs) => xs.filter((x) => x.id !== selected.id)); setSel(null); e.preventDefault(); }
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        update(selected.id, {
          x: selected.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
          y: selected.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),
        });
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  /* ---------- save ---------- */
  async function saveSigned() {
    if (!bytes || !file) return;
    setBusy('Writing your PDF…');
    try {
      const { writeSigned } = await import('../lib/signWrite');
      const out = await writeSigned(bytes, items);
      downloadBlob(out, `${baseName(file.name)}-signed.pdf`, 'application/pdf');
      setBusy('');
    } catch (e) {
      console.error(e);
      setBusy('');
      setError('Could not save the PDF. If it is password-protected, remove the password first.');
    }
  }

  const reset = () => { taskRef.current?.destroy(); docRef.current = null; setFile(null); setBytes(null); setItems([]); setSizes([]); setThumbs([]); setPageImg({}); };

  /* ---------- UI ---------- */
  const intro = 'Sign PDFs and add the date, notes, checkmarks or company stamps. Drag anything into place, then save. Your signature never leaves this device.';
  if (!file) {
    return (
      <div>
        <ToolHeader title="Sign & Stamp" intro={intro} />
        <DropZone accept=".pdf,application/pdf" multiple={false} onFiles={(f) => open(f[0])} label="Drop a PDF to sign or stamp" hint="Or click to choose" />
        {error && <div style={{ marginTop: 16 }}><Notice kind="error">{error}</Notice></div>}
        <p className="muted" style={{ fontSize: 13, marginTop: 18, maxWidth: 720 }}>
          This adds a visual signature (a simple electronic signature), which is fine for most everyday documents. Some documents
          legally need more: for example, in Germany an employment termination must be signed by hand on paper, and some contracts
          require a qualified electronic signature from a certified provider.
        </p>
      </div>
    );
  }

  const onPage = items.filter((i) => i.page === page);
  return (
    <div>
      <ToolHeader title="Sign & Stamp" intro={intro} />
      <div className="sign-layout">
        <aside className="sign-side">
          <div className="panel stack">
            <div className="label">Signature</div>
            {savedSig ? (
              <div className="saved-sig">
                <button className="sig-thumb" onClick={() => addImage('sig', savedSig, 150)} title="Add your saved signature"><img src={savedSig} alt="Your saved signature" /></button>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn small" onClick={() => addImage('sig', savedSig, 150)}>Add</button>
                  <button className="btn ghost small" onClick={() => setDialog('sig')}>New</button>
                  <button className="btn ghost small" onClick={() => { save(SIG_KEY, null); setSavedSig(null); }}>Forget</button>
                </div>
              </div>
            ) : (
              <button className="btn" onClick={() => setDialog('sig')}>✍ Create signature</button>
            )}
            <div className="tool-grid">
              <button onClick={() => (savedIni ? addImage('initials', savedIni, 50) : setDialog('initials'))}>Initials</button>
              <button onClick={() => addText('date', today())}>Date</button>
              <button onClick={() => addText('text', lang === 'de' ? 'Text' : 'Text')}>Text</button>
              <button onClick={() => addImage('mark', markImage('check'), 18)}>✓ Check</button>
              <button onClick={() => addImage('mark', markImage('cross'), 18)}>✗ Cross</button>
              {savedIni && <button onClick={() => setDialog('initials')}>New initials</button>}
            </div>
            <Field label="Date format">
              <select value={dateFmt} onChange={(e) => setDateFmt(e.target.value)}>
                {DATE_FORMATS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </Field>
          </div>

          <div className="panel stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="label" style={{ margin: 0 }}>Stamps</div>
              <div className="mini-tabs">
                <button className={lang === 'de' ? 'on' : ''} onClick={() => setLang('de')}>DE</button>
                <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
              </div>
            </div>
            <div className="stamp-grid">
              {STAMPS.map((s) => (
                <button key={s.en} style={{ color: s.color, borderColor: s.color }}
                  onClick={async () => addImage('stamp', await stampImage(lang === 'de' ? s.de : s.en, s.color, stampDate ? today() : undefined), 130)}>
                  {lang === 'de' ? s.de : s.en}
                </button>
              ))}
            </div>
            <label className="check"><input type="checkbox" checked={stampDate} onChange={(e) => setStampDate(e.target.checked)} /> Include today's date</label>
            <div className="row" style={{ gap: 6 }}>
              <input className="input" style={{ flex: 1 }} placeholder={lang === 'de' ? 'Eigener Text…' : 'Custom text…'} value={custom} onChange={(e) => setCustom(e.target.value)} />
              <button className="btn small" disabled={!custom.trim()} onClick={async () => addImage('stamp', await stampImage(custom.trim().toUpperCase(), '#1a3a8f', stampDate ? today() : undefined), 130)}>Add</button>
            </div>
          </div>

          {selected && (
            <div className="panel stack">
              <div className="label">Selected</div>
              {(selected.kind === 'text' || selected.kind === 'date') && (
                <>
                  <input className="input" value={selected.text} onChange={(e) => setText(selected, e.target.value)} autoFocus={selected.kind === 'text'} />
                  <Field label={`Size: ${selected.size} pt`}>
                    <input type="range" min={6} max={36} step={0.5} value={selected.size} onChange={(e) => setText(selected, selected.text!, +e.target.value)} />
                  </Field>
                  <div className="row" style={{ gap: 6 }}>
                    {['#111111', '#1a3a8f', '#b91c1c'].map((c) => (
                      <button key={c} className={`swatch ${selected.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => update(selected.id, { color: c })} aria-label={`Colour ${c}`} />
                    ))}
                  </div>
                </>
              )}
              <div className="row" style={{ gap: 6 }}>
                {sizes.length > 1 && <button className="btn ghost small" onClick={() => copyToAll(selected)}>Copy to all pages</button>}
                <button className="btn danger small" onClick={() => { setItems((xs) => xs.filter((x) => x.id !== selected.id)); setSel(null); }}>Delete</button>
              </div>
              <span className="muted" style={{ fontSize: 12 }}>Drag to move, use the corner to resize. Arrow keys nudge, Delete removes.</span>
            </div>
          )}
        </aside>

        <section className="sign-main">
          <div className="row sign-bar">
            <button className="btn ghost small" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>
            <span className="muted" style={{ fontSize: 14 }}>Page {page + 1} of {sizes.length}</span>
            <button className="btn ghost small" disabled={page >= sizes.length - 1} onClick={() => setPage(page + 1)}>Next →</button>
            <div className="spacer" />
            <button className="btn ghost small" onClick={reset}>Start over</button>
            <button className="btn" onClick={saveSigned} disabled={!!busy || !items.length}>{busy || `Save signed PDF${items.length ? ` (${items.length})` : ''}`}</button>
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <div ref={stage} className="sign-stage" style={{ aspectRatio: ps ? `${ps.w} / ${ps.h}` : undefined }} onPointerDown={() => setSel(null)}>
            {pageImg[page] ? <img src={pageImg[page]} alt={`Page ${page + 1}`} draggable={false} /> : thumbs[page] && <img src={thumbs[page]} alt="" className="blurry" draggable={false} />}
            {onPage.map((it) => (
              <div
                key={it.id}
                className={`sign-item ${sel === it.id ? 'sel' : ''} ${it.kind}`}
                style={{ left: it.x * k, top: it.y * k, width: it.w * k, height: it.h * k }}
                onPointerDown={(e) => drag(e, it, 'move')}
              >
                {it.src ? <img src={it.src} alt="" draggable={false} /> : (
                  <span style={{ fontSize: it.size! * k, color: it.color, lineHeight: 1.25 }}>{it.text}</span>
                )}
                {sel === it.id && <span className="handle" onPointerDown={(e) => drag(e, it, 'resize')} />}
              </div>
            ))}
          </div>
          {sizes.length > 1 && (
            <div className="page-strip">
              {thumbs.map((t, i) => (
                <button key={i} className={i === page ? 'on' : ''} onClick={() => setPage(i)}>
                  <img src={t} alt={`Page ${i + 1}`} />
                  <span>{i + 1}{items.some((x) => x.page === i) ? ' •' : ''}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {dialog && (
        <SignatureDialog
          kind={dialog}
          onClose={() => setDialog(null)}
          onDone={(src, remember) => {
            if (dialog === 'sig') { if (remember) { save(SIG_KEY, src); setSavedSig(src); } addImage('sig', src, 150); }
            else { if (remember) { save(INI_KEY, src); setSavedIni(src); } addImage('initials', src, 50); }
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

/* ---------- signature dialog ---------- */

function SignatureDialog({ kind, onClose, onDone }: { kind: 'sig' | 'initials'; onClose: () => void; onDone: (src: string, remember: boolean) => void }) {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [ink, setInk] = useState<Ink>('#1a3a8f');
  const [typed, setTyped] = useState('');
  const [font, setFont] = useState(SCRIPT_FONTS[0].id);
  const [upload, setUpload] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const [empty, setEmpty] = useState(true);
  const pad = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<{ x: number; y: number }[][]>([]);

  const redraw = useCallback(() => {
    const c = pad.current; if (!c) return;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.strokeStyle = ink; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 3.2 * (c.width / c.clientWidth);
    for (const s of strokes.current) {
      if (!s.length) continue;
      g.beginPath(); g.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length - 1; i++) { const mx = (s[i].x + s[i + 1].x) / 2, my = (s[i].y + s[i + 1].y) / 2; g.quadraticCurveTo(s[i].x, s[i].y, mx, my); }
      if (s.length > 1) g.lineTo(s[s.length - 1].x, s[s.length - 1].y); else g.lineTo(s[0].x + 0.1, s[0].y);
      g.stroke();
    }
  }, [ink]);

  useEffect(() => {
    const c = pad.current; if (!c) return;
    const r = c.getBoundingClientRect();
    c.width = r.width * (window.devicePixelRatio || 1) * 1.5; c.height = r.height * (window.devicePixelRatio || 1) * 1.5;
    redraw();
  }, [tab, redraw]);

  const pt = (e: React.PointerEvent) => { const c = pad.current!, r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) }; };

  const finish = async () => {
    let src: string | null = null;
    if (tab === 'draw' && pad.current) src = trimCanvas(pad.current, 10);
    if (tab === 'type') src = await typedSignature(typed, font, ink);
    if (tab === 'upload') src = upload;
    if (src) onDone(src, remember);
  };

  return (
    <div className="palette-veil" onMouseDown={onClose}>
      <div className="sig-dialog" role="dialog" aria-label={kind === 'sig' ? 'Create signature' : 'Create initials'} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{kind === 'sig' ? 'Your signature' : 'Your initials'}</h2>
        <Tabs tabs={[{ id: 'draw', label: 'Draw' }, { id: 'type', label: 'Type' }, { id: 'upload', label: 'Upload photo' }]} value={tab} onChange={setTab} />
        {tab === 'draw' && (
          <div className="sig-pad-wrap">
            <canvas
              ref={pad}
              className="sig-pad"
              onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); strokes.current.push([pt(e)]); setEmpty(false); redraw(); }}
              onPointerMove={(e) => { if (e.buttons !== 1 && e.pointerType === 'mouse') return; const s = strokes.current[strokes.current.length - 1]; if (s && e.pressure !== 0) { s.push(pt(e)); redraw(); } }}
              onPointerUp={() => strokes.current.push([])}
            />
            <span className="sig-line">{kind === 'sig' ? 'Sign above the line' : 'Write your initials'}</span>
            <button className="btn ghost small sig-clear" onClick={() => { strokes.current = []; setEmpty(true); redraw(); }}>Clear</button>
          </div>
        )}
        {tab === 'type' && (
          <div className="stack">
            <input className="input" placeholder={kind === 'sig' ? 'Your full name' : 'Your initials'} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
            <div className="row">
              {SCRIPT_FONTS.map((f) => (
                <button key={f.id} className={`font-pick ${font === f.id ? 'on' : ''}`} style={{ fontFamily: `"${f.id}"`, color: ink }} onClick={() => setFont(f.id)}>{typed || (kind === 'sig' ? 'Your Name' : 'AB')}</button>
              ))}
            </div>
          </div>
        )}
        {tab === 'upload' && (
          <div className="stack">
            <DropZone accept="image/*" multiple={false} compact onFiles={async (f) => setUpload(await cleanUpload(f[0], ink))} label="Choose a photo of your signature" hint="Sign on white paper, photograph it straight on" />
            {upload && <div className="upload-prev"><img src={upload} alt="Cleaned signature" /></div>}
          </div>
        )}
        <div className="row">
          <span className="muted" style={{ fontSize: 13 }}>Ink</span>
          {(['#111111', '#1a3a8f'] as Ink[]).map((c) => <button key={c} className={`swatch ${ink === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setInk(c)} aria-label={c === '#111111' ? 'Black ink' : 'Blue ink'} />)}
          <div className="spacer" />
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this device</label>
        </div>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={finish} disabled={(tab === 'draw' && empty) || (tab === 'type' && !typed.trim()) || (tab === 'upload' && !upload)}>Use {kind === 'sig' ? 'signature' : 'initials'}</button>
        </div>
      </div>
    </div>
  );
}
