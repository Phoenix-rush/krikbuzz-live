// Cache a small, public read-only scorecard. All API and authenticated traffic bypasses this worker.
const STATIC = 'kb-public-v1';
const SCORE = 'kb-score-v1';
const files = [
  '/offline.html',
  '/offline.css',
  '/offline.js',
  '/mark.svg',
  '/kb-192.png',
  '/kb-512.png',
  '/manifest.webmanifest',
];
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC);
      await cache.addAll(files);
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('kb-public-') && key !== STATIC) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
    e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')));
  } else if (files.includes(url.pathname)) {
    e.respondWith(caches.match(url.pathname).then((r) => r || fetch(e.request)));
  }
});
let saves = Promise.resolve();
self.addEventListener('message', (e) => {
  const card = e.data;
  if (card?.type !== 'scorecard' || !Number.isSafeInteger(card.seq)) return;
  saves = saves
    .catch(() => {})
    .then(async () => {
      const cache = await caches.open(SCORE);
      const old = await cache.match('/saved-score');
      if (old && (await old.json()).seq >= card.seq) return;
      await cache.put('/saved-score', Response.json(card));
    });
  e.waitUntil(saves);
});
self.addEventListener('push', (event) => {
  let value = {};
  try {
    value = event.data.json();
  } catch {}
  event.waitUntil(
    self.registration.showNotification(value.title || 'Wicket!', {
      body: value.body || 'Open the match centre for the score.',
      icon: '/kb-192.png',
      tag: value.tag || 'krikbuzz-wicket',
      silent: true,
    }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      for (const client of await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })) {
        if (new URL(client.url).origin === self.location.origin) return client.focus();
      }
      return self.clients.openWindow('/');
    })(),
  );
});
