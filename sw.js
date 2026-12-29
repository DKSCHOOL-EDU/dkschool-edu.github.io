const CACHE_NAME = 'dkschool-pwa-v93';
const BOOKS_OFFLINE_CACHE = 'dkschool-books-offline-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './app.js?v=93',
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
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== BOOKS_OFFLINE_CACHE)
          .map((k) => caches.delete(k))
      ))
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

  // 0. PDF files: if user saved book offline and network fails, serve from BOOKS_OFFLINE_CACHE; otherwise stream natively (HTTP 206 Range)
  if (/\.pdf$/i.test(url.pathname) || req.headers.has('range')) {
    if (/\.pdf$/i.test(url.pathname) && !req.headers.has('range')) {
      event.respondWith(
        caches.open(BOOKS_OFFLINE_CACHE)
          .then((c) => c.match(req, { ignoreSearch: true }))
          .then((hit) => hit || fetch(req))
      );
    }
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

  // 2. Exams, WASM, cover images, avatars, versioned JS/CSS & icons: Cache-First SWR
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
