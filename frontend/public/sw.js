// Retirement script for browsers still controlled by /sw.js on this origin.
// AirCheck does not register a worker. Returning 404 would leave the old one active.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))

async function removeCachedPages(cache) {
  for (const request of await cache.keys()) {
    const url = new URL(request.url)
    if (url.origin !== self.location.origin || !['/', '/simulator', '/simulator/'].includes(url.pathname)) continue
    const response = await cache.match(request, { ignoreVary: true })
    if (!response?.headers.get('Content-Type')?.includes('text/html')) continue
    const html = await response.text()
    if (!html.includes('AirCheck') || !html.includes('/_next/static/')) continue

    await cache.delete(request, { ignoreVary: true })
    // Drop only the stand entry bundles referenced by this obsolete document.
    for (const [path] of html.matchAll(/\/_next\/static\/chunks\/app\/simulator\/page-[a-f0-9]+\.js/g)) {
      await cache.delete(path, { ignoreVary: true })
    }
  }
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const names = await caches.keys()
      await Promise.allSettled(names.map(async name => removeCachedPages(await caches.open(name))))
    } finally {
      // No fetch handler and no registration left for subsequent navigations.
      await self.registration.unregister()
    }
  })())
})
