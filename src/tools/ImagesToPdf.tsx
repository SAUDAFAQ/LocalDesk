import { useEffect, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import { DropZone, Field, Notice, ToolHeader } from '../components/ui';
import { downloadBlob, uid } from '../lib/files';
import { canvasToBlob, decodeImage } from '../lib/images';
import { useDragSort } from '../lib/useDragSort';
import { takeHandoff } from '../lib/handoff';

interface Img {
  id: string;
  file: File;
  url: string;
  rotation: number;
}

// Sizes in PDF points (1/72 inch).
const SIZES: Record<string, [number, number] | null> = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  Legal: [612, 1008],
  A5: [419.53, 595.28],
  'Fit to image': null,
};

export default function ImagesToPdf() {
  const [imgs, setImgs] = useState<Img[]>([]);
  const [size, setSize] = useState('A4');
  const [orient, setOrient] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [margin, setMargin] = useState(24);
  const [name, setName] = useState('images');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const bind = useDragSort(imgs, setImgs);

  useEffect(() => () => imgs.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line
  useEffect(() => {
    const h = takeHandoff();
    if (h) add(h.files);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (files: File[]) => {
    const ok = files.filter((f) => f.type.startsWith('image/'));
    setError(ok.length < files.length ? 'Some files were skipped because they are not images.' : '');
    setImgs((prev) => [...prev, ...ok.map((file) => ({ id: uid(), file, url: URL.createObjectURL(file), rotation: 0 }))]);
  };

  async function build() {
    setBusy('Building PDF…');
    setError('');
    try {
      const pdf = await PDFDocument.create();
      for (let i = 0; i < imgs.length; i++) {
        setBusy(`Adding image ${i + 1} of ${imgs.length}…`);
        const it = imgs[i];
        const bmp = await decodeImage(it.file);
        const turned = it.rotation % 180 !== 0;
        const w = turned ? bmp.height : bmp.width;
        const h = turned ? bmp.width : bmp.height;

        // Re-encode through a canvas so rotation and EXIF orientation are baked in
        // and every format (WebP, GIF, BMP...) becomes something PDFs understand.
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.translate(w / 2, h / 2);
        ctx.rotate((it.rotation * Math.PI) / 180);
        ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
        bmp.close();

        const isPng = it.file.type === 'image/png' && it.rotation === 0;
        const blob = isPng ? it.file : await canvasToBlob(c, 'image/jpeg', 0.92);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const embedded = isPng ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);

        let pageW: number, pageH: number;
        const preset = SIZES[size];
        if (!preset) {
          // 96 dpi screen pixels → points, plus margins.
          pageW = w * 0.75 + margin * 2;
          pageH = h * 0.75 + margin * 2;
        } else {
          const landscape = orient === 'landscape' || (orient === 'auto' && w > h);
          [pageW, pageH] = landscape ? [preset[1], preset[0]] : preset;
        }
        const page = pdf.addPage([pageW, pageH]);
        const boxW = pageW - margin * 2;
        const boxH = pageH - margin * 2;
        const scale = Math.min(boxW / w, boxH / h);
        const dw = w * scale;
        const dh = h * scale;
        page.drawImage(embedded, { x: (pageW - dw) / 2, y: (pageH - dh) / 2, width: dw, height: dh });
      }
      downloadBlob(await pdf.save(), `${name || 'images'}.pdf`, 'application/pdf');
    } catch (e) {
      console.error(e);
      setError('Could not build the PDF. One of the images may be in a format this browser cannot read.');
    }
    setBusy('');
  }

  const rotate = (id: string, by: number) => setImgs((xs) => xs.map((x) => (x.id === id ? { ...x, rotation: (x.rotation + by + 360) % 360 } : x)));
  const remove = (id: string) =>
    setImgs((xs) => {
      const gone = xs.find((x) => x.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return xs.filter((x) => x.id !== id);
    });

  return (
    <div>
      <ToolHeader
        title="Images to PDF"
        intro="Turn photos, scans and screenshots into a single PDF. Drag to set the order, rotate anything sideways, and pick a page size."
      />
      {imgs.length === 0 ? (
        <DropZone accept="image/*" onFiles={add} label="Drop images here or click to choose" hint="JPG, PNG, WebP, GIF, BMP, HEIC where your browser supports it" />
      ) : (
        <div className="stack">
          <div className="panel">
            <div className="controls">
              <Field label="Page size">
                <select value={size} onChange={(e) => setSize(e.target.value)}>
                  {Object.keys(SIZES).map((s) => <option key={s}>{s}</option>)}
                </select>
              </Field>
              <Field label="Orientation">
                <select value={orient} onChange={(e) => setOrient(e.target.value as typeof orient)} disabled={size === 'Fit to image'}>
                  <option value="auto">Match each image</option>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </Field>
              <Field label={`Margin: ${margin} pt`}>
                <input type="range" min={0} max={72} value={margin} onChange={(e) => setMargin(+e.target.value)} />
              </Field>
              <Field label="File name">
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <div className="row end" style={{ marginTop: 16 }}>
              <button className="btn ghost" onClick={() => { imgs.forEach((i) => URL.revokeObjectURL(i.url)); setImgs([]); }}>Start over</button>
              <button className="btn" onClick={build} disabled={!!busy}>Save PDF ({imgs.length} {imgs.length === 1 ? 'page' : 'pages'})</button>
            </div>
          </div>
          {busy && <Notice>{busy}</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
          <div className="tiles">
            {imgs.map((it, i) => {
              const d = bind(i);
              return (
                <div key={it.id} {...d} className={`tile ${d.className}`}>
                  <span className="num">{i + 1}</span>
                  <div className="thumb">
                    <img src={it.url} alt={it.file.name} draggable={false} style={{ transform: `rotate(${it.rotation}deg) scale(${Math.abs(it.rotation / 90) % 2 === 1 ? 0.75 : 1})` }} />
                  </div>
                  <div className="meta"><b title={it.file.name}>{it.file.name}</b></div>
                  <div className="acts">
                    <button title="Rotate left" onClick={() => rotate(it.id, -90)}>⟲</button>
                    <button title="Rotate right" onClick={() => rotate(it.id, 90)}>⟳</button>
                    <button title="Remove" onClick={() => remove(it.id)}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>
          <DropZone compact accept="image/*" onFiles={add} label="+ Add more images" />
        </div>
      )}
      {imgs.length === 0 && error && <div style={{ marginTop: 16 }}><Notice kind="error">{error}</Notice></div>}
    </div>
  );
}
