import { useEffect, useState } from 'react';
import { CopyButton, DropZone, Field, Notice, ToolHeader } from '../components/ui';
import { baseName, downloadBlob, formatBytes, uid } from '../lib/files';
import { takeHandoff } from '../lib/handoff';
import type { OcrLang } from '../lib/ocr';

interface Page { text: string; confidence: number; pdf?: Uint8Array }
interface Job {
  id: string;
  file: File;
  status: 'waiting' | 'working' | 'done' | 'error';
  step?: string;
  pages: Page[];
  error?: string;
}

const LANGS: { id: OcrLang; label: string }[] = [
  { id: 'deu+eng', label: 'German + English' },
  { id: 'eng', label: 'English' },
  { id: 'deu', label: 'German' },
];

export default function OcrStudio() {
  const [lang, setLang] = useState<OcrLang>('deu+eng');
  const [searchable, setSearchable] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [engine, setEngine] = useState('');
  const [busy, setBusy] = useState(false);

  const patch = (id: string, p: Partial<Job> | ((j: Job) => Partial<Job>)) =>
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...(typeof p === 'function' ? p(j) : p) } : j)));

  useEffect(() => {
    const h = takeHandoff();
    if (h) add(h.files);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(list: Job[]) {
    setBusy(true);
    const { getWorker, recognize } = await import('../lib/ocr');
    let worker;
    try {
      setEngine('Loading the OCR engine…');
      worker = await getWorker(lang, (status, p) => {
        if (/loading|initializ/i.test(status)) setEngine(`${status[0].toUpperCase()}${status.slice(1)}${p ? ` ${Math.round(p * 100)}%` : '…'}`);
      });
      setEngine('');
    } catch (e) {
      console.error(e);
      setEngine('');
      list.forEach((j) => patch(j.id, { status: 'error', error: 'The OCR engine could not be loaded. If you are offline, open OCR Studio once while online so it can be saved.' }));
      setBusy(false);
      return;
    }

    for (const job of list) {
      patch(job.id, { status: 'working', step: 'Preparing…', pages: [] });
      try {
        const isPdf = /\.pdf$/i.test(job.file.name) || job.file.type === 'application/pdf';
        if (isPdf) {
          const { renderPages } = await import('../lib/pdfjs');
          await renderPages(new Uint8Array(await job.file.arrayBuffer()), { dpi: 200, maxSide: 3000 }, async (canvas, i, total) => {
            patch(job.id, { step: `Reading page ${i + 1} of ${total}…` });
            const page = await recognize(worker, canvas, searchable);
            patch(job.id, (j) => ({ pages: [...j.pages, page] }));
          });
        } else {
          patch(job.id, { step: 'Reading the image…' });
          const page = await recognize(worker, job.file, searchable);
          patch(job.id, (j) => ({ pages: [...j.pages, page] }));
        }
        patch(job.id, { status: 'done', step: undefined });
      } catch (e) {
        console.error(e);
        patch(job.id, { status: 'error', error: "This file couldn't be read. Use a clear photo or scan (JPG, PNG, WebP) or a PDF." });
      }
    }
    setBusy(false);
  }

  function add(files: File[]) {
    const ok = files.filter((f) => f.type.startsWith('image/') || /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    const fresh: Job[] = ok.map((file) => ({ id: uid(), file, status: 'waiting', pages: [] }));
    setJobs((js) => [...fresh, ...js]);
    if (fresh.length) run(fresh);
  }

  return (
    <div>
      <ToolHeader
        title="OCR Studio"
        intro="Lift the text out of scans, photos of documents and image-only PDFs, so you can copy, search and edit it. Recognition runs on your device in German and English."
      />
      <div className="stack">
        <div className="panel row">
          <Field label="Document language">
            <select value={lang} onChange={(e) => setLang(e.target.value as OcrLang)} disabled={busy}>
              {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Field>
          <label className="check"><input type="checkbox" checked={searchable} onChange={(e) => setSearchable(e.target.checked)} disabled={busy} /> Also make a searchable PDF</label>
          <div className="spacer" />
          <span className="muted" style={{ fontSize: 13, maxWidth: 360 }}>The first use downloads the recognition engine (about 4–7 MB) from this site. After that it works offline.</span>
        </div>

        <DropZone accept="image/*,.pdf,application/pdf" onFiles={add} compact={jobs.length > 0} label={jobs.length ? '+ Add more scans' : 'Drop scans, photos or PDFs here'} hint={jobs.length ? undefined : 'JPG, PNG, WebP or PDF. Printed text works best; handwriting is not supported.'} />

        {engine && <Notice>{engine}</Notice>}

        {jobs.map((j) => <Result key={j.id} job={j} onRemove={() => setJobs((js) => js.filter((x) => x.id !== j.id))} />)}
      </div>
    </div>
  );
}

function Result({ job, onRemove }: { job: Job; onRemove: () => void }) {
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? job.pages.map((p) => p.text.trim()).join('\n\n\f\n\n').replace(/\f/g, '— page break —');
  const conf = job.pages.length ? Math.round(job.pages.reduce((s, p) => s + p.confidence, 0) / job.pages.length) : 0;
  const name = baseName(job.file.name);

  const saveDocx = async () => {
    const { Document, Packer, Paragraph, PageBreak } = await import('docx');
    const children: InstanceType<typeof Paragraph>[] = [];
    text.split(/\n?— page break —\n?/).forEach((pageText, i) => {
      if (i > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
      for (const para of pageText.split(/\n{2,}/)) if (para.trim()) children.push(new Paragraph(para.replace(/\n/g, ' ').trim()));
    });
    const doc = new Document({ sections: [{ children: children.length ? children : [new Paragraph('')] }] });
    downloadBlob(await Packer.toBlob(doc), `${name}-text.docx`);
  };

  const saveSearchable = async () => {
    const { PDFDocument } = await import('pdf-lib');
    const out = await PDFDocument.create();
    for (const p of job.pages) {
      if (!p.pdf) continue;
      const src = await PDFDocument.load(p.pdf);
      for (const pg of await out.copyPages(src, src.getPageIndices())) out.addPage(pg);
    }
    downloadBlob(await out.save(), `${name}-searchable.pdf`, 'application/pdf');
  };

  const hasPdf = job.pages.some((p) => p.pdf);
  return (
    <div className="panel stack">
      <div className="row">
        <div style={{ minWidth: 0 }}>
          <div className="name" style={{ fontWeight: 500 }}>{job.file.name}</div>
          <div className="muted" style={{ fontSize: 13 }}>
            {formatBytes(job.file.size)}
            {job.status === 'working' && ` · ${job.step}`}
            {job.status === 'done' && ` · ${job.pages.length} ${job.pages.length === 1 ? 'page' : 'pages'} · ${text.trim().split(/\s+/).filter(Boolean).length} words · confidence ${conf}%`}
            {job.status === 'error' && <span style={{ color: 'var(--danger)' }}> · {job.error}</span>}
          </div>
        </div>
        <div className="spacer" />
        {job.status === 'done' && (
          <>
            <CopyButton text={text} label="Copy text" />
            <button className="btn ghost small" onClick={() => downloadBlob(new Blob([text], { type: 'text/plain' }), `${name}-text.txt`)}>.txt</button>
            <button className="btn ghost small" onClick={saveDocx}>Word</button>
            {hasPdf && <button className="btn small" onClick={saveSearchable}>Searchable PDF</button>}
          </>
        )}
        {job.status !== 'working' && <button className="btn ghost small" onClick={onRemove}>Remove</button>}
      </div>
      {job.status === 'done' && conf > 0 && conf < 60 && (
        <Notice>Low confidence: the scan may be blurry, tilted or very small. A sharper photo taken straight on usually helps a lot.</Notice>
      )}
      {job.status === 'done' && !text.trim() && <Notice>No text was found in this file.</Notice>}
      {(job.status === 'done' || job.pages.length > 0) && (
        <textarea value={text} onChange={(e) => setEdited(e.target.value)} spellCheck={false} style={{ minHeight: 200, fontFamily: 'var(--sans)', fontSize: 15 }} />
      )}
    </div>
  );
}
