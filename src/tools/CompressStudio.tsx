import { useEffect, useRef, useState } from 'react';
import { unzipSync, zip, type Zippable } from 'fflate';
import { DropZone, Field, Notice, Tabs, ToolHeader } from '../components/ui';
import { baseName, downloadBlob, formatBytes, uid } from '../lib/files';
import { takeHandoff } from '../lib/handoff';
import { PRESETS } from '../lib/compressPdf';

type Tab = 'pdf' | 'zip' | 'unzip';

export default function CompressStudio() {
  const [tab, setTab] = useState<Tab>('pdf');
  const [handed, setHanded] = useState<File[] | null>(null);
  useEffect(() => {
    const h = takeHandoff();
    if (!h) return;
    if (h.hint === 'zip') setTab('zip');
    else if (h.files.every((f) => /\.zip$/i.test(f.name))) setTab('unzip');
    setHanded(h.files);
  }, []);
  return (
    <div>
      <ToolHeader
        title="Compress Studio"
        intro="Make PDFs small enough for email and upload portals, pack many files into one ZIP, or look inside a ZIP someone sent you. All on your device."
      />
      <Tabs tabs={[{ id: 'pdf', label: 'Compress PDF' }, { id: 'zip', label: 'Create ZIP' }, { id: 'unzip', label: 'Open ZIP' }]} value={tab} onChange={setTab} />
      {tab === 'pdf' && <PdfCompress initial={handed} />}
      {tab === 'zip' && <ZipCreate initial={handed} />}
      {tab === 'unzip' && <ZipOpen initial={handed} />}
    </div>
  );
}

/* ---------- PDF ---------- */

type Level = keyof typeof PRESETS | 'fit';
interface PdfJob { id: string; file: File; status: 'waiting' | 'working' | 'done' | 'error'; step?: string; out?: Uint8Array; error?: string; note?: string }

const TARGETS = [1, 2, 5, 10, 20];

function PdfCompress({ initial }: { initial: File[] | null }) {
  const [level, setLevel] = useState<Level>('balanced');
  const [target, setTarget] = useState(5);
  const [allowRaster, setAllowRaster] = useState(false);
  const [gray, setGray] = useState(false);
  const [strip, setStrip] = useState(false);
  const [jobs, setJobs] = useState<PdfJob[]>([]);
  const used = useRef(false);

  const patch = (id: string, p: Partial<PdfJob>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));

  useEffect(() => {
    if (initial && !used.current && initial.some((f) => /\.pdf$/i.test(f.name))) { used.current = true; add(initial); }
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(list: PdfJob[]) {
    const { compressPdf, compressToFit } = await import('../lib/compressPdf');
    for (const job of list) {
      patch(job.id, { status: 'working', step: 'Reading…' });
      try {
        const input = new Uint8Array(await job.file.arrayBuffer());
        const progress = (step: string) => patch(job.id, { step });
        let out: Uint8Array, note = '';
        if (level === 'fit') {
          const r = await compressToFit(input, target * 1024 * 1024, allowRaster, gray, progress);
          out = r.bytes;
          if (!r.fits) note = allowRaster
            ? `Couldn't get it under ${target} MB without making it unreadable. This is the smallest readable version.`
            : `Couldn't get it under ${target} MB while keeping text selectable. Tick "Allow pages as images" to go further.`;
          else if (r.opts.mode === 'raster') note = 'To fit, pages were turned into images: text in this copy is not selectable.';
        } else {
          const r = await compressPdf(input, { ...PRESETS[level], grayscale: gray, stripMetadata: strip }, progress);
          out = r.bytes;
          if (PRESETS[level].mode === 'images' && r.imagesTotal === 0) note = 'This PDF has no pictures to compress, so savings are small. Text-only PDFs are already compact.';
        }
        if (out.length >= job.file.size) {
          out = input;
          note = note || 'This PDF is already well compressed. Your original is unchanged.';
        }
        patch(job.id, { status: 'done', out, note });
      } catch (e) {
        console.error(e);
        patch(job.id, { status: 'error', error: e instanceof Error ? e.message : 'Compression failed.' });
      }
    }
  }

  function add(files: File[]) {
    const fresh: PdfJob[] = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf').map((file) => ({ id: uid(), file, status: 'waiting' }));
    setJobs((js) => [...fresh, ...js]);
    if (fresh.length) run(fresh);
  }

  const levels: Level[] = ['light', 'balanced', 'strong', 'max', 'fit'];
  return (
    <div className="stack">
      <div className="panel stack">
        <div className="levels" role="radiogroup" aria-label="Compression level">
          {levels.map((l) => (
            <button key={l} role="radio" aria-checked={level === l} className={`level ${level === l ? 'on' : ''}`} onClick={() => setLevel(l)}>
              <b>{l === 'fit' ? 'Fit under size' : PRESETS[l].label}</b>
              <small>{l === 'fit' ? 'Pick a limit, e.g. for email.' : PRESETS[l].note}</small>
            </button>
          ))}
        </div>
        <div className="row">
          {level === 'fit' && (
            <>
              <Field label="Maximum size">
                <select value={target} onChange={(e) => setTarget(+e.target.value)}>
                  {TARGETS.map((t) => <option key={t} value={t}>{t} MB</option>)}
                </select>
              </Field>
              <label className="check"><input type="checkbox" checked={allowRaster} onChange={(e) => setAllowRaster(e.target.checked)} /> Allow pages as images if needed</label>
            </>
          )}
          <label className="check"><input type="checkbox" checked={gray} onChange={(e) => setGray(e.target.checked)} /> Black &amp; white images</label>
          {level !== 'fit' && level !== 'max' && <label className="check"><input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> Remove title, author and other metadata</label>}
        </div>
      </div>
      <DropZone accept=".pdf,application/pdf" onFiles={add} compact={jobs.length > 0} label={jobs.length ? '+ Compress more PDFs' : 'Drop PDFs here'} hint={jobs.length ? undefined : 'Settings above apply to the files you add next.'} />
      <div className="list">
        {jobs.map((j) => {
          const saved = j.out ? 1 - j.out.length / j.file.size : 0;
          return (
            <div key={j.id} className="item" style={{ gridTemplateColumns: '1fr auto' }}>
              <div style={{ minWidth: 0 }}>
                <div className="name">{j.file.name}</div>
                <div className="sizes">
                  {formatBytes(j.file.size)}
                  {j.status === 'working' && ` · ${j.step}`}
                  {j.status === 'done' && j.out && (<> → {formatBytes(j.out.length)} {saved > 0.005 && <span className="saving">−{Math.round(saved * 100)}%</span>}</>)}
                  {j.status === 'error' && <span style={{ color: 'var(--danger)' }}> · {j.error}</span>}
                </div>
                {j.note && <div className="sizes" style={{ color: 'var(--ember-deep)' }}>{j.note}</div>}
              </div>
              <div className="row">
                {j.out && <button className="btn small" onClick={() => downloadBlob(j.out!, `${baseName(j.file.name)}-compressed.pdf`, 'application/pdf')}>Download</button>}
                {j.status !== 'working' && <button className="btn ghost small" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))}>Remove</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- ZIP create ---------- */

interface Entry { id: string; path: string; file: File }

function ZipCreate({ initial }: { initial: File[] | null }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [name, setName] = useState('files');
  const [level, setLevel] = useState<0 | 6 | 9>(6);
  const [busy, setBusy] = useState('');
  const folder = useRef<HTMLInputElement>(null);
  const used = useRef(false);

  const add = (files: File[]) =>
    setEntries((es) => [...es, ...files.map((file) => ({ id: uid(), file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }))]);
  useEffect(() => { if (initial && !used.current) { used.current = true; add(initial); } }, [initial]);

  const total = entries.reduce((n, e) => n + e.file.size, 0);

  async function make() {
    setBusy('Packing…');
    const files: Zippable = {};
    const seen = new Set<string>();
    for (const e of entries) {
      let p = e.path, i = 2;
      while (seen.has(p)) p = e.path.replace(/(\.[^./]+)?$/, ` (${i++})$1`);
      seen.add(p);
      // Already-compressed formats are stored as they are: compressing them again only wastes time.
      const stored = /\.(jpe?g|png|gif|webp|avif|mp[34]|mov|zip|gz|7z|rar|docx|xlsx|pptx|pdf|woff2?)$/i.test(p);
      files[p] = [new Uint8Array(await e.file.arrayBuffer()), { level: stored ? 0 : level }];
    }
    zip(files, { level }, (err, data) => {
      setBusy('');
      if (err) return setBusy(`Could not create the ZIP: ${err.message}`);
      downloadBlob(data, `${name || 'files'}.zip`, 'application/zip');
      setBusy(`Done: ${formatBytes(data.length)} from ${formatBytes(total)}.`);
    });
  }

  return (
    <div className="stack">
      <div className="row">
        <div style={{ flex: 1 }}><DropZone onFiles={add} compact label="+ Add files" hint="Any type, as many as you like" /></div>
        <input ref={folder} type="file" hidden multiple {...({ webkitdirectory: '' } as object)} onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <button className="btn ghost" onClick={() => folder.current?.click()}>+ Add a folder</button>
      </div>
      {entries.length > 0 && (
        <>
          <div className="panel row">
            <Field label="ZIP name"><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Compression">
              <select value={level} onChange={(e) => setLevel(+e.target.value as 0 | 6 | 9)}>
                <option value={0}>None (fastest)</option><option value={6}>Normal</option><option value={9}>Maximum</option>
              </select>
            </Field>
            <div className="spacer" />
            <span className="muted" style={{ fontSize: 14 }}>{entries.length} files · {formatBytes(total)}</span>
            <button className="btn ghost" onClick={() => setEntries([])}>Clear</button>
            <button className="btn" onClick={make} disabled={busy === 'Packing…'}>{busy === 'Packing…' ? 'Packing…' : 'Create ZIP'}</button>
          </div>
          {busy && busy !== 'Packing…' && <Notice kind="ok">{busy}</Notice>}
          <div className="zip-list">
            {entries.map((e) => (
              <div key={e.id} className="zip-row">
                <span className="mono">{e.path}</span>
                <span className="muted">{formatBytes(e.file.size)}</span>
                <button className="btn ghost small" onClick={() => setEntries((es) => es.filter((x) => x.id !== e.id))}>✕</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- ZIP open ---------- */

function ZipOpen({ initial }: { initial: File[] | null }) {
  const [zipName, setZipName] = useState('');
  const [files, setFiles] = useState<{ path: string; data: Uint8Array }[]>([]);
  const [error, setError] = useState('');
  const used = useRef(false);

  async function open(f: File) {
    setError('');
    setFiles([]);
    try {
      const all = unzipSync(new Uint8Array(await f.arrayBuffer()));
      const list = Object.entries(all).filter(([p]) => !p.endsWith('/') && !p.startsWith('__MACOSX/')).map(([path, data]) => ({ path, data }));
      setZipName(f.name);
      setFiles(list.sort((a, b) => a.path.localeCompare(b.path)));
      if (!list.length) setError('This ZIP is empty.');
    } catch (e) {
      console.error(e);
      setError(/encrypt/i.test(String(e)) ? 'This ZIP is password-protected, which is not supported yet.' : "This file couldn't be opened as a ZIP.");
    }
  }
  useEffect(() => { if (initial?.[0] && !used.current && /\.zip$/i.test(initial[0].name)) { used.current = true; open(initial[0]); } }, [initial]);

  return (
    <div className="stack">
      <DropZone accept=".zip,application/zip" multiple={false} onFiles={(f) => open(f[0])} compact={files.length > 0} label={files.length ? 'Open another ZIP' : 'Drop a ZIP file here'} hint={files.length ? undefined : 'See what is inside and save single files, without extracting everything.'} />
      {error && <Notice kind="error">{error}</Notice>}
      {files.length > 0 && (
        <>
          <div className="muted" style={{ fontSize: 14 }}><b style={{ color: 'var(--ink)' }}>{zipName}</b> · {files.length} files · {formatBytes(files.reduce((n, f) => n + f.data.length, 0))} unpacked</div>
          <div className="zip-list">
            {files.map((f) => (
              <div key={f.path} className="zip-row">
                <span className="mono">{f.path}</span>
                <span className="muted">{formatBytes(f.data.length)}</span>
                <button className="btn small" onClick={() => downloadBlob(f.data, f.path.split('/').pop() || 'file')}>Save</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
