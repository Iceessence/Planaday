// Planaday Offline-First Service Worker (PD-009 / PF-05)
// Precaches core shell AND every build-versioned JS/CSS lazy studio chunk listed in /offline-manifest.json
// so previously unvisited workspaces open reliably when offline.
const CACHE_PREFIX = 'planaday-build-';
const FALLBACK_CACHE = 'planaday-build-5.0.0';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];

let activeBuildCacheName = FALLBACK_CACHE;

async function resolveBuildManifest() {
  let cacheName = FALLBACK_CACHE;
  let assets = [...CORE_ASSETS];
  try {
    const res = await fetch('/offline-manifest.json', { cache: 'no-store' });
    if (res.ok) {
      const manifest = await res.json();
      if (manifest && typeof manifest.buildId === 'string') {
        cacheName = `${CACHE_PREFIX}${manifest.buildId}`;
      }
      if (manifest && Array.isArray(manifest.assets)) {
        assets = Array.from(new Set([...CORE_ASSETS, ...manifest.assets]));
      }
    }
  } catch {
    // Fallback to CORE_ASSETS if manifest is unavailable (e.g. dev mode)
  }
  activeBuildCacheName = cacheName;
  return { cacheName, assets };
}

async function precacheBuildAssets() {
  const { cacheName, assets } = await resolveBuildManifest();
  const cache = await caches.open(cacheName);
  // Precache every chunk atomically (tolerating individual optional asset 404s without aborting shell install)
  await Promise.all(
    assets.map(async (url) => {
      try {
        const resp = await fetch(url, { cache: 'reload' });
        if (resp && resp.ok) {
          await cache.put(url, resp);
        }
      } catch {
        // ignore single missing dev asset
      }
    })
  );
  return cacheName;
}

async function cleanupOldBuildCaches() {
  if (activeBuildCacheName === FALLBACK_CACHE) {
    await resolveBuildManifest();
  }
  const keys = await caches.keys();
  const keep = activeBuildCacheName;
  await Promise.all(
    keys
      .filter((k) => k !== keep && (k.startsWith(CACHE_PREFIX) || k.startsWith('planaday-shell-')))
      .map((k) => caches.delete(k))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheBuildAssets().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(cleanupOldBuildCaches().then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never cache live sync/API endpoints, local Electron offline music streams, or desktop loopback probes
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/offline-music/') ||
    url.pathname.startsWith('/__planaday_')
  ) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Navigation / index.html: Network-First so newly deployed builds load immediately, falling back to cache offline
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(req)
        .then(async (res) => {
          if (res && res.ok && res.type === 'basic') {
            const cache = await caches.open(activeBuildCacheName);
            await cache.put(req, res.clone());
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match('/index.html')) || new Response('Offline', { status: 503 }))
    );
    return;
  }

  // Immutable content-hashed static assets: Cache-First with background fill
  // Imports and workers can add an Origin header that differs from the precache
  // request. Hashed build assets are identical for every same-origin caller.
  const matchOptions = url.pathname.startsWith('/assets/') ? { ignoreVary: true } : undefined;
  event.respondWith(
    caches.match(req, matchOptions).then(async (cached) => {
      if (cached) {
        if (url.pathname.startsWith('/alarm-sounds/') && req.headers.has('Range')) {
          const match = /^bytes=(\d+)-(\d*)$/i.exec(req.headers.get('Range'));
          if (match) {
            const bytes = await cached.arrayBuffer();
            const start = Number(match[1]);
            const end = match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
            if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
            return new Response(bytes.slice(start, end + 1), { status: 206, headers: {
              'Content-Type': 'audio/mpeg',
              'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
              'Content-Length': String(end - start + 1),
              'Accept-Ranges': 'bytes',
            } });
          }
        }
        return cached;
      }
      return fetch(req)
        .then(async (res) => {
          if (res && res.ok && res.status !== 206 && res.type === 'basic') {
            const cache = await caches.open(activeBuildCacheName);
            await cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => new Response('Offline — asset not yet cached', { status: 503 }));
    })
  );
});
