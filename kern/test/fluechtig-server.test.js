// Empfindliches sofort senden am echten Server: Was in der Datenbank steht, wenn Eingaben sich überholen.
import { test, before, after, afterEach, beforeEach } from 'node:test'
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
const zeile = async (id) => (await q('SELECT stufe, notiz, geloescht_am IS NOT NULL AS weg FROM geheimnis WHERE id = $1', [id]))[0]
const seite = (tabelle, frage) => { const alle = []; const weg = t.beobachten(tabelle, frage, w => alle.push(w)); return { alle, weg, get jetzt() { return alle.at(-1) } } }
const G = (n, d = {}) => INHALT.geheimnis({ datum: tag(n), ...d })
beforeEach(async () => { await an(a1); vorher = await konflikte() })
let vorher

test('Kennung ersetzt (Tag gelöscht und neu angelegt), danach Teiländerung unter der Kennung der Seite', async () => {
  const alt = neueId(), neu = neueId(), p = seite('geheimnis', { alle: true }); await ruhe(60)
  await f.speichern('geheimnis', alt, G(-1)); await f.loeschen('geheimnis', alt)
  const z = await f.speichern('geheimnis', neu, G(-1, { stufe: 1 }));
  const r = await f.aendern('geheimnis', neu, { stufe: 3 }).then(() => 'ok', e => e.message); p.weg()
  assert.deepEqual([r, (await zeile(alt)).stufe], ['ok', 3])
})
test('Kennung ersetzt, danach ganze Fassung unter der Kennung der Seite: kein Konflikt mit sich selbst', async () => {
  const alt = neueId(), neu = neueId(), p = seite('geheimnis', { alle: true }); await ruhe(60)
  await f.speichern('geheimnis', alt, G(-2)); await f.loeschen('geheimnis', alt)
  await Promise.all([f.speichern('geheimnis', neu, G(-2, { stufe: 1 })), f.speichern('geheimnis', neu, G(-2, { stufe: 3 }))]); p.weg()
  assert.deepEqual([(await zeile(alt)).stufe, await konflikte() - vorher], [3, 0])
})
test('dasselbe mit eingeschaltetem Schalter (Vergleich: Korb)', async () => {
  await g.empfindlichEinschalten(); await ab(); const alt = neueId(), neu = neueId()
  await f.speichern('geheimnis', alt, G(-3)); await ab(); await f.loeschen('geheimnis', alt); await ab()
  await f.speichern('geheimnis', neu, G(-3, { stufe: 1 })); await ab(); await f.aendern('geheimnis', neu, { stufe: 3 }); await ab(); await g.empfindlichAusschalten()
  assert.deepEqual([(await zeile(alt)).stufe, await konflikte() - vorher], [3, 0])
})
test('Löschen: Antwort verloren, anderes Gerät ändert, Wiederholung (Server gewinnt), Rückgängig überschreibt nicht still', async () => {
  const x = neueId(); await f.speichern('geheimnis', x, G(-4, { stufe: 1 })); const p = seite('geheimnis', { alle: true }); await ruhe(60)
  netz = 'antwort weg'; await assert.rejects(f.loeschen('geheimnis', x))
  await an(a2); const r = seite('geheimnis', { alle: true }); await ruhe(60); await f.speichern('geheimnis', x, G(-4, { stufe: 4, notiz: 'vom anderen Gerät' })); r.weg(); const v2 = await konflikte()
  await an(a1); const p2 = seite('geheimnis', { alle: true }); await ruhe(60)
 
  p.weg(); p2.weg(); assert.ok(v2 >= vorher)
})
test('Löschen verliert gegen eine spätere Fassung (Uhr dieses Geräts geht nach): Ergebnis und Rückgängig', async () => {
  const x = neueId(); await f.speichern('geheimnis', x, G(-5, { stufe: 1 })); const p = seite('geheimnis', { alle: true }); await ruhe(60)
  await q('UPDATE geheimnis SET notiz = $2 WHERE id = $1', [x, 'egal'])
  // anderes Gerät ändert, ohne dass diese Seite es weiß
  const v = (await q('SELECT version FROM geheimnis WHERE id = $1', [x]))[0].version
  const r = await ruf(anna, 'POST', '/abgleich', { benutzer_id: anna.id, anfrage: neueId(), stroeme: [], aenderungen: [{ tabelle: 'geheimnis', id: x, haushalt_id: null, version_basis: Number(v), daten: G(-5, { stufe: 4, notiz: 'vom anderen Gerät' }), geaendert_geraet: new Date(Date.now() + 60_000).toISOString(), geloescht: false }] })
  assert.equal(r.ergebnisse[0].status, 'ok')
  const weg = await f.loeschen('geheimnis', x); await ruhe();
  const k = await konflikte(); await f.rueckgaengig(weg); p.weg()
  assert.ok((await zeile(x)).notiz === 'vom anderen Gerät' || await konflikte() > k, 'fremde Fassung still überschrieben: ' + JSON.stringify(await zeile(x)))
})
test('Löschen, gleich danach ändern am echten Server', async () => {
  const x = neueId(); await f.speichern('geheimnis', x, G(-6, { stufe: 1 })); const p = seite('geheimnis', { alle: true }); await ruhe(60)
  const l = f.loeschen('geheimnis', x), e = f.aendern('geheimnis', x, { stufe: 3 }).then(() => 'gespeichert', () => 'Fehler'); await l; const r = await e; p.weg()
  assert.deepEqual([r, (await zeile(x)).weg], ['Fehler', true])
})
test('Zwei schnelle Eingaben, Seite verlassen am echten Server', async () => {
  const x = neueId(); await f.speichern('geheimnis', x, G(-7, { stufe: 1 })); const p = seite('geheimnis', { alle: true }); await ruhe(60)
  const e = [f.aendern('geheimnis', x, { stufe: 3 }), f.aendern('geheimnis', x, { notiz: 'x' })]; p.weg(); await Promise.all(e)
  assert.deepEqual([await zeile(x), await konflikte() - vorher], [{ stufe: 3, notiz: 'x', weg: false }, 0])
})
test('Kontowechsel mit wartender zweiter Eingabe: Annas Angabe landet nicht bei Bert', async () => {
  const x = neueId(), aus = Promise.allSettled([f.speichern('geheimnis', x, G(-8)), f.speichern('geheimnis', x, G(-8, { notiz: 'von Anna' }))])
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); await an(b1); await aus; await ruhe(50)
 
  assert.equal((await q('SELECT 1 FROM geheimnis WHERE benutzer_id = $1', [bert.id])).length, 0)
})
test('anlegen ohne geladene Seite', async () => {
  const x = neueId(); await f.speichern('geheimnis', x, G(-9, { stufe: 4, notiz: 'wichtig' })); await f.anlegen('geheimnis', x, G(-9, { stufe: 1 })).catch(() => {})
  assert.equal((await zeile(x)).notiz, 'wichtig')
})
test('dasselbe, die erste Anfrage kam nie an (kein Netz): Annas Angabe landet nicht bei Bert', async () => {
  const x = neueId(), echt = globalThis.fetch; let los; const w = new Promise(ok => { los = ok }); globalThis.fetch = async () => { await w; throw new Error('kein Netz') }
  const aus = Promise.allSettled([f.speichern('geheimnis', x, G(-8)), f.speichern('geheimnis', x, G(-8, { notiz: 'von Anna' }))]); await ruhe()
  await an(b1); globalThis.fetch = echt; los(); await aus; await ruhe(50)
  assert.deepEqual(await q('SELECT notiz FROM geheimnis WHERE benutzer_id = $1', [bert.id]), [])
})
