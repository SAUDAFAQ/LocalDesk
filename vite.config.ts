import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createReadStream } from 'node:fs';

/**
 * Generates dist/sw.js with a precache list of every file the build produced,
 * so all tools are saved for offline use on the first visit. The list is
 * rebuilt on every `npm run build`, so new tools are included automatically.
 */
function offlinePrecache(): Plugin {
  return {
    name: 'localdesk-offline-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      // index.html is emitted by Vite after this hook runs, so list it explicitly.
      const files = new Set<string>(['./', './index.html']);

      // A .woff that has a .woff2 twin is a fallback modern browsers never fetch: skip it.
      // A .woff with no twin (the converter's fonts) is needed and stays in.
      const stem = (n: string) => n.replace(/-[\w-]{8}\.woff2?$/, '');
      const woff2Stems = new Set(Object.keys(bundle).filter((n) => n.endsWith('.woff2')).map(stem));
      for (const name of Object.keys(bundle)) {
        if (name.endsWith('.map') || name.startsWith('ocr/')) continue; // OCR: cached on first use
        if (name.endsWith('.woff') && woff2Stems.has(stem(name))) continue;
        files.add(`./${name}`);
      }

      // Files copied from public/ are not part of the bundle; list them from disk.
      const walk = (dir: string): string[] =>
        readdirSync(dir).flatMap((f) => {
          const p = join(dir, f);
          return statSync(p).isDirectory() ? walk(p) : [p];
        });
      for (const p of walk('public')) files.add(`./${relative('public', p).split('\\').join('/')}`);

      const list = [...files].sort();
      const version = createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 10);
      const source = readFileSync('sw-template.js', 'utf8')
        .replace('const PRECACHE = __PRECACHE__;', `const PRECACHE = ${JSON.stringify(list, null, 2)};`)
        .replace("const VERSION = '__VERSION__';", `const VERSION = '${version}';`);

      // Fail the build loudly rather than ship a worker that silently doesn't run.
      if (source.includes('__PRECACHE__') || source.includes('__VERSION__')) {
        this.error('sw-template.js placeholders were not replaced');
      }
      try {
        new Function(source);
      } catch (e) {
        this.error(`Generated sw.js is not valid JavaScript: ${(e as Error).message}`);
      }

      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/**
 * OCR engine files (tesseract.js worker, WebAssembly core, English + German language data),
 * served from our own site instead of a CDN so OCR works on internal networks and offline.
 * They are large (~15 MB), so they are NOT precached: the service worker saves them the
 * first time someone uses OCR.
 */
const OCR_FILES: Record<string, string> = {
  'ocr/worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'ocr/core/tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'ocr/core/tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  // Language data (gzipped). Served under a .wasm name on purpose: some hosts, including the
  // Claude preview, refuse unknown types like .gz, while .wasm is passed through byte for byte.
  'ocr/lang/eng.traineddata.wasm': 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  'ocr/lang/deu.traineddata.wasm': 'node_modules/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz',
};

// Tiny wrapper around the tesseract.js worker: it asks for "<lang>.traineddata.gz", which we
// serve as "<lang>.traineddata.wasm" (see above), so rewrite those requests before loading it.
const OCR_WORKER_WRAPPER = `const f = self.fetch.bind(self);
self.fetch = (input, init) => {
  const u = typeof input === 'string' ? input : input.url;
  return f(u.replace(/\\.traineddata\\.gz(\\?.*)?$/, '.traineddata.wasm$1'), init);
};
importScripts('./worker.min.js');
`;

function ocrAssets(): Plugin {
  return {
    name: 'localdesk-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0].replace(/^\//, '');
        if (path === 'ocr/worker-wrap.js') {
          res.setHeader('Content-Type', 'text/javascript');
          return res.end(OCR_WORKER_WRAPPER);
        }
        const src = OCR_FILES[path];
        if (!src) return next();
        res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'application/wasm');
        createReadStream(src).pipe(res);
      });
    },
    generateBundle() {
      for (const [fileName, src] of Object.entries(OCR_FILES)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(src) });
      }
      this.emitFile({ type: 'asset', fileName: 'ocr/worker-wrap.js', source: OCR_WORKER_WRAPPER });
    },
  };
}

// base: './' keeps every asset path relative, so the built site works from any
// folder or sub-path (GitHub Pages, Netlify, a file server...).
export default defineConfig({
  base: './',
  plugins: [react(), ocrAssets(), offlinePrecache()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
