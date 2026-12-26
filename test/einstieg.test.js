// Regeln hinter erstem Start, Angaben und dem Tag einer anderen Person: Alter aus dem Geburtsjahr, was eine Angabe mitnimmt und was „Rückgängig“ zurückholt,
// das Ende des ersten Starts, Adressen mit Vorsatz, und dass jeder Bereich seine Worte hat.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mindestalter, mitAngabe, volljaehrigOffen } from '../gemeinsam/alter.js'
import { BEREICHE, SPAETER } from '../gemeinsam/bereiche.js'
import { TABELLEN } from '../gemeinsam/tabellen.js'
import { schrittAus, vorsatz } from '../web/src/tag.js'

const { geraet, s } = await import('../kern/test/geraete.js'), { fachSetzen } = await import('../kern/web/fach.js'), { angabeSetzen, startFertig } = await import('../web/src/profil.js'), { fuehren } = await import('../kern/web/bereiche.js'), { heuteDatum } = await import('../kern/web/worte.js')
fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE })
const LEER = { geburtsjahr: null, volljaehrig: null, groesse_cm: null, geschlecht: null, zone: null, anzeige: {} }
/** Die Angaben ohne ihre Zeiten; die führt der Kern (speicher.js, mitZeiten). */
const angaben = async (id) => { const { gesetzt, ...d } = (await s.holen('profil', id)).daten; return d }

test('Alter: offen ist es nur in dem Jahr, in dem jemand 18 wird, und ohne Antwort gilt 17', () => {
  for (const [jahr, offen] of [[2007, false], [2008, true], [2009, false], [null, false], [undefined, false]]) assert.equal(volljaehrigOffen(jahr, 2026), offen, String(jahr))
  const alter = (geburtsjahr, volljaehrig, jahr = 2026) => mindestalter({ geburtsjahr, volljaehrig }, jahr)
  assert.deepEqual([alter(2008, null), alter(2008, false), alter(2008, true)], [17, 17, 18])
  // Ein Jahr später ist jeder aus 2008 volljährig, auch mit einem alten „Nein“; ein altes „Ja“ macht niemanden älter
  assert.deepEqual([alter(2008, false, 2027), alter(2008, true, 2027), alter(2008, null, 2027)], [18, 18, 18])
  // Außerhalb dieses Jahres zählt die Antwort nicht
  assert.deepEqual([alter(2009, true), alter(1988, false), alter(2026, null), alter(null, true)], [16, 37, 0, null])
})

test('Ein neues Geburtsjahr leert die Antwort auf „Bist du schon 18?“, dasselbe noch einmal nicht', () => {
  const d = { ...LEER, geburtsjahr: 2008, volljaehrig: true, groesse_cm: 172 }
  assert.deepEqual(mitAngabe(d, 'geburtsjahr', 1988), { ...d, geburtsjahr: 1988, volljaehrig: null }); assert.deepEqual(mitAngabe(d, 'geburtsjahr', null), { ...d, geburtsjahr: null, volljaehrig: null })
  assert.deepEqual(mitAngabe(d, 'geburtsjahr', 2008), d); assert.deepEqual(mitAngabe(d, 'groesse_cm', 180), { ...d, groesse_cm: 180 })
})

test('Angabe setzen und zurücknehmen: nur, was sich geändert hat, und nie über eine spätere Änderung hinweg', async () => {
  await geraet('angabe').wechseln(); const daten = () => angaben('angabe'), rev = async () => (await s.holen('profil', 'angabe')).rev
  await s.speichern('profil', 'angabe', { ...LEER, geburtsjahr: 2008, volljaehrig: true, zone: 'Europe/Berlin' })
  const zurueck = await angabeSetzen('angabe', 'geburtsjahr', 1988); assert.deepEqual(await daten(), { ...LEER, geburtsjahr: 1988, volljaehrig: null, zone: 'Europe/Berlin' })
  await s.aendern('profil', 'angabe', { groesse_cm: 172 }); await zurueck(); assert.deepEqual(await daten(), { ...LEER, geburtsjahr: 2008, volljaehrig: true, groesse_cm: 172, zone: 'Europe/Berlin' }, 'was sonst dazukam, bleibt')
  const vorher = await rev(); assert.equal(await angabeSetzen('angabe', 'groesse_cm', 172), null, 'dieselbe Angabe: nichts zurückzuholen'); assert.equal(await rev(), vorher, 'und nichts geschrieben')
  // Inzwischen auf einem anderen Gerät oder in einem anderen Fenster geändert
  const alt = await angabeSetzen('angabe', 'groesse_cm', 180); await s.aendern('profil', 'angabe', { groesse_cm: 181 }); await alt(); assert.equal((await daten()).groesse_cm, 181)
  const weg = await angabeSetzen('angabe', 'geschlecht', 'w'); assert.equal((await daten()).geschlecht, 'w'); await weg(); assert.equal((await daten()).geschlecht, null)
})

test('Das Ende des ersten Starts lässt die übrigen Felder von anzeige stehen; ohne Profil geschieht nichts', async () => {
  const x = await geraet('fertig').wechseln(); await startFertig('fertig'); assert.equal(x.ablage('korb').length, 0)
  await s.speichern('profil', 'fertig', { ...LEER, groesse_cm: 172, anzeige: { ohne_zahlen: true } }); await startFertig('fertig')
  assert.deepEqual(await angaben('fertig'), { ...LEER, groesse_cm: 172, anzeige: { ohne_zahlen: true, start_fertig: true } })
})

test('Bereich führen, auch ohne Netz: höchstens eine Zeile je Bereich, und was schon gilt, schreibt nichts', async () => {
  const x = await geraet('fuehren').wechseln(), zeilen = async () => (await s.alle('bereich_einstellung')).map(z => z.daten), HEUTE = heuteDatum()
  await fuehren('essen', true); assert.deepEqual(await zeilen(), [], 'ab Werk ist Essen an'); assert.equal(x.ablage('korb').length, 0)
  await Promise.all([fuehren('essen', false), fuehren('essen', true), fuehren('essen', false)]); assert.deepEqual(await zeilen(), [{ bereich: 'essen', an: false, seit: null }], 'schnell hintereinander: eine Zeile, der letzte Tipp gilt')
  await fuehren('essen', true); assert.deepEqual(await zeilen(), [{ bereich: 'essen', an: true, seit: HEUTE }]); const [{ rev }] = await s.alle('bereich_einstellung'); await fuehren('essen', true); assert.equal((await s.alle('bereich_einstellung'))[0].rev, rev)
  // Ein gescheiterter hält den nächsten nicht auf
  x.idb.stoere = true; await assert.rejects(fuehren('essen', false)); x.idb.stoere = false; await fuehren('essen', false); assert.deepEqual((await zeilen()).map(d => d.an), [false])
})

test('Adresse: Vorsatz einer anderen Person, der eigene fällt weg, Unlesbares gilt nicht', () => {
  const ben = '019b0000-0000-7000-8000-0000000000b1', ich = '019b0000-0000-7000-8000-0000000000a1', f = (h) => { const { person, teile } = vorsatz(h.split('/'), ich); return [person, teile.join('/')] }
  assert.deepEqual(f(`person/${ben}/start`), [ben, 'start']); assert.deepEqual(f(`person/${ben}/start/2026-12-24`), [ben, 'start/2026-12-24']); assert.deepEqual(f(`person/${ben}/kueche`), [ben, 'kueche']); assert.deepEqual(f(`person/${ben}`), [ben, 'start'])
  assert.deepEqual(f(`person/${ich}/start/2026-12-24`), [null, 'start/2026-12-24']); assert.deepEqual(f('start/2026-12-24'), [null, 'start/2026-12-24'])
  for (const h of ['person', 'person/x/start', `person/${ben}x/start`, `person/${ben.toUpperCase()}/start`]) assert.deepEqual(f(h), [null, h], h)
  assert.deepEqual(['1', '2', '3', '4', '0', '', undefined, '2026-12-24', '11'].map(schrittAus), [1, 2, 3, 1, 1, 1, 1, 1, 1])
})

test('Jeder Bereich hat einen Satz im ersten Start, und jeder, der sich freigeben lässt, seinen Namen im Satz', () => {
  const de = JSON.parse(readFileSync(new URL('../web/sprachen/de.json', import.meta.url), 'utf8'))
  assert.deepEqual([...Object.keys(BEREICHE), ...SPAETER.map(b => b.id)].filter(id => !de['bereich.' + id]), []); assert.deepEqual(Object.keys(BEREICHE).filter(id => !de[`fach.bereich_${id}_was`]), [])
})
