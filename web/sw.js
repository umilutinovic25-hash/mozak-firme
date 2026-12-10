// Caches only the app shell. Answers, sources and briefings are never cached: company data must not
// stay on a phone. Offline, API calls get a clear message instead of a hanging spinner.
const SHELL = "mozak-shell-v5";
const FILES = ["/", "/index.html", "/styles.css", "/extras.css", "/more.css", "/nocu.css", "/ux.css", "/app.js", "/extras.js", "/more.js", "/ux.js", "/manifest.webmanifest", "/icon-192.png",
  "/fonts/plex-latin-400.woff2", "/fonts/plex-latin-600.woff2", "/fonts/plex-latin-ext-400.woff2", "/fonts/plex-latin-ext-600.woff2"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    e.respondWith(fetch(e.request).catch(() => new Response(JSON.stringify({ detail: "Nema interneta. Mozak firme radi samo sa vezom do servera." }),
      { status: 503, headers: { "Content-Type": "application/json" } })));
    return;
  }
  // shell: network first (fresh after deploys), cache when offline
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && FILES.includes(url.pathname)) caches.open(SHELL).then((c) => c.put(e.request, r.clone()));
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match("/"))));
});
