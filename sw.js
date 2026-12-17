try {
  importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
} catch (err) {
  console.warn("[SW] Falha ao carregar OneSignalSDK.sw.js:", err);
}

const STATIC_CACHE = "ftbjj-static-v7";
const RUNTIME_CACHE = "ftbjj-runtime-v7";

const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./config.js",
  "./manifest.json",
  "./fagnertateise_logo.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      for (const asset of ASSETS) {
        try {
          await cache.add(asset);
        } catch (err) {
          console.warn("[SW] Falha ao cachear asset inicial:", asset, err);
        }
      }
      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  const validCaches = new Set([STATIC_CACHE, RUNTIME_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !validCaches.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isOneSignalRequest(url) {
  return (
    url.pathname.includes("OneSignalSDK") ||
    url.hostname.includes("onesignal")
  );
}

function isAuthOrMutationRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.pathname.includes("/auth/")) return true;
  return false;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET") return;
  if (isOneSignalRequest(url)) return;
  if (isAuthOrMutationRequest(request, url)) return;

  // Navegação de páginas: tenta rede com fallback para index.html em cache
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put("./index.html", copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match("./index.html"))
        )
    );
    return;
  }

  // Arquivos da própria origem: network-first com fallback para cache estático ou runtime
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const targetCache = ASSETS.includes(`.${url.pathname}`) || url.pathname === "/"
              ? STATIC_CACHE
              : RUNTIME_CACHE;
            const copy = response.clone();
            caches.open(targetCache).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || Response.error())
        )
    );
  }
});