// Aufräumen beim Ende einer Sitzung (kern/web/start.jsx), wörtlich aus der Datei geholt, am Nachbau von IndexedDB: Bricht es ab, holt der nächste Start es nach.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MARKE } from '../../marke.js'
import { g, geraet, s } from './geraete.js'
const text = readFileSync(new URL('../web/start.jsx', import.meta.url), 'utf8')
const teil = (von, bis) => { const i = text.indexOf(von), j = text.indexOf(bis); assert.ok(i >= 0 && j > i, von); return text.slice(i, j) }
const bauen = (dazu) => { const n = { ...s, istSchalter: g.istSchalter, MARKE, FARBEN: 'x', sessionStorage: {}, ...dazu }
  return new Function(...Object.keys(n), teil('const VOR = ', '/** Sitzung auf dem Server beenden') + teil('/** Alles, was die App im Browser gemerkt hat', 'const abmeldungNachholen') + ';return { vorigesLoeschen, raeumen, raeumenVorgemerkt, ichMerken }')(...Object.keys(n).map(k => n[k])) }
const zeile = { tabelle: 'kasten', id: 'k', haushalt_id: null, daten: { name: 'privat' }, version: 1, aenderung_nr: 1, geaendert_geraet: '2026-12-20T10:00:00.000Z', geloescht: false }
// Object.keys(localStorage) liefert im Browser die Schlüssel; der Nachbau bekommt sie als Eigenschaften
const speicher = () => { const o = {}; for (const [n, f] of Object.entries({ getItem: (k) => o[k] ?? null, setItem: (k, w) => { o[k] = String(w) }, removeItem: (k) => { delete o[k] } })) Object.defineProperty(o, n, { value: f }); return o }
const mitDaten = async (person) => { const x = await geraet(person).wechseln(); await g.antwortUebernehmen({ voll: null }, { daten: { stroeme: [{ strom: 'ich:' + person, seit: 0, laden_bis: 0 }] }, teil: null, voll: null }, { ergebnisse: [], haushalte: [], freigaben: [], stroeme: [{ strom: 'ich:' + person, aenderungen: [zeile], stand: 5, laden_bis: 5, bereinigt: 0, mehr: false }] }); return x }
const da = (x) => x.idb.lager.has(MARKE.technisch + '-' + x.person)

test('Sitzung abgelaufen: Daten und Konto sind weg, der Schalter bleibt', async () => {
  const x = await mitDaten('a1'), localStorage = speicher(), h = bauen({ localStorage }); h.ichMerken({ id: 'a1' }); localStorage.setItem(MARKE.kurz + '.geraet.a1', 'an'); localStorage.setItem(MARKE.kurz + '.entwurf.x', '1')
  await h.vorigesLoeschen(); assert.deepEqual([da(x), Object.keys(localStorage)], [false, [MARKE.kurz + '.geraet.a1']])
})
test('Bricht die App beim Löschen ab, holt der nächste Start es nach; das Konto, das jetzt gilt, bleibt', async () => {
  const x = await mitDaten('a2'), localStorage = speicher(), h = bauen({ localStorage, nurOffeneBehalten: async () => { throw new Error('App beendet') } }); h.ichMerken({ id: 'a2' })
  await h.vorigesLoeschen(); assert.ok(da(x)); assert.deepEqual(h.raeumenVorgemerkt(), ['a2'])
  const n = bauen({ localStorage }); await n.raeumen(); assert.deepEqual([da(x), n.raeumenVorgemerkt()], [false, []])
  const y = await mitDaten('a3'); localStorage.setItem(MARKE.kurz + '.raeumen', '["a3"]'); n.ichMerken({ id: 'a3' }); await n.raeumen()
  assert.equal(y.ablage('zeilen').length, 1)
})
test('Offenes überlebt das Ende der Sitzung', async () => {
  const x = await mitDaten('a4'), h = bauen({ localStorage: speicher() }); h.ichMerken({ id: 'a4' }); await s.speichern('kasten', 'neu', { name: 'offen' })
  await h.vorigesLoeschen(); await x.wechseln(); assert.deepEqual((await s.alle('kasten')).map(z => z.id), ['neu'])
})
