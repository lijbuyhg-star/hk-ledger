/* ============================================================
 * sw.js — Service Worker
 * 讓 App 可「加入主畫面」並離線開啟：同源資源採 network-first，
 * 失敗時回退快取；跨域請求（CDN / Supabase / NVIDIA）一律不攔截。
 * ============================================================ */
const CACHE = 'hkledger-v21';
const ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './css/styles.css',
  './js/config.js',
  './js/data/categories.js',
  './js/core/fmt.js',
  './js/core/currency.js',
  './js/core/store.js',
  './js/core/ai.js',
  './js/core/settlement.js',
  './js/core/supabase.js',
  './js/core/sync.js',
  './js/views/dashboard.js',
  './js/views/staging.js',
  './js/views/input.js',
  './js/views/accounts.js',
  './js/views/groups.js',
  './js/views/reports.js',
  './js/views/chat.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 跨域不攔截（API / CDN 直連）

  e.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
  );
});
