/* Breadfast Stock Take service worker: app shell offline + background sync trigger.
   Supabase / API traffic is never cached (different origin, skipped below). */
const VERSION = 'v4'; // bump to drop the old hashed-asset cache after a release
const STATIC = `bf-static-${VERSION}`;
const PAGES = `bf-pages-${VERSION}`;
const SHELL = ['/', '/count/', '/recount/', '/logo.png', '/watermark.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PAGES).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![STATIC, PAGES].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch Supabase / fonts

  // hashed build assets never change -> cache first
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(STATIC).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // pages: network first (always fresh when online), cached copy when offline
  if (req.mode === 'navigate' || req.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(PAGES).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(async () => {
          const c = await caches.open(PAGES);
          return (await c.match(req, { ignoreSearch: true })) || (await c.match('/')) || Response.error();
        }),
    );
    return;
  }

  // other same-origin files (icons, manifest): stale-while-revalidate
  event.respondWith(
    caches.open(PAGES).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((res) => {
        if (res.ok) c.put(req, res.clone());
        return res;
      }).catch(() => hit);
      return hit || net;
    }),
  );
});

// Background Sync: wake the open app so it flushes the queue (queue itself lives in IndexedDB)
self.addEventListener('sync', (event) => {
  if (event.tag === 'flush-counts') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'flush' }))),
    );
  }
});
