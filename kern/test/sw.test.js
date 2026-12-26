// Service Worker (kern/web/sw.js): Start vom Gerät, Einrichten und Update ohne zweiten Download, Datenpakete nur einmal übers Netz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { MARKE } from '../../marke.js'

const ADRESSE = 'https://app.test', KERN = ['/', '/app.aaaaaaaaaaaa.js', '/stil.bbbbbbbbbbbb.css', '/icon.svg'], VERSION = 'cccccccccccc', DAUERHAFT = ['/api/v1/daten/', '/daten/']
const K = MARKE.kurz + '-kern-', DATEN = MARKE.kurz + '-daten'
/** Service Worker in einer nachgebildeten Umgebung: Zwischenspeicher als Map (voll(): kein Platz mehr), das Netz als Funktion (Anfrage) → Antwort. */
async function dienst(netz, voll = () => false) {
  const speicher = new Map(), hoerer = {}, geholt = []
  const url = (a) => new URL(typeof a === 'string' ? a : a.url, ADRESSE).href
  const cache = (name) => {
    if (!speicher.has(name)) speicher.set(name, new Map())
    const m = speicher.get(name)
    return { match: async (a) => m.get(url(a))?.clone(), put: async (a, r) => { if (voll()) throw new DOMException('voll', 'QuotaExceededError'); m.set(url(a), r) }, delete: async (a) => m.delete(url(a)), keys: async () => [...m.keys()].map(u => new Request(u)),
      addAll: async (l) => { const r = await Promise.all(l.map(a => holen(a))); if (r.some(x => !x.ok)) throw new TypeError('addAll'); l.forEach((a, i) => m.set(url(a), r[i])) } }
  }
  const caches = { open: async (n) => cache(n), keys: async () => [...speicher.keys()], delete: async (n) => speicher.delete(n),
    match: async (a, o) => { for (const [n, m] of speicher) if (!o?.cacheName || o.cacheName === n) { const r = m.get(url(a)); if (r) return r.clone() } } }
  const holen = async (a) => { const p = new URL(url(a)).pathname; geholt.push([p, a.cache]); return netz(p, a) }
  // Request mit relativer Adresse wie im Browser
  class Anfrage extends Request { constructor(a, o) { super(typeof a === 'string' ? new URL(a, ADRESSE) : a, o) } }
  const quelle = (await readFile(new URL('../web/sw.js', import.meta.url), 'utf8')).replace("'@KERN@'", JSON.stringify(KERN)).replace("'@DAUERHAFT@'", JSON.stringify(DAUERHAFT)).replace('@KURZ@', MARKE.kurz).replace('@NAME@', MARKE.name).replace('@VERSION@', VERSION)
  const gezeigt = [], fenster = [], geoeffnet = []
  const self = { addEventListener: (n, f) => { hoerer[n] = f }, skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => fenster, openWindow: async (u) => { geoeffnet.push(u) } }, registration: { showNotification: async (titel, o) => { gezeigt.push([titel, o]) } } }
  vm.runInNewContext(quelle, { self, caches, fetch: holen, Request: Anfrage, Response, URL, location: new URL(ADRESSE), setTimeout, clearTimeout })
  const ausloesen = async (n, mehr = {}) => { let p; hoerer[n]({ ...mehr, waitUntil: (x) => { p = x } }); await p }
  const anfragen = async (pfad, modus = 'no-cors', cache = 'default') => { let p = null; const r = { url: ADRESSE + pfad, method: 'GET', mode: modus, cache }; hoerer.fetch({ request: r, respondWith: (x) => { p = x } }); return p && await p }
  return { speicher, geholt, ausloesen, anfragen, cache, gezeigt, fenster, geoeffnet }
}
const pfade = (m) => [...(m?.keys() || [])].map(u => new URL(u).pathname).sort()
const gut = (text, art = 'text/plain') => new Response(text, { headers: { 'content-type': art } })
/** Antwort des eigenen Servers: Die Startseite nennt die App-Datei der Fassung. */
const eigen = (p) => gut(p === '/' ? 'neu mit ' + KERN[1] : 'neu ' + p, p === '/' ? 'text/html' : 'text/plain')

test('Start: die abgelegte Seite, ohne das Netz zu fragen', async () => {
  const d = await dienst(() => new Promise(() => {}))
  await d.cache(K + VERSION).put('/', gut('abgelegt', 'text/html'))
  assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'abgelegt')
  assert.equal(await (await d.anfragen('/?von=symbol', 'navigate')).text(), 'abgelegt')
  assert.deepEqual(d.geholt, [])
})

test('Update: der alte Service Worker zeigt weiter seine Fassung, der neue seine eigene; abgelegt wird nur beim Einrichten', async () => {
  const d = await dienst(async (p) => eigen(p))
  await d.cache(K + 'vorher').put('/', gut('alt', 'text/html'))
  assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'alt') // noch nicht eingerichtet: keine Seite, deren Dateien fehlen
  await d.ausloesen('install'); await d.ausloesen('activate')
  assert.deepEqual([...d.speicher.keys()].filter(n => n.startsWith(K)), [K + VERSION])
  assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'neu mit ' + KERN[1])
})

test('Einrichten: Eine fremde Antwort auf die Startseite (Prüf- oder Anmeldeseite eines Proxys, andere Fassung) wird nie abgelegt, die bisherige bleibt', async () => {
  const fremde = [() => gut('Einen Moment bitte', 'text/html'), () => new Response('gesperrt', { status: 403 }), () => gut('<script src="/app.dddddddddddd.js">', 'text/html')]
  for (const antwort of fremde) {
    const d = await dienst(async (p) => (p === '/' ? antwort() : gut('neu ' + p)))
    await d.cache(K + 'vorher').put('/', gut('alt', 'text/html'))
    await assert.rejects(d.ausloesen('install'))
    assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'alt')
  }
})

test('Ohne abgelegte Seite gilt das Netz, auch wenn es länger braucht', async () => {
  const d = await dienst(async () => { await new Promise(r => setTimeout(r, 4300)); return gut('vom Server', 'text/html') })
  assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'vom Server')
})

test('Neu laden fragt erst den Server (neue Fassung, Prüfseite eines Proxys davor); antwortet er nicht, kommt die abgelegte Seite', async () => {
  let antwort = async () => gut('vom Server', 'text/html')
  const d = await dienst(() => antwort())
  await d.cache(K + VERSION).put('/', gut('abgelegt', 'text/html'))
  for (const cache of ['no-cache', 'reload']) assert.equal(await (await d.anfragen('/', 'navigate', cache)).text(), 'vom Server')
  assert.equal(await (await d.anfragen('/', 'navigate')).text(), 'abgelegt', 'neu laden legt nichts ab')
  for (const stoerung of [async () => { throw new TypeError('Failed to fetch') }, async () => new Response('kaputt', { status: 502 }), () => new Promise(() => {})]) {
    antwort = stoerung
    assert.equal(await (await d.anfragen('/', 'navigate', 'no-cache')).text(), 'abgelegt')
  }
})

test('Andere Adressen kommen vom Server; ohne Netz oder bei einem Fehler des Servers (5xx) die App', async () => {
  let antwort = () => new Response('Lizenztext', { headers: { 'content-type': 'text/plain' } })
  const d = await dienst(async () => antwort())
  await d.cache(K + VERSION).put('/', gut('abgelegt', 'text/html'))
  assert.equal(await (await d.anfragen('/schrift/Manrope-Lizenz.txt', 'navigate')).text(), 'Lizenztext')
  antwort = () => new Response('kaputt', { status: 502 })
  assert.equal(await (await d.anfragen('/schrift/Manrope-Lizenz.txt', 'navigate')).text(), 'abgelegt')
  antwort = () => { throw new TypeError('Failed to fetch') }
  assert.equal(await (await d.anfragen('/schrift/Manrope-Lizenz.txt', 'navigate')).text(), 'abgelegt')
})

test('Einrichten: Dateien mit Prüfsumme aus dem Zwischenspeicher des Browsers, Seite und Symbol frisch vom Server', async () => {
  const d = await dienst(async (p) => eigen(p))
  await d.ausloesen('install')
  assert.deepEqual(Object.fromEntries(d.geholt), { '/': 'reload', '/app.aaaaaaaaaaaa.js': 'default', '/stil.bbbbbbbbbbbb.css': 'default', '/icon.svg': 'reload' })
  assert.deepEqual(pfade(d.speicher.get(K + VERSION)), [...KERN].sort())
})

test('Aktivieren: alte Fassungen und fremde Dateien im Datencache gehen, Datenpakete bleiben', async () => {
  const d = await dienst(async (p) => gut(p))
  await d.cache(K + '000000000000').put('/', gut('alt')); await d.cache(K + VERSION).put('/', gut('neu'))
  const daten = d.cache(DATEN)
  for (const p of ['/app.111111111111.js', '/stil.222222222222.css', '/api/v1/daten/block_000.333333333333.json', '/daten/liste.json', '/daten/liste.444444444444.js']) await daten.put(p, gut(p))
  await d.ausloesen('activate')
  assert.deepEqual([...d.speicher.keys()].sort(), [DATEN, K + VERSION])
  assert.deepEqual(pfade(d.speicher.get(DATEN)), ['/api/v1/daten/block_000.333333333333.json', '/daten/liste.444444444444.js'])
})

test('Datenpakete bleiben nach dem ersten Laden auf dem Gerät', async () => {
  let netz = true
  const d = await dienst(async (p) => { if (!netz) throw new TypeError('ohne Netz'); return gut(p) })
  const l = ['/api/v1/daten/block_000.333333333333.json', '/daten/liste.444444444444.js']
  for (const p of l) await d.anfragen(p)
  await new Promise(r => setTimeout(r, 10))
  netz = false
  for (const p of l) assert.equal(await (await d.anfragen(p)).text(), p)
  assert.equal(await d.anfragen('/api/v1/ich'), null, 'übrige Aufrufe gehen unverändert ans Netz')
})

test('Datenpakete mit Prüfsumme: beim zweiten Mal vom Gerät, ohne das Netz zu fragen; übrige Dateien fragen weiter nach', async () => {
  const d = await dienst(async (p) => gut(p))
  const fest = ['/daten/liste.b934da1d6b65.js', '/daten/tief/teil.23b15c9886eb.form.bin'], lose = ['/daten/index.txt', '/manifest.webmanifest', '/daten/tief/teil.form.bin']
  for (let i = 0; i < 2; i++) for (const p of [...fest, ...lose]) { assert.equal(await (await d.anfragen(p)).text(), p); await new Promise(r => setTimeout(r, 2)) }
  for (const p of fest) assert.equal(d.geholt.filter(x => x[0] === p).length, 1, p)
  for (const p of lose) assert.equal(d.geholt.filter(x => x[0] === p).length, 2, p)
})

test('Eine HTML-Seite unter einem Dateinamen (Prüfseite eines Proxys) bleibt nicht als Datei liegen', async () => {
  const d = await dienst(() => gut('<!doctype html>Prüfung', 'text/html; charset=utf-8'))
  await d.anfragen('/daten/liste.000000000000.js'); await d.anfragen('/icon.svg'); await d.anfragen('/api/v1/daten/block_000.000000000000.json')
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(pfade(d.speicher.get(DATEN)), [])
})

test('Kein Platz mehr im Cache: Die gute Antwort aus dem Netz kommt trotzdem an, nur bleibt sie nicht liegen', async () => {
  let voll = false
  const d = await dienst(async (p) => (p === '/' ? eigen(p) : gut(p)), () => voll)
  await d.ausloesen('install'); await d.ausloesen('activate')
  voll = true
  for (const pfad of ['/schrift/Manrope-Lizenz.txt', '/api/v1/daten/block_000.aaaaaaaaaaaa.json', '/icon.svg']) {
    const r = await d.anfragen(pfad)
    assert.equal(r.status, 200, pfad); assert.equal(await r.text(), pfad)
  }
  assert.deepEqual(pfade(d.speicher.get(DATEN)), [])
})

test('Meldung: zeigt Titel und Text, immer etwas; ein Tipp öffnet nur Seiten der App', async () => {
  const d = await dienst(async (p) => eigen(p)), push = (daten) => d.ausloesen('push', { data: daten === undefined ? null : { json: () => JSON.parse(daten) } })
  await push(JSON.stringify({ titel: 'Nudeln', text: 'fertig', ziel: '#kueche/timer', thema: 'w1' })); await push('kein json'); await push(undefined)
  const [[titel, o], ...ohne] = d.gezeigt; assert.deepEqual([titel, o.body, o.tag, o.data.ziel], ['Nudeln', 'fertig', 'w1', '#kueche/timer']); for (const [t, x] of ohne) assert.deepEqual([t, x.data.ziel, x.tag], [MARKE.name, '#start', undefined])
  const tippen = async (ziel) => { let zu = false; await d.ausloesen('notificationclick', { notification: { close: () => { zu = true }, data: { ziel } } }); assert.ok(zu) }
  for (const z of ['#kueche/timer', 'https://boese.example/', '//boese.example', undefined]) await tippen(z); assert.deepEqual(d.geoeffnet, ['/#kueche/timer', '/#start', '/#start', '/#start'])
  const wege = []; d.fenster.push({ focus: async () => { throw new Error('nicht erlaubt') }, navigate: async (u) => { wege.push(u) } }); await tippen('#a'); assert.deepEqual(wege.splice(0), ['/#a']); d.fenster.length = 0; d.fenster.push({ focus: async () => { wege.push('vorn') }, navigate: async (u) => { wege.push(u) } }); await tippen('#start/2026-12-24'); assert.deepEqual([wege, d.geoeffnet.length], [['vorn', '/#start/2026-12-24'], 4])
})
