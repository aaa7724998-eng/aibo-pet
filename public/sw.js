const CACHE_NAME = 'aibo-pet-static-v2'
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons.svg',
  './vendor/pixi.min.js',
  './vendor/live2dcubismcore.min.js',
  './vendor/cubism4.min.js',
  './models/ug/icon.png',
  './models/ug/ugofficial.model3.json',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // Only handle same-origin static assets; always bypass external AI / weather / OSM APIs
  if (url.origin !== self.location.origin) return

  const isHeavyStaticAsset =
    url.pathname.includes('/vendor/') ||
    url.pathname.includes('/models/') ||
    url.pathname.includes('/assets/')

  if (isHeavyStaticAsset) {
    // Cache-first for immutable hashed bundles, Live2D runtime & model files
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone()
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
      })
    )
    return
  }

  // Network-first with cache fallback for HTML / manifest shell
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  )
})
