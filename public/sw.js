// Opens the game quickly after the first visit. Pages come from the network first, so an update is never missed;
// files whose name changes with their content come from the phone.
const CACHE = 'house-titans-1';
const KEEP = 260;
const FIXED = /\/(assets|wasm\/[\d.]+|models|icons|house\/\d+)\//;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('house-titans-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

async function store(request, response) {
  if (response.status !== 200) return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
    // Files of earlier versions leave in the order they came.
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - KEEP)).map((k) => cache.delete(k)));
  } catch { /* no room: the network still works */ }
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (FIXED.test(url.pathname)) {
    e.respondWith((async () => {
      const known = await caches.match(request);
      if (known) return known;
      const fresh = await fetch(request);
      e.waitUntil(store(request, fresh.clone()));
      return fresh;
    })());
  } else if (request.mode === 'navigate') {
    const page = url.origin + url.pathname;
    e.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        e.waitUntil(store(page, fresh.clone()));
        return fresh;
      } catch (error) {
        const known = await caches.match(page);
        if (known) return known;
        throw error;
      }
    })());
  }
});
