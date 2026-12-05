// Localdesk service worker. Generated at build time from sw-template.js;
// the build fills in the file list and version below (see vite.config.ts).
const VERSION = '__VERSION__';
const CACHE = `localdesk-${VERSION}`;
const PRECACHE = __PRECACHE__;
// Lookups use ignoreVary: some hosts send `Vary: Origin`, which would otherwise stop
// a module-script request (it carries an Origin header) from matching the saved copy.

// Install: download every page, script, style, font and icon up front, so every
// tool works offline even if the visitor has never opened it.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

// Activate: remove caches left by older versions.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('localdesk-') || k.startsWith('hearthkit-')) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Page loads: try the network for the newest version, fall back to the saved copy.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(async () => (await caches.match('./index.html', { ignoreSearch: true, ignoreVary: true })) || (await caches.match('./', { ignoreVary: true })) || Response.error())
    );
    return;
  }

  // Build files have a content hash in their name and never change: cache first.
  // OCR engine files are large and fixed per release: also cache first (saved on first use).
  if (url.pathname.includes('/assets/') || url.pathname.includes('/ocr/')) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
    return;
  }

  // Everything else (icons, manifest): network first, cache as fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true, ignoreVary: true }))
  );
});
