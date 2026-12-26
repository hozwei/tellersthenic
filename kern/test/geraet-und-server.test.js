// Das echte Gerät am echten Server mit Datenbank: drei Geräte, zwei Personen, ein gemeinsamer Haushalt. Was beide Seiten je für sich gegen das Modell
// beweisen (abgleich-modell, geraet-modell), muss auch zusammenpassen: Namen der Felder, Schema, Zeiten, leere Werte.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { INHALT, freigabeSetzen, neueId, schnellesKonto, umgebung } from './hilfe.js'
import { a, f, g, geraet, ruhe, s, t, tag } from './geraete.js'

let u, anna, bert, a1, a2, b1, jetzt, netz = 'ok'
const gesendet = []
before(async () => {
  u = await umgebung(); anna = await schnellesKonto(u, 'anna'); bert = await schnellesKonto(u, 'bert')
  globalThis.fetch = async (url, o = {}) => {
    if (netz === 'weg') throw new Error('kein Netz')
    if (o.body) gesendet.push(JSON.parse(o.body))
    const r = await u.app.inject({ method: o.method, url, headers: { origin: 'http://app.test', cookie: jetzt.cookie, ...o.headers }, payload: o.body })
    if (netz === 'antwort weg') { netz = 'ok'; throw new Error('Antwort verloren') }
    return new Response(r.statusCode === 204 ? null : r.rawPayload, { status: r.statusCode, headers: { 'content-type': r.headers['content-type'] || '' } })
  }
  a1 = geraet(anna.id); a2 = geraet(anna.id); b1 = geraet(bert.id)
})
after(async () => { a.anhalten(); s.schliessen(); await u.ende() })
afterEach(() => { netz = 'ok' })
const an = async (x) => { jetzt = x === b1 ? bert : anna; await x.wechseln(); return x }
const ab = async (x) => { if (x) await an(x); await a.abgleichen(); assert.equal(a.zustand.fehler, null); assert.equal((await s.abgelehntes()).length, 0, JSON.stringify(await s.abgelehntes())) }
const ids = async (tabelle) => (await s.alle(tabelle)).map(z => z.id)
const q = async (sql, w) => (await u.pool.query(sql, w)).rows
const konflikte = async () => (await q('SELECT count(*)::int AS n FROM abgleich_konflikt'))[0].n
const ruf = async (wer, methode, pfad, daten) => { const r = await u.app.inject({ method: methode, url: '/api/v1' + pfad, headers: { origin: 'http://app.test', cookie: wer.cookie }, ...(daten && { payload: daten }) }); assert.ok(r.statusCode < 300, r.body); return r.json() }

test('Erster Abgleich, Schreiben ohne Netz, verlorene Antwort, Löschen und Rückgängig: beide Geräte stimmen mit dem Server überein', async () => {
  await ab(a1); assert.equal(a1.meta('haushalte').length, 1); assert.equal(a1.strom('h').unvollstaendig, false)
  netz = 'weg'
  const k = neueId(), d = neueId(), z = neueId(), n = neueId()
  await f.speichern('kasten', k, INHALT.kasten()); await f.speichern('ding', d, INHALT.ding(k)); await f.speichern('zettel', z, INHALT.zettel()); await f.speichern('randnotiz', neueId(), INHALT.randnotiz(z))
  await f.speichern('notizbuch', n, INHALT.notizbuch({ datum: tag(), zahl: 3 })); await a.abgleichen(); assert.equal(a.zustand.fehler, 'offline'); assert.equal(a.zustand.offen, 5)
  netz = 'antwort weg'; await a.abgleichen(); netz = 'ok'; await ab()
  assert.equal(a.zustand.offen, 0); assert.equal((await s.alle('summe'))[0].daten.zahl, 3)
  await ab(a2); assert.deepEqual([await ids('kasten'), await ids('ding'), await ids('zettel')], [[k], [d], [z]])
  const weg = await f.loeschen('kasten', (await (async () => { const x = neueId(); await f.speichern('kasten', x, INHALT.kasten()); return x })())); await ab(); await f.rueckgaengig(weg); await ab()
  await f.loeschen('ding', d); await ab(); await ab(a1); assert.deepEqual(await ids('ding'), []); assert.equal((await ids('kasten')).length, 2)
  assert.equal(await konflikte(), 0)
})

test('Zwei Geräte tragen ohne Netz denselben Tag ein: eine Zeile, die unterlegene Fassung wird ein Konflikt, beide zeigen dasselbe', async () => {
  await an(a1); await f.speichern('tagblatt', neueId(), INHALT.tagblatt({ datum: tag(), stufe: 1 }))
  await ruhe(5); await an(a2); await f.speichern('tagblatt', neueId(), INHALT.tagblatt({ datum: tag(), stufe: 3 })); await ab()
  await ab(a1); await ab(a2); const da = await s.alle('tagblatt'); await an(a1); const dort = await s.alle('tagblatt')
  assert.equal(da.length, 1); assert.deepEqual([da[0].id, da[0].version, da[0].daten.stufe], [dort[0].id, dort[0].version, dort[0].daten.stufe]); assert.equal(da[0].daten.stufe, 3)
  assert.equal(await konflikte(), 1)
})

test('Beitritt, gemeinsamer Haushalt, Ruhen und Austritt', async () => {
  const h = (await ruf(anna, 'GET', '/haushalte'))[0].id, { code } = await ruf(anna, 'POST', `/haushalte/${h}/einladungen`)
  await ab(b1); await ruf(bert, 'POST', '/haushalte/beitreten', { code, eintragen: [], bisherigen_behalten: true }); await ab(b1)
  assert.equal((await s.alle('zettel')).length, 1); assert.equal(b1.meta('haushalte').length, 2)
  const z = neueId(); await f.speichern('zettel', z, INHALT.zettel({ titel: 'von Bert' }), { haushalt_id: h }); await ab()
  await ab(a1); assert.ok(a.zustand.hinweise.length); const x = await s.holen('zettel', z); assert.deepEqual([x.erstellt_von, x.geaendert_von], [bert.id, bert.id])
  await f.aendern('zettel', z, { titel: 'von Anna' }); await ab(); await ab(b1); assert.equal((await s.holen('zettel', z)).daten.titel, 'von Anna')
  await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, bert.id])
  await f.aendern('zettel', z, { titel: 'während des Ruhens' }); await a.abgleichen(); await a.abgleichen()
  assert.deepEqual([(await s.holen('zettel', z)).daten.titel, a.zustand.offen, a.zustand.ausgelassen.map(y => y.grund)], ['während des Ruhens', 1, ['ruht']])
  await q('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1', [h]); await ab(); assert.equal(a.zustand.offen, 0)
  await f.aendern('zettel', z, { titel: 'zu spät' }); await ruf(bert, 'POST', `/haushalte/${h}/austreten`, { mitnehmen: false }); await a.abgleichen()
  assert.deepEqual((await s.abgelehntes()).map(y => [y.fehler, y.daten.titel]), [['haushalt.kein_mitglied', 'zu spät']]); assert.ok(!(await s.alle('zettel')).some(y => y.haushalt_id === h))
  const eigener = b1.meta('haushalte')[0].id; await g.abgelehntInHaushalt((await s.abgelehntes())[0].nr, eigener); await ab(); assert.equal((await s.alle('zettel'))[0].haushalt_id, eigener)
})

test('Empfindliches: ohne Schalter nur am Server, mit Schalter auf dem Gerät, wieder aus ist es weg', async () => {
  await an(a1); const p = []; const weg = t.beobachten('geheimnis', { von: tag(-30), bis: tag() }, (w) => p.push(w)); await ruhe(50)
  const x = neueId(); netz = 'antwort weg'; await assert.rejects(f.speichern('geheimnis', x, INHALT.geheimnis({ datum: tag() })))
  await f.speichern('geheimnis', x, INHALT.geheimnis({ datum: tag() })); await f.aendern('geheimnis', x, { stufe: 4 })
  assert.deepEqual(p.at(-1).zeilen.map(z => [z.id, z.daten.stufe]), [[x, 4]]); assert.ok(!/geheimnis|empfindlich/.test(a1.alles()))
  const gel = await f.loeschen('geheimnis', x); await f.rueckgaengig(gel)
  assert.equal(await konflikte(), 1, 'nur der aus dem Test davor')
  await g.empfindlichEinschalten(); await ab(); await ruhe(50); assert.deepEqual([await ids('geheimnis'), p.at(-1).stand, p.at(-1).zeilen.length], [[x], 'da', 1])
  assert.equal(await g.empfindlichAusschalten(), 0); await ruhe(50); assert.ok(!/geheimnis|empfindlich/.test(a1.alles())); assert.equal(p.at(-1).zeilen.length, 1); weg()
})

test('Ältere Tage liegen am Server, lassen sich ändern und verschwinden wieder vom Gerät; Bearbeitungen laufen nicht ins Leere', async () => {
  await an(a1); const alt = neueId(), vorher = await konflikte()
  await f.speichern('tagebuch', alt, INHALT.tagebuch({ datum: tag(-40) })); await ab(); assert.deepEqual(await ids('tagebuch'), [])
  const p = []; const weg = t.beobachten('tagebuch', { von: tag(-50), bis: tag() }, (w) => p.push(w)); await ruhe(50); assert.deepEqual(p.at(-1).zeilen.map(z => z.id), [alt])
  await f.aendern('tagebuch', alt, { text: 'später' }); await ab(); await ruhe(20)
  assert.deepEqual([p.at(-1).stand, p.at(-1).zeilen[0].daten.text], ['da', 'später']); assert.deepEqual(await ids('tagebuch'), [])
  assert.equal((await q('SELECT text FROM tagebuch WHERE id = $1', [alt]))[0].text, 'später'); weg()
  assert.equal(await konflikte(), vorher)
})

test('Die Seite sieht freigegebene Zeilen einer anderen Person', async () => {
  const h = (await ruf(anna, 'GET', '/haushalte'))[0].id
  await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, bert.id]); await freigabeSetzen(u.pool, anna.id, 'tagebuch', 'sehen', bert.id)
  await an(b1); const p = []; const weg = t.beobachten('tagebuch', { person: anna.id, von: tag(-50), bis: tag() }, (w) => p.push(w)); await ruhe(80)
  assert.deepEqual([p.at(-1).stand, p.at(-1).zeilen.map(z => z.daten.text)], ['da', ['später']]); assert.ok(!b1.alles().includes('später')); weg()
  const r = []; t.beobachten('geheimnis', { person: anna.id, von: tag(-50), bis: tag() }, (w) => r.push(w))(); await ruhe(20); assert.equal(r.at(-1)?.zeilen.length ?? 0, 0)
})
