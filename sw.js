// Service worker: o painel abre offline com os últimos dados da página; preços e login sempre vêm da rede.
// Só arquivos do próprio site (mesma origem) passam por aqui: Supabase, fontes e CDN ficam de fora.
const CACHE = "cs2-v3";
const SHELL = ["./", "./index.html", "./plan.js", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(new URL(u, self.location.href), { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// rede primeiro (painel sempre atualizado); sem rede, a última cópia guardada.
// Uma cópia só por arquivo: o plan.js?v=<sha> novo apaga o anterior, senão o modo offline juntaria página nova com script antigo.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok && res.type === "basic") { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.delete(req, { ignoreSearch: true }).then(() => c.put(req, copy)))); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./index.html"))),
  );
});
