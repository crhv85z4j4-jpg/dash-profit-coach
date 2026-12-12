/// <reference lib="webworker" />
// Offline support: cache-first for the app shell. No network calls beyond
// fetching this app's own files. __VERSION__ and __ASSETS__ are filled in by the build.
declare const self: ServiceWorkerGlobalScope;
export {};

const CACHE = "dpc-__VERSION__";
/** Screenshot-reader files: cached the first time they're used, kept across app updates. */
const OCR_CACHE = "dpc-ocr-v1";
declare const __ASSETS__: string[];
const ASSETS: string[] = __ASSETS__;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("dpc-") && k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/ocr/")) {
    event.respondWith(
      caches.open(OCR_CACHE).then(async (c) => {
        const hit = await c.match(req, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) await c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).catch(async () => {
        if (req.mode === "navigate") {
          const shell = await caches.match("./index.html");
          if (shell) return shell;
        }
        return Response.error();
      });
    }),
  );
});
