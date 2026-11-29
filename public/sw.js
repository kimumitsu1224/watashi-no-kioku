// オフラインでも開けるように、一度読んだファイルを端末にとっておく。
const CACHE = 'nikki-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // 画面の本体（index.html）は、ブラウザの一時置き場（GitHub Pages は10分とっておく）を使わず、毎回取りに行く。
  // そうしないと公開してから10分ほど古い画面が出る（2026-11-29 iPhone で古いままだった）。
  const req = e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'no-cache' }) : e.request;
  e.respondWith(
    fetch(req)
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('./')))
  );
});

// 夜23時の「日記書こう！」（GitHub から届く押し通知）
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || '日記書こう！', {
    body: d.body || '今日のこと、ひとことだけでも。',
    icon: './icon-192.png',
    tag: 'diary-reminder',
    renotify: true,
    data: { url: d.url || './#diary' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#diary', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list.find((w) => w.url.startsWith(self.registration.scope));
    if (c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
