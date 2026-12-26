// Rechte und Wettläufe im Abgleich: jede Bedingung der Erlaubnis einzeln, was entsteht oder endet, während ein Korb wartet, der Schnappschuss beim
// Lesen, abgebrochenes Löschen eines Kontos, und Eingaben, an denen sonst mehr als ein Eintrag scheiterte.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { umgebung, anfrage, adminCookie, konto, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { fach as probe } from './probe/server/fach.js'
import { GRENZEN } from '../server/abgleich.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { mitgliedschaftBeenden } from '../server/haushalt.js'
import { kontoLoeschen } from '../server/konto.js'
import { darf } from '../server/rechte.js'
import { SPERREN, besitzerSperre, haushalt, imSchnappschuss, mitSperren, person } from '../server/sperren.js'

let u, admin, adminId, anna, bert, carl, H, nr = 0
const T0 = Date.parse('2026-12-20T10:00:00Z'), z = (s) => new Date(T0 + s * 1000).toISOString(), schlaf = (ms) => new Promise(r => setTimeout(r, ms))
const imHaushalt = ['zettel', 'randnotiz', 'korbzeile']
const e = (tabelle, id, daten, o = {}) => ({ tabelle, id, daten, geaendert_geraet: z(0), ...(imHaushalt.includes(tabelle) ? { haushalt_id: H } : {}), ...o })
const kurz = (r) => r.ergebnisse.map(x => x.fehler ?? (x.gewinner ? x.status + ' ' + x.gewinner : x.status))
const ab = (wer, aenderungen, stroeme = [], app = u.app) => stroemeAbgleichen(app, wer.cookie, stroeme, aenderungen)
const setze = async (wer, x) => { const r = await ab(wer, [x]); assert.equal(r.ergebnisse?.[0]?.status, 'ok', r.body); return r.ergebnisse[0].zeile }
const q = async (sql, w = []) => (await u.pool.query(sql, w)).rows
const zahl = async (sql, w) => (await q(sql, w))[0].n
const beitreten = (p, h = H, rolle = 'mitglied') => q('INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, $3) ON CONFLICT (haushalt_id, benutzer_id) DO UPDATE SET rolle = $3, ruht = false', [h, p.id, rolle])
const austreten = (p, h = H) => mitSperren(u.pool, { besitzer: () => [person(p.id), haushalt(h)] }, (c) => mitgliedschaftBeenden(c, h, p.id))
const freigeben = (geber, empfaenger, mehr = {}) => { const f = { geber: geber.id, empfaenger: empfaenger.id, bereich: 'tagebuch', zweck: 'eintragen', ...mehr }, n = Object.keys(f); return q(`INSERT INTO freigabe (${n}) VALUES (${n.map((_, i) => '$' + (i + 1))})`, Object.values(f)) }
/** Führt fn aus, während die Sperren gehalten werden, und gibt sie dann frei. */
async function gehalten(ids, fn) {
  const c = await u.pool.connect()
  try { await c.query('BEGIN'); for (const id of ids) await besitzerSperre(c, id); const r = await fn(c); await c.query('COMMIT'); return r } finally { await c.query('ROLLBACK'); c.release() }
}
const neu = () => konto(u.app, admin, 'person' + (++nr))

before(async () => {
  u = await umgebung({ APP_PROXY: '127.0.0.1' }); admin = await adminCookie(u.app); adminId = (await q('SELECT id FROM benutzer WHERE erster_admin'))[0].id
  ;[anna, bert, carl] = [await neu(), await neu(), await neu()]
  H = (await q('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1', [anna.id]))[0].id
  await beitreten(bert)
})
after(async () => { await u?.ende() })

test('Erlaubnis: jede Bedingung zählt für sich', async () => {
  const fragt = (zweck = 'eintragen', empfaenger = anna.id) => darf(u.pool, u.fach.abgleich.bereiche, { geber: bert.id, bereich: 'tagebuch', zweck, empfaenger })
  const ohne = async (sql, w, zurueck, was) => { await q(sql, w); assert.equal(await fragt(), false, was); await q(zurueck, w); assert.equal(await fragt(), true, was + ', wieder da') }
  await freigeben(bert, anna, { zweck: 'sehen' }); assert.equal(await fragt(), false, 'wer sehen darf, darf nicht eintragen'); assert.equal(await fragt('sehen'), true)
  await freigeben(bert, anna); assert.equal(await fragt(), true)
  await ohne('UPDATE benutzer SET aktiv = false WHERE id = $1', [bert.id], 'UPDATE benutzer SET aktiv = true WHERE id = $1', 'Geber gesperrt')
  await ohne('UPDATE benutzer SET aktiv = false WHERE id = $1', [anna.id], 'UPDATE benutzer SET aktiv = true WHERE id = $1', 'Empfänger gesperrt')
  await ohne('UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', [bert.id], 'UPDATE benutzer SET loeschen_seit = NULL WHERE id = $1', 'Geber wird gelöscht')
  for (const p of [anna, bert]) await ohne('UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1 AND haushalt_id = $2', [p.id, H], 'UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1 AND haushalt_id = $2', 'eine Mitgliedschaft ruht')
  // Eine gelöschte Einstellung des Bereichs zählt nicht mehr
  const id = neueId(); await q(`INSERT INTO bereich_einstellung (id, benutzer_id, bereich, an, geloescht_am) VALUES ($1, $2, 'tagebuch', false, now())`, [id, bert.id]); assert.equal(await fragt(), true)
  await q('DELETE FROM bereich_einstellung WHERE id = $1', [id])
  // Hilfe durch einen Admin ohne gemeinsamen Haushalt: nur sehen, nur 7 Tage
  const chef = { id: adminId }
  for (const zweck of ['sehen', 'eintragen']) await freigeben(bert, chef, { zweck, hilfe: true })
  assert.deepEqual([await fragt('sehen', adminId), await fragt('eintragen', adminId)], [true, false])
  await freigeben(bert, carl, { zweck: 'sehen', hilfe: true }); assert.equal(await fragt('sehen', carl.id), false, 'kein Admin')
  await q(`UPDATE freigabe SET ab = now() - interval '8 days' WHERE empfaenger = $1::text`, [adminId]); assert.equal(await fragt('sehen', adminId), false)
  // Der Austritt beendet Freigaben zwischen beiden, nicht die Hilfe
  await austreten(bert)
  assert.deepEqual((await q('SELECT empfaenger, hilfe FROM freigabe WHERE geber = $1 AND widerrufen_am IS NULL', [bert.id])).map(f => f.hilfe), [true, true, true])
  await beitreten(bert); await q('DELETE FROM freigabe')
})

test('Coach: Das Gerät bekommt nur gültige eigene Freigaben', async () => {
  for (const [bereich, mehr] of [['a', {}], ['b', { ruht_wegen: 'bereich' }], ['c', { widerrufen_am: z(0) }], ['d', { bis: z(-9e6) }], ['e', { geber: bert.id }], ['f', { zweck: 'sehen', empfaenger: bert.id }]]) await freigeben(anna, anna, { bereich, zweck: 'coach', empfaenger: 'selbst', ...mehr })
  assert.deepEqual((await ab(anna, [])).freigaben.map(f => f.bereich), ['a']); await q('DELETE FROM freigabe')
})

test('Entsteht eine Mitgliedschaft oder Erlaubnis, während der Korb wartet, sperrt er neu und schreibt', async () => {
  const p = await neu()
  // Ohne die neue Bestimmung schriebe er ohne Sperre des Haushalts oder der Zielperson
  const lauf = await gehalten([p.id], async () => { const l = ab(p, [e('zettel', neueId(), INHALT.zettel()), e('gabe', neueId(), INHALT.gabe(bert.id))]); await schlaf(200); await beitreten(p); await freigeben(bert, p); return { l } })
  assert.deepEqual(kurz(await lauf.l), ['ok', 'ok'])
  // Entstünde beides erst nach der letzten Bestimmung, gilt es für diesen Korb als nicht erlaubt
  const r = await mitSperren(u.pool, { besitzer: () => [person(p.id)] }, (c, gesperrt) => u.fach.abgleich.korbSchreiben(c, { compileValidationSchema: () => () => true }, p.id, [e('zettel', neueId(), INHALT.zettel()), e('gabe', neueId(), INHALT.gabe(bert.id))], { gesperrt }))
  assert.deepEqual(r.map(x => x.fehler), ['haushalt.kein_mitglied', 'haushalt.nicht_erlaubt'])
  assert.deepEqual([...await u.fach.abgleich.besitzerBestimmen(u.pool, carl.id, [e('zettel', neueId(), INHALT.zettel()), e('gabe', neueId(), INHALT.gabe(bert.id))])], [person(carl.id)], 'Fremde werden nicht mitgesperrt')
})

test('Endet eine Mitgliedschaft, ein Konto oder eine Verbindung, während der Korb wartet, wird nichts mehr geschrieben', async () => {
  const p = await neu(); await beitreten(p); await freigeben(p, anna)
  const l = await gehalten([p.id, H], async (c) => { const l = ab(p, [e('zettel', neueId(), INHALT.zettel({ titel: 'zu spät' }))]); await schlaf(200); await mitgliedschaftBeenden(c, H, p.id); return { l } })
  assert.deepEqual(kurz(await l.l), ['haushalt.kein_mitglied']); await beitreten(p); await freigeben(p, anna)
  // Das Konto der Zielperson verschwindet: dieselbe Antwort wie bei jemandem, den es nie gab
  const weg = await gehalten([anna.id], async (c) => { const l = ab(anna, [e('gabe', neueId(), INHALT.gabe(p.id)), e('gabe', neueId(), INHALT.gabe(randomUUID()))]); await schlaf(200)
    // von Hand wie in einem anderen Serverprozess: In diesem hält der Korb schon den Platz der Zielperson
    for (const s of ['DELETE FROM kontoereignis WHERE benutzer_id = $1', 'DELETE FROM freigabe WHERE geber = $1', 'DELETE FROM haushalt_mitglied WHERE benutzer_id = $1', 'DELETE FROM vorliebe WHERE benutzer_id = $1', 'DELETE FROM benutzer WHERE id = $1']) await c.query(s, [p.id])
    return { l } })
  assert.deepEqual(kurz(await weg.l), ['haushalt.nicht_erlaubt', 'haushalt.nicht_erlaubt'])
  const v = (await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'App', benutzer: [anna.id] } })).json, id = neueId(); await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + v.verbindung.id, { cookie: admin, daten: { aktiv: true } })
  const vb = await gehalten([anna.id], async () => { const l = anfrage(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, { origin: null, kopf: { authorization: 'Bearer ' + v.token }, daten: { aenderungen: [{ tabelle: 'tagblatt', id, daten: INHALT.tagblatt() }] } }); await schlaf(200); assert.equal((await anfrage(u.app, 'DELETE', '/api/v1/verbindungen/' + v.verbindung.id, { cookie: admin })).status, 204); return { l } })
  assert.equal((await vb.l).status, 404); assert.equal(await zahl('SELECT count(*)::int AS n FROM tagblatt WHERE id = $1', [id]), 0)
})

test('Gelesen wird aus einem Augenblick: Was währenddessen festgeschrieben wird, fehlt ganz', async () => {
  const lesen = (c) => c.query('SELECT count(*)::int AS n FROM kasten WHERE benutzer_id = $1', [carl.id]).then(r => r.rows[0].n)
  await imSchnappschuss(u.pool, 'x', async (c) => {
    const vorher = await lesen(c); await setze(carl, e('kasten', neueId(), INHALT.kasten())); assert.equal(await lesen(c), vorher)
    await assert.rejects(c.query('DELETE FROM kasten'), /read-only/)
  })
  // Je Person höchstens zwei zugleich und zehn wartend
  let weiter; const halt = new Promise(ok => { weiter = ok }); let laufend = 0
  const l = Array.from({ length: 13 }, () => imSchnappschuss(u.pool, 'y', async () => { laufend++; await halt }).then(() => 200, (x) => x.status)); await schlaf(150); assert.equal(laufend, 2); weiter()
  assert.deepEqual((await Promise.all(l)).filter(s => s !== 200), [429])
})

test('Einlass: Eine Person hat höchstens einen Korb in Arbeit; eine zu spät gelieferte Verbindung geht zurück', async () => {
  let zugleich = 0, hoechstens = 0
  await Promise.all(Array.from({ length: 6 }, (_, i) => mitSperren(u.pool, { person: 'x', besitzer: () => [person('019b0000-0000-7000-8000-0000000000' + (10 + i))] }, async () => { hoechstens = Math.max(hoechstens, ++zugleich); await schlaf(10); zugleich-- }))); assert.equal(hoechstens, 1)
  // Wartende stehen im Prozess an, nicht mit einer Verbindung in der Datenbank
  await gehalten([anna.id], async () => {
    const l = Array.from({ length: 8 }, (_, i) => mitSperren(u.pool, { person: 'w' + i, besitzer: () => [person(anna.id)] }, async () => 1)); await schlaf(200)
    assert.equal(await zahl(`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND locktype = 'advisory' AND NOT granted`), 1); setTimeout(() => Promise.all(l), 0); void l
  })
  const alle = await Promise.all(Array.from({ length: 10 }, () => u.pool.connect())), vorher = SPERREN.frist; SPERREN.frist = 100
  try { await assert.rejects(mitSperren(u.pool, { besitzer: () => [person(anna.id)] }, async () => 1), (x) => x.status === 503) } finally { SPERREN.frist = vorher; for (const c of alle) c.release() }
  await schlaf(50); assert.equal(u.pool.idleCount, u.pool.totalCount)
})

test('Bricht das Löschen eines Kontos ab, gilt es sofort als unbekannt, und der Nachtlauf setzt es fort', async () => {
  const p = await neu(), eigener = (await ab(p, [])).haushalte[0].id, frueher = randomUUID(); await beitreten(p); await freigeben(p, anna)
  await setze(p, e('korbzeile', neueId(), INHALT.korbzeile({ artikel: 'abgehakt', erledigt_am: z(0) }))); await setze(p, e('kasten', neueId(), INHALT.kasten()))
  const zeile = (await q(`SELECT id FROM korbzeile WHERE artikel = 'abgehakt'`))[0].id
  // Ihre Kennung steht auch in einer unterlegenen Fassung von Anna
  await setze(anna, e('korbzeile', zeile, INHALT.korbzeile({ artikel: 'abgehakt', erledigt_am: z(0), text: 'A' }), { version_basis: Number((await q('SELECT version FROM korbzeile WHERE id = $1', [zeile]))[0].version), geaendert_geraet: z(1) }))
  await ab(bert, [e('korbzeile', zeile, INHALT.korbzeile({ artikel: 'abgehakt', text: 'B' }), { version_basis: 1, geaendert_geraet: z(2) })])
  assert.equal(await zahl(`SELECT count(*)::int AS n FROM abgleich_konflikt WHERE unterlegen ->> 'erledigt_von' = $1`, [p.id]), 1)
  await q('INSERT INTO haushalt (id, name, aufgeloest_am, aufgeloest_von) VALUES ($1, $2, now(), $3)', [frueher, 'früher', p.id])
  await q(`INSERT INTO verbindung (name, token_hash, token_anfang, art, besitzer_id) VALUES ('Handy', sha256('x'), 'xxxx', 'geraet', $1)`, [p.id]); await q(`INSERT INTO zugriff (geber, betrachter, bereich, tag, betrachter_name) VALUES ($1, $2, 'a', '2026-12-01', 'x')`, [p.id, anna.id])
  let kaputt = true
  const fach = { ...u.fach, beimLoeschen: async (c, was) => { if (kaputt && was.person) throw new Error('mittendrin'); await u.fach.beimLoeschen(c, was) } }
  await q('CREATE TABLE halt (x int)'); await assert.rejects(kontoLoeschen(u.pool, fach, p.id), /mittendrin/)
  assert.deepEqual(await q('SELECT aktiv, loeschen_seit IS NOT NULL AS l FROM benutzer WHERE id = $1', [p.id]), [{ aktiv: false, l: true }])
  assert.equal(await zahl('SELECT count(*)::int AS n FROM sitzung WHERE benutzer_id = $1', [p.id]), 0); assert.equal(await zahl('SELECT count(*)::int AS n FROM verbindung WHERE besitzer_id = $1', [p.id]), 0)
  assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt WHERE id = ANY($1)', [[eigener, frueher]]), 0, 'auch früher als Letzte verlassene')
  // Ein Fehler bei ihm hält die übrigen nicht auf
  const g = await setze(carl, e('kasten', neueId(), INHALT.kasten())); await q(`UPDATE kasten SET geloescht_am = now() - interval '40 days' WHERE id = $1`, [g.id])
  const r = await aufraeumen(u.pool, fach); assert.deepEqual(r.fehler, ['mittendrin']); assert.equal(await zahl('SELECT count(*)::int AS n FROM kasten WHERE id = $1', [g.id]), 0)
  kaputt = false; assert.deepEqual((await aufraeumen(u.pool, fach)).fehler, []); assert.equal(await zahl('SELECT count(*)::int AS n FROM benutzer WHERE id = $1', [p.id]), 0)
  assert.equal(await zahl(`SELECT count(*)::int AS n FROM abgleich_konflikt WHERE unterlegen::text LIKE '%' || $1 || '%'`, [p.id]), 0)
  // Wer schon als gelöscht gilt, steht nicht mehr unter den Mitgliedern
  const x = await neu(); await beitreten(x); await q('UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', [x.id]); assert.ok(!(await ab(anna, [])).haushalte[0].mitglieder.some(m => m.id === x.id)); await aufraeumen(u.pool, u.fach)
})

test('Austritt: Vorgabe, Einladungen und Anträge; es rückt nach, wer aktiv ist und nicht ruht', async () => {
  const [a, b, c, d] = [await neu(), await neu(), await neu(), await neu()], h = (await ab(a, [])).haushalte[0].id
  for (const [i, p] of [b, c, d].entries()) { await beitreten(p, h); await q(`UPDATE haushalt_mitglied SET seit = now() + $3 * interval '1 minute' WHERE haushalt_id = $1 AND benutzer_id = $2`, [h, p.id, i]) }
  await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [b.id]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, c.id])
  await q(`INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES (sha256('a'), $1, $2, now()), (sha256('d'), $1, $3, now())`, [h, a.id, d.id]); await q('INSERT INTO haushalt_antrag (haushalt_id, benutzer_id) VALUES ($1, $2)', [h, a.id])
  await beitreten(a); assert.equal((await ab(a, [])).haushalte.find(x => x.vorgabe).id, h)
  await austreten(a, h)
  assert.deepEqual((await q(`SELECT benutzer_id AS p FROM haushalt_mitglied WHERE haushalt_id = $1 AND rolle = 'verwalter'`, [h])), [{ p: d.id }])
  assert.deepEqual(await q('SELECT erstellt_von AS p FROM haushalt_einladung WHERE haushalt_id = $1', [h]), [{ p: d.id }]); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt_antrag WHERE haushalt_id = $1', [h]), 0)
  assert.deepEqual((await ab(a, [])).haushalte.map(x => [x.id, x.vorgabe]), [[H, true]])
})

test('Zeilen bei der Zielperson: Regeln sehen sie als Handelnde, ihre eigenen Felder bleiben, Bezüge zählen für sie', async (t) => {
  const gesehen = [], T = probe.tabellen
  const v = await umgebung({ APP_PROXY: '127.0.0.1' }, { fach: { tabellen: { ...T, tagebuch: { ...T.tagebuch, pruefen: (d, alt, k) => { gesehen.push([k.person, k.herkunft, k.rolle]) } }, gabe: { ...T.gabe, spalten: { ...T.gabe.spalten, zettel_id: T.tagebuch.spalten.zettel_id }, spiegelt: { ...T.gabe.spiegelt, felder: ['datum', 'text', 'zettel_id'] } } } } }); t.after(() => v.ende())
  await v.pool.query('ALTER TABLE gabe ADD COLUMN zettel_id uuid')
  const chef = await adminCookie(v.app), a = await konto(v.app, chef, 'anna'), b = await konto(v.app, chef, 'bert'), hb = (await ab(b, [], [], v.app)).haushalte[0].id, ha = (await ab(a, [], [], v.app)).haushalte[0].id
  await v.pool.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [hb, a.id]); await v.pool.query(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'tagebuch', 'eintragen', $2)`, [b.id, a.id])
  const [eigen, gemeinsam] = [neueId(), neueId()], G = (d) => ({ ...INHALT.gabe(b.id), zettel_id: null, ...d }), buch = async () => (await v.pool.query('SELECT zettel_id, text FROM tagebuch WHERE benutzer_id = $1 ORDER BY id', [b.id])).rows
  const r = await ab(a, [e('zettel', eigen, INHALT.zettel(), { haushalt_id: ha }), e('zettel', gemeinsam, INHALT.zettel(), { haushalt_id: hb }), e('gabe', neueId(), G({ zettel_id: eigen })), e('gabe', neueId(), G({ zettel_id: gemeinsam }))], [], v.app)
  assert.deepEqual(kurz(r), Array(4).fill('ok')); assert.deepEqual((await buch()).map(x => x.zettel_id), [null, gemeinsam], 'auf einen Haushalt, in dem die Zielperson nicht ist, wird er bei ihr leer')
  assert.deepEqual(gesehen[0], [b.id, 'person:' + a.id, null])
})
test('Nachführen lässt Felder der Zielzeile stehen, die nicht gespiegelt werden', async () => {
  await freigeben(bert, anna); const id = neueId(), g = await setze(anna, e('gabe', id, INHALT.gabe(bert.id, { text: 'erst' }))), ziel = (await q('SELECT ziel_id AS id FROM gabe WHERE id = $1', [id]))[0].id, bezug = randomUUID()
  // Der Server ergänzt etwas, ohne neue Version
  await u.pool.query(`BEGIN; SELECT set_config('abgleich.schreiben', 'nur_nummer', true); UPDATE tagebuch SET zettel_id = '${bezug}' WHERE id = '${ziel}'; COMMIT`)
  await setze(anna, e('gabe', id, INHALT.gabe(bert.id, { text: 'dann' }), { version_basis: g.version, geaendert_geraet: z(5) })); assert.deepEqual(await q('SELECT text, zettel_id FROM tagebuch WHERE id = $1', [ziel]), [{ text: 'dann', zettel_id: bezug }]); await q('DELETE FROM freigabe')
})

test('Eine Ablehnung zeigt die Zeile nicht, solange die Mitgliedschaft ruht', async () => {
  const x = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'verborgen' }))); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [H, bert.id])
  const r = await ab(bert, [e('zettel', x.id, INHALT.zettel(), { version_basis: x.version })]); assert.deepEqual([kurz(r), r.ergebnisse[0].zeile], [['haushalt.ruht'], null]); assert.ok(!r.body.includes('verborgen')); await beitreten(bert)
})

test('Zeiten und Tiefe: Ein Eintrag aus dem Jahr 0 oder mit tausend Ebenen betrifft nur sich selbst', async () => {
  const K = (artikel, mehr) => e('korbzeile', neueId(), INHALT.korbzeile({ artikel, ...mehr })), teil = (am) => ({ anteile: [{ schluessel: 'a', am, weg: true }] }), tief = (n) => Array.from({ length: n }).reduce((w) => [w], 1)
  const r = await ab(anna, [K('j1', teil('0000-01-01T00:00:00Z')), K('j2', teil('0000-01-01T00:00:00+14:00')), K('tief', { datum: tief(3000) }), K('gross', { text: null, anteile: [], datum: 'x' }), e('kasten', neueId(), INHALT.kasten())])
  assert.deepEqual(kurz(r), ['abgleich.schema', 'abgleich.schema', 'abgleich.schema', 'ok', 'ok']); assert.deepEqual((await aufraeumen(u.pool, u.fach)).fehler, [])
  assert.equal((await setze(anna, e('kasten', neueId(), INHALT.kasten(), { geaendert_geraet: '0000-01-01T00:00:00Z' }))).geaendert_geraet, null)
  assert.deepEqual(kurz(await ab(anna, [e('zettel', neueId(), INHALT.zettel({ inhalt: { t: 'x'.repeat(66_000) } }))])), ['abgleich.schema'], 'höchstens 64 KB')
  // Halbe Ersatzzeichen werden ersetzt, bevor auf Doppelte geprüft wird
  assert.deepEqual(kurz(await ab(anna, [e('vorliebe', anna.id, INHALT.vorliebe({ worte: ['\ud800', '\ud801'] }))])), ['abgleich.schema'])
  const s = await anfrage(u.app, 'POST', '/api/v1/abgleich', { cookie: anna.cookie, daten: { stroeme: [], aenderungen: [], fenster_ab: { tagebuch: '0000-01-01' } } }); assert.equal(s.status, 400, 'vor dem Schreiben')
})

test('Kürzen geht auch über der Grenze; gemerkte Anfragen sind nach Byte begrenzt', async () => {
  const g = u.fach.abgleich.tabellen.get('zettel').grenze, vorher = g.byte, x = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'lang'.repeat(20) }))); g.byte = 1
  try { await setze(anna, e('zettel', x.id, INHALT.zettel({ titel: 'k' }), { version_basis: x.version })) } finally { g.byte = vorher }
  const alt = GRENZEN.anfragenByte; GRENZEN.anfragenByte = 300
  try { for (let i = 0; i < 6; i++) await setze(carl, e('kasten', neueId(), INHALT.kasten())) } finally { GRENZEN.anfragenByte = alt }
  const n = await zahl('SELECT count(*)::int AS n FROM abgleich_anfrage WHERE benutzer_id = $1', [carl.id]); assert.ok(n >= 1 && n < 4, String(n))
})

test('Über den Schlüssel: Jede verlorene Fassung bleibt, spätere Felder kommen aus der eigenen Zeile, unveränderte Bezüge bleiben', async (t) => {
  // Anna benennt um, Bert hat die Zeile inzwischen geändert; an ihr und an der anderen verliert je ein Element
  const teil = (schluessel, menge, s) => ({ schluessel, menge, am: z(s) }), K = (artikel, ...anteile) => INHALT.korbzeile({ artikel, anteile })
  const A = await setze(anna, e('korbzeile', neueId(), K('hefe', teil('a', 1, 0)))); await setze(anna, e('korbzeile', neueId(), K('zucker', teil('b', 1, 0))))
  await setze(bert, e('korbzeile', A.id, K('hefe', teil('a', 5, 50)), { version_basis: A.version, geaendert_geraet: z(50) }))
  const r = await ab(anna, [e('korbzeile', A.id, K('zucker', teil('a', 2, 40)), { version_basis: A.version, geaendert_geraet: z(60) })]); assert.deepEqual(kurz(r), ['konflikt server'])
  assert.deepEqual(r.ergebnisse[0].zeile.daten.anteile.map(x => [x.schluessel, x.menge]).sort(), [['a', 5], ['b', 1]])
  assert.equal(await zahl(`SELECT count(*)::int AS n FROM abgleich_konflikt WHERE zeile_id = $1 AND benutzer_id = $2 AND unterlegen @> '{"anteile": [{"schluessel": "a", "menge": 2}]}'`, [A.id, anna.id]), 1, 'die 2 von Anna ging an ihrer Zeile verloren')
  const T = probe.tabellen, { gabe, ...ohne } = T
  const v = await umgebung({ APP_PROXY: '127.0.0.1' }, { fach: { tabellen: { ...ohne, notizbuch: { ...T.notizbuch, schluessel: ['datum'] }, tagebuch: { ...T.tagebuch, schluessel: ['datum'] },
    korbzeile: { ...T.korbzeile, pruefen: (d) => { if (d?.anteile.length === 2) d.artikel = 'belegt' } } } } }); t.after(() => v.ende())
  const chef = { cookie: await adminCookie(v.app) }, h = (await ab(chef, [], [], v.app)).haushalte[0].id, senden = async (...l) => ab(chef, l, [], v.app)
  const [n1, n2] = [neueId(), neueId()], N = (datum, zahl) => INHALT.notizbuch({ datum, zahl }), { zahl: _, ...aelter } = N('2026-12-02', 0), a = await senden(e('notizbuch', n1, N('2026-12-01', 7)), e('notizbuch', n2, N('2026-12-02', 3)))
  const um = await senden(e('notizbuch', n1, aelter, { version_basis: a.ergebnisse[0].zeile.version, geaendert_geraet: z(9) })); assert.deepEqual([um.ergebnisse[0].zeile.id, um.ergebnisse[0].zeile.daten.zahl], [n2, 7])
  const fremd = randomUUID(), zettel = neueId(); await v.pool.query(`INSERT INTO haushalt (id, name) VALUES ($1, 'fremd')`, [fremd]); await v.pool.query(`INSERT INTO zettel (id, haushalt_id, titel) VALUES ($1, $2, 'x')`, [zettel, fremd])
  const id = (await v.pool.query('SELECT id FROM benutzer')).rows[0].id; await v.pool.query(`INSERT INTO tagebuch (id, benutzer_id, datum, text, zettel_id) VALUES ($1, $2, '2026-12-01', 'da', $3)`, [neueId(), id, zettel])
  assert.equal((await senden(e('tagebuch', neueId(), INHALT.tagebuch({ zettel_id: zettel })))).ergebnisse[0].zeile.daten.zettel_id, zettel)
  // pruefen zieht nach dem Vereinigen den Schlüssel nach: Die Fassung des Siegers gilt ohne Vereinigung
  const hz = (id, artikel, o, ...anteile) => e('korbzeile', id, INHALT.korbzeile({ artikel, anteile }), { haushalt_id: h, ...o }), kz = neueId(); await senden(hz(neueId(), 'belegt', {}), hz(kz, 'eins', {}, teil('a', 1, 0)))
  for (const [s, wer] of [[5, 'geraet'], [-5, 'server']]) assert.deepEqual(kurz(await senden(hz(kz, 'eins', { version_basis: 1, geaendert_geraet: z(s) }, teil('b' + wer, 1, 0)))), ['konflikt ' + wer])
})

test('Bereinigt sinkt nie; ein verwaister Grabstein behält seine Frist', async () => {
  const x = await setze(carl, e('kasten', neueId(), INHALT.kasten())), y = await setze(carl, e('ding', neueId(), INHALT.ding(x.id))), strom = 'ich:' + carl.id, hoch = 10 ** 12
  await q('INSERT INTO abgleich_bereinigt VALUES ($1, $2) ON CONFLICT (strom) DO UPDATE SET bis_nr = $2', [strom, hoch]); await ab(carl, [e('kasten', x.id, null, { geloescht: true, version_basis: x.version })])
  await aufraeumen(u.pool, u.fach, `now() + interval '31 days'`); assert.equal(Number((await q('SELECT bis_nr FROM abgleich_bereinigt WHERE strom = $1', [strom]))[0].bis_nr), hoch)
  const lage = async () => JSON.stringify(await q('SELECT geloescht_am, aenderung_nr FROM ding WHERE id = $1', [y.id])), l = await lage(); await aufraeumen(u.pool, u.fach, `now() + interval '40 days'`); assert.equal(await lage(), l)
  await aufraeumen(u.pool, u.fach, `now() + interval '62 days'`); assert.equal(await lage(), '[]'); await q('DELETE FROM abgleich_bereinigt WHERE strom = $1', [strom])
})

test('Ein besetzter Besitzer wird im Nachtlauf ausgelassen, die übrigen kommen dran', async () => {
  const vorher = SPERREN.frist; SPERREN.frist = 100
  try { await gehalten([bert.id], async () => { const r = await aufraeumen(u.pool, u.fach); assert.deepEqual([r.ausgelassen, r.fehler], [1, []]) }) } finally { SPERREN.frist = vorher }
})
