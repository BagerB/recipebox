const CACHE = 'recipebox-shell-v6';
const SHARE_DB = 'recipebox-share';

function saveSharedItem(item) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SHARE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('inbox');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('inbox', 'readwrite');
      tx.objectStore('inbox').put(item, 'latest');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.svg']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('recipebox-shell-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  // Android/Chrome installed-PWA share receiver. Keep the shared file locally
  // until the RecipeBox page consumes it; no upload happens automatically.
  if (request.method === 'POST' && url.origin === self.location.origin &&
      url.pathname.endsWith('/share-target/')) {
    event.respondWith((async () => {
      try {
        const form = await request.formData();
        const file = form.get('media');
        await saveSharedItem({
          title: form.get('title') || '',
          text: form.get('text') || '',
          url: form.get('url') || '',
          file: file && file.size ? file : null
        });
        return Response.redirect(new URL('./?shared=1', self.registration.scope), 303);
      } catch (error) {
        return Response.redirect(new URL('./?share-error=1', self.registration.scope), 303);
      }
    })());
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response && response.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        return (await caches.match('./index.html')) || Response.error();
      }
      return Response.error();
    }
  })());
});
