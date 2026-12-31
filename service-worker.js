// KL's Watch Cabinet service worker.
// Relative paths so it works under a GitHub Pages sub-path
// (e.g. /watch-inventory-pwa/) as well as at a domain root.
const CACHE_NAME = 'kl-watch-cabinet-v11';
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json'
];

self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
    );
    self.skipWaiting();
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keyList) => Promise.all(
            keyList.map((key) => (key !== CACHE_NAME ? caches.delete(key) : undefined))
        ))
    );
    self.clients.claim();
});

self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);
    // Only handle same-origin GET requests; let everything else
    // (exchange-rate API, etc.) go straight to the network.
    if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;

    const isCode = e.request.mode === 'navigate' ||
        /\.(?:html|js|css)$/.test(url.pathname);

    if (isCode) {
        // Network-first for HTML/JS/CSS so updates are picked up
        // immediately; fall back to cache when offline.
        e.respondWith(
            fetch(e.request)
                .then((response) => {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
                    return response;
                })
                .catch(() => caches.match(e.request)
                    .then((cached) => cached || caches.match('./index.html')))
        );
    } else {
        // Cache-first for static assets (icons, logo, manifest).
        e.respondWith(
            caches.match(e.request).then((cached) => cached || fetch(e.request)
                .then((response) => {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
                    return response;
                }))
        );
    }
});
