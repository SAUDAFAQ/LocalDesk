import { useEffect, useState } from 'react';
import { takeHandoff } from '../lib/handoff';
import { DropZone, Notice, Tabs, ToolHeader } from '../components/ui';
import { baseName, downloadBlob, formatBytes, uid } from '../lib/files';
import { renderThumbnails } from '../lib/pdfjs';

type Mode = 'w2p' | 'p2w';

interface Job {
  id: string;
  file: File;
  mode: Mode;
  status: 'waiting' | 'working' | 'done' | 'error';
  step?: string;
  out?: Blob;
  outName?: string;
  pages?: number;
  warnings?: string[];
  error?: string;
  previews?: string[];
}

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export default function ConvertStudio() {
  const [mode, setMode] = useState<Mode>('w2p');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [keepBreaks, setKeepBreaks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState('');

  useEffect(() => {
    const h = takeHandoff();
    if (!h) return;
    const m: Mode = h.hint === 'p2w' ? 'p2w' : 'w2p';
    setMode(m);
    add(h.files, m);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));

  async function run(list: Job[]) {
    setBusy(true);
    for (const job of list) {
      patch(job.id, { status: 'working', step: 'Starting…' });
      try {
        if (job.mode === 'w2p') {
          // Loaded on demand: the converters and their fonts are only fetched when used.
          const { docxToPdf } = await import('../lib/convert/docxToPdf');
          const r = await docxToPdf(job.file, (step) => patch(job.id, { step }));
          const out = new Blob([r.bytes as BlobPart], { type: PDF_MIME });
          const previews: string[] = [];
          await renderThumbnails(r.bytes, 200, (p) => { if (previews.length < 6) previews.push(p.thumb); }).catch(() => {});
          patch(job.id, { status: 'done', out, outName: `${baseName(job.file.name)}.pdf`, pages: r.pages, warnings: r.warnings, previews });
        } else {
          const { pdfToDocx } = await import('../lib/convert/pdfToDocx');
          const r = await pdfToDocx(job.file, (step) => patch(job.id, { step }), keepBreaks);
          patch(job.id, { status: 'done', out: r.blob, outName: `${baseName(job.file.name)}.docx`, pages: r.pages, warnings: r.warnings });
        }
      } catch (e) {
        console.error(e);
        patch(job.id, { status: 'error', error: e instanceof Error ? e.message : 'Conversion failed.' });
      }
    }
    setBusy(false);
  }

  function add(files: File[], m: Mode = mode) {
    const mode = m;
    const want = mode === 'w2p' ? /\.docx?$/i : /\.pdf$/i;
    const ok = files.filter((f) => want.test(f.name) || f.type === (mode === 'w2p' ? DOCX_MIME : PDF_MIME));
    const bad = files.length - ok.length;
    setSkipped(bad ? `${bad} file${bad > 1 ? 's were' : ' was'} skipped: ${mode === 'w2p' ? 'choose .docx files' : 'choose PDF files'} for this direction.` : '');
    const fresh: Job[] = ok.map((file) => ({ id: uid(), file, mode, status: 'waiting' }));
    setJobs((js) => [...fresh, ...js]);
    if (fresh.length) run(fresh);
  }

  return (
    <div>
      <ToolHeader
        title="Convert Studio"
        intro="Turn Word documents into PDFs and PDFs back into editable Word files. Your documents are converted inside this tab and never uploaded."
      />
      <Tabs tabs={[{ id: 'w2p', label: 'Word → PDF' }, { id: 'p2w', label: 'PDF → Word' }]} value={mode} onChange={(m) => { setMode(m); setSkipped(''); }} />

      <div className="stack">
        <DropZone
          key={mode}
          accept={mode === 'w2p' ? '.docx,' + DOCX_MIME : '.pdf,' + PDF_MIME}
          onFiles={add}
          compact={jobs.length > 0}
          label={mode === 'w2p' ? 'Drop Word files (.docx) here' : 'Drop PDF files here'}
          hint={jobs.length ? undefined : 'Or click to choose. You can add several at once.'}
        />

        {mode === 'p2w' && (
          <label className="check"><input type="checkbox" checked={keepBreaks} onChange={(e) => setKeepBreaks(e.target.checked)} /> Start each PDF page on a new Word page</label>
        )}

        <Notice>
          {mode === 'w2p' ? (
            <>Works best for everyday documents: text, headings, lists, tables, images, headers and footers. Text stays selectable in the PDF. Text boxes, charts, SmartArt and fonts other than the common Office ones may shift slightly. Old <b>.doc</b> files need re-saving as .docx first.</>
          ) : (
            <>Works best for text documents such as letters, reports and contracts: you get editable paragraphs with headings, bold, italic, lists and images. Multi-column layouts and complex tables come out as plain paragraphs. Scanned PDFs have no text to extract.</>
          )}
        </Notice>
        {skipped && <Notice kind="error">{skipped}</Notice>}

        <div className="list">
          {jobs.map((j) => (
            <div key={j.id} className="item convert-item">
              <span className="glyph small-glyph">{j.mode === 'w2p' ? 'W' : 'P'}</span>
              <div style={{ minWidth: 0 }}>
                <div className="name">{j.file.name}</div>
                <div className="sizes">
                  {formatBytes(j.file.size)}
                  {j.status === 'waiting' && ' · waiting'}
                  {j.status === 'working' && ` · ${j.step ?? 'working…'}`}
                  {j.status === 'done' && j.out && ` → ${j.outName} · ${formatBytes(j.out.size)} · ${j.pages} ${j.pages === 1 ? 'page' : 'pages'}`}
                  {j.status === 'error' && <span style={{ color: 'var(--danger)' }}> · {j.error}</span>}
                </div>
                {j.warnings?.map((w) => <div key={w} className="sizes" style={{ color: 'var(--ember-deep)' }}>{w}</div>)}
                {j.previews && j.previews.length > 0 && (
                  <div className="previews">
                    {j.previews.map((src, i) => <img key={i} src={src} alt={`Page ${i + 1}`} />)}
                  </div>
                )}
              </div>
              <div className="row">
                {j.out && <button className="btn small" onClick={() => downloadBlob(j.out!, j.outName!)}>Download</button>}
                {j.status !== 'working' && <button className="btn ghost small" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))}>Remove</button>}
              </div>
            </div>
          ))}
        </div>
        {busy && <p className="muted" style={{ fontSize: 13 }}>Large documents can take a little while. Everything runs on your device.</p>}
      </div>
    </div>
  );
}
