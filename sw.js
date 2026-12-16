const CACHE_NAME = "enhighlighter-web-550647cbdc17";
const ASSETS = [
  "./",
  "THIRD_PARTY_LICENSES.txt",
  "assets/icon-128.png",
  "assets/icon-16.png",
  "assets/icon-32.png",
  "assets/icon-48.png",
  "background.js",
  "core.js",
  "i18n.js",
  "index.html",
  "lexicon-data.js",
  "lexicon-details-data.js",
  "lexicon.js",
  "library-cards.js",
  "library-editor.js",
  "library-main.js",
  "library-settings.js",
  "library-similar.js",
  "library-tags.js",
  "library-transfer.js",
  "library.js",
  "licenses.html",
  "manifest.webmanifest",
  "morphology-rules.js",
  "morphology.js",
  "notebook-export.js",
  "notebook.js",
  "privacy.html",
  "ui.css",
  "web-messages.js",
  "web-shim.js"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith("enhighlighter-web-") && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const response = await fetch(req);
      if (response && response.ok && response.type === "basic") {
        await cache.put(req, response.clone());
      }
      return response;
    } catch (error) {
      if (req.mode === "navigate") {
        const fallback = await cache.match("./");
        if (fallback) return fallback;
      }
      throw error;
    }
  })());
});
