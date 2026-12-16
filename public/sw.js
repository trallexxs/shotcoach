/**
 * ShotCoach service worker — makes the site installable as an app and lets
 * it open without internet (you can still record; AI tips need a connection).
 *
 * Strategy: network first, cache as backup. You always get the newest
 * version when online; the last saved copy is used when offline.
 * AI requests (/api/…) are never cached.
 */

const CACHE = "shotcoach-v9";

const APP_SHELL = [
  "/app",
  "/styles.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/js/app.js",
  "/js/i18n.js",
  "/js/voice.js",
  "/js/mic.js",
  "/js/frames.js",
  "/js/icons.js",
  "/js/recorder.js",
  "/js/library.js",
  "/js/library-ui.js",
  "/js/install.js",
  "/js/account.js",
  "/js/fx.js",
  "/js/photo.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/admin") ||
    url.pathname === "/js/admin.js"
  ) {
    return; // let the browser handle it normally (AI calls, admin page)
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") return caches.match("/app");
        return Response.error();
      }),
  );
});
