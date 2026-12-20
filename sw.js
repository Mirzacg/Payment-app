// Sprema samo datoteke aplikacije (radi i bez mreže). Podaci o stanju uvijek idu na mrežu.
const CACHE = 'novcanik-v3';
const FILES = ['./', 'index.html', 'config.js', 'app.js', 'core.js', 'fiat.js', 'fiat-ui.js', 'lib/ethers.umd.min.js', 'lib/qrcode.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest', 'privatnost.html', 'uvjeti.html', 'legal.css'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Prvo mreža (da nadogradnje stignu odmah), cache kao rezerva.
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
