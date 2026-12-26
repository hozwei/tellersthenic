// Abgleich in der App (kern/web/abgleich.js) in Node gegen einen kleinen Server mit Proxy davor: abgewiesene Einträge, „alles neu laden“,
// ohne geöffnete Datenbank.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { a as g, g as ablauf, geraet as neuesGeraet, s } from './geraete.js'
const MARKE = '; sleep 60'
let nr = 0
function server({ gesperrt = false, voll = 0, abbruchNach = Infinity, grenze = Infinity, status = null } = {}) {
  const o = { zeilen: new Map(), nr: 0, gesperrt, voll, abbruchNach, grenze, status, anfragen: 0, abgewiesen: 0 }
  o.legen = (z) => o.zeilen.set(z.id, { haushalt_id: null, version: 1, geaendert_geraet: '2026-12-01T10:00:00.000Z', geloescht: false, ...z, nr: ++o.nr, aenderung_nr: o.nr })
  globalThis.fetch = async (url, { body }) => {
    if (++o.anfragen > o.abbruchNach) throw new Error('kein Netz')
    if (o.gesperrt || body.includes(MARKE)) { o.abgewiesen++; return new Response('<h1>403</h1>', { status: 403, headers: { 'content-type': 'text/html' } }) }
    if (body.length > o.grenze) { o.abgewiesen++; return new Response('', { status: 413 }) }
    if (o.status) return Response.json({ fehler: 'fehler.x', meldung: 'x' }, { status: o.status })
    const { stroeme, aenderungen, anfrage } = JSON.parse(body), strom = stroeme.find(x => x.strom.startsWith('ich:')), b = { ...strom, aenderungen }
    assert.equal(!!anfrage, aenderungen.length > 0, 'Änderungen tragen eine Kennung der Anfrage')
    const antwort = ({ ergebnisse, konflikte, ...s }) => Response.json({ ergebnisse, konflikte, haushalte: [], freigaben: [], hinweise: [], stroeme: strom ? [{ strom: strom.strom, voll: false, bereinigt: 0, laden_bis: strom.laden_bis || o.nr, ...s }] : [] })
    const ergebnisse = b.aenderungen.map(x => { o.legen({ tabelle: x.tabelle, id: x.id, daten: x.daten, geaendert_geraet: x.geaendert_geraet, geloescht: x.geloescht, version: (o.zeilen.get(x.id)?.version || 0) + 1 }); return { tabelle: x.tabelle, id: x.id, status: 'ok', zeile: o.zeilen.get(x.id) } })
    const v = o.voll > 0 && b.seit > 0 && (b.bereinigt || 0) < 7
    if (v) return antwort({ ergebnisse, aenderungen: [], stand: 0, mehr: false, konflikte: 0, voll: true, bereinigt: 7 })
    const neue = [...o.zeilen.values()].filter(z => z.nr > b.seit).sort((x, y) => x.nr - y.nr), seite = neue.slice(0, 3), mehr = neue.length > 3
    return antwort({ ergebnisse, aenderungen: seite, stand: mehr ? seite.at(-1).nr : o.nr, mehr, konflikte: 0 })
  }
  return o
}
const geraet = () => neuesGeraet('g' + ++nr).wechseln()
const namen = async (t) => (await s.alle(t)).map(z => z.id).sort()

test('Ein abgewiesener Eintrag hält die übrigen nicht auf, Neues kommt weiter an, und nach einer Änderung geht er hinaus', async () => {
  const o = server(); await geraet()
  o.legen({ tabelle: 'tagblatt', id: 'vomPC', daten: { stufe: 2 } })
  await s.speichern('kasten', 'e', { name: 'Kasten' + MARKE }); await s.speichern('ding', 'd1', { kasten_id: 'e', menge: 1 }); await s.speichern('ding', 'd2', { kasten_id: 'anderer', menge: 1 })
  for (let i = 0; i < 9; i++) await s.speichern('notizbuch', 'm' + i, { zahl: i })
  await g.abgleichen()
  assert.equal(g.zustand.fehler, null)
  assert.deepEqual(await namen('tagblatt'), ['vomPC'])
  assert.equal([...o.zeilen.keys()].filter(x => x[0] === 'm').length, 9)
  assert.deepEqual((await s.korb()).map(k => k.id).sort(), ['d1', 'e'], 'der Kasten wartet mit allem, was fest an ihm hängt')
  assert.deepEqual(g.zustand.ausgelassen.map(x => [x.tabelle, x.grund]), [['kasten', undefined], ['ding', 'bezug']], 'der eine wird nicht angenommen, der andere hängt nur an ihm')
  assert.ok(o.abgewiesen <= 6, 'abgewiesen: ' + o.abgewiesen)
  const vorher = o.abgewiesen; await g.abgleichen(); assert.equal(o.abgewiesen, vorher, 'nicht bei jedem Lauf erneut')
  await s.speichern('kasten', 'e', { name: 'Kasten, 60 s Pause' }); await g.abgleichen()
  assert.equal((await s.korb()).length, 0); assert.ok(o.zeilen.has('d1')); assert.deepEqual(g.zustand.ausgelassen, [])
})

test('Hängt der Eintrag an einer Zeile, die der Server schon hat, wartet nur er', async () => {
  const o = server(); await geraet()
  await s.speichern('kasten', 'e', { name: 'x' }); await g.abgleichen()
  await s.speichern('kasten', 'e', { name: MARKE }); await s.speichern('ding', 'eu', { kasten_id: 'e' }); await g.abgleichen()
  assert.deepEqual((await s.korb()).map(k => k.id), ['e']); assert.ok(o.zeilen.has('eu'))
})

test('Auch ein einzelner zu großer Eintrag hält die übrigen nicht auf', async () => {
  const o = server({ grenze: 3000 }); await geraet()
  await s.speichern('kasten', 'gross', { name: 'a'.repeat(5000) }); await s.speichern('notizbuch', 'm', { zahl: 1 })
  await g.abgleichen()
  assert.deepEqual((await s.korb()).map(k => k.id), ['gross']); assert.ok(o.zeilen.has('m')); assert.equal(g.zustand.fehler, null)
})

test('Weist der Proxy alles ab, bleibt es bei wenigen Anfragen, und kein Eintrag bekommt die Schuld', async () => {
  const o = server({ gesperrt: true }); await geraet()
  for (let i = 0; i < 9; i++) await s.speichern('notizbuch', 'm' + i, { zahl: i })
  await g.abgleichen()
  assert.ok(o.anfragen <= 2, 'Anfragen: ' + o.anfragen); assert.ok(g.zustand.fehler)
  o.gesperrt = false; await g.abgleichen(); assert.equal(o.zeilen.size, 9); assert.equal((await s.korb()).length, 0)
})

test('„Alles neu laden“ reißt mitten in den Seiten ab: Der Bestand bleibt, der nächste Lauf holt es nach', async () => {
  const o = server(); await geraet()
  for (const id of ['a', 'b', 'c', 'd', 'e']) o.legen({ tabelle: 'kasten', id, daten: { name: id } })
  await g.abgleichen(); assert.deepEqual(await namen('kasten'), ['a', 'b', 'c', 'd', 'e'])
  o.zeilen.delete('a'); o.legen({ tabelle: 'kasten', id: 'f', daten: { name: 'f' } }); o.voll = 1; o.abbruchNach = o.anfragen + 2
  await g.abgleichen()
  assert.equal(g.zustand.fehler, 'offline'); assert.deepEqual(await namen('kasten'), ['a', 'b', 'c', 'd', 'e'])
  o.abbruchNach = Infinity; await g.abgleichen(); assert.deepEqual(await namen('kasten'), ['b', 'c', 'd', 'e', 'f'])
})

test('Ohne geöffnete Datenbank meldet der Abgleich keinen Erfolg', async () => {
  server(); s.schliessen(); g.zustand.zuletzt = null
  await g.abgleichen(); assert.equal(g.zustand.zuletzt, null)
})

test('Der Stand gehört zum Konto: Nach dem Wechsel gilt das nächste erst nach seinem eigenen Abgleich als abgeglichen', async () => {
  const o = server(); await geraet()
  await g.abgleichen(); assert.ok(g.zustand.zuletzt)
  g.anhalten(); await geraet()
  assert.deepEqual([g.zustand.zuletzt, g.zustand.fehler, g.zustand.offen], [null, null, 0])
  o.abbruchNach = o.anfragen; await g.abgleichen(); assert.equal(g.zustand.fehler, 'offline')
  g.anhalten(); await geraet(); assert.equal(g.zustand.fehler, null, 'auch der Fehler des vorigen')
})

test('Ein Abgleich, der beim Wechsel des Kontos noch läuft, sagt über das nächste nichts', async () => {
  server(); const antworten = globalThis.fetch
  for (const gelingt of [true, false]) {
    await geraet()
    let weiter; const halt = new Promise(ok => { weiter = ok })
    globalThis.fetch = async (...a) => { await halt; if (!gelingt) throw new Error('kein Netz'); return antworten(...a) }
    const lauf = g.abgleichen()
    g.anhalten(); await geraet()
    weiter(); await lauf
    assert.deepEqual([g.zustand.zuletzt, g.zustand.fehler, g.zustand.laeuft, g.zustand.abgemeldet], [null, null, false, false], gelingt ? 'geglückt' : 'gescheitert')
    globalThis.fetch = antworten; await g.abgleichen(); assert.ok(g.zustand.zuletzt)
    g.anhalten()
  }
})

test('Gesendet wird in der Reihenfolge der Tabellen: Das Ziel geht vor der Zeile hinaus, die auf es verweist, auch in Teilen', async () => {
  server(); await geraet(); const antworten = globalThis.fetch, teile = []
  globalThis.fetch = async (url, o) => { const l = JSON.parse(o.body).aenderungen; if (l.length) teile.push(l.map(x => x.tabelle)); return antworten(url, o) }
  await s.speichern('ding', 'd', { kasten_id: 'k', menge: 1 }); await new Promise(r => setTimeout(r, 5))
  for (let i = 0; i < 199; i++) await s.speichern('notizbuch', 'n' + i, { zahl: i })
  await s.speichern('kasten', 'k', { name: 'k' }); await g.abgleichen()
  assert.ok(teile.length > 1); assert.equal(teile.flat().length, 201); assert.deepEqual(teile.flat().slice(-2), ['kasten', 'ding'])
})

test('Ohne Netz, bei 429 und 503 bleibt der Teil unterwegs und geht mit derselben Kennung noch einmal hinaus; 401 meldet ab, ohne etwas zu verlieren', async () => {
  const o = server(), x = await geraet(); await g.abgleichen()
  await s.speichern('kasten', 'k', { name: 'k' })
  const kennungen = new Set()
  for (const status of [429, 503, 502, 408, 401, 409]) {
    o.status = status; let abgemeldet = false
    const f = () => { abgemeldet ||= g.zustand.abgemeldet }
    g.status.addEventListener('status', f); await g.abgleichen(); g.status.removeEventListener('status', f)
    kennungen.add(x.meta('unterwegs')[0].anfrage); assert.ok(g.zustand.fehler); assert.equal(abgemeldet, status === 401)
  }
  assert.equal(kennungen.size, 1); assert.deepEqual(x.meta('wartet') || {}, {}, 'kein Eintrag bekommt die Schuld')
  o.status = null; await g.abgleichen(); assert.equal(o.zeilen.size, 1); assert.deepEqual(x.meta('unterwegs'), [])
})

test('Scheitert der Server an einem Eintrag, wartet am Ende nur er; die anderen kommen an', async () => {
  const o = server(), x = await geraet(); await g.abgleichen()
  for (const n of ['a', 'b', 'c', 'gift', 'd']) await s.speichern('kasten', n, { name: n })
  const antworten = globalThis.fetch
  globalThis.fetch = async (url, a) => (a.body.includes('"gift"') ? Response.json({ fehler: 'fehler.intern', meldung: 'x' }, { status: 500 }) : antworten(url, a))
  for (let i = 0; i < 12; i++) await g.abgleichen()
  assert.deepEqual([...o.zeilen.keys()].sort(), ['a', 'b', 'c', 'd']); assert.deepEqual(Object.keys(x.meta('wartet')), ['kasten:gift'])
  assert.deepEqual(g.zustand.ausgelassen, [{ tabelle: 'kasten', id: 'gift' }]); assert.equal(g.zustand.fehler, null)
})

test('Wechselt das Konto, während die Antwort unterwegs ist, landet nichts davon im neuen', async () => {
  const o = server(), eins = await geraet(); o.legen({ tabelle: 'kasten', id: 'fremd', daten: { name: 'x' } })
  let weiter; const halt = new Promise(ok => { weiter = ok }), antworten = globalThis.fetch
  globalThis.fetch = async (...a) => { const r = await antworten(...a); await halt; return r }
  const lauf = g.abgleichen(), zwei = await neuesGeraet('zwei').wechseln()
  weiter(); await lauf
  assert.deepEqual([eins.ablage('zeilen').length, zwei.ablage('zeilen').length], [0, 0]); globalThis.fetch = antworten
})

test('Lässt sich der Korb nicht lesen, ist die Zahl der offenen Einträge unbekannt und nicht null; Gesehenes zählt nicht mehr', async () => {
  server(); await geraet(); const antworten = globalThis.fetch, art = g.zustand
  globalThis.fetch = async (url, a) => Response.json({ ...await (await antworten(url, a)).json(), konflikte: 3 })
  await s.speichern('kasten', 'k', { name: 'k' }); await g.abgleichen(); assert.deepEqual([art.offen, art.abgelehnt, art.konflikte], [0, 0, 3])
  g.konflikteGesehen(2); assert.equal(art.konflikte, 1); g.konflikteGesehen(5); assert.equal(art.konflikte, 0)
  // Der Browser verweigert jedes Lesen; danach ist das Konto zu, und es gibt nichts mehr zu zählen
  globalThis.indexedDB.stoere = true; await g.abgleichen(); assert.deepEqual([art.offen, art.abgelehnt], [null, null]); assert.ok(art.fehler)
  globalThis.indexedDB.stoere = false; await g.abgleichen(); assert.deepEqual([art.offen, art.abgelehnt, art.fehler], [0, 0, null])
  const lauf = g.abgleichen(); s.schliessen(); await lauf; assert.deepEqual([art.offen, art.abgelehnt], [0, 0]); globalThis.fetch = antworten
})

test('Ein neuer Haushalt kommt im selben Lauf ganz an', async () => {
  server(); const x = await geraet(), antworten = globalThis.fetch, gefragt = []
  globalThis.fetch = async (url, a) => {
    const { stroeme } = JSON.parse(a.body), h = stroeme.find(y => y.strom === 'h:h1'), r = await (await antworten(url, a)).json(); gefragt.push(stroeme.length)
    r.haushalte = [{ id: 'h1', name: 'H', ruht: false, vorgabe: true, mitglieder: [] }]
    if (h) r.stroeme.push({ strom: 'h:h1', voll: false, bereinigt: 0, laden_bis: 9, stand: h.seit ? 9 : 5, mehr: !h.seit, aenderungen: [{ tabelle: 'zettel', id: h.seit ? 'z2' : 'z1', haushalt_id: 'h1', version: 5, aenderung_nr: h.seit ? 9 : 5, geloescht: false, geaendert_geraet: '2026-12-01T10:00:00.000Z', daten: { titel: 'x' } }] })
    return Response.json(r)
  }
  await g.abgleichen()
  assert.deepEqual(gefragt, [1, 2, 2]); assert.deepEqual(await namen('zettel'), ['z1', 'z2']); assert.equal(x.strom('h').unvollstaendig, false)
  globalThis.fetch = antworten; ablauf.vergessen()
})
