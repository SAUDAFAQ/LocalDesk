import { useEffect, useState } from 'react';
import { DropZone, Field, Notice, ToolHeader } from '../components/ui';
import { baseName, downloadBlob, downloadZip, formatBytes, uid } from '../lib/files';
import { takeHandoff } from '../lib/handoff';
import { canvasToBlob, decodeImage, drawToCanvas, supportedEncoders } from '../lib/images';

interface Item {
  id: string;
  file: File;
  url: string;
  status: 'waiting' | 'working' | 'done' | 'error';
  out?: Blob;
  outName?: string;
  dims?: string;
}

const LABEL: Record<string, string> = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/avif': 'AVIF' };
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

export default function ImageOptimizer() {
  const [items, setItems] = useState<Item[]>([]);
  const [formats, setFormats] = useState<string[]>(['image/jpeg', 'image/png']);
  const [format, setFormat] = useState('image/webp');
  const [quality, setQuality] = useState(80);
  const [maxW, setMaxW] = useState('');
  const [maxH, setMaxH] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const h = takeHandoff();
    if (h) add(h.files);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    supportedEncoders().then((f) => {
      setFormats(f);
      if (!f.includes('image/webp')) setFormat('image/jpeg');
    });
  }, []);

  const add = (files: File[]) =>
    setItems((xs) => [
      ...xs,
      ...files.filter((f) => f.type.startsWith('image/')).map((file) => ({ id: uid(), file, url: URL.createObjectURL(file), status: 'waiting' as const })),
    ]);

  async function processAll() {
    setBusy(true);
    const mw = parseInt(maxW) || Infinity;
    const mh = parseInt(maxH) || Infinity;
    for (const it of items) {
      setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, status: 'working' } : x)));
      try {
        const bmp = await decodeImage(it.file);
        const scale = Math.min(1, mw / bmp.width, mh / bmp.height);
        const w = Math.max(1, Math.round(bmp.width * scale));
        const h = Math.max(1, Math.round(bmp.height * scale));
        // JPEG has no transparency, so give it a white background instead of black.
        const canvas = drawToCanvas(bmp, w, h, format === 'image/jpeg' ? '#ffffff' : undefined);
        bmp.close();
        const out = await canvasToBlob(canvas, format, format === 'image/png' ? undefined : quality / 100);
        const outName = `${baseName(it.file.name)}.${EXT[format]}`;
        setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, status: 'done', out, outName, dims: `${w}×${h}` } : x)));
      } catch (e) {
        console.error(e);
        setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, status: 'error' } : x)));
      }
    }
    setBusy(false);
  }

  const done = items.filter((i) => i.out);
  const before = done.reduce((a, i) => a + i.file.size, 0);
  const after = done.reduce((a, i) => a + (i.out?.size ?? 0), 0);

  const clear = () => {
    items.forEach((i) => URL.revokeObjectURL(i.url));
    setItems([]);
  };

  return (
    <div>
      <ToolHeader
        title="Image Optimizer"
        intro="Convert, resize and compress a batch of images at once. Re-encoding also removes hidden metadata such as GPS location and camera details."
      />
      <div className="stack">
        <div className="panel">
          <div className="controls">
            <Field label="Convert to">
              <select value={format} onChange={(e) => setFormat(e.target.value)}>
                {formats.map((f) => <option key={f} value={f}>{LABEL[f]}</option>)}
              </select>
            </Field>
            <Field label={format === 'image/png' ? 'Quality (PNG is lossless)' : `Quality: ${quality}`}>
              <input type="range" min={10} max={100} value={quality} disabled={format === 'image/png'} onChange={(e) => setQuality(+e.target.value)} />
            </Field>
            <Field label="Max width (px)">
              <input type="number" min={1} placeholder="Keep" value={maxW} onChange={(e) => setMaxW(e.target.value)} />
            </Field>
            <Field label="Max height (px)">
              <input type="number" min={1} placeholder="Keep" value={maxH} onChange={(e) => setMaxH(e.target.value)} />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 16 }}>
            {done.length > 0 && (
              <span className="muted" style={{ fontSize: 14 }}>
                {formatBytes(before)} → {formatBytes(after)}{' '}
                <span className={`saving ${after > before ? 'worse' : ''}`}>
                  ({after > before ? '+' : '−'}{Math.abs(Math.round((1 - after / before) * 100))}%)
                </span>
              </span>
            )}
            <div className="spacer" />
            {items.length > 0 && <button className="btn ghost" onClick={clear} disabled={busy}>Clear</button>}
            <button className="btn" onClick={processAll} disabled={busy || !items.length}>
              {busy ? 'Working…' : `Optimize ${items.length || ''} ${items.length === 1 ? 'image' : 'images'}`}
            </button>
            {done.length > 1 && (
              <button className="btn ghost" onClick={() => downloadZip(done.map((d) => ({ name: d.outName!, data: d.out! })), 'optimized-images.zip')}>
                Download all (.zip)
              </button>
            )}
          </div>
        </div>

        <DropZone accept="image/*" onFiles={add} compact={items.length > 0} label={items.length ? '+ Add more images' : 'Drop images here or click to choose'} hint={items.length ? undefined : 'Batch as many as you like'} />

        {items.some((i) => i.status === 'error') && <Notice kind="error">Some images couldn't be read by this browser.</Notice>}

        <div className="list">
          {items.map((it) => (
            <div className="item" key={it.id}>
              <img src={it.url} alt="" />
              <div style={{ minWidth: 0 }}>
                <div className="name">{it.file.name}</div>
                <div className="sizes">
                  {formatBytes(it.file.size)}
                  {it.out && (
                    <>
                      {' → '}{formatBytes(it.out.size)} · {it.dims}{' '}
                      <span className={`saving ${it.out.size > it.file.size ? 'worse' : ''}`}>
                        {it.out.size > it.file.size ? '+' : '−'}{Math.abs(Math.round((1 - it.out.size / it.file.size) * 100))}%
                      </span>
                    </>
                  )}
                  {it.status === 'working' && ' · working…'}
                  {it.status === 'error' && ' · could not read'}
                </div>
              </div>
              <div className="row">
                {it.out && <button className="btn small" onClick={() => downloadBlob(it.out!, it.outName!)}>Download</button>}
                <button
                  className="btn ghost small"
                  onClick={() => {
                    URL.revokeObjectURL(it.url);
                    setItems((xs) => xs.filter((x) => x.id !== it.id));
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
