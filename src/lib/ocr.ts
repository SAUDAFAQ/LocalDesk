/*
 * OCR with tesseract.js, fully self-hosted: the worker, WebAssembly engine and language data
 * are served from this site (see vite.config.ts), never from a CDN.
 */
import { createWorker, OEM, type Worker } from 'tesseract.js';

export type OcrLang = 'eng' | 'deu' | 'deu+eng';

const url = (p: string) => new URL(p, document.baseURI).href;

let current: { lang: OcrLang; worker: Promise<Worker> } | null = null;

/** One worker per language setting, reused across pages and files. */
export function getWorker(lang: OcrLang, onProgress?: (status: string, p: number) => void): Promise<Worker> {
  if (current?.lang === lang) return current.worker;
  current?.worker.then((w) => w.terminate()).catch(() => {});
  const worker = createWorker(lang.split('+'), OEM.LSTM_ONLY, {
    // worker-wrap.js maps "<lang>.traineddata.gz" to the ".wasm" name we serve (see vite.config.ts).
    workerPath: url('./ocr/worker-wrap.js'),
    corePath: url('./ocr/core/'),
    langPath: url('./ocr/lang/'),
    gzip: true,
    workerBlobURL: false,
    cacheMethod: 'none', // the service worker caches the files instead of IndexedDB
    logger: (m: { status: string; progress: number }) => onProgress?.(m.status, m.progress),
  });
  current = { lang, worker };
  worker.catch(() => { if (current?.worker === worker) current = null; });
  return worker;
}

export interface PageResult {
  text: string;
  confidence: number;
  pdf?: Uint8Array; // single-page searchable PDF: the image plus an invisible text layer
}

export async function recognize(worker: Worker, image: HTMLCanvasElement | Blob, wantPdf: boolean): Promise<PageResult> {
  const r = await worker.recognize(image, {}, { text: true, pdf: wantPdf });
  const pdf = (r.data as unknown as { pdf?: number[] | null }).pdf;
  return { text: r.data.text, confidence: r.data.confidence, pdf: pdf ? new Uint8Array(pdf) : undefined };
}
