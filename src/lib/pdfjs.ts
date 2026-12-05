import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface RenderedPage {
  pageIndex: number;
  thumb: string; // data URL
  width: number;
  height: number;
}

/** Render a small preview image for every page of a PDF. */
export async function renderThumbnails(
  bytes: Uint8Array,
  targetWidth = 220,
  onPage?: (p: RenderedPage) => void
): Promise<RenderedPage[]> {
  // pdf.js takes ownership of the buffer, so hand it a copy.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: RenderedPage[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: targetWidth / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const p = { pageIndex: i - 1, thumb: canvas.toDataURL('image/jpeg', 0.8), width: base.width, height: base.height };
      out.push(p);
      onPage?.(p);
      page.cleanup();
    }
  } finally {
    await doc.cleanup();
    await task.destroy();
  }
  return out;
}

/** Render every page to a canvas at a given resolution (for OCR and editing). */
export async function renderPages(
  bytes: Uint8Array,
  opts: { dpi: number; maxSide?: number },
  onPage: (canvas: HTMLCanvasElement, index: number, total: number, size: { width: number; height: number }) => Promise<void> | void
): Promise<number> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      let scale = opts.dpi / 72;
      const maxSide = opts.maxSide ?? 4000;
      scale = Math.min(scale, maxSide / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      await onPage(canvas, i - 1, doc.numPages, { width: base.width, height: base.height });
      page.cleanup();
    }
    return doc.numPages;
  } finally {
    await doc.cleanup();
    await task.destroy();
  }
}
