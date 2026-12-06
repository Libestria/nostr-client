// Service worker : l'application s'ouvre depuis le cache de l'appareil (sans réseau), puis se met à jour en arrière-plan.
// Chaque version précharge TOUS ses fichiers dans un cache à son nom (liste ci-dessous, générée à chaque livraison) :
// on ne mélange donc jamais d'anciens et de nouveaux fichiers. La nouvelle version prend la main dès qu'elle est complète ;
// la page propose alors de se recharger. Seules les ressources de ce site sont concernées : les relais (WebSocket),
// les images externes et les API Lightning ne passent jamais par ici.
const CACHE = 'nostr-shell-m124';
// ASSETS:début
const ASSETS = [
  'css/base.css',
  'css/components.css',
  'css/layout.css',
  'css/themes.css',
  'data/boot-relays.json',
  'data/default-relays.json',
  'data/emoji.json',
  'data/i18n/en.json',
  'data/i18n/fr.json',
  'data/suggested-relays.json',
  'fonts/exo-2-v26-latin-600.woff2',
  'fonts/exo-2-v26-latin-700.woff2',
  'fonts/exo-2-v26-latin-regular.woff2',
  'fonts/share-tech-mono-v16-latin-regular.woff2',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'index.html',
  'js/account.js',
  'js/auth.js',
  'js/bookmarks.js',
  'js/boot-check.js',
  'js/dms.js',
  'js/early.js',
  'js/embed.js',
  'js/i18n.js',
  'js/linkpreview.js',
  'js/main.js',
  'js/mediasync.js',
  'js/mute.js',
  'js/nav.js',
  'js/netinfo.js',
  'js/nip05check.js',
  'js/nostr/article.js',
  'js/nostr/backup.js',
  'js/nostr/blossom.js',
  'js/nostr/bookmarks.js',
  'js/nostr/cleanurl.js',
  'js/nostr/compose.js',
  'js/nostr/contacts.js',
  'js/nostr/content.js',
  'js/nostr/dm.js',
  'js/nostr/events.js',
  'js/nostr/http.js',
  'js/nostr/lib.js',
  'js/nostr/linkpreview.js',
  'js/nostr/mentions.js',
  'js/nostr/mute.js',
  'js/nostr/nip05.js',
  'js/nostr/nip19.js',
  'js/nostr/nip46.js',
  'js/nostr/nip47.js',
  'js/nostr/nip57.js',
  'js/nostr/noteinfo.js',
  'js/nostr/notif.js',
  'js/nostr/outbox.js',
  'js/nostr/profile.js',
  'js/nostr/relaylists.js',
  'js/nostr/relayurl.js',
  'js/nostr/search.js',
  'js/nostr/searchfilter.js',
  'js/nostr/stats.js',
  'js/nostr/thread.js',
  'js/nostr/verifier.js',
  'js/nostr/verify-worker.js',
  'js/notifications.js',
  'js/profiles.js',
  'js/publish.js',
  'js/queue.js',
  'js/relays/discovery.js',
  'js/relays/lookup.js',
  'js/relays/nwc.js',
  'js/relays/oneshot.js',
  'js/relays/outbox.js',
  'js/relays/pool.js',
  'js/relays/probe.js',
  'js/relays/relay.js',
  'js/relays/search.js',
  'js/relays/seen.js',
  'js/relays/subscription.js',
  'js/replaceable.js',
  'js/state.js',
  'js/stats.js',
  'js/storage/db.js',
  'js/storage/kept.js',
  'js/storage/session.js',
  'js/storage/settings.js',
  'js/storage/vault.js',
  'js/ui/autoload.js',
  'js/ui/backbutton.js',
  'js/ui/backup.js',
  'js/ui/bookmarks.js',
  'js/ui/choice.js',
  'js/ui/common.js',
  'js/ui/composedialog.js',
  'js/ui/composer.js',
  'js/ui/dms.js',
  'js/ui/feed.js',
  'js/ui/feedmenu.js',
  'js/ui/fit.js',
  'js/ui/follow.js',
  'js/ui/frame.js',
  'js/ui/gate.js',
  'js/ui/icons.js',
  'js/ui/listwindow.js',
  'js/ui/login.js',
  'js/ui/media.js',
  'js/ui/mediaservers.js',
  'js/ui/mentionlist.js',
  'js/ui/mute.js',
  'js/ui/note.js',
  'js/ui/notemenu.js',
  'js/ui/notifications.js',
  'js/ui/pill.js',
  'js/ui/prefetch.js',
  'js/ui/profile-edit.js',
  'js/ui/profile.js',
  'js/ui/qr.js',
  'js/ui/reactpicker.js',
  'js/ui/search.js',
  'js/ui/settings.js',
  'js/ui/settingsmenu.js',
  'js/ui/settingswin.js',
  'js/ui/setup.js',
  'js/ui/sheetanim.js',
  'js/ui/sheetnav.js',
  'js/ui/shell.js',
  'js/ui/statsdialog.js',
  'js/ui/tagfeed.js',
  'js/ui/thread.js',
  'js/ui/toast.js',
  'js/ui/upload.js',
  'js/ui/wallet.js',
  'js/ui/zap.js',
  'js/ui/zoom.js',
  'js/wallet.js',
  'js/zap.js',
  'manifest.json',
  'vendor/qrcode.js',
];
// ASSETS:fin

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const urls = [...new Set(['./', ...ASSETS])];
  // Les fichiers sont redemandés au serveur (jamais depuis le cache HTTP) ; un fichier absent n'empêche pas l'installation
  const results = await Promise.allSettled(urls.map(async (u) => {
    const res = await fetch(new Request(u, { cache: 'reload' }));
    if (!res.ok) throw new Error(`${u} ${res.status}`);
    await cache.put(u, res);
  }));
  // Les fichiers indispensables (page, code, styles) doivent tous être là, sinon cette version n'est pas installée
  const missing = results.map((r, i) => (r.status === 'rejected' ? urls[i] : null)).filter((u) => u && /\.(js|css|html)$|^\.\/$/.test(u) && !u.startsWith('vendor/'));
  if (missing.length) { await caches.delete(CACHE); throw new Error(`incomplet : ${missing.join(', ')}`); }
  await self.skipWaiting();
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('nostr-shell-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Les adresses ?v=… d'un même fichier désignent la même copie : la version est portée par le nom du cache
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());   // fichier non listé (ex. bibliothèque épinglée) : gardé après la première lecture
      return res;
    } catch {
      return req.mode === 'navigate' ? (await cache.match('./', { ignoreSearch: true })) ?? Response.error() : Response.error();
    }
  })());
});
