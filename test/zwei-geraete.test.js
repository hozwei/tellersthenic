// Das Profil auf zwei Geräten derselben Person, mit echtem Gerätespeicher und echtem Server: Jede Angabe steht für sich, der erste Start endet einmal, und
// was die Person herausnimmt, kommt nicht mit einer älteren Fassung zurück.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { schnellesKonto, umgebung } from '../kern/test/hilfe.js'
import { fach as probe } from '../kern/test/probe/server/fach.js'
import { fach } from '../server/fach.js'
import { BEREICHE } from '../gemeinsam/bereiche.js'
import { TABELLEN } from '../gemeinsam/tabellen.js'

const { a, geraet, s, uhr } = await import('../kern/test/geraete.js'), { fachSetzen } = await import('../kern/web/fach.js'), { angabeSetzen, startFertig, zoneSetzen } = await import('../web/src/profil.js')
let u, wer, nr = 0
before(async () => {
  u = await umgebung({}, { fach: { ...Object.fromEntries(Object.keys(probe).map(k => [k, undefined])), ...fach } }); fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE })
  globalThis.fetch = async (url, o = {}) => { const r = await u.app.inject({ method: o.method, url, headers: { origin: 'http://app.test', cookie: wer.cookie, ...o.headers }, payload: o.body }); return new Response(r.statusCode === 204 ? null : r.rawPayload, { status: r.statusCode, headers: { 'content-type': r.headers['content-type'] || '' } }) }
})
after(async () => { a.anhalten(); s.schliessen(); await u.ende() })
afterEach(() => uhr.zurueck())
const abgleichen = async () => { await a.abgleichen(); assert.equal(a.zustand.fehler, null) }
/** Zwei Geräte eines neuen Kontos, beide auf demselben Stand: {id, handy(fn), tablet(fn), gleich()}. fn läuft dort, danach folgt ein Abgleich, außer ohneNetz. */
async function zwei() {
  wer = await schnellesKonto(u, 'person' + ++nr); const { id } = wer, da = {}
  for (const n of ['handy', 'tablet']) { const x = geraet(id); da[n] = async (fn = async () => {}, { ohneNetz = false } = {}) => { await x.wechseln(); const r = await fn(id); if (!ohneNetz) await abgleichen(); return r } }
  await da.handy(() => zoneSetzen({ id })); await da.handy(() => zoneSetzen({ id })); await da.tablet()
  const profil = async () => { const { gesetzt, zone, ...d } = (await s.holen('profil', id)).daten; return d }
  /** Der Stand auf beiden Geräten, nachdem jedes noch einmal abgeglichen hat, und die Zahl dessen, was unter „Gleichzeitig geändert“ steht. */
  return { id, ...da, async gleich() { await da.handy(); await da.tablet(); const t = await profil(); await da.handy(); assert.deepEqual(await profil(), t, 'beide Geräte zeigen dasselbe'); return [t, a.zustand.konflikte] } }
}
const LEER = { geburtsjahr: null, volljaehrig: null, groesse_cm: null, geschlecht: null, anzeige: {} }, FERTIG = { ...LEER, anzeige: { start_fertig: true } }
const jahr = (n) => (id) => angabeSetzen(id, 'geburtsjahr', n), groesse = (n) => (id) => angabeSetzen(id, 'groesse_cm', n), alles = (...l) => async (id) => { for (const fn of l) await fn(id) }

test('Auf dem einen Jahr und Ende des ersten Starts, auf dem anderen die Größe: Alles gilt, in jeder Reihenfolge, und niemand bekommt etwas zu entscheiden', async () => {
  const SOLL = [{ ...FERTIG, geburtsjahr: 1988, groesse_cm: 172 }, 0]
  let x = await zwei(); await x.handy(alles(jahr(1988), startFertig)); await x.tablet(groesse(172)); assert.deepEqual(await x.gleich(), SOLL, 'beide mit Netz')
  x = await zwei(); await x.tablet(groesse(172), { ohneNetz: true }); await x.handy(alles(jahr(1988), startFertig)); assert.deepEqual(await x.gleich(), SOLL, 'das Tablet war vorher ohne Netz')
  x = await zwei(); await x.tablet(alles(jahr(1988), startFertig), { ohneNetz: true }); await x.handy(groesse(172)); assert.deepEqual(await x.gleich(), SOLL, 'umgekehrt')
  x = await zwei(); await x.handy(startFertig); await x.tablet(startFertig); assert.deepEqual(await x.gleich(), [FERTIG, 0], 'auf beiden beendet')
})

test('Dieselbe Angabe auf beiden: Die spätere gilt, die andere steht unter „Gleichzeitig geändert“, und die übrigen bleiben', async () => {
  let x = await zwei(); await x.handy(jahr(1988), { ohneNetz: true }); uhr.stellen(60_000); await x.tablet(alles(jahr(1990), startFertig)); uhr.stellen(120_000); await x.handy(groesse(172)); assert.deepEqual(await x.gleich(), [{ ...FERTIG, geburtsjahr: 1990, groesse_cm: 172 }, 1], 'die Zeile des Handys ist jünger, ihr Jahr nicht')
  x = await zwei(); uhr.zurueck(); await x.handy(jahr(1988)); await x.tablet(); uhr.stellen(60_000); await x.handy(jahr(null)); uhr.stellen(120_000); await x.tablet(groesse(180)); assert.deepEqual((await x.gleich())[0], { ...LEER, groesse_cm: 180 }, '„Keine Angabe“ bleibt keine')
})

test('Der erste Start endet nur: Auch eine Fassung ohne Zeiten oder auf dem neuesten Stand bringt ihn nicht wieder', async () => {
  const x = await zwei(); await x.handy(startFertig); const senden = async (daten, version_basis) => (await (await fetch('/api/v1/abgleich', { method: 'POST', body: JSON.stringify({ anfrage: crypto.randomUUID(), stroeme: [], aenderungen: [{ tabelle: 'profil', id: x.id, version_basis, daten, geaendert_geraet: new Date(Date.now() + 60_000).toISOString(), geloescht: false }] }), headers: { 'content-type': 'application/json' } })).json()).ergebnisse[0].zeile
  let z = await s.holen('profil', x.id); for (const [i, version] of [() => 1, () => z.version].entries()) { const { gesetzt, ...ohne } = z.daten; z = await senden({ ...ohne, groesse_cm: 170 + i, anzeige: {} }, version()); assert.deepEqual([z.daten.groesse_cm, z.daten.anzeige], [170 + i, { start_fertig: true }]) }
})

test('Das Geburtsjahr auf dem einen, die Antwort auf „Bist du schon 18?“ auf dem anderen: Sie gilt nur zu dem Jahr, zu dem sie gegeben wurde', async () => {
  const JAHR = new Date().getFullYear(), ja = (id) => angabeSetzen(id, 'volljaehrig', true), x = await zwei(); await x.handy(jahr(JAHR - 18)); await x.tablet(); await x.handy(ja); uhr.stellen(60_000); await x.tablet(jahr(JAHR - 17)); assert.deepEqual((await x.gleich())[0], { ...LEER, geburtsjahr: JAHR - 17 })
  const y = await zwei(); uhr.zurueck(); await y.handy(jahr(JAHR - 18)); await y.tablet(); await y.handy(ja); uhr.stellen(60_000); await y.tablet(groesse(160)); assert.deepEqual((await y.gleich())[0], { ...LEER, geburtsjahr: JAHR - 18, volljaehrig: true, groesse_cm: 160 }, 'dasselbe Jahr: Sie bleibt')
})
