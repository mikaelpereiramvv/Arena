// Service worker: guarda o jogo para abrir rápido e funcionar offline.
// Ao publicar uma versão nova, aumente o número abaixo.
const VERSION = 'arena-v10';
const CORE = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './vendor/three.module.min.js',
  './src/main.js', './src/input.js', './src/map.js', './src/player.js',
  './src/character.js', './src/camera.js', './src/weapon.js', './src/targets.js',
  './src/hud.js', './src/textures.js', './src/auth.js',
  './src/config.js', './src/net.js', './src/match.js', './src/remotes.js', './vendor/supabase.js',
  './src/decals.js', './src/maps.js', './src/aimassist.js', './src/graphics.js', './src/fx.js', './src/audio.js', './src/materials.js', './src/character-box.js',
  './assets/models/soldier.glb', './assets/models/soldier-real.glb', './src/character-real.js', './src/character-guns.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './assets/fx/muzzle.png', './assets/ui/logo.png', './assets/ui/menu-bg.jpg',
  './assets/ui/emblem-orange.png', './assets/ui/emblem-blue.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Rede primeiro (pega atualizações), cache se estiver offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
