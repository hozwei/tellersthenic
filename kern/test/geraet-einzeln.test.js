// Je Bedingung am Gerät ein eigener Fall (kern/web/speicher.js, geraet.js, abgleich.js): Was weder der Vergleich mit dem Modell noch die übrigen Tests
// bemerkten, wenn man die Zeile kaputt macht.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MARKE } from '../../marke.js'
import { TAG_MS, a, g, geraet, ruhe, s, tag, uhr } from './geraete.js'

const fetchVorher = globalThis.fetch
afterEach(() => { uhr.zurueck(); g.vergessen(); globalThis.fetch = fetchVorher; delete navigator.locks })
const zeile = (tabelle, id, o = {}) => ({ tabelle, id, haushalt_id: null, daten: { name: id }, version: 1, aenderung_nr: 1, geaendert_geraet: '2026-12-20T10:00:00.000Z', geloescht: false, ...o })
const H = (id, o = {}) => ({ id, name: 'Haus ' + id, ruht: false, rolle: 'verwalter', vorgabe: true, mitglieder: [], ...o })
let haushalte = [], nr = 0
const neu = async () => { haushalte = []; return geraet('e' + ++nr).wechseln() }
const ok = (e, v = 50) => ({ status: 'ok', zeile: zeile(e.tabelle, e.id, { ...e, version: v, aenderung_nr: v }) })
const antwort = (daten, { ergebnis = ok, stroeme = {}, freigaben = [] } = {}) => ({ ergebnisse: daten.aenderungen.map(e => ergebnis(e)), haushalte, freigaben, konflikte: 3, hinweise: [],
  stroeme: daten.stroeme.map(x => ({ strom: x.strom, aenderungen: [], stand: x.seit || 1, mehr: false, voll: false, laden_bis: x.laden_bis || 1, bereinigt: x.bereinigt, ...stroeme[x.strom.split(':')[0]] })) })
async function runde(o = {}, lauf = { voll: null }) { const q = await g.anfrageHolen(lauf); await o.dazwischen?.(q); const weiter = await g.antwortUebernehmen(lauf, q, antwort(q.daten, o)); return { q, weiter, lauf } }
const vom = (aenderungen, stand, art = 'ich') => runde({ stroeme: { [art]: { aenderungen, stand } } })
const kasten = (n, name = 'x', o = {}) => zeile('kasten', 'k', { version: n, aenderung_nr: n, daten: { name }, ...o })
/** Server für ganze Läufe; tun(body) darf eine eigene Antwort geben. */
const netz = (tun = () => null) => { const l = []; globalThis.fetch = async (url, { body }) => { const b = JSON.parse(body); l.push(b); return (await tun(b, l.length)) || Response.json(antwort(b)) }; return l }

test('Formular: Ein fremder Stand gilt als überholt, auch wenn dazwischen eine eigene Eingabe lag; die eigene Bestätigung nicht', async () => {
  await neu(); await vom([kasten(5)], 5); const basis = s.standVon(await s.holen('kasten', 'k'))
  await s.speichern('kasten', 'k', { name: 'ich' }); assert.equal((await s.holen('kasten', 'k')).fremd, basis.fremd)
  await runde({ ergebnis: (e) => ok(e, 6) }); const z = await s.holen('kasten', 'k'); assert.equal(z.fremd, basis.fremd, 'eigene Bestätigung')
  await vom([kasten(7, 'von anderswo')], 7); const { rev, ...ohneRev } = basis; assert.ok(s.ueberholt(await s.holen('kasten', 'k'), ohneRev))
  const b2 = s.standVon(await s.holen('kasten', 'k')); await vom([kasten(7, 'von anderswo')], 8); assert.ok(!s.ueberholt(await s.holen('kasten', 'k'), b2), 'derselbe Stand')
})

test('Eine übergebene Zeile und ein Formular auf älterem Stand: Die Version des Formulars geht hinaus', async () => {
  await neu(); const alt = zeile('tagebuch', 't', { version: 9, daten: { datum: tag(-40), text: 'a' } })
  assert.equal((await s.speichern('tagebuch', 't', { datum: tag(-40), text: 'b' }, { zeile: alt, basis: { version: 4, fremd: 0, rev: 0 } })).version, 4)
})

test('Der gespeicherte Haushalt einer Zeile gilt, auch wenn der Aufruf einen anderen nennt; ersetzte Kennungen folgen über mehrere Schritte und nur in ihrer Tabelle', async () => {
  await neu(); haushalte = [H('h1'), H('h2', { vorgabe: false })]; await runde()
  await s.speichern('zettel', 'z', { titel: 'x' }, { haushalt_id: 'h2' }); assert.equal((await s.speichern('zettel', 'z', { titel: 'y' }, { haushalt_id: 'h1' })).haushalt_id, 'h2')
  await runde()
  const ersetzt = (nach) => ({ ergebnis: () => ({ status: 'konflikt', gewinner: 'server', zeile: zeile('tagblatt', nach, { version: 7, aenderung_nr: 7, daten: { datum: tag(), stufe: 1 } }) }) })
  await s.speichern('tagblatt', 'A', { datum: tag(), stufe: 1 }); await runde(ersetzt('B')); await s.aendern('tagblatt', 'A', { stufe: 2 }); await runde(ersetzt('C'))
  assert.equal((await s.aendern('tagblatt', 'A', { stufe: 3 })).id, 'C'); await assert.rejects(s.aendern('kasten', 'A', { name: 'x' }), /fehlt/)
})

test('Ist der Speicher voll, erfahren es Aufrufer und Seite; gelöschte Zeilen im Korb liest niemand als vorhanden; nur Abgelehntes hält die Datenbank fest', async () => {
  const x = await neu(); await s.speichern('kasten', 'k', { name: 'k' }); await s.speichern('kasten', 'w', { name: 'w' }); await s.speichern('kasten', 'w', null, { loeschen: true })
  assert.deepEqual((await s.tabellenLesen(['kasten', 'ding'])).kasten.map(z => z.id), ['k'])
  let gemeldet = 0; const f = () => { gemeldet++ }; s.ereignisse.addEventListener('fehler', f)
  x.idb.stoere = true; await assert.rejects(s.speichern('kasten', 'v', { name: 'v' })); x.idb.stoere = false; s.ereignisse.removeEventListener('fehler', f); assert.equal(gemeldet, 1)
  await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'abgleich.schema', zeile: null }) })
  assert.deepEqual([(await s.korb()).length, await s.nurOffeneBehalten()], [0, false]); assert.ok((await s.abgelehntes()).length)
})

test('Schalter aus: Auch Abgelehntes hält ihn auf und verschwindet mit ihm, ebenso Wartendes, Ersetztes und Gelöschtes', async () => {
  const x = await neu(), d = (n) => ({ datum: tag(n), stufe: 1 }); await g.empfindlichEinschalten(); await runde()
  await s.speichern('geheimnis', 'a', d(0)); await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'abgleich.schema', zeile: null }) })
  assert.equal(await g.empfindlichAusschalten(), 1); assert.equal((await s.abgelehntes()).length, 1)
  await s.speichern('geheimnis', 'b', d(-1)); await runde({ ergebnis: () => ({ status: 'konflikt', gewinner: 'server', zeile: zeile('geheimnis', 'c', { version: 5, aenderung_nr: 5, daten: d(-1) }) }) })
  await s.speichern('geheimnis', 'c', null, { loeschen: true }); await runde({ ergebnis: () => ({ status: 'ok', zeile: zeile('geheimnis', 'c', { version: 6, aenderung_nr: 6, geloescht: true, daten: null }) }) })
  await s.speichern('geheimnis', 'd', d(-2)); const q = await g.anfrageHolen({ voll: null }); await g.teilAbgewiesen(q.teil)
  assert.ok(x.meta('wartet')['geheimnis:d'] && x.meta('ersetzt').length && x.meta('geloescht').length)
  const k = MARKE.kurz + '.geraet.' + x.person, gesetzt = []; const echt = localStorage.setItem; localStorage.setItem = (n, w) => { gesetzt.push([n, w]); echt(n, w) }
  assert.equal(await g.empfindlichAusschalten({ verwerfen: await g.empfindlichOffenes() }), 0); localStorage.setItem = echt
  assert.deepEqual(gesetzt, [[k, 'aus']], 'die Absicht steht da, bevor gelöscht wird'); assert.ok(!/geheimnis|empfindlich/.test(x.alles()), x.alles())
})

test('Reste eines Haushalts nach abgelaufener Sitzung, dessen Strom noch nicht wieder da ist, verlassen beim Austritt das Gerät', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde(); await s.speichern('zettel', 'z', { titel: 'offen' }); await s.nurOffeneBehalten(); await g.bereitmachen()
  haushalte = []; const q = { daten: { stroeme: [], aenderungen: [] }, teil: null, voll: null }; await g.antwortUebernehmen({ voll: null }, q, antwort(q.daten))
  assert.deepEqual([x.ablage('zeilen').length, x.ablage('korb').length, (await s.abgelehntes()).length], [0, 0, 1])
})

test('Eine Antwort zu einem anderen Stand ändert weder Stand noch Zeilen; Verweise auf ein gelöschtes Konto werden leer; Freigaben liegen auf dem Gerät', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde()
  await vom([zeile('zettel', 'z', { haushalt_id: 'h1', version: 5, aenderung_nr: 5, daten: { titel: 't' }, erstellt_von: 'u2', geaendert_von: 'u2' })], 5, 'h')
  await vom([zeile('zettel', 'z', { haushalt_id: 'h1', version: 5, aenderung_nr: 5, daten: { titel: 't' }, erstellt_von: null, geaendert_von: null })], 6, 'h')
  assert.deepEqual([(await s.holen('zettel', 'z')).erstellt_von, (await s.holen('zettel', 'z')).geaendert_von], [null, null])
  for (const anders of [{ seit: 999 }, { laden_bis: 999 }]) {
    const q = await g.anfrageHolen({ voll: null }), vor = x.strom().stand
    q.daten.stroeme = q.daten.stroeme.map(y => ({ ...y, ...anders })); await g.antwortUebernehmen({ voll: null }, q, antwort(q.daten, { stroeme: { ich: { stand: 77, aenderungen: [kasten(70)] } } }))
    assert.deepEqual([x.strom().stand, await s.holen('kasten', 'k')], [vor, undefined])
  }
  await runde({ freigaben: [{ bereich: 'essen' }] }); assert.deepEqual(x.meta('freigaben'), [{ bereich: 'essen' }])
})

test('Von vorn laden, während der Strom vom Gerät genommen wird: Es kommt nichts zurück, und der Lauf geht weiter', async () => {
  const x = await neu(), lauf = { voll: null }; await g.empfindlichEinschalten(); await runde()
  const voll = { stroeme: { empfindlich: { voll: true, bereinigt: 9 } } }, seite = { stroeme: { empfindlich: { aenderungen: [zeile('geheimnis', 'g', { daten: { datum: tag(), stufe: 1 } })], stand: 9 } } }
  await runde(voll, lauf); assert.equal(lauf.voll.strom.split(':')[0], 'empfindlich')
  const r = await runde({ ...seite, dazwischen: () => g.empfindlichAusschalten() }, lauf); assert.equal(r.weiter, true); assert.equal(lauf.voll, null)
  assert.ok(!/geheimnis|empfindlich/.test(x.alles())); assert.equal((await g.anfrageHolen(lauf)).daten.stroeme[0].strom, 'ich:' + x.person)
  // Der Server nennt den Strom gar nicht mehr
  await g.empfindlichEinschalten(); await runde({}, lauf); await runde(voll, lauf)
  const q = await g.anfrageHolen(lauf); assert.ok(q.voll); assert.equal(await g.antwortUebernehmen(lauf, q, { ...antwort(q.daten), stroeme: [] }), true); assert.equal(lauf.voll, null)
})

test('Nochmal versuchen: feste Kennung bleibt, ohne Strom geht es nicht, Gelöschtes kommt in keinen Haushalt', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde(); const entfernt = { ergebnis: () => ({ status: 'abgelehnt', fehler: 'abgleich.entfernt', zeile: null }) }
  await s.speichern('vorliebe', x.person, { worte: [] }); await runde(entfernt); const z = await g.abgelehntNochmal((await s.abgelehntes())[0].nr); assert.deepEqual([z.id, z.version], [x.person, null]); await runde()
  await vom([zeile('zettel', 'z', { haushalt_id: 'h1', daten: { titel: 't' } })], 60, 'h'); await s.speichern('zettel', 'z', null, { loeschen: true }); await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'haushalt.keine_rechte', zeile: null }) })
  const weg = (await s.abgelehntes())[0]; assert.equal(weg.geloescht, true); assert.equal(await g.abgelehntInHaushalt(weg.nr, 'h1'), null)
  // In einen Haushalt, den es nicht oder nicht mehr gibt, geht nichts: Dort läge es für immer in einem Strom, den niemand abgleicht
  await s.speichern('zettel', 'y', { titel: 'y' }, { haushalt_id: 'h1' }); await runde({ ergebnis: () => ({ status: 'abgelehnt', fehler: 'haushalt.keine_rechte', zeile: null }) }); const y = (await s.abgelehntes()).find(a => a.id === 'y')
  assert.equal(await g.abgelehntInHaushalt(y.nr, 'fort'), null); assert.deepEqual([(await s.abgelehntes()).length, (await s.korb()).length], [2, 0]); await g.abgelehntVerwerfen(y.nr)
  haushalte = []; await runde(); assert.equal(await g.abgelehntNochmal(weg.nr), null); assert.equal((await s.abgelehntes()).length, 1)
})

test('Mehrere Teile unterwegs: Erledigt ist nur der beantwortete, und der Lauf geht weiter, solange einer da ist', async () => {
  const x = await neu(); await runde(); for (const id of ['a', 'b']) await s.speichern('kasten', id, { name: id })
  let q; for (let i = 0; i < 3; i++) { q = await g.anfrageHolen({ voll: null }); if (await g.teilGestoert(q.teil)) await g.teilHalbieren(q.teil) }
  await g.anfrageHolen({ voll: null }).then(q => g.teilGestoert(q.teil))
  // b ist nur noch in unterwegs, nicht mehr sendbar im Korb: Wartendes zählt nicht, der Teil schon
  await s.metaSchreiben('wartet', { 'kasten:b': { rev: x.ablage('zeilen').find(z => z.id === 'b').rev, am: Date.now() } })
  const r = await runde(); assert.deepEqual([r.q.daten.aenderungen.map(e => e.id), r.weiter, x.meta('unterwegs').map(t => [t.eintraege[0].id, t.gescheitert])], [['a'], true, [['b', undefined]]])
})

test('Laden mehrere Ströme mit verschiedenem Beginn, gilt der früheste; ein ruhender Haushalt lädt nicht von vorn', async () => {
  const x = await neu(); haushalte = [H('h1')]; await runde(); await runde({ stroeme: { h: { mehr: true } } }); uhr.stellen(2 * TAG_MS)
  const q = await g.anfrageHolen({ voll: null }); assert.deepEqual([q.daten.fenster_ab.korbzeile, q.daten.fenster_ab.tagebuch], [tag(-12), tag(-10)], 'nur der Haushalt lädt noch, seit vorgestern'); await runde()
  haushalte = [{ id: 'h1', name: 'x', ruht: true }]; await runde(); uhr.stellen(-9 * TAG_MS); const w = await g.anfrageHolen({ voll: null }); assert.equal(w.voll.strom, 'ich:' + x.person)
  await g.antwortUebernehmen({ voll: w.voll }, w, antwort(w.daten)); assert.equal((await g.anfrageHolen({ voll: null })).voll, null)
})

test('Gelöscht und inzwischen auf dem Server entfernt oder ersetzt: Es bleibt weg und steht nicht unter „Nicht übernommen“', async () => {
  await neu(); await vom([kasten(5)], 5); await s.speichern('kasten', 'k', { name: 'a' })
  await runde({ dazwischen: () => s.speichern('kasten', 'k', null, { loeschen: true }), ergebnis: () => ({ status: 'konflikt', gewinner: 'server', zeile: null }) })
  assert.deepEqual([(await s.korb()).length, (await s.abgelehntes()).length, await s.holen('kasten', 'k')], [0, 0, undefined])
  await s.speichern('tagblatt', 'A', { datum: tag(), stufe: 1 }); await s.speichern('tagblatt', 'B', { datum: tag(-1), stufe: 1 })
  await runde({ dazwischen: () => s.speichern('tagblatt', 'A', null, { loeschen: true }), ergebnis: (e) => (e.id === 'A' ? { status: 'konflikt', gewinner: 'server', zeile: zeile('tagblatt', 'B', { version: 7, aenderung_nr: 7, daten: { datum: tag(), stufe: 1 } }) } : { status: 'abgelehnt', fehler: 'haushalt.ruht', zeile: null }) })
  assert.deepEqual((await s.korb()).map(k => k.id), ['B'])
})

test('Zeilen einer Tabelle, die erst eine neue Fassung der App kennt, kommen mit ihr nach', async () => {
  const { fach } = await import('../web/fach.js'), x = await neu()
  await vom([zeile('zukunft', 'n'), kasten(2)], 5); assert.deepEqual([x.strom().fehlt, (await s.alle('kasten')).length], [['zukunft'], 1]); assert.equal((await g.anfrageHolen({ voll: null })).voll, null)
  try { fach.tabellen.zukunft = { besitz: 'person', strom: 'ich', tag: null }; const r = await runde({ stroeme: { ich: { aenderungen: [zeile('zukunft', 'n'), kasten(2)], stand: 5 } } }); assert.ok(r.q.voll); assert.equal((await s.alle('zukunft')).length, 1); assert.equal((await g.anfrageHolen({ voll: null })).voll, null) } finally { delete fach.tabellen.zukunft }
})

test('Kleine Zusagen: Reihenfolge der Ergebnisse, gelöschte Zeilen, Meldungen, Zähler der Verbindung', async () => {
  const x = await neu(); await s.speichern('kasten', 'a', { name: 'a' }); const l = await s.anlegenAlle([{ tabelle: 'kasten', id: 'a', daten: { name: 'z' } }, { tabelle: 'kasten', id: 'b', daten: { name: 'b' } }])
  assert.deepEqual(l.map(z => z?.id ?? null), [null, 'b']); await s.speichern('kasten', 'b', null, { loeschen: true })
  assert.deepEqual([(await s.alle('kasten')).length, (await s.alle('kasten', { mitGeloeschten: true })).length], [1, 2])
  let gemeldet = 0; const f = () => { gemeldet++ }; s.ereignisse.addEventListener('fehler', f); await assert.rejects(s.speichern('geheimnis', 'g', { datum: tag(), stufe: 1 })); s.ereignisse.removeEventListener('fehler', f); assert.equal(gemeldet, 0, 'kein Fehler des Speichers')
  let detail = null; const e = (y) => { detail = y.detail }; s.ereignisse.addEventListener('geaendert', e)
  haushalte = [H('h1')]; await runde(); haushalte = [H('h1', { name: 'anders' })]; detail = null; await runde(); assert.equal(detail?.stroeme, true, 'Haushalte geändert'); s.ereignisse.removeEventListener('geaendert', e)
  const v = s.verbindung(); await s.nurOffeneBehalten(); assert.notEqual(s.verbindung(), v); const w = s.verbindung(); s.schliessen(); await x.wechseln(); assert.notEqual(s.verbindung(), w)
})

test('Fest Hängendes: Das Löschen einer Zeile wartet nicht auf ihr neues Ziel; ein Ergebnis für eine Zeile ohne Korb ändert nichts', async () => {
  await neu(); await vom([zeile('ding', 'd', { daten: { kasten_id: 'neu', menge: 1 } })], 5)
  await s.speichern('kasten', 'neu', { name: 'x' }); const q = await g.anfrageHolen({ voll: null }); await g.teilAbgewiesen(q.teil)
  await s.speichern('ding', 'd', null, { loeschen: true }); assert.deepEqual((await runde()).q.daten.aenderungen.map(e => e.id), ['d'])
  await vom([kasten(5)], 5); await s.speichern('kasten', 'k', { name: 'y' }); const p = await g.anfrageHolen({ voll: null })
  await s.tx(['korb'], 'readwrite', (t) => s.p(t.korb.delete(['kasten', 'k']))) // ein anderes Fenster war schneller
  await g.antwortUebernehmen({ voll: null }, p, antwort(p.daten, { ergebnis: () => ({ status: 'abgelehnt', fehler: 'x', zeile: null }) })); assert.equal((await s.abgelehntes()).length, 0)
})

test('Von vorn geladen und unverändert: kein Formular gilt als überholt; Schalter aus und wieder an verwirft die gesammelten Seiten', async () => {
  const x = await neu(); await vom([kasten(5)], 5); const basis = s.standVon(await s.holen('kasten', 'k')), lauf = { voll: null }
  await runde({ stroeme: { ich: { voll: true, bereinigt: 9 } } }, lauf); await runde({ stroeme: { ich: { aenderungen: [kasten(5)], stand: 9 } } }, lauf); assert.equal(lauf.voll, null); assert.ok(!s.ueberholt(await s.holen('kasten', 'k'), basis))
  await g.empfindlichEinschalten(); await runde({}, lauf); await runde({ stroeme: { empfindlich: { voll: true, bereinigt: 9 } } }, lauf)
  const z = zeile('geheimnis', 'g', { daten: { datum: tag(), stufe: 1 } })
  await runde({ stroeme: { empfindlich: { aenderungen: [z], stand: 9 } }, dazwischen: async () => { await g.empfindlichAusschalten(); await g.empfindlichEinschalten() } }, lauf)
  assert.deepEqual([lauf.voll, x.strom('empfindlich').unvollstaendig, x.strom('empfindlich').stand], [null, true, 0])
})

test('Zwei Haushalte laden mit verschiedenem Beginn: Es gilt der frühere; nach einem ganzen Lauf sind die Teile wieder voll groß', async () => {
  await neu(); haushalte = [H('h1')]; await runde(); await runde({ stroeme: { h: { mehr: true } } }); uhr.stellen(2 * TAG_MS)
  haushalte = [H('h1'), H('h2', { vorgabe: false })]; await runde({ stroeme: { h: { mehr: true } } })
  assert.equal((await g.anfrageHolen({ voll: null })).daten.fenster_ab.korbzeile, tag(-12))
  uhr.zurueck(); await neu(); for (const n of ['a', 'b', 'c', 'd']) await s.speichern('kasten', n, { name: n }); const q = await g.anfrageHolen({ voll: null }); await g.teilAbgewiesen(q.teil)
  assert.equal((await runde()).q.daten.aenderungen.length, 2); await runde(); await runde(); for (const n of ['e', 'f', 'g']) await s.speichern('kasten', n, { name: n }); assert.equal((await runde()).q.daten.aenderungen.length, 3)
})

// ---------- Die Schleife mit dem Netz ----------
test('400 wird halbiert wie 403, 413 verkleinert nach Bytes; 500 beendet den Lauf, bis es das dritte Mal ist', async () => {
  for (const status of [400, 403]) {
    await neu(); for (const n of ['a', 'gift', 'c', 'd']) await s.speichern('kasten', n, { name: n })
    netz(b => (JSON.stringify(b.aenderungen).includes('gift') ? new Response('', { status }) : null)); await a.abgleichen()
    assert.deepEqual([(await s.korb()).map(k => k.id), a.zustand.fehler, a.zustand.konflikte], [['gift'], null, 3], String(status))
  }
  await neu(); for (let i = 0; i < 8; i++) await s.speichern('kasten', 'k' + i, { name: 'x'.repeat(i === 0 ? 3000 : 10) })
  const l = netz(b => (JSON.stringify(b.aenderungen).length > 3500 ? new Response('', { status: 413 }) : null)); await a.abgleichen(); assert.equal((await s.korb()).length, 0); assert.ok(l.some(b => b.aenderungen.length === 7), 'nach Bytes geteilt, nicht nach Zahl')
  await neu(); await s.speichern('kasten', 'k', { name: 'k' }); const m = netz(b => (b.aenderungen.length ? new Response('{}', { status: 500 }) : null))
  await a.abgleichen(); assert.equal(m.length, 1); await a.abgleichen(); assert.equal(m.length, 2); await a.abgleichen(); assert.equal(m.filter(b => b.aenderungen.length).length, 3)
})

test('Web Locks: Der Lauf wartet auf die Sperre seines Kontos und prüft danach, ob es noch das offene ist', async () => {
  const x = await neu(), l = netz(); let namen = [], los
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (n, f) => { namen.push(n); await new Promise(r => { los = r }); return f() } } })
  const lauf = a.abgleichen(); await ruhe(5); assert.equal(l.length, 0); assert.ok(namen[0].endsWith(x.person))
  await neu(); los(); await lauf; assert.equal(l.length, 0); assert.equal(a.zustand.zuletzt, null)
})

test('Wer während eines Laufs etwas ändert, bekommt genau einen weiteren; Erfolg gilt nur für das eigene Konto', async () => {
  await neu(); await s.speichern('kasten', 'eins', { name: '1' }); let halt, weiter = new Promise(r => { halt = r })
  const l = netz(async (b, n) => { if (n === 1) await weiter }); const lauf = a.abgleichen(); await ruhe(5); await s.speichern('kasten', 'zwei', { name: '2' })
  const p = [a.abgleichen(), a.abgleichen()]; assert.equal(p[0], p[1]); assert.notEqual(p[0], lauf); halt(); await Promise.all([lauf, ...p]); assert.equal((await s.korb()).length, 0); assert.ok(l.length <= 3)
})

test('409 vom Server meldet ab; eine Schleife ohne Ende ist ein Fehler; „anhalten“ setzt zurück', async () => {
  await neu(); let abgemeldet = false; const f = () => { abgemeldet ||= a.zustand.abgemeldet }; a.status.addEventListener('status', f)
  netz(() => Response.json({ fehler: 'abgleich.anderes_konto', meldung: 'x' }, { status: 409 })); await a.abgleichen(); a.status.removeEventListener('status', f); assert.ok(abgemeldet)
  await neu(); const l = netz(b => Response.json(antwort(b, { stroeme: { ich: { mehr: true } } }))); await a.abgleichen(); assert.ok(a.zustand.fehler && a.zustand.zuletzt === null); assert.equal(l.length, 1000)
  // Verkleinerte Teile gelten nicht für das nächste Konto
  await neu(); for (let i = 0; i < 4; i++) await s.speichern('kasten', 'k' + i, { name: 'k' }); const q = await g.anfrageHolen({ voll: null }); await g.teilAbgewiesen(q.teil); a.anhalten()
  assert.equal((await g.anfrageHolen({ voll: null })).daten.aenderungen.length, 4)
  assert.equal(a.zustand.laeuft, false)
})

test('Eine eigene Änderung löst nach kurzer Zeit genau einen Abgleich aus, eine fremde keinen', async () => {
  await neu(); const l = netz(); await a.starten(); const n = l.length
  await vom([kasten(5)], 5); await ruhe(1700); assert.equal(l.length, n)
  await s.speichern('kasten', 'k', { name: 'a' }); await s.speichern('kasten', 'k', { name: 'b' }); await ruhe(1700); assert.equal(l.length, n + 1); assert.equal((await s.korb()).length, 0)
  a.anhalten()
})

test('Lässt sich der Korb nach einer Änderung nicht lesen, ist die Zahl offener Einträge unbekannt (null) statt 0; danach stimmt sie wieder', async (t) => {
  const x = await neu(), offen = async () => { s.ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { zeilen: [] } })); await ruhe(); return a.zustand.offen }
  t.after(() => { x.idb.stoere = false; a.anhalten() }); netz(); await a.starten()
  x.idb.stoere = true; assert.equal(await offen(), null); x.idb.stoere = false; assert.equal(await offen(), 0)
})
