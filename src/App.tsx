import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Privacy from './pages/Privacy';
import ComingSoon from './pages/ComingSoon';
import NotFound from './pages/NotFound';
import { TOOLS } from './tools/registry';

// Each tool is its own chunk, so heavy libraries (pdf.js, pdf-lib) load only when needed.
const pages: Record<string, React.LazyExoticComponent<() => React.JSX.Element>> = {
  'pdf-studio': lazy(() => import('./tools/PdfStudio')),
  'images-to-pdf': lazy(() => import('./tools/ImagesToPdf')),
  convert: lazy(() => import('./tools/ConvertStudio')),
  'pdf-sign': lazy(() => import('./tools/SignStamp')),
  compress: lazy(() => import('./tools/CompressStudio')),
  ocr: lazy(() => import('./tools/OcrStudio')),
  vault: lazy(() => import('./tools/FileVault')),
  'image-optimizer': lazy(() => import('./tools/ImageOptimizer')),
  qr: lazy(() => import('./tools/QrStudio')),
};

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<div className="loading">Loading tool…</div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/privacy" element={<Privacy />} />
          {TOOLS.map((t) => {
            const Page = pages[t.slug];
            return (
              <Route
                key={t.slug}
                path={`/${t.slug}`}
                element={Page ? <Page /> : <ComingSoon slug={t.slug} />}
              />
            );
          })}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
