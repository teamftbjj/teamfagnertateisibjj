const CACHE = "ftbjj-v4";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./config.js",
  "./manifest.json",
  "./fagnertateise_logo.png"
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS))
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;

  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, clone));
        }
        return res;
      })
      .catch(() =>
        caches.match(requestOrUrl(e.request)).then((cached) => cached || caches.match("./index.html"))
      )
  );
});

function requestOrUrl(req) {
  return req;
}

self.addEventListener("push", (e) => {
  let dados = {
    title: "Fagner Tateisi BJJ",
    body: "Você tem uma nova atualização no aplicativo.",
    url: "./"
  };

  if (e.data) {
    try {
      const payload = e.data.json();
      dados.title = payload.title || dados.title;
      dados.body = payload.body || payload.message || dados.body;
      dados.url = payload.url || "./";
    } catch (_) {
      dados.body = e.data.text() || dados.body;
    }
  }

  e.waitUntil(
    self.registration.showNotification(dados.title, {
      body: dados.body,
      icon: "./fagnertateise_logo.png",
      badge: "./fagnertateise_logo.png",
      data: { url: dados.url }
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const destino = e.notification.data?.url || "./";

  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(destino);
      }
    })
  );
});