const CACHE_VERSION = "kalolsavam-live-pwa-v1";

const BYPASS_HOSTS = new Set([
  "firestore.googleapis.com",
  "firebase.googleapis.com",
  "identitytoolkit.googleapis.com",
  "securetoken.googleapis.com",
  "firebaseinstallations.googleapis.com",
  "firebasestorage.googleapis.com",
  "generativelanguage.googleapis.com",
  "apis.google.com",
  "accounts.google.com",
  "www.googleapis.com",
  "oauth2.googleapis.com"
]);

const CACHEABLE_CDN_HOSTS = new Set([
  "cdn.tailwindcss.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "www.gstatic.com"
]);

function getScopeRoot() {
  if (self.registration && self.registration.scope) {
    return self.registration.scope.endsWith("/")
      ? self.registration.scope
      : `${self.registration.scope}/`;
  }
  return self.location.href.replace(/[^/]*$/, "");
}

function scopedUrl(relativePath) {
  return new URL(relativePath, getScopeRoot()).href;
}

const PRECACHE_REL_PATHS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "./apple-touch-icon.png",
  "./pwa-192x192.png",
  "./pwa-512x512.png",
  "./pwa-maskable-512x512.png"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(
        PRECACHE_REL_PATHS.map(async (relPath) => {
          const target = scopedUrl(relPath);
          const response = await fetch(new Request(target, { cache: "reload" }));
          if (response && response.ok) {
            await cache.put(target, response);
          }
        })
      );
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION && key.startsWith("kalolsavam-live-pwa-"))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Never intercept live Firebase, Google Auth, or API traffic
  if (BYPASS_HOSTS.has(url.hostname)) return;

  const scopeRoot = getScopeRoot();
  const isSameOrigin = url.origin === self.location.origin;

  if (isSameOrigin && url.pathname.includes("/api/")) return;

  // Subpath-safe Navigation handling: Network-First, falling back to cached app shell
  if (request.mode === "navigate") {
    if (!request.url.startsWith(scopeRoot)) return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const indexTarget = scopedUrl("./index.html");
        const rootTarget = scopedUrl("./");
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok && networkResponse.type === "basic") {
            await cache.put(indexTarget, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cachedIndex = await cache.match(indexTarget);
          if (cachedIndex) return cachedIndex;
          const cachedRoot = await cache.match(rootTarget);
          if (cachedRoot) return cachedRoot;
          return new Response("Offline — please reconnect to load the latest festival updates.", {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        }
      })()
    );
    return;
  }

  // Same-origin static assets inside our scope -> Stale-While-Revalidate
  if (isSameOrigin && request.url.startsWith(scopeRoot)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then(async (response) => {
            if (response && response.ok && response.type === "basic") {
              await cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const networkResponse = await networkPromise;
        if (networkResponse) return networkResponse;
        return new Response("", { status: 504, statusText: "Offline" });
      })()
    );
    return;
  }

  // Trusted static CDN assets (Tailwind CDN, Google Fonts, Firebase ESM modules)
  if (CACHEABLE_CDN_HOSTS.has(url.hostname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then(async (response) => {
            if (response && (response.ok || response.type === "opaque")) {
              await cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const networkResponse = await networkPromise;
        if (networkResponse) return networkResponse;
        return new Response("", { status: 504, statusText: "Offline" });
      })()
    );
  }
});
