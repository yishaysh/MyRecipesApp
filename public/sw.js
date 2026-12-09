const CACHE_VERSION = 'v2.5.5 (Build 69)';
const SW_REV = 'firstinstall1';
const CACHE_NAME = 'my-recipes-' + SW_REV + '-' + CACHE_VERSION.replace(/[^a-zA-Z0-9._-]+/g, '-');
const APP_SHELL_URLS = [
  '/app',
  '/app/',
  '/index.html',
  '/manifest.webmanifest?v=sage1',
  '/icon-192.png?v=sage1',
  '/icon-512.png?v=sage1',
  '/brand/logo-sage.svg?v=sage1',
  '/favicon.png?v=sage1',
  '/exit-confirm.js',
  '/cooking-tray.js',
  '/ingredient-substitutions-data.js',
  '/ingredient-substitutions.js',
  '/cooking-ingredients-merge.js',
  '/ios-install-guide.js',
  '/first-run-install-prompt.js',
  '/cooking-timers.js',
  '/cooking-timers-alert.js',
  '/cooking-timers-ui.js',
  '/img/ios-install/ios-install-step1-light.png',
  '/img/ios-install/ios-install-step2-light.png',
  '/img/ios-install/ios-install-step3-light.png',
  '/img/ios-install/ios-install-step1-dark.png',
  '/img/ios-install/ios-install-step2-dark.png',
  '/img/ios-install/ios-install-step3-dark.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS)).catch((err) => {
      console.warn('[SW] Precache failed:', err);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('my-recipes-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data && event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Immutable custom recipe photos have unique random keys — cache-first for fast repeat loads
  if (url.pathname.startsWith('/api/v1/media/custom/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone()).catch(() => { });
            }
            return res;
          });
        })
      )
    );
    return;
  }

  // Never cache API, extraction, billing, auth, share links, or store redirect requests
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/billing/') ||
    url.pathname.startsWith('/s/') ||
    url.pathname.startsWith('/go/')
  ) return;
  if (url.pathname === '/sw.js') return;

  // Never serve stale cache for share-target; always hit network (with offline app-shell fallback)
  if (url.pathname === '/app/share-target') {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).catch(() => caches.match('/app'))
    );
    return;
  }

  // Network-first for HTML / navigation / app shell / dynamic ESM modules so deployed version is always fresh
  const isNavigation =
    req.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/app' ||
    url.pathname === '/app/' ||
    url.pathname === '/welcome-guide.js' ||
    url.pathname === '/pantry-search-engine.js' ||
    url.pathname === '/pantry-search-ui.js' ||
    url.pathname === '/group-suggestions-engine.js' ||
    url.pathname === '/group-suggestions-sheet.js' ||
    url.pathname === '/organize-book-ui.js' ||
    url.pathname === '/recipe-ratings-ui.js' ||
    url.pathname === '/library-swipe-track.js' ||
    url.pathname === '/neutral-placeholder.js' ||
    url.pathname === '/custom-photo.js' ||
    url.pathname === '/exit-confirm.js' ||
    url.pathname === '/cooking-tray.js' ||
    url.pathname === '/ingredient-substitutions-data.js' ||
    url.pathname === '/ingredient-substitutions.js' ||
    url.pathname === '/cooking-ingredients-merge.js' ||
    url.pathname === '/ios-install-guide.js' ||
    url.pathname === '/first-run-install-prompt.js' ||
    url.pathname === '/cooking-timers.js' ||
    url.pathname === '/cooking-timers-alert.js' ||
    url.pathname === '/cooking-timers-ui.js' ||
    url.pathname.endsWith('.html');

  if (isNavigation) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => { });
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/app')))
    );
    return;
  }

  // Stale-While-Revalidate for icon and brand assets so updated icons are never stuck
  const isIconOrBrand =
    url.pathname.startsWith('/brand/') ||
    url.pathname.startsWith('/img/ios-install/') ||
    url.pathname === '/favicon.png' ||
    url.pathname === '/icon-192.png' ||
    url.pathname === '/icon-512.png' ||
    url.pathname === '/icon-512-maskable.png' ||
    url.pathname.startsWith('/apple-touch-icon');

  if (isIconOrBrand) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const networkFetch = fetch(req, { cache: 'no-cache' })
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone()).catch(() => { });
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // Cache-first for static assets (manifest, hashed bundles)
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => { });
          }
          return res;
        })
        .catch(() => cached);
    })
  );
});
