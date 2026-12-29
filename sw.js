const CACHE_NAME = 'dkschool-pwa-v88';
const CORE_ASSETS = [
  './',
  './index.html',
  './app.js?v=88',
  './offline-fallback.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // 0. Bypass large PDF files & Range requests so PDF.js streams pages natively (206 Partial Content)
  if (/\.pdf$/i.test(url.pathname) || req.headers.has('range')) {
    return;
  }

  // 1. Navigation / HTML / dynamic book catalog: Network-First so new versions & books appear immediately
  if (
    req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html') ||
    /\.html$/i.test(url.pathname) ||
    /\/books\/catalog\.json$/i.test(url.pathname)
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? (caches.match('./index.html') || caches.match('./')) : undefined)))
    );
    return;
  }

  // 2. Exams, WASM, cover images, versioned JS/CSS & icons: Instant Cache-First + background refresh (SWR)
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
