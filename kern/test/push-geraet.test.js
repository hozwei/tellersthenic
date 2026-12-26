// Meldungen auf dem Gerät (kern/web/push.js) am nachgebauten Browser: einschalten, nach neuer Anmeldung neu anlegen, neuer Schlüssel des Servers, abmelden.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { MARKE } from '../../marke.js'

const KEY = [Buffer.alloc(65, 4).toString('base64url'), Buffer.alloc(65, 5).toString('base64url')], MERKER = MARKE.kurz + '.geraet.push.p1'
let speicher, abo, erlaubt, antwort, rufe, geloest, schluessel, nummer = 0
const puffer = (b) => Uint8Array.from(b).buffer
const dienst = { getSubscription: async () => abo, subscribe: async (o) => { assert.equal(o.userVisibleOnly, true); const n = ++nummer; return (abo = { options: { applicationServerKey: puffer(o.applicationServerKey) }, unsubscribe: async () => { geloest++; abo = null }, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/' + n, keys: { p256dh: 'P', auth: 'A' } }) }) } }
const setze = (n, w) => Object.defineProperty(globalThis, n, { value: w, configurable: true, writable: true })
setze('localStorage', { getItem: (k) => speicher.get(k) ?? null, setItem: (k, w) => speicher.set(k, String(w)), removeItem: (k) => speicher.delete(k) })
setze('navigator', { serviceWorker: { ready: Promise.resolve({ pushManager: dienst }), getRegistration: async () => ({ pushManager: dienst }) } })
setze('window', globalThis); setze('PushManager', class {}); setze('Notification', { get permission() { return erlaubt }, requestPermission: async () => { if (erlaubt === 'default') erlaubt = antwort; return erlaubt } })
setze('fetch', async (url, o) => { const p = url.slice(7); rufe.push([o.method, p, o.body && JSON.parse(o.body)]); return o.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(p === '/push/schluessel' ? { schluessel, anlaesse: ['wecker'] } : { bis: '2027-01-01T00:00:00.000Z' }) })
const p = await modul()
/** push.js holt Texte über api.js aus dem Modul „app:sprachen“, das erst der Bau liefert: hier gebündelt wie in der App. */
async function modul() {
  const { build } = await import('esbuild'), { sprachModul } = await import('../web/bau.mjs'), r = await build({ entryPoints: [fileURLToPath(new URL('../web/push.js', import.meta.url))], bundle: true, format: 'esm', write: false, plugins: [sprachModul({ de: {} })] })
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'))
}

beforeEach(() => { speicher = new Map(); abo = null; erlaubt = 'default'; antwort = 'granted'; rufe = []; geloest = 0; schluessel = KEY[0] })

test('Einschalten fragt um Erlaubnis und nennt dem Server das Abo; abgelehnt bleibt alles aus', async () => {
  assert.equal(await p.meldungenSetzen('p1', ['wecker']), '2027-01-01T00:00:00.000Z'); assert.deepEqual(rufe.at(-1), ['PUT', '/push/abo', { adresse: abo.toJSON().endpoint, schluessel: { p256dh: 'P', auth: 'A' }, anlaesse: ['wecker'] }]); assert.deepEqual(p.anlaesseHier('p1'), ['wecker']); assert.deepEqual(p.anlaesseHier('p2'), [])
  await p.meldungenSetzen('p1', []); assert.deepEqual([rufe.at(-1).slice(0, 2), speicher.size, geloest], [['DELETE', '/push/abo'], 0, 1])
  // Ohne Netz ausschalten: Das Abo im Browser ist trotzdem weg
  await p.meldungenSetzen('p1', ['wecker']); const f = globalThis.fetch; globalThis.fetch = async () => { throw new Error('kein Netz') }; assert.equal(await p.meldungenSetzen('p1', []), null); globalThis.fetch = f; assert.deepEqual([speicher.size, geloest, abo], [0, 2, null])
  // Die App geht zu, während der Server noch nicht geantwortet hat: Beim nächsten Start bleibt es aus
  await p.meldungenSetzen('p1', ['wecker']); globalThis.fetch = () => new Promise(() => {}); p.meldungenSetzen('p1', []).catch(() => {}); await new Promise(ok => setTimeout(ok, 20)); globalThis.fetch = f; assert.equal(speicher.size, 0); geloest = 2
  // Lässt sich das Abo nicht lösen und fehlt der Server, ist nichts aus
  await p.meldungenSetzen('p1', ['wecker']); const echt = abo; abo = { ...echt, unsubscribe: async () => { throw new Error('klemmt') } }; globalThis.fetch = async () => { throw new Error('kein Netz') }; await assert.rejects(p.meldungenSetzen('p1', [])); assert.equal(speicher.size, 1); globalThis.fetch = f; assert.equal(await p.meldungenSetzen('p1', []), null); assert.equal(speicher.size, 0); abo = null
  erlaubt = 'default'; antwort = 'denied'; const n = rufe.length; assert.equal(await p.meldungenSetzen('p1', ['wecker']), null); assert.deepEqual([rufe.length, speicher.size, p.meldungenMoeglich()], [n, 0, 'gesperrt'])
})

test('Nach einer neuen Anmeldung: dasselbe Abo noch einmal, ohne zu fragen; mit neuem Schlüssel des Servers ein neues; ohne Merker oder Erlaubnis nichts', async () => {
  await p.meldungenErneuern('p1'); assert.deepEqual(rufe, []); await p.meldungenSetzen('p1', ['wecker']); const alt = abo.toJSON().endpoint; rufe = []
  await p.meldungenErneuern('p1'); assert.deepEqual([rufe.map(r => r[0]), rufe[1][2].adresse, geloest], [['GET', 'PUT'], alt, 0]); schluessel = KEY[1]; await p.meldungenErneuern('p1'); assert.notEqual(rufe.at(-1)[2].adresse, alt); assert.equal(geloest, 1)
  rufe = []; await p.meldungenErneuern('p2'); erlaubt = 'default'; await p.meldungenErneuern('p1'); assert.deepEqual(rufe, []); erlaubt = 'granted'; const f = globalThis.fetch; globalThis.fetch = async () => { throw new Error('kein Netz') }; await p.meldungenErneuern('p1'); globalThis.fetch = f; assert.ok(speicher.has(MERKER), 'ohne Netz bleibt der Merker')
})

test('Abmelden: Merker und Abo im Browser sind weg', async () => {
  await p.meldungenSetzen('p1', ['wecker']); await p.meldungenVergessen('p1'); assert.deepEqual([speicher.size, geloest, abo], [0, 1, null]); await p.meldungenVergessen('p1'); assert.equal(geloest, 1)
})

test('Was hier geht: iPhone im Browser braucht den Home-Bildschirm, sonst fehlt es ganz', () => {
  const alt = globalThis.PushManager, nav = globalThis.navigator; delete globalThis.PushManager; assert.equal(p.meldungenMoeglich(), 'nein'); setze('navigator', { ...nav, standalone: false }); assert.equal(p.meldungenMoeglich(), 'startbildschirm'); setze('navigator', { ...nav, standalone: true }); assert.equal(p.meldungenMoeglich(), 'nein'); setze('navigator', nav); setze('PushManager', alt); assert.equal(p.meldungenMoeglich(), 'geht')
})
