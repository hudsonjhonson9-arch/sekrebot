/* Service Worker ringan untuk PWA Absensi Digital BAPPERIDA Sumba Barat.
 * Prinsip:
 * - Selalu network-first untuk HTML agar pembaruan deploy langsung aktif.
 * - Tidak pernah meng-cache /api/*, /uploads/*, SSE stream, atau non-GET.
 * - Menyediakan fallback offline rapi saat jaringan benar-benar terputus. */
const CACHE_NAME = 'absensi-bapperida-pwa-v1';
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icons/pwa-192.png',
  '/icons/pwa-512.png',
  '/Lambang_Kabupaten_Sumba_Barat.png',
];

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Offline - Absensi Digital BAPPERIDA</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { max-width: 380px; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 28px 24px; text-align: center; box-shadow: 0 10px 25px -10px rgba(15, 23, 42, 0.12); }
  h1 { font-size: 18px; margin: 0 0 8px; }
  p { font-size: 13px; color: #475569; margin: 0 0 20px; line-height: 1.5; }
  button { background: #2563eb; color: #ffffff; border: 0; border-radius: 12px; padding: 12px 20px; font-size: 14px; font-weight: 700; cursor: pointer; width: 100%; }
</style>
</head>
<body>
  <div class="card">
    <h1>Koneksi Internet Terputus</h1>
    <p>Absensi Digital BAPPERIDA memerlukan jaringan aktif untuk menyinkronkan presensi dan data pegawai. Periksa koneksi Anda lalu coba muat ulang.</p>
    <button type="button" onclick="location.reload()">Coba Muat Ulang</button>
  </div>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/') || url.pathname === '/healthz') {
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => new Response(OFFLINE_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }))
    );
    return;
  }

  if (PRECACHE_URLS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
  }
});
