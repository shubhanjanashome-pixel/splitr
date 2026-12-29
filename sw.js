/* =========================================================
   Splitr Service Worker (sw.js)
   Caches the app shell so Splitr can install and open offline.
   Always skips /api/* so live backend data stays fresh.
   ========================================================= */

const CACHE_NAME = "splitr-v3-shell-12";
const APP_SHELL = [
  "./",
  "./index.html",
  "./login.html",
  "./style.css?v=19",
  "./app.js?v=19",
  "./manifest.json",
  "./icon.svg",
];

// Install: download and save core files
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

// Activate: clean up any older cache versions
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

// Fetch: network-first for API, cache-fallback for app shell
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never cache backend API calls or non-GET requests
  if (event.request.method !== "GET" || url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        // Save a fresh copy into cache when online
        if (networkResponse && networkResponse.ok) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkResponse;
      })
      .catch(() => caches.match(event.request))
  );
});
