const CACHE = 'tt-v22';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './css/workout.css',
  './css/progression.css',
  './css/analytics.css',
  './js/analytics.js',
  './js/app.js',
  './js/store.js',
  './js/utils.js',
  './js/defaults.js',
  './js/data/powerbuilding-4d.js',
  './js/plan.js',
  './js/session.js',
  './js/progression.js',
  './js/ui/progression.js',
  './js/ui/workout-view.js',
  './js/ui/finish.js',
  './js/rest-notify.js',
  './js/power-order.js',
  './js/ui/rest-overlay.js',
  './js/ui/pr-actions.js',
  './js/charts.js',
  './js/performed.js',
  './js/ui/hoje.js',
  './js/ui/plano.js',
  './js/ui/consulta.js',
  './js/ui/exercise-details.js',
  './js/ui/cycle.js',
  './js/ui/evolucao.js',
  './js/ui/historico.js',
  './js/ui/config.js',
  './consulta/plano-treino.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isHtmlRequest(request) {
  if (request.mode === 'navigate') return true;
  const accept = request.headers.get('accept') || '';
  return request.method === 'GET' && accept.includes('text/html');
}

self.addEventListener('fetch', (e) => {
  if (isHtmlRequest(e.request)) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((cache) => {
              cache.put(e.request, clone);
            });
          }
          return res;
        })
        .catch(() =>
          caches.match(e.request).then((cached) =>
            cached || caches.match('./index.html') || caches.match('./')
          )
        )
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((cache) => cache.put(e.request, clone));
        }
        return res;
      });
    })
  );
});
