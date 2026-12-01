const CACHE_NAME = 'cocina-pos-pwa-v2';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(APP_SHELL);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys
          .filter(function(k) { return k !== CACHE_NAME; })
          .map(function(k) { return caches.delete(k); })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', function(event) {
  const req = event.request;
  const url = new URL(req.url);

  // Nunca cachear llamadas a la API externa (Apps Script / Google) ni peticiones POST
  if (req.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Navegación (incluso con parámetros ?api=...&clave=...): devolver index.html desde caché si no hay red
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(function(networkResp) {
          const copy = networkResp.clone();
          caches.open(CACHE_NAME).then(function(c) { c.put('./index.html', copy); });
          return networkResp;
        })
        .catch(function() {
          return caches.match('./index.html');
        })
    );
    return;
  }

  // Cache-first para archivos estáticos de la app (arranque instantáneo sin internet)
  event.respondWith(
    caches.match(req).then(function(cached) {
      if (cached) {
        // Actualizar en segundo plano si hay internet
        fetch(req).then(function(fresh) {
          if (fresh && fresh.ok) {
            caches.open(CACHE_NAME).then(function(c) { c.put(req, fresh); });
          }
        }).catch(function() {});
        return cached;
      }
      return fetch(req).then(function(resp) {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then(function(c) { c.put(req, copy); });
        }
        return resp;
      });
    })
  );
});
