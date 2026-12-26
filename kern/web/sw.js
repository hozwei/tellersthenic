// Service Worker der App (bau.mjs setzt KERN, VERSION, KURZ und DAUERHAFT ein).
// - Seite (Navigation): die abgelegte Seite, das Netz nur, wenn es keine gibt. So startet die App bei jedem Netz gleich schnell. Nach
//   einem Update richtet sich der neue Service Worker im Hintergrund ein; dann lädt die Seite neu (start.jsx) oder der nächste Start
//   zeigt die neue Fassung. Abgelegt wird die Seite nur beim Einrichten, zusammen mit ihren Dateien (KERN). „Neu laden“ fragt erst
//   den Server (höchstens 4 s), sofern der Browser es hier meldet (Chromium ja, WebKit nicht): So kommt man auch an eine Prüfseite,
//   die ein Proxy davorsetzt.
// - Dateien mit Prüfsumme im Namen: erst der Cache, sonst das Netz. Unter den Pfaden in DAUERHAFT (Datenpakete des Fachs) bleiben sie danach
//   liegen; sie ändern sich nie, eine neue Fassung hat einen neuen Namen.
// - Sonstige API-Aufrufe gehen immer ans Netz: Persönliche Daten liegen in IndexedDB, nie im Cache.
const KERN = '@KERN@'
const VERSION = '@VERSION@'
const KURZ = '@KURZ@'
/** Anfänge von Pfaden, deren Dateien mit Prüfsumme auf dem Gerät bleiben. */
const DAUERHAFT = '@DAUERHAFT@'
const SEITE = KURZ + '-kern-' + VERSION
const DATEN = KURZ + '-daten'
// auch mit mehreren Endungen (….form.bin, ….bew.bin); dasselbe Muster wie im Server (server/app.js, Cache-Control)
const GEPRUEFT = /\.[0-9a-f]{12}(\.[a-z0-9]+)+$/

// Seite, Symbol und Manifest kommen frisch vom Server. Dateien mit Prüfsumme dürfen aus dem Zwischenspeicher des Browsers kommen:
// Die Seite hat sie beim ersten Start und nach einem Update gerade geladen, ein zweites Mal übers Netz braucht es nicht.
// Mit der abgelegten Seite startet die App ab jetzt jedes Mal. Abgelegt wird deshalb nur die eigene: Sie nennt die App-Datei dieser
// Fassung (KERN[1]). Auf eine andere Antwort (Prüf- oder Anmeldeseite eines Proxys davor) scheitert das Einrichten, die bisherige
// Fassung bleibt, und der Browser versucht es beim nächsten Start wieder.
async function einrichten() {
  const antwort = await fetch(new Request('/', { cache: 'reload' }))
  if (!antwort.ok || antwort.redirected || !(await antwort.clone().text()).includes(KERN[1])) throw new Error('Seite')
  const c = await caches.open(SEITE)
  await c.addAll(KERN.slice(1).map(u => new Request(u, { cache: GEPRUEFT.test(u) ? 'default' : 'reload' })))
  await c.put('/', antwort)
}
self.addEventListener('install', (e) => { e.waitUntil(einrichten().then(() => self.skipWaiting())) })
const bleibt = (pfad) => GEPRUEFT.test(pfad) && DAUERHAFT.some(p => pfad.startsWith(p))
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(namen => Promise.all(namen.filter(n => n.startsWith(KURZ + '-kern-') && n !== SEITE).map(n => caches.delete(n))))
    .then(() => caches.open(DATEN)).then(async c => { for (const r of await c.keys()) if (!bleibt(new URL(r.url).pathname)) await c.delete(r) }).catch(() => {})
    .then(() => self.clients.claim()))
})

const mitFrist = (anfrage, ms) => Promise.race([fetch(anfrage), new Promise((_, f) => setTimeout(() => f(new Error('langsam')), ms))])
// Ablegen im Cache darf scheitern (Speicher voll): die gute Antwort aus dem Netz geht trotzdem an die Seite.
const ablegen = (name, schluessel, antwort) => caches.open(name).then(c => c.put(schluessel, antwort)).catch(() => {})

async function seite(anfrage) {
  const abgelegt = (await caches.match('/', { cacheName: SEITE })) || (await caches.match('/'))
  if (!abgelegt) return fetch(anfrage)
  if (new URL(anfrage.url).pathname === '/' && !['reload', 'no-cache'].includes(anfrage.cache)) return abgelegt
  // Neu laden (Browser, Herunterziehen) und andere Adressen (Lizenztext, Symbol): erst das Netz, sonst die App
  try {
    const antwort = await mitFrist(anfrage, 4000)
    if (antwort.status < 500) return antwort
  } catch {}
  return abgelegt
}

// Eine HTML-Seite unter einem Dateinamen ist nicht die Datei, sondern die Startseite oder eine Prüfseite des Proxys: nie ablegen.
const ablegbar = (anfrage, antwort) => antwort.ok && (!/^text\/html/i.test(antwort.headers.get('content-type') || '') || /(\/|\.html)$/.test(new URL(anfrage.url).pathname))

async function erstCache(anfrage) {
  const treffer = await caches.match(anfrage)
  if (treffer) return treffer
  const antwort = await fetch(anfrage)
  if (ablegbar(anfrage, antwort) && bleibt(new URL(anfrage.url).pathname)) ablegen(DATEN, anfrage, antwort.clone())
  return antwort
}

// Symbol und Manifest: erst das Netz, ohne Netz oder bei gestörtem Server die beim Einrichten abgelegte Fassung
async function erstNetz(anfrage) {
  try {
    const antwort = await mitFrist(anfrage, 4000)
    return antwort.status >= 500 ? (await caches.match(anfrage, { ignoreSearch: true })) || antwort : antwort
  } catch { return (await caches.match(anfrage, { ignoreSearch: true })) || Response.error() }
}

self.addEventListener('fetch', (e) => {
  const anfrage = e.request
  const url = new URL(anfrage.url)
  if (anfrage.method !== 'GET' || url.origin !== location.origin || url.pathname === '/sw.js') return
  if (anfrage.mode === 'navigate' && !url.pathname.startsWith('/api/')) { e.respondWith(seite(anfrage)); return }
  // Anmeldung über OIDC und alle übrigen API-Aufrufe gehen unverändert ans Netz.
  if (url.pathname.startsWith('/api/') && !bleibt(url.pathname)) return
  e.respondWith(GEPRUEFT.test(url.pathname) ? erstCache(anfrage) : erstNetz(anfrage))
})

// ---- Meldungen (kern/server/push.js) ----

self.addEventListener('push', (e) => {
  let m = null
  try { m = e.data?.json() } catch {}
  // Ohne lesbaren Inhalt trotzdem etwas zeigen: Bleibt eine Meldung unsichtbar, nimmt der Browser die Erlaubnis zurück
  const { titel = '@NAME@', text = '', ziel = '#start', thema } = m ?? {}
  e.waitUntil(self.registration.showNotification(titel, { body: text, icon: '/symbole/symbol-192.png', badge: '/symbole/symbol-192.png', data: { ziel }, ...(thema ? { tag: thema, renotify: true } : {}) }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const ziel = String(e.notification.data?.ziel ?? ''), adresse = '/' + (ziel.startsWith('#') ? ziel : '#start')
  e.waitUntil((async () => {
    const fenster = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0]
    if (!fenster) return self.clients.openWindow(adresse)
    await fenster.focus().catch(() => {})
    // Nur der Teil nach # ändert sich, die Seite lädt dafür nicht neu
    return fenster.navigate(adresse).catch(() => {})
  })())
})
