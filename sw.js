/**
 * CableTrayRoute Service Worker
 *
 * Strategy:
 *  - Shell assets (CSS, fonts, icons) are cached on install for instant loads and
 *    served stale-while-revalidate: the cached copy answers at once and the
 *    network copy replaces it for the next load. style.css is not fingerprinted,
 *    so a cache-first copy would otherwise outlive every deploy.
 *  - HTML navigation requests use network-first so users always get fresh pages
 *    when online, falling back to the offline page when the network is gone.
 *  - API requests bypass the cache entirely.
 */

const CACHE_NAME = 'ctr-shell-v5';

// Core shell assets to pre-cache on install.
// Includes all icons referenced by navigation.js so the sidebar renders correctly offline,
// plus manifest.json so the PWA manifest is available when the device goes offline.
const PRECACHE_PATHS = [
  'offline.html',
  // Script for the offline page (Retry button, auto-reload); pages carry no inline script.
  'src/page-scripts/offlinePage.js',
  'style.css',
  'manifest.json',
  'icons/favicon.svg',
  // Workflow section icons
  'icons/route.svg',
  'icons/cable.svg',
  'icons/raceway.svg',
  'icons/ductbank.svg',
  'icons/tray.svg',
  'icons/conduit.svg',
  'icons/oneline.svg',
  'icons/equipment.svg',
  'icons/panel.svg',
  // Studies section icons
  'icons/Motor.svg',
  'icons/load.svg',
  'icons/components/Breaker.svg',
  'icons/components/TextBox.svg',
  'icons/components/MCC.svg',
  // Toolbar icons used in navigation and settings
  'icons/toolbar/validate.svg',
  'icons/toolbar/settings.svg',
  'icons/toolbar/help.svg',
  'icons/toolbar/folder.svg',
  'icons/toolbar/grid.svg',
  'icons/toolbar/grid-size.svg',
  'icons/toolbar/copy.svg',
  'icons/toolbar/connect.svg',
  'icons/toolbar/dimension.svg',
  'icons/toolbar/export.svg',
  'icons/toolbar/import.svg',
];
const PRECACHE_URLS = PRECACHE_PATHS.map(path => new URL(path, self.registration.scope).href);
const PRECACHE_PATH_SET = new Set(
  PRECACHE_PATHS.map(path => new URL(path, self.registration.scope).pathname)
);
const OFFLINE_URL = new URL('offline.html', self.registration.scope).href;

// Install: cache shell assets.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

// Activate: remove old cache versions.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// Stale-while-revalidate: answer from the cache when possible, and refresh the
// cached copy from the network so the next load gets the deployed version.
function staleWhileRevalidate(event) {
  const { request } = event;
  const network = fetch(request).then(response => {
    if (response && response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
    }
    return response;
  });
  return caches.match(request).then(cached => {
    if (cached) {
      event.waitUntil(network.catch(() => undefined));
      return cached;
    }
    return network;
  });
}

// Fetch: network-first for navigation, stale-while-revalidate for shell assets, bypass for API.
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept API or cross-origin requests.
  if (url.pathname.startsWith('/api/') || url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: network-first, fall back to offline.html in this scope.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL))
    );
    return;
  }

  // Shell assets: stale-while-revalidate.
  if (PRECACHE_PATH_SET.has(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event));
    return;
  }
});
