// Störungen am Gerät: Zwei Dinge geschehen zugleich, der Server oder der Weg dorthin ist gestört, ein anderes Fenster war schneller.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MARKE } from '../../marke.js'
import { a, g, geraet, s, tag, uhr } from './geraete.js'
afterEach(() => { uhr.zurueck(); g.vergessen() })
const ZEIT = '2026-12-20T10:00:00.000Z'
const zeile = (tabelle, id, o = {}) => ({ tabelle, id, haushalt_id: null, daten: { name: id }, version: 1, aenderung_nr: 1, geaendert_geraet: ZEIT, geloescht: false, ...o })
const H = (id, o = {}) => ({ id, name: 'Haus ' + id, ruht: false, rolle: 'verwalter', vorgabe: true, mitglieder: [], ...o })
let haushalte = [], lfd = 0
const neu = async () => { haushalte = []; return geraet('p' + ++lfd).wechseln() }
async function uebernehmen(q, lauf, { ergebnis, stroeme = {} } = {}) {
  ergebnis ??= (e) => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: 50, aenderung_nr: 50 }) })
  return g.antwortUebernehmen(lauf, q, { ergebnisse: q.daten.aenderungen.map(ergebnis), haushalte, freigaben: [], konflikte: 0, hinweise: [],
    stroeme: q.daten.stroeme.map(x => ({ strom: x.strom, aenderungen: [], stand: x.seit || 1, mehr: false, voll: false, laden_bis: x.laden_bis || 1, bereinigt: x.bereinigt, ...stroeme[x.strom.split(':')[0]] })) })
}
async function runde(o = {}) { const lauf = { voll: null }, q = await g.anfrageHolen(lauf); await uebernehmen(q, lauf, o); return q }
const nur = (aenderungen, stand) => runde({ stroeme: { ich: { aenderungen, stand } } })

test('Schalter aus mit Verwerfen, während der dritte 500 unterwegs ist: nichts Empfindliches kommt zurück', async () => {
  const x = await neu(); await g.empfindlichEinschalten(); await runde()
  await s.speichern('geheimnis', 'g1', { datum: tag(), stufe: 1 }); await s.speichern('geheimnis', 'g2', { datum: tag(-1), stufe: 2 })
  let q
  for (let i = 0; i < 3; i++) { q = await g.anfrageHolen({ voll: null }); if (i < 2) await g.teilGestoert(q.teil) }
  await g.empfindlichAusschalten({ verwerfen: await g.empfindlichOffenes() })
  if (await g.teilGestoert(q.teil)) assert.fail('der Teil ist weg'); await g.teilHalbieren(q.teil)
  const danach = await g.anfrageHolen({ voll: null })
  assert.deepEqual([/geheimnis|empfindlich/.test(x.alles()), danach.daten.aenderungen.length], [false, 0], x.alles())
})
test('dasselbe mit einem Eintrag und 403: wartet nennt Tabelle und Kennung nicht', async () => {
  const x = await neu(); await g.empfindlichEinschalten(); await runde()
  await s.speichern('geheimnis', 'g1', { datum: tag(), stufe: 1 })
  const q = await g.anfrageHolen({ voll: null })
  await g.empfindlichAusschalten({ verwerfen: await g.empfindlichOffenes() }); await g.teilAbgewiesen(q.teil)
  assert.ok(!/geheimnis/.test(x.alles()), x.alles())
})
test('Austritt in einem anderen Fenster vor dem dritten 500: unterwegs hält nichts vom Haushalt', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde(); await runde()
  await s.speichern('zettel', 'a', { titel: 'a' }); await s.speichern('zettel', 'b', { titel: 'b' })
  let q
  for (let i = 0; i < 3; i++) { q = await g.anfrageHolen({ voll: null }); if (i < 2) await g.teilGestoert(q.teil) }
  await g.antwortUebernehmen({ voll: null }, { daten: { stroeme: [] }, teil: null, voll: null }, { ergebnisse: [], stroeme: [], haushalte: [], freigaben: [] })
  await g.teilGestoert(q.teil); await g.teilHalbieren(q.teil)
  assert.deepEqual(x.meta('unterwegs').flatMap(t => t.eintraege.map(e => e.haushalt_id)), [])
})
test('Rückgängig, nachdem der Server das Löschen verworfen hat (jemand hat später geändert): die andere Fassung bleibt oder wird ein Konflikt', async () => {
  await neu(); await nur([zeile('kasten', 'k', { version: 5, aenderung_nr: 5, daten: { name: 'alt' } })], 5)
  const weg = await s.speichern('kasten', 'k', null, { loeschen: true })
  await runde({ ergebnis: () => ({ status: 'konflikt', gewinner: 'server', zeile: zeile('kasten', 'k', { version: 6, aenderung_nr: 6, daten: { name: 'vom anderen Gerät' } }) }) })
  assert.equal((await s.holen('kasten', 'k')).daten.name, 'vom anderen Gerät')
  await s.rueckgaengig(weg)
  const z = await s.holen('kasten', 'k')
  assert.ok(z.daten.name === 'vom anderen Gerät' || z.version !== 6, `überschreibt still: ${JSON.stringify([z.daten, z.version])}`)
})
test('Formular offen, Zeile anderswo gelöscht, wiederhergestellt und geändert: überholt', async () => {
  await neu(); await nur([zeile('kasten', 'k', { version: 5, aenderung_nr: 5 })], 5)
  const basis = s.standVon(await s.holen('kasten', 'k'))
  await nur([zeile('kasten', 'k', { version: 6, aenderung_nr: 6, geloescht: true, daten: null })], 6)
  await nur([zeile('kasten', 'k', { version: 8, aenderung_nr: 8, daten: { name: 'neu vom anderen' } })], 8)
  assert.equal((await s.speichern('kasten', 'k', { name: 'Formular' }, { basis })).version, 5)
})
test('Der Weg wird mitten im Lauf gesperrt (WAF sperrt nach mehreren 403): kein weiterer Eintrag bekommt die Schuld', async () => {
  const x = await neu(); let abgewiesen = 0, anfragen = 0
  globalThis.fetch = async (url, { body }) => { anfragen++; if (abgewiesen >= 3 || body.includes('gift')) { abgewiesen++; return new Response('x', { status: 403 }) }
    const b = JSON.parse(body); return Response.json({ ergebnisse: b.aenderungen.map(e => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: 9, aenderung_nr: 9 }) })), stroeme: b.stroeme.map(q => ({ strom: q.strom, aenderungen: [], stand: 9, mehr: false, voll: false, laden_bis: 9, bereinigt: 0 })), haushalte: [], freigaben: [], konflikte: 0, hinweise: [] }) }
  await s.speichern('kasten', 'gift', { name: 'gift' }); for (let i = 0; i < 20; i++) await s.speichern('notizbuch', 'n' + i, { zahl: i })
  await a.abgleichen()
  const w = Object.keys(x.meta('wartet') || {}).filter(k => k !== 'kasten:gift')
  assert.deepEqual([w.length, a.zustand.fehler === null], [0, false], `${w.length} gesunde Einträge warten 24 h, Anfragen ${anfragen}, Fehler ${a.zustand.fehler}`)
})
test('Der Server ist für drei Versuche ganz gestört (500 auf alles): danach geht der Eintrag hinaus', async () => {
  const x = await neu(); let kaputt = true
  globalThis.fetch = async (url, { body }) => { if (kaputt) return Response.json({ fehler: 'fehler.intern', meldung: 'x' }, { status: 500 })
    const b = JSON.parse(body); return Response.json({ ergebnisse: b.aenderungen.map(e => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: 9, aenderung_nr: 9 }) })), stroeme: b.stroeme.map(q => ({ strom: q.strom, aenderungen: [], stand: 9, mehr: false, voll: false, laden_bis: 9, bereinigt: 0 })), haushalte: [], freigaben: [], konflikte: 0, hinweise: [] }) }
  await s.speichern('kasten', 'k', { name: 'k' })
  for (let i = 0; i < 3; i++) await a.abgleichen()
  kaputt = false; await a.abgleichen()
  assert.equal((await s.korb()).length, 0, 'wartet: ' + JSON.stringify(x.meta('wartet')) + ' Fehler: ' + a.zustand.fehler)
})
test('Der Proxy nimmt auch kleine Anfragen mit Einträgen nicht an (413): der Lauf endet', async () => {
  await neu(); let anfragen = 0
  globalThis.fetch = async (url, { body }) => { anfragen++; const b = JSON.parse(body); return b.aenderungen.length ? new Response('', { status: 413 }) : Response.json({ ergebnisse: [], stroeme: b.stroeme.map(q => ({ strom: q.strom, aenderungen: [], stand: 9, mehr: false, voll: false, laden_bis: 9, bereinigt: 0 })), haushalte: [], freigaben: [], konflikte: 0, hinweise: [] }) }
  for (let i = 0; i < 3; i++) await s.speichern('kasten', 'k' + i, { name: 'k' })
  await a.abgleichen()
  assert.ok(anfragen < 20, `${anfragen} Anfragen, ${a.zustand.fehler}`)
})
test('Eine Zeile einer Tabelle, die diese Fassung der App nicht kennt, hält den Abgleich nicht an', async () => {
  const x = await neu(); const teile = []
  globalThis.fetch = async (url, { body }) => { const b = JSON.parse(body); teile.push(b.anfrage)
    return Response.json({ ergebnisse: b.aenderungen.map(e => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: 9, aenderung_nr: 9 }) })), stroeme: b.stroeme.map(q => ({ strom: q.strom, aenderungen: q.seit < 9 ? [zeile('neuetabelle', 'n', { aenderung_nr: 9 })] : [], stand: 9, mehr: false, voll: false, laden_bis: 9, bereinigt: 0 })), haushalte: [], freigaben: [], konflikte: 0, hinweise: [] }) }
  await s.speichern('kasten', 'k', { name: 'k' }); await a.abgleichen(); await a.abgleichen()
  assert.deepEqual([a.zustand.fehler, (await s.korb()).length], [null, 0])
})
test('Antwort auf einen Teil, den es nicht mehr gibt (abgemeldet, wieder angemeldet, Zähler beginnt neu): die neue Eingabe bleibt', async () => {
  const x = await neu(); await s.speichern('vorliebe', 'fest', { wert: 'alt' })
  const lauf = { voll: null }, q = await g.anfrageHolen(lauf)
  await s.entfernen(x.person); await x.wechseln()
  await s.speichern('vorliebe', 'fest', { wert: 'neu' })
  await uebernehmen(q, lauf)
  assert.deepEqual([(await s.holen('vorliebe', 'fest')).daten.wert, (await s.korb()).length], ['neu', 1])
})
test('Ohne Web Locks: eine verspätete zweite Antwort derselben Anfrage setzt die Version nicht zurück', async () => {
  await neu(); await s.speichern('kasten', 'k', { name: '1' })
  const l1 = { voll: null }, l2 = { voll: null }, q1 = await g.anfrageHolen(l1), q2 = await g.anfrageHolen(l2), mit = (v) => ({ ergebnis: (e) => ({ status: 'ok', zeile: zeile('kasten', 'k', { version: v, aenderung_nr: v, daten: e.daten }) }) })
  assert.equal(q1.daten.anfrage, q2.daten.anfrage)
  await uebernehmen(q1, l1, mit(10)); await s.speichern('kasten', 'k', { name: '2' }); await runde(mit(11)); await s.speichern('kasten', 'k', { name: '3' })
  await uebernehmen(q2, l2, mit(10))
  assert.equal((await s.holen('kasten', 'k')).version, 11)
})
test('Verbindung vom Browser geschlossen, in einem anderen Fenster abgemeldet: hier entsteht die Datenbank nicht neu', async () => {
  const x = await neu(), name = MARKE.technisch + '-' + x.person
  x.idb.verliere(); await new Promise(ok => { x.idb.deleteDatabase(name).onsuccess = ok })
  await s.speichern('kasten', 'k', { name: 'nach dem Abmelden' }).catch(() => {})
  assert.equal(x.idb.lager.has(name), false, 'Zeilen: ' + x.idb.lager.get(name)?.get('zeilen')?.zeilen.size)
})
test('Zweimal 500, App neu geladen, zweimal 500 …: der kranke Eintrag wird irgendwann ausgesondert', async () => {
  const x = await neu(); await s.speichern('kasten', 'k', { name: 'k' })
  for (let i = 0; i < 20; i++) { const q = await g.anfrageHolen({ voll: null }); if (!q.teil) break; if (await g.teilGestoert(q.teil)) await g.teilHalbieren(q.teil); if (i % 2) g.vergessen() }
  assert.deepEqual(Object.keys(x.meta('wartet') || {}), ['kasten:k'])
})
test('Uhr oder Strom sind schuld (400 nur mit stroeme), nicht der Eintrag: kein Eintrag wartet', async () => {
  const x = await neu()
  globalThis.fetch = async (url, { body }) => { const b = JSON.parse(body); return b.stroeme.length ? Response.json({ fehler: 'fehler.eingabe', meldung: 'x' }, { status: 400 }) : Response.json({ ergebnisse: [], stroeme: [], haushalte: [], freigaben: [], konflikte: 0, hinweise: [] }) }
  for (let i = 0; i < 4; i++) await s.speichern('kasten', 'k' + i, { name: 'k' })
  await a.abgleichen()
  assert.deepEqual(Object.keys(x.meta('wartet') || {}), [])
})
test('Nach dem Austritt schreibt eine offene Seite in den alten Haushalt: nichts davon liegt auf dem Gerät', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde(); haushalte = [H('h2')]; await runde()
  await s.speichern('zettel', 'z', { titel: 'x' }, { haushalt_id: 'h1' }).catch(() => {})
  assert.deepEqual(x.ablage('zeilen').filter(z => z.haushalt_id === 'h1').length, 0)
})
