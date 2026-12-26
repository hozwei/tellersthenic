// Daten auf dem Gerät (kern/web/speicher.js, geraet.js) in Node: verlorene Verbindung, Formulare auf altem Stand, Schreiben außerhalb des Speichers,
// abgelehnte Einträge, Ströme anlegen und nehmen, der Schalter für Empfindliches. Die Regeln des Abgleichs im Ganzen prüft geraet-modell.test.js.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MARKE } from '../../marke.js'
import { TAG_MS, g, geraet, s, tag, uhr } from './geraete.js'

afterEach(() => uhr.zurueck())
const ding = (menge) => ({ kasten_id: 'k', menge })
const ZEIT = '2026-12-20T10:00:00.000Z'
const zeile = (tabelle, id, o = {}) => ({ tabelle, id, haushalt_id: null, daten: { name: id }, version: 1, aenderung_nr: 1, geaendert_geraet: ZEIT, geloescht: false, ...o })
const H = (id, o = {}) => ({ id, name: 'Haus ' + id, ruht: false, rolle: 'verwalter', vorgabe: true, mitglieder: [], ...o })
let haushalte = []
const neu = async (person = 'u1') => { haushalte = []; return geraet(person).wechseln() }
/** Eine Runde mit dieser Antwort: ergebnis(eintrag) je gesendetem Eintrag, stroeme: {art: {aenderungen, stand, …}}. */
async function runde({ ergebnis = (e) => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: 50, aenderung_nr: 50 }) }), stroeme = {}, dazwischen = null, lauf = { voll: null } } = {}) {
  const q = await g.anfrageHolen(lauf)
  await dazwischen?.()
  const weiter = await g.antwortUebernehmen(lauf, q, { ergebnisse: q.daten.aenderungen.map(ergebnis), haushalte, freigaben: [], konflikte: 0, hinweise: [],
    stroeme: q.daten.stroeme.filter(x => !haushalte.some(h => h.ruht && 'h:' + h.id === x.strom)).map(x => ({ strom: x.strom, aenderungen: [], stand: x.seit || 1, mehr: false, voll: false, laden_bis: x.laden_bis || 1, bereinigt: x.bereinigt, ...stroeme[x.strom.split(':')[0]] })) })
  return { weiter, lauf, gesendet: q.daten.aenderungen, daten: q.daten }
}
const vomServer = (aenderungen, stand, o = {}) => runde({ stroeme: { ich: { aenderungen, stand, ...o } } })

for (const ereignis of [true, false]) test(`Der Browser schließt die Verbindung (${ereignis ? 'mit' : 'ohne'} Ereignis): Lesen und Schreiben gehen weiter, Gelesenes gilt weiter`, async () => {
  const { idb } = await neu()
  await s.speichern('ding', '1', ding(1))
  const v = s.verbindung()
  idb.verliere({ ereignis })
  await Promise.all([s.speichern('ding', '2', ding(2)), s.speichern('ding', '3', ding(3)), s.alle('ding')])
  assert.equal(await s.unuebertragen(), 3); assert.equal((await s.alle('ding')).length, 3)
  assert.equal(s.offenFuer(), 'u1'); assert.equal(s.verbindung(), v)
})

test('Nach dem Abmelden öffnet nichts mehr von selbst; ein anderes Fenster erfährt davon', async () => {
  const { idb } = await neu()
  idb.verliere(); await s.entfernen('u1')
  await assert.rejects(s.alle('ding')); assert.equal(idb.lager.has(MARKE.technisch + '-u1'), false)
  let zu = 0
  s.ereignisse.addEventListener('geschlossen', () => zu++)
  await s.oeffnen('u1')
  await new Promise(ok => { idb.deleteDatabase(MARKE.technisch + '-u1').onsuccess = ok })
  assert.equal(zu, 1); assert.equal(s.offenFuer(), null)
  await assert.rejects(s.speichern('ding', '1', ding(1)))
})

test('Derselbe Stand löst nichts aus; eine kleinere Nummer aus einem Strom wird übergangen, eine neue Nummer ohne neue Version kommt an', async () => {
  await neu()
  const z = (name, nr, version = 5) => zeile('kasten', 'v', { daten: { name }, version, aenderung_nr: nr }), name = async () => (await s.holen('kasten', 'v')).daten.name
  await vomServer([z('eins', 5)], 5)
  let gemeldet = 0
  s.ereignisse.addEventListener('geaendert', () => gemeldet++)
  await vomServer([z('eins', 5)], 6); assert.equal(gemeldet, 0)
  await vomServer([z('ergänzt', 9)], 9); assert.equal(await name(), 'ergänzt'); assert.equal(gemeldet, 1)
  await vomServer([z('alt', 7, 7)], 10); assert.equal(await name(), 'ergänzt')
  await vomServer([z('Verweis geleert', 9)], 11); assert.equal(await name(), 'Verweis geleert', 'gleiche Nummer, anderer Inhalt')
  await s.speichern('kasten', 'v', { name: 'von mir' }); await vomServer([z('noch mehr', 12)], 12).catch(() => {})
})

test('Tabelle mit einzelnen Spalten: Jede geänderte trägt, wann, nie früher als bisher, und die übrigen behalten ihre Zeit', async () => {
  await neu(); const da = async () => (await s.holen('vorliebe', 'u1')).daten, um = (ms) => new Date(ms).toISOString(), T = Date.parse('2026-12-20T10:00:00.000Z'); let jetzt = T; Date.now = () => jetzt
  await s.speichern('vorliebe', 'u1', { worte: [], farbe: 'rot', form: null }); assert.deepEqual((await da()).gesetzt, { farbe: um(T) }, 'Leeres hat niemand gesetzt')
  jetzt += 5000; await s.aendern('vorliebe', 'u1', { form: 'rund', farbe: 'rot' }); assert.deepEqual((await da()).gesetzt, { farbe: um(T), form: um(T + 5000) })
  // Die Uhr geht nach: Herausgenommen ist trotzdem später als gesetzt. Was der Aufrufer an Zeiten mitgibt, zählt nicht
  jetzt = T - 60_000; await s.speichern('vorliebe', 'u1', { ...await da(), farbe: null, gesetzt: {} }); assert.deepEqual((await da()).gesetzt, { farbe: um(T + 1), form: um(T + 5000) })
  await s.speichern('kasten', 'k', { name: 'ohne' }); assert.deepEqual((await s.holen('kasten', 'k')).daten, { name: 'ohne' })
  const weg = await s.speichern('vorliebe', 'u1', null, { loeschen: true }); assert.deepEqual(weg.daten.gesetzt, { farbe: um(T + 1), form: um(T + 5000) }, 'Löschen ändert keine Spalte')
})

test('Ein Formular auf altem Stand überschreibt nichts still: Änderung auf einem anderen Gerät und in einem anderen Fenster', async () => {
  await neu()
  await vomServer([zeile('kasten', 'v', { version: 5, aenderung_nr: 5 })], 5)
  const basis = s.standVon(await s.holen('kasten', 'v'))
  assert.equal(s.ueberholt(await s.holen('kasten', 'v'), basis), false)
  await s.speichern('kasten', 'v', { name: 'anderes Fenster' })
  await runde({ ergebnis: (e) => ({ status: 'ok', zeile: zeile('kasten', 'v', { version: 6, aenderung_nr: 6, daten: e.daten }) }) })
  assert.equal(s.ueberholt(await s.holen('kasten', 'v'), basis), true)
  assert.equal((await s.speichern('kasten', 'v', { name: 'Formular' }, { basis })).version, 5, 'alte Version geht mit: Der Server erkennt den Konflikt')
  const jetzt = s.standVon(await s.holen('kasten', 'v'))
  assert.equal((await s.speichern('kasten', 'v', { name: 'Formular 2' }, { basis: jetzt })).version, 5)
})

test('Schreiben: Fehlt die Zeile zum Ändern oder Löschen, ist das ein Fehler; Anlegen lässt Vorhandenes stehen; der Zähler gilt für das ganze Gerät', async () => {
  await neu()
  await assert.rejects(s.aendern('ding', 'fehlt', { menge: 1 }), /fehlt/); await assert.rejects(s.speichern('ding', 'fehlt', null, { loeschen: true }), /fehlt/)
  await assert.rejects(s.speichern('summe', 'x', {}), /führt der Server/)
  assert.equal(await s.unuebertragen(), 0)
  const [a, b] = await Promise.all([s.anlegen('ding', '1', ding(8)), s.anlegen('ding', '1', ding(6))])
  assert.deepEqual([a.daten.menge, b.daten.menge], [8, 8])
  const weg = await s.speichern('ding', '1', null, { loeschen: true })
  await assert.rejects(s.aendern('ding', '1', { menge: 1 }), /fehlt/)
  const z = await s.anlegen('ding', '1', ding(5)), y = await s.speichern('ding', '2', ding(1))
  assert.equal(z.daten.menge, 5); assert.ok(weg.rev > a.rev && z.rev > weg.rev && y.rev > z.rev)
  await assert.rejects(s.speichernAlle([{ tabelle: 'ding', id: '9', daten: ding(1) }, { tabelle: 'ding', id: 'fehlt', felder: { menge: 1 } }]), /fehlt/)
  assert.equal(await s.holen('ding', '9'), undefined, 'alle oder keine')
})

test('Eine Zeile, die nicht auf dem Gerät liegt: Sie kommt mit ihrer Version in den Korb und verschwindet nach der Bestätigung, samt Meldung für die Seiten', async () => {
  await neu()
  await vomServer([], 5)
  const alt = zeile('tagebuch', 't', { daten: { datum: tag(-40), text: 'alt' }, version: 3, aenderung_nr: 4 })
  const z = await s.speichern('tagebuch', 't', { datum: tag(-40), text: 'neu' }, { zeile: alt })
  assert.deepEqual([z.version, z.aenderung_nr], [3, 4])
  assert.equal((await s.aendern('tagebuch', 't', { text: 'noch neuer' }, { zeile: alt })).daten.text, 'noch neuer', 'liegt sie da, gilt die gespeicherte')
  let gemeldet = []
  const f = (e) => { gemeldet = e.detail.zeilen }
  s.ereignisse.addEventListener('geaendert', f)
  const { gesendet } = await runde()
  s.ereignisse.removeEventListener('geaendert', f)
  assert.equal(gesendet[0].version_basis, 3); assert.equal(await s.holen('tagebuch', 't'), undefined); assert.equal(await s.unuebertragen(), 0)
  assert.deepEqual(gemeldet.map(z => [z.id, z.weg, z.daten.text, z.version]), [['t', true, 'noch neuer', 50]])
})

test('Rückgängig baut nach dem Übertragen auf dem Grabstein auf, vorher auf der Zeile im Korb', async () => {
  await neu()
  await vomServer([zeile('kasten', 'v', { version: 5, aenderung_nr: 5 })], 5)
  let weg = await s.speichern('kasten', 'v', null, { loeschen: true })
  assert.deepEqual([(await s.rueckgaengig(weg)).version, (await s.holen('kasten', 'v')).geloescht], [5, false])
  weg = await s.speichern('kasten', 'v', null, { loeschen: true })
  await runde({ ergebnis: (e) => ({ status: 'ok', zeile: zeile('kasten', 'v', { version: 9, aenderung_nr: 9, geloescht: true, daten: null }) }) })
  assert.equal(await s.holen('kasten', 'v'), undefined)
  const z = await s.rueckgaengig(weg); assert.deepEqual([z.version, z.daten.name], [9, 'v'])
})

test('Ersetzt der Server die Kennung, meint eine Seite mit der alten die neue', async () => {
  await neu()
  await s.speichern('tagblatt', 'A', { datum: tag(), stufe: 1 })
  await runde({ ergebnis: () => ({ status: 'konflikt', gewinner: 'geraet', zeile: zeile('tagblatt', 'B', { version: 7, aenderung_nr: 7, daten: { datum: tag(), stufe: 1 } }) }) })
  const z = await s.aendern('tagblatt', 'A', { stufe: 3 })
  assert.deepEqual([z.id, z.version, z.daten.stufe], ['B', 7, 3]); assert.deepEqual((await s.alle('tagblatt')).map(z => z.id), ['B'])
})

test('Haushaltszeilen gehen in den Haushalt mit der Vorgabe, wenn keiner genannt ist', async () => {
  await neu()
  await assert.rejects(s.speichern('zettel', 'z', { titel: 'x' }), /Haushalt fehlt/)
  haushalte = [H('h1', { vorgabe: false }), H('h2')]; await runde()
  const a = await s.speichern('zettel', 'z1', { titel: 'x' }), b = await s.speichern('zettel', 'z2', { titel: 'x' }, { haushalt_id: 'h1' })
  assert.deepEqual([a.haushalt_id, a.strom, a.erstellt_von, a.geaendert_von, b.haushalt_id], ['h2', 'h:h2', 'u1', 'u1', 'h1'])
})

test('Abgelehnt: ganz nach „Nicht übernommen“, der Server gilt; nochmal versuchen mit der alten Version, in meinen Haushalt, verwerfen', async () => {
  await neu()
  haushalte = [H('h1')]; await runde()
  await runde({ stroeme: { h: { aenderungen: [zeile('zettel', 'z', { haushalt_id: 'h1', version: 5, aenderung_nr: 5, daten: { titel: 'Server' }, erstellt_von: 'u2', geaendert_von: 'u2' })], stand: 5 } } })
  const ablehnen = (fehler, mitZeile = true) => runde({ ergebnis: () => ({ status: 'abgelehnt', fehler, zeile: mitZeile ? zeile('zettel', 'z', { haushalt_id: 'h1', version: 8, aenderung_nr: 8, daten: { titel: 'Server 2' }, erstellt_von: 'u2', geaendert_von: 'u2' }) : null }) })
  await s.speichern('zettel', 'z', { titel: 'meins' }); await ablehnen('haushalt.keine_rechte')
  assert.equal((await s.holen('zettel', 'z')).daten.titel, 'Server 2'); assert.equal(await s.unuebertragen(), 1)
  const [x] = await s.abgelehntes()
  assert.deepEqual([x.daten.titel, x.version, x.haushalt, x.fehler, x.erstellt_von], ['meins', 5, 'Haus h1', 'haushalt.keine_rechte', 'u2'])
  await s.speichern('zettel', 'z', { titel: 'zweiter Versuch' })
  assert.equal(await g.abgelehntNochmal(x.nr), null, 'liegt für die Zeile schon etwas im Korb, geht es erst danach')
  await ablehnen('haushalt.keine_rechte'); assert.equal((await s.abgelehntes()).length, 2, 'mehrere stehen nebeneinander')
  const z = await g.abgelehntNochmal(x.nr); assert.deepEqual([z.id, z.version, z.daten.titel], ['z', 5, 'meins'])
  await ablehnen('abgleich.entfernt', false); assert.equal(await s.holen('zettel', 'z'), undefined)
  const l = await s.abgelehntes(), entfernt = l.find(x => x.fehler === 'abgleich.entfernt')
  const n = await g.abgelehntNochmal(entfernt.nr); assert.ok(n.id !== 'z' && n.version === null && n.erstellt_von === 'u1')
  const m = await g.abgelehntInHaushalt(l.find(x => x !== entfernt && x.nr !== entfernt.nr).nr, 'h1'); assert.ok(m.id !== 'z' && m.version === null)
  assert.equal(await g.abgelehntInHaushalt(1, 'gibtsnicht'), null); assert.equal((await s.abgelehntes()).length, 0)
  await s.speichern('kasten', 'k', { name: '' }); await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'abgleich.schema', zeile: null }) })
  for (const x of await s.abgelehntes()) await g.abgelehntVerwerfen(x.nr)
  assert.equal(await s.unuebertragen(), 0)
})

test('Sitzung abgelaufen: Korb, Abgelehntes, unterwegs und Zähler bleiben, alles Übrige ist weg; danach beginnt der Strom bei 0', async () => {
  const x = await neu()
  await vomServer([zeile('kasten', 'v'), zeile('kasten', 'w')], 5)
  await s.speichern('kasten', 'ab', { name: 'x' }); await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'abgleich.grenze', zeile: null }) })
  const { rev } = await s.speichern('kasten', 'v', { name: 'offen' }); await g.anfrageHolen({ voll: null }) // Antwort kommt nie
  assert.equal(await s.nurOffeneBehalten(), false); await g.bereitmachen()
  assert.deepEqual((await s.alle('kasten')).map(z => z.id), ['v']); assert.equal((await s.abgelehntes()).length, 1); assert.equal(x.meta('unterwegs').length, 1)
  assert.deepEqual([x.strom().stand, x.strom().unvollstaendig], [0, true]); assert.ok((await s.speichern('kasten', 'n', { name: 'n' })).rev > rev)
  await neu(); await vomServer([zeile('kasten', 'v')], 5); assert.equal(await s.nurOffeneBehalten(), true, 'nichts zu behalten')
})

test('Ein Strom, der wieder beginnt, räumt Übertragenes weg und lässt Offenes stehen', async () => {
  const x = await neu()
  await g.empfindlichEinschalten(); await runde({ stroeme: { empfindlich: { aenderungen: [zeile('geheimnis', 'a', { daten: { datum: tag(), stufe: 1 } })], stand: 5 } } })
  await s.speichern('geheimnis', 'b', { datum: tag(-1), stufe: 2 })
  await g.empfindlichEinschalten()
  assert.deepEqual((await s.alle('geheimnis')).map(z => z.id), ['b']); assert.deepEqual([x.strom('empfindlich').stand, x.strom('empfindlich').unvollstaendig], [0, true])
})

test('Austritt: Offenes mit Inhalt nach „Nicht übernommen“, offene Löschungen fallen weg, nichts bleibt vom Haushalt, auch nicht in unterwegs', async () => {
  const x = await neu()
  haushalte = [H('h1')]; await runde()
  await runde({ stroeme: { h: { aenderungen: ['a', 'b'].map(id => zeile('zettel', id, { haushalt_id: 'h1', daten: { titel: id } })), stand: 5 } } })
  await s.speichern('zettel', 'a', { titel: 'geändert' }); await s.speichern('zettel', 'b', null, { loeschen: true }); await s.speichern('kasten', 'k', { name: 'meins' })
  await g.anfrageHolen({ voll: null }); g.vergessen()
  await s.speichern('kasten', 'k2', { name: 'x' })
  assert.equal(x.meta('unterwegs')[0].eintraege.length, 3)
  haushalte = []
  // Eine Antwort ohne Ergebnisse: ein anderer Lauf erfährt zuerst vom Austritt
  const q = { daten: { stroeme: [] }, teil: null, voll: null }
  await g.antwortUebernehmen({ voll: null }, q, { ergebnisse: [], stroeme: [], haushalte, freigaben: [] })
  assert.deepEqual((await s.abgelehntes()).map(y => [y.id, y.fehler, y.haushalt]), [['a', 'haushalt.kein_mitglied', 'Haus h1']])
  assert.deepEqual(x.meta('unterwegs')[0].eintraege.map(e => e.id), ['k']); assert.deepEqual((await s.korb()).map(k => k.id).sort(), ['k', 'k2'])
  assert.deepEqual([x.strom('h'), (await s.alle('zettel')).length], [undefined, 0])
})

test('Ruht die Mitgliedschaft, bleiben Zeilen und Korb, und nichts davon geht hinaus', async () => {
  await neu()
  haushalte = [H('h1')]; await runde(); await runde({ stroeme: { h: { aenderungen: [zeile('zettel', 'a', { haushalt_id: 'h1', daten: { titel: 'a' } })], stand: 5 } } })
  haushalte = [{ id: 'h1', name: 'Haus', ruht: true }]; await runde()
  await s.speichern('zettel', 'a', { titel: 'neu' }); await s.speichern('kasten', 'k', { name: 'k' })
  const r = await runde(); assert.deepEqual(r.gesendet.map(e => e.id), ['k']); assert.equal(r.weiter, false)
  assert.equal((await s.holen('zettel', 'a')).daten.titel, 'neu')
  haushalte = [H('h1')]; await runde(); assert.deepEqual((await runde()).gesendet.map(e => e.id), ['a'])
})

test('Was wartet, geht nach 24 Stunden wieder hinaus; liegt der Beginn in der Zukunft, gilt es als abgelaufen; eine Änderung beendet das Warten', async () => {
  // Ab Mittag gerechnet: Eine Stunde zurück bliebe sonst kurz nach Mitternacht nicht am selben Tag
  const mittag = new Date().setHours(12, 0, 0, 0) - Date.now(); uhr.stellen(mittag); await neu(); await vomServer([], 5)
  const versuch = async () => { const q = await g.anfrageHolen({ voll: null }); if (q.teil) await g.teilAbgewiesen(q.teil); return q.daten.aenderungen.map(e => e.id) }
  await s.speichern('kasten', 'k', { name: 'x' })
  assert.deepEqual(await versuch(), ['k']); assert.deepEqual(await versuch(), [])
  uhr.stellen(mittag - 3600_000); assert.deepEqual(await versuch(), ['k'], 'Uhr zurückgestellt'); assert.deepEqual(await versuch(), [])
  uhr.stellen(mittag + 22 * 3600_000); assert.deepEqual(await versuch(), []); uhr.stellen(mittag + 24 * 3600_000); assert.deepEqual(await versuch(), ['k'])
  await s.speichern('kasten', 'k', { name: 'y' }); assert.deepEqual(await versuch(), ['k'])
})

test('Dreimal 500 am selben Teil: Die Hälften behalten die Kennung der Anfrage, bis der eine Eintrag feststeht', async () => {
  const x = await neu(); await vomServer([], 5)
  for (const id of ['a', 'b', 'c']) await s.speichern('kasten', id, { name: id })
  const anfragen = new Set(), gestoert = async () => { const q = await g.anfrageHolen({ voll: null }); anfragen.add(q.daten.anfrage); const dritte = await g.teilGestoert(q.teil); if (dritte) await g.teilHalbieren(q.teil); return [dritte, q.daten.aenderungen.map(e => e.id).join('')] }
  assert.deepEqual([await gestoert(), await gestoert(), await gestoert()], [[false, 'abc'], [false, 'abc'], [true, 'abc']])
  assert.deepEqual(x.meta('unterwegs').map(t => t.eintraege.map(e => e.id).join('')), ['ab', 'c'])
  for (let i = 0; i < 3; i++) await gestoert()
  for (let i = 0; i < 3; i++) await gestoert()
  assert.equal(anfragen.size, 1); assert.deepEqual(Object.keys(x.meta('wartet')), ['kasten:a'])
  assert.deepEqual((await runde()).gesendet.map(e => e.id), ['b']); assert.deepEqual((await runde()).gesendet.map(e => e.id), ['c'])
  assert.deepEqual((await s.korb()).map(k => k.id), ['a'])
})

test('Das Fenster: Was herausläuft, verschwindet; ging die Uhr vor oder ist das Fenster jetzt größer oder weg, lädt der Strom von vorn', async () => {
  const x = await neu(), tb = (id, n) => zeile('tagebuch', id, { daten: { datum: tag(n), text: id } })
  await vomServer([tb('heute', 0), tb('neun', -9), zeile('kasten', 'k')], 5)
  await s.speichern('tagebuch', 'offen', { datum: tag(-9), text: 'offen' })
  uhr.stellen(3 * TAG_MS); await g.aufraeumen()
  assert.deepEqual((await s.alle('tagebuch')).map(z => z.id).sort(), ['heute', 'offen']); assert.equal((await s.alle('kasten')).length, 1); assert.equal(x.strom().geladen_ab.tagebuch, tag(-10))
  await runde()
  uhr.zurueck()
  const q = await g.anfrageHolen({ voll: null }); assert.deepEqual([q.daten.stroeme.length, q.daten.stroeme[0].seit, q.daten.fenster_ab.tagebuch], [1, 0, tag(-10)])
  const { fach } = await import('../web/fach.js')
  await runde(); assert.equal((await g.anfrageHolen({ voll: null })).voll, null)
  const t = fach.tabellen.tagebuch
  try { for (const fenster of [12, undefined]) { fach.tabellen.tagebuch = { ...t, fenster }; assert.ok((await g.anfrageHolen({ voll: null })).voll, 'Fenster ' + fenster) } } finally { fach.tabellen.tagebuch = t }
})

test('Der Schalter: aus liegt nichts Empfindliches auf dem Gerät; Offenes hält das Ausschalten auf, außer die Person verwirft es', async () => {
  const x = await neu(), sauber = () => !/geheim|empfindlich/.test(x.alles())
  await assert.rejects(s.speichern('geheimnis', 'g', { datum: tag(), stufe: 1 }), s.NichtAufDemGeraet); assert.ok(sauber())
  await g.empfindlichEinschalten(); await s.speichern('geheimnis', 'g', { datum: tag(), stufe: 1 }); await g.anfrageHolen({ voll: null })
  assert.equal(await g.empfindlichAusschalten(), 1); assert.equal((await s.alle('geheimnis')).length, 1); assert.equal(x.merker.get(MARKE.kurz + '.geraet.u1'), 'an')
  assert.equal(await g.empfindlichAusschalten({ verwerfen: await g.empfindlichOffenes() }), 0); assert.ok(sauber(), x.alles())
  // Eine Antwort von vorher bringt nichts zurück
  await g.antwortUebernehmen({ voll: null }, { daten: { stroeme: [{ strom: 'empfindlich:u1', seit: 0, laden_bis: 0 }] }, teil: null, voll: null }, { ergebnisse: [], stroeme: [{ strom: 'empfindlich:u1', aenderungen: [zeile('geheimnis', 'h', { daten: { datum: tag(), stufe: 1 } })], stand: 9, mehr: false }], haushalte: [] })
  assert.ok(sauber())
})

test('Der Schalter und ein Abbruch: Was in localStorage steht und was auf dem Gerät liegt, kommt beim Öffnen wieder zusammen, ohne Verlust', async () => {
  const k = MARKE.kurz + '.geraet.u1', wert = { datum: tag(), stufe: 1 }
  let x = await neu(); await g.empfindlichEinschalten(); x.merker.set(k, 'aus'); await x.wechseln()
  assert.deepEqual([x.strom('empfindlich'), x.merker.get(k)], [undefined, undefined], 'Ausschalten riss ab: wird beendet')
  x = await neu(); await g.empfindlichEinschalten(); await s.speichern('geheimnis', 'g', wert); x.merker.set(k, 'aus'); await x.wechseln()
  assert.deepEqual([(await s.alle('geheimnis')).length, x.merker.get(k)], [1, 'an'], 'Offenes geht nicht still verloren')
  x = await neu(); await g.empfindlichEinschalten(); x.merker.clear(); await x.wechseln()
  assert.ok(x.strom('empfindlich') && x.merker.get(k) === 'an', 'der Browser hat localStorage geleert')
  x = await neu(); await g.empfindlichEinschalten(); await s.speichern('geheimnis', 'g', wert); await s.nurOffeneBehalten(); await x.wechseln()
  assert.ok(x.strom('empfindlich')?.unvollstaendig && (await s.alle('geheimnis')).length === 1, 'nach abgelaufener Sitzung')
  x = await neu(); await g.empfindlichEinschalten(); x.idb.stoere = true; await assert.rejects(g.empfindlichAusschalten()); x.idb.stoere = false
  assert.equal(x.merker.get(k), 'an')
})
