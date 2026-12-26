// Einen Bereich festhalten oder nicht (kern/web/bereiche.js, fuehren): eine Zeile je Bereich, auch bei schnellen Tipps und ohne Netz. Dazu, was der Server von
// einem Bereich noch nicht hat.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { a, geraet, s, tag } from './geraete.js'
import { kleinerServer } from './kleiner-server.js'

const { abgelehntesVerwerfen, fuehren, nochHier, umgestellt } = await import('../web/bereiche.js')
let o, nr = 0
beforeEach(async () => { o = kleinerServer(); await geraet('ich').wechseln() })
afterEach(() => { a.anhalten() })
const da = async () => (await s.alle('bereich_einstellung')).map(z => [z.daten.bereich, z.daten.an, z.daten.seit])

test('Die erste Wahl legt die Zeile an, jede weitere ändert sie; was schon gilt, auch ab Werk, schreibt nichts', async () => {
  await fuehren('tagebuch', true); await fuehren('blaetter', false); assert.deepEqual(await da(), [], 'ab Werk an und aus')
  await fuehren('tagebuch', false); assert.deepEqual(await da(), [['tagebuch', false, null]]); const [{ id }] = await s.alle('bereich_einstellung'); await fuehren('tagebuch', true); assert.deepEqual(await da(), [['tagebuch', true, tag()]]); assert.equal((await s.alle('bereich_einstellung'))[0].id, id)
  await a.abgleichen(); assert.equal(await s.unuebertragen(), 0); await fuehren('tagebuch', true); assert.equal(await s.unuebertragen(), 0, 'nichts zu übertragen')
  await fuehren('blaetter', true); assert.deepEqual((await da()).map(x => x[0]).sort(), ['blaetter', 'tagebuch'])
})
test('Zwei schnelle Tipps: eine Zeile, der letzte gilt; ohne Netz ebenso, und danach kommt es an', async () => {
  o.art = 'netz'; await Promise.all([fuehren('tagebuch', false), fuehren('tagebuch', true), fuehren('tagebuch', false)]); assert.deepEqual(await da(), [['tagebuch', false, null]])
  o.art = null; await a.abgleichen(); assert.deepEqual([...o.zeilen.values()].map(z => z.daten.an), [false])
})
test('Scheitert das Schreiben, sagt es der Aufruf, und der nächste geht wieder', async () => {
  s.schliessen(); await assert.rejects(fuehren('tagebuch', false)); await s.oeffnen('ich'); await fuehren('tagebuch', false); assert.deepEqual(await da(), [['tagebuch', false, null]])
})
test('Umgestellt ist ein Bereich, bis der Server seine Einstellung hat; andere Einträge zählen nicht', async () => {
  o.art = 'netz'; await s.speichern('tagebuch', s.uuid7(), { datum: tag(), text: 'x', zettel_id: null }); assert.deepEqual([...await umgestellt()], []); await fuehren('tagebuch', false); await a.abgleichen(); assert.deepEqual([...await umgestellt()], ['tagebuch'])
  o.art = null; await a.abgleichen(); assert.deepEqual([...await umgestellt()], []); s.schliessen(); await assert.rejects(umgestellt(), 'Nicht zu lesen ist nicht „nichts“'); await s.oeffnen('ich')
})
test('Noch hier ist, was der Server von einem Bereich nicht hat: auch Löschungen, je Zeile nach ihrem Bereich, nichts Übertragenes', async () => {
  const [weg, blatt] = [s.uuid7(), s.uuid7()]; await s.speichern('tagblatt', weg, { datum: tag(), stufe: 1 }); await a.abgleichen(); assert.deepEqual(await nochHier('blaetter'), [], 'übertragen')
  o.art = 'netz'; await s.speichern('tagblatt', weg, null, { loeschen: true }); await s.speichern('tagblatt', blatt, { datum: tag(-1), stufe: 4 }); await s.speichern('notizbuch', s.uuid7(), { datum: tag(), titel: 'n', text: null, zahl: null, fertig_am: null }); await s.speichern('kasten', s.uuid7(), { name: 'k' }); await a.abgleichen()
  const arten = async (b) => (await nochHier(b)).map(z => z.tabelle).sort(); assert.deepEqual([await arten('blaetter'), await arten('spitzen'), await arten('tagebuch')], [['notizbuch', 'tagblatt'], ['tagblatt'], []])
})
test('Nach dem Löschen eines Bereichs liegt auch sein Abgelehntes nicht mehr hier, das der übrigen schon', async () => {
  for (const [tabelle, daten] of [['tagblatt', { datum: tag(), stufe: 1 }], ['tagblatt', { datum: tag(-1), stufe: 4 }], ['kasten', { name: 'k' }], ['notizbuch', null]]) await s.tx(['abgelehnt'], 'readwrite', x => s.p(x.abgelehnt.put({ nr: ++nr, tabelle, id: s.uuid7(), strom: 'ich:ich', haushalt_id: null, haushalt: null, daten, version: null, geaendert_geraet: new Date().toISOString(), geloescht: false, erstellt_von: null, fehler: 'abgleich.schema', zeit: '' })))
  await abgelehntesVerwerfen('blaetter'); assert.deepEqual((await s.abgelehntes()).map(x => [x.tabelle, x.daten?.stufe]), [['tagblatt', 4], ['kasten', undefined], ['notizbuch', undefined]])
})
