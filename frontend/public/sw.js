/**
 * BhashaSetu AI — Offline App-Shell Service Worker
 *
 * Scope & Privacy Guarantees:
 * - Precaches core app-shell routes, manifest, and icons.
 * - Uses cache-first for static immutable assets (`_next/static`, fonts, CSS, icons).
 * - Uses network-first with cached `/` fallback for HTML navigations so deploys stay fresh.
 * - NEVER caches `/api/*`, `/health`, cross-origin API calls, non-200 responses, or PII.
 * - ChapterBundle JSON and `/api/chapters/.../audio.opus` stay exclusively in
 *   IndexedDB (`bhashasetu-offline-db`).
 */

const SHELL_CACHE = "bhashasetu-shell-v1";
const ASSET_CACHE = "bhashasetu-assets-v1";
const ALLOWED_CACHES = new Set([SHELL_CACHE, ASSET_CACHE]);

const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

const STATIC_EXT_RE =
  /\.(?:css|js|mjs|woff2?|ttf|otf|svg|png|jpe?g|webp|ico|webmanifest)$/i;

const STATIC_FONT_ORIGINS = new Set([
  "https://fonts.googleapis.com",
  "https://fonts.gstatic.com",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(url, { cache: "no-cache" });
            if (response.ok) {
              await cache.put(url, response);
            }
          } catch {
            // Skip transient precache failure so SW installation still succeeds.
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !ALLOWED_CACHES.has(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheableStaticResponse(response) {
  return (
    response &&
    response.ok &&
    response.status === 200 &&
    (response.type === "basic" || response.type === "cors")
  );
}

function isStaticAsset(url) {
  if (url.pathname.startsWith("/_next/static/")) {
    return true;
  }
  if (url.pathname.startsWith("/api/") || url.pathname === "/health") {
    return false;
  }
  return STATIC_EXT_RE.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;

  // Never intercept cross-origin API calls (e.g. Render backend, Sarvam, analytics).
  // Allow only static Google Fonts assets as read-only cache-first.
  if (!isSameOrigin) {
    if (STATIC_FONT_ORIGINS.has(url.origin)) {
      event.respondWith(
        (async () => {
          const cache = await caches.open(ASSET_CACHE);
          const cached = await cache.match(request);
          if (cached) {
            return cached;
          }
          const network = await fetch(request);
          if (isCacheableStaticResponse(network)) {
            cache.put(request, network.clone());
          }
          return network;
        })()
      );
    }
    return;
  }

  // Never intercept API endpoints or chapter Opus audio; those belong in IndexedDB.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/health" ||
    url.pathname.endsWith(".opus")
  ) {
    return;
  }

  // App-shell HTML navigations: network-first with cached "/" offline fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const network = await fetch(request);
          if (network.ok && network.status === 200) {
            cache.put(request, network.clone());
          }
          return network;
        } catch {
          return (
            (await cache.match(request)) ||
            (await cache.match("/")) ||
            new Response("Offline — cached app shell unavailable.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        }
      })()
    );
    return;
  }

  // Same-origin static assets (_next/static, KaTeX CSS, icons, manifest): cache-first.
  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const cached = await cache.match(request);
        if (cached) {
          return cached;
        }
        try {
          const network = await fetch(request);
          if (isCacheableStaticResponse(network)) {
            cache.put(request, network.clone());
          }
          return network;
        } catch {
          const shellCache = await caches.open(SHELL_CACHE);
          const shellFallback = await shellCache.match(request);
          if (shellFallback) {
            return shellFallback;
          }
          return Response.error();
        }
      })()
    );
  }
});
