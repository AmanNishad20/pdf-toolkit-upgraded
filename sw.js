/* ==========================================================================
   PDFSmith service worker — app shell offline, lazy cache for extras
   Bump VERSION when you deploy new files.
   ========================================================================== */
var VERSION = 'pdfsmith-v1.0.0';
var SHELL = VERSION + '-shell';
var RUNTIME = VERSION + '-runtime';

var PRECACHE = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/engine.js',
  './manifest.webmanifest',
  './vendor/pdf-lib.min.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/jszip.min.js',
  './icons/favicon.svg',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/plus-jakarta-sans-latin-400-normal.woff2',
  './fonts/plus-jakarta-sans-latin-500-normal.woff2',
  './fonts/plus-jakarta-sans-latin-600-normal.woff2',
  './fonts/plus-jakarta-sans-latin-700-normal.woff2',
  './fonts/bricolage-grotesque-latin-600-normal.woff2',
  './fonts/bricolage-grotesque-latin-700-normal.woff2',
  './fonts/bricolage-grotesque-latin-800-normal.woff2'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (cache) {
      return cache.addAll(PRECACHE.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== SHELL && key !== RUNTIME) { return caches.delete(key); }
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data === 'skip-waiting') { self.skipWaiting(); }
});

function isCacheable(response) {
  return response && response.ok && (response.type === 'basic' || response.type === 'default');
}

/* Serve from cache first, refresh quietly in the background. */
function staleWhileRevalidate(event, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(event.request).then(function (cached) {
      var network = fetch(event.request).then(function (response) {
        if (isCacheable(response)) { cache.put(event.request, response.clone()); }
        return response;
      }).catch(function () { return null; });

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network.then(function (response) {
        if (response) { return response; }
        return new Response('Offline and not cached.', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain' }
        });
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') { return; }

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) { return; }

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(SHELL).then(function (cache) {
        return cache.match('./index.html').then(function (cached) {
          var network = fetch(request).then(function (response) {
            if (isCacheable(response)) { cache.put('./index.html', response.clone()); }
            return response;
          }).catch(function () { return null; });
          if (cached) {
            event.waitUntil(network);
            return cached;
          }
          return network.then(function (response) { return response || cached; });
        });
      })
    );
    return;
  }

  event.respondWith(staleWhileRevalidate(event, SHELL));
});
