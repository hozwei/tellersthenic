// Zurückspielen, Teil 2: Ausfall mitten im Einspielen, Migrationen, die alte Zeilen anfassen, Nummern in einer leeren Datenbank, Haken des Fachs, und
// jede Bedingung der Rechte einzeln.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, cp, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { befehlsUmgebung, frischeDb, einstellungen, anfrage, schnellesKonto, sitzungOeffnen, bereichSetzen, freigabeSetzen, stroemeAbgleichen, neueId, INHALT } from './hilfe.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { befehl } from '../server/befehl.js'
import { bereichLoeschen } from '../server/bereich.js'
import { pool as neuerPool, transaktion } from '../server/db.js'
import { fachLesen } from '../server/fach.js'
import { mitgliedschaftBeenden, zurueckgeben } from '../server/haushalt.js'
import { migrieren } from '../server/migration.js'
import { sichern } from '../server/sicherung.js'
import { SCHEMA, abgebrochen, wiederherstellen } from '../server/zurueckspielen.js'
import { abbild, haushaltVon, mitBefehl, mitglied, schreibe, sieht } from './modell/zurueck.js'
import { fach as probe } from './probe/server/fach.js'

const kontenIn = (x) => (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n)
/** Zwei Personen in Annas Haushalt. */
async function zwei(t) { const x = await mitBefehl(t), k = kontenIn(x), a = await k('anna'), b = await k('bert'), h = await haushaltVon(x, a.id); await mitglied(x, h, b.id); return { x, k, a, b, h } }

test('Endet die Eingabe mitten im Einspielen, weil der Prozess stirbt, bleibt die Datenbank unverändert', async (t) => {
  const { x, a } = await zwei(t); await schreibe(x, a, ...Array.from({ length: 30 }, (_, i) => ['kasten', INHALT.kasten({ name: 'k' + i })])); const datei = join(x.e.sicherung.ordner, await sichern(x.e, 'hand')); await schreibe(x, a, ['kasten', INHALT.kasten({ name: 'später' })]); await x.zu(); const soll = await abbild(x), bin = await mkdtemp(join(tmpdir(), 'app-pg-'))
  for (const w of ['pg_restore', 'pg_dump']) await symlink(join(x.e.sicherung.pgBin, w), join(bin, w)); let ganz = 0
  // psql bekommt nur den Anfang, wie wenn der Befehl dabei beendet wird
  const kuerzen = async (n) => { await writeFile(join(bin, 'psql'), `#!/bin/bash\nhead -c ${n} | "${join(x.e.sicherung.pgBin, 'psql')}" "$@"\n`); await chmod(join(bin, 'psql'), 0o755) }, e = { ...x.e, sicherung: { ...x.e.sicherung, pgBin: bin } }
  for (const n of [3000, 20_000, 32_000, 40_000, 48_000]) { await kuerzen(n); try { await wiederherstellen(e, x.p, x.fach, { datei }); ganz++ } catch (err) { assert.equal(await abgebrochen(x.p), false, String(n)) } if (ganz) break; assert.deepEqual(await abbild(x), soll, String(n)) }
  assert.equal(ganz, 0, 'kürzer als die Sicherung'); await kuerzen(1e9); await wiederherstellen(e, x.p, x.fach, { datei }); assert.equal((await x.q('SELECT count(*)::int AS n FROM kasten'))[0].n, 30)
})

test('Gelöschte Bereiche bleiben gelöscht, auch wenn eine Migration ihre alten Zeilen anfasst; danach Eingetragenes bleibt, auch außerhalb des Abgleichs', async (t) => {
  const o = await mkdtemp(join(tmpdir(), 'app-mig-')); await cp(probe.migrationen, o, { recursive: true }); await writeFile(join(o, '0002_dazu.sql'), 'ALTER TABLE geheimnis ADD COLUMN spaeter int; UPDATE geheimnis SET spaeter = 1;'); const neu = fachLesen({ ...probe, migrationen: o })
  for (const mehr of [{}, { rechteDerSicherung: true }]) {
    const { x, a } = await zwei(t); await bereichSetzen(x.pool, a.id, 'geheim'); await schreibe(x, a, ['geheimnis', INHALT.geheimnis({ notiz: 'GEHEIM' })]); await x.q(`INSERT INTO ablage (benutzer_id, wort) VALUES ($1, 'geheim')`, [a.id]); const vorher = await sichern(x.e, 'hand')
    await transaktion(x.pool, (c) => bereichLoeschen(c, x.fach, a.id, 'geheim')); await schreibe(x, a, ['geheimnis', INHALT.geheimnis({ datum: '2026-12-09' })]); await x.q(`INSERT INTO ablage (benutzer_id, wort) VALUES ($1, 'geheim')`, [a.id]); const nachher = await sichern(x.e, 'hand'); await x.zu(); await migrieren(x.p, { ordner: neu.migrationen })
    const lauf = (d) => wiederherstellen(x.e, x.p, neu, { datei: join(x.e.sicherung.ordner, d), ...mehr }), da = async () => [(await x.q('SELECT datum FROM geheimnis')).map(z => z.datum), (await x.q('SELECT 1 FROM ablage')).length]
    await lauf(nachher); assert.deepEqual(await da(), [['2026-12-09'], 1]); await lauf(vorher); assert.deepEqual(await da(), [[], 0])
  }
})

test('Dieselbe Sicherung zweimal in eine leere Datenbank: Geräte des ersten Laufs laden beim zweiten neu', async (t) => {
  const { x, a } = await zwei(t), datei = join(x.e.sicherung.ordner, await sichern(x.e, 'hand')), strom = 'ich:' + a.id; let stand = 0
  for (let i = 0; i < 2; i++) {
    const db = await frischeDb(), e = await einstellungen(db.name), p = neuerPool(e.db, 'app-befehl'); t.after(async () => { await p.end(); await db.loeschen() }); await wiederherstellen(e, p, x.fach, { datei, rechteDerSicherung: true })
    if (stand) assert.equal((await x.fach.abgleich.stroemeLesen(p, a.id, [{ strom, seit: stand }]))[0].voll, true)
    for (let j = 0; j < 5; j++) await p.query(`INSERT INTO kasten (id, benutzer_id, name) VALUES ($1, $2, 'x')`, [neueId(), a.id]); stand = (await x.fach.abgleich.stroemeLesen(p, a.id, [{ strom, seit: 0, bereinigt: Number.MAX_SAFE_INTEGER }]))[0].stand
  }
  assert.ok(stand < Number.MAX_SAFE_INTEGER / 1000)
  // Auch hinter einer Nummer, die der Uhr voraus ist
  const weit = Date.now() + 1e12; await x.q(`SELECT setval('aenderung_nr_folge', $1)`, [weit]); await x.zurueck(datei.split('/').at(-1)); assert.ok((await x.q(`SELECT wert FROM einstellung WHERE schluessel = 'abgleich_neu_ab'`))[0].wert > weit)
})

test('Haken des Fachs: Wer seitdem ausgetreten ist, tut es noch einmal; was die jetzigen Freigaben nicht decken, verschwindet', async (t) => {
  const { x, a, b, h } = await zwei(t), f = await freigabeSetzen(x.pool, a.id, 'blaetter', 'coach', 'selbst'); await x.q(`INSERT INTO ablage (benutzer_id, haushalt_id, wort) VALUES ($1, $3, 'von B'), ($2, $3, 'von A'), ($2, NULL, 'sichtbar')`, [b.id, a.id, h]); const datei = await sichern(x.e, 'hand')
  await transaktion(x.pool, (c) => mitgliedschaftBeenden(c, h, b.id, x.fach)); await x.q('UPDATE freigabe SET widerrufen_am = now() WHERE id = $1', [f]); await x.zurueck(datei); assert.deepEqual(await x.q('SELECT wort FROM ablage'), [{ wort: 'von A' }])
})

test('Haushalte: Ein zurückgegebener überlebt den Nachtlauf; Vorgabe ist nie ein ruhender, solange es einen anderen gibt', async (t) => {
  const { x, k, a, b, h } = await zwei(t), c = await k('carl'), eigener = await haushaltVon(x, c.id); await x.q('UPDATE haushalt_mitglied SET vorgabe = false WHERE benutzer_id = $1', [c.id]); await mitglied(x, h, c.id, 'mitglied', { vorgabe: true })
  const alt = neueId(); await x.q(`INSERT INTO haushalt (id, name, aufgeloest_am, aufgeloest_von) VALUES ($1, 'Alt', now() - interval '35 days', $2)`, [alt, a.id]); await x.q(`INSERT INTO zettel (id, haushalt_id, titel) VALUES ($1, $2, 'x')`, [neueId(), alt]); const datei = await sichern(x.e, 'hand')
  await transaktion(x.pool, (c) => zurueckgeben(c, alt)); await x.q('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, c.id]); const spaet = await k('spaet'), nurJetzt = await haushaltVon(x, spaet.id)
  await x.zurueck(datei, { rechteDerSicherung: true }); await aufraeumen(x.pool, x.fach); assert.equal((await x.q('SELECT 1 FROM zettel WHERE haushalt_id = $1', [alt])).length, 1); assert.equal((await x.q('SELECT 1 FROM haushalt WHERE id = $1 AND aufgeloest_am IS NOT NULL', [nurJetzt])).length, 1, 'ein Haushalt, den es nur jetzt gibt, ist leer')
  assert.deepEqual(await x.q('SELECT haushalt_id AS h, ruht, vorgabe FROM haushalt_mitglied WHERE benutzer_id = $1 ORDER BY ruht', [c.id]), [{ h: eigener, ruht: false, vorgabe: true }, { h, ruht: true, vorgabe: false }]); assert.ok(b.id)
  assert.deepEqual(await x.q(`SELECT von_name FROM kontoereignis WHERE benutzer_id = $1 AND art = 'konto.aus_sicherung'`, [a.id]), [{ von_name: 'Befehl im Container' }]); assert.deepEqual(await x.q(`SELECT 1 FROM kontoereignis WHERE benutzer_id = $1 AND art = 'konto.aus_sicherung'`, [spaet.id]), [])
  // Auf einem anderen Server ebenso
  const db = await frischeDb(), e = await einstellungen(db.name), p = neuerPool(e.db, 'app-befehl'); t.after(async () => { await p.end(); await db.loeschen() }); await wiederherstellen(e, p, x.fach, { datei: join(x.e.sicherung.ordner, datei) }); assert.deepEqual((await p.query('SELECT haushalt_id AS h FROM haushalt_mitglied WHERE benutzer_id = $1 AND vorgabe', [c.id])).rows, [{ h: eigener }])
})

test('Rechte der Sicherung, jede Bedingung einzeln: Freigaben, Verbindungen, zweiter Faktor, Sperren, Ruhen', async (t) => {
  const { x, k, a, b, h } = await zwei(t), q = x.q, vor = (tage) => new Date(Date.now() + tage * 864e5), leute = {}
  for (const n of ['damals_gesperrt', 'ruhte', 'ruht_jetzt', 'im_loeschen']) leute[n] = await k(n.replace('_', '-')); for (const p of Object.values(leute)) await mitglied(x, h, p.id)
  // Freigaben: [damals, jetzt, was danach gilt]
  const faelle = { ruhte: [{ ruht_wegen: 'bereich' }, { ruht_wegen: null }, null], ruht: [{}, { ruht_wegen: 'bereich' }, null], frist_damals: [{ bis: vor(-1) }, { bis: null }, null], frist_jetzt: [{}, { bis: vor(-1) }, null], widerrufen: [{ widerrufen_am: vor(-1) }, { widerrufen_am: null }, null], widerrufen_jetzt: [{}, { widerrufen_am: vor(-1) }, null], kuerzer: [{ bis: vor(5) }, { bis: vor(9) }, { tage: 5 }], kuerzer_jetzt: [{ bis: vor(9) }, { bis: vor(5) }, { tage: 5 }],
    notiz_damals: [{ mit_notizen: true }, { mit_notizen: false }, { mit_notizen: false }], notiz_jetzt: [{ mit_notizen: false }, { mit_notizen: true }, { mit_notizen: false }], felder_damals: [{ felder: ['a.b'] }, { felder: null }, { felder: ['a.b'] }], felder_jetzt: [{ felder: null }, { felder: ['a.b'] }, { felder: ['a.b'] }], felder_keins: [{ felder: ['a.b'] }, { felder: ['a.c'] }, null], hilfe: [{ hilfe: false }, { hilfe: true }, null] }
  const setze = (id, f) => { const n = Object.keys(f); return n.length ? q(`UPDATE freigabe SET ${n.map((s, i) => `${s} = $${i + 2}`)} WHERE id = $1`, [id, ...Object.values(f).map(w => (Array.isArray(w) ? JSON.stringify(w) : w))]) : null }, fid = {}
  for (const n in faelle) fid[n] = await freigabeSetzen(x.pool, a.id, n, 'coach', 'selbst', faelle[n][0])
  // Verbindungen: geändert werden je eine Angabe und eine Zuordnung
  const V = {}; for (const n of ['gleich', 'art', 'richtung', 'rechte', 'damals_aus']) { V[n] = (await q(`INSERT INTO verbindung (name, token_hash, token_anfang, aktiv) VALUES ($1, sha256($1::text::bytea), 'xxxx', $2) RETURNING id`, [n, n !== 'damals_aus']))[0].id; await q('INSERT INTO verbindung_benutzer VALUES ($1, $2)', [V[n], a.id]) } await q('INSERT INTO verbindung_haushalt VALUES ($1, $2)', [V.gleich, h])
  await q(`INSERT INTO totp_wiederherstellung VALUES ($1, 'damals')`, [a.id]); await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [leute.damals_gesperrt.id]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1 AND haushalt_id = $2', [leute.ruhte.id, h]); await q(`INSERT INTO bereich_geloescht VALUES ($1, 'geheim', now())`, [b.id]); await q('INSERT INTO haushalt_antrag (haushalt_id, benutzer_id) VALUES ($1, $2)', [h, b.id])
  const zweiter = await k('chefin'), hz = await haushaltVon(x, zweiter.id); await mitglied(x, hz, b.id); await mitglied(x, hz, a.id, 'verwalter'); await q('INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES (sha256($1), $2, $3, now() + interval \'1 day\')', ['e', h, a.id]); const datei = await sichern(x.e, 'hand')

  for (const n in faelle) await setze(fid[n], faelle[n][1]); await q(`UPDATE verbindung SET art = 'haus' WHERE id = $1`, [V.art]); await q(`UPDATE verbindung SET richtung = 'lesen' WHERE id = $1`, [V.richtung]); await q(`UPDATE verbindung SET rechte = '["x"]' WHERE id = $1`, [V.rechte]); await q('UPDATE verbindung SET aktiv = true WHERE id = $1', [V.damals_aus])
  await q('INSERT INTO verbindung_benutzer VALUES ($1, $2)', [V.gleich, b.id]); await q('DELETE FROM verbindung_benutzer WHERE verbindung_id = $1 AND benutzer_id = $2', [V.art, a.id]); await q('INSERT INTO verbindung_haushalt VALUES ($1, $2)', [V.richtung, h]); await q(`UPDATE totp_wiederherstellung SET hash = 'jetzt'`)
  await q('UPDATE benutzer SET aktiv = true WHERE id = $1', [leute.damals_gesperrt.id]); await q('UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1', [leute.ruhte.id]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1 AND haushalt_id = $2', [leute.ruht_jetzt.id, h]); await q('UPDATE benutzer SET aktiv = false, loeschen_seit = now() WHERE id = $1', [leute.im_loeschen.id])
  await q('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1', [hz]); await q(`INSERT INTO stempel VALUES ($1, 'jetzt')`, [a.id]); await q(`INSERT INTO zugriff VALUES ($1, $2, 'x', current_date, 'B')`, [a.id, b.id]); const neu = await k('neu'); await q(`INSERT INTO totp_wiederherstellung VALUES ($1, 'neu')`, [neu.id]); await q(`INSERT INTO oidc_identitaet VALUES ('i', 'neu', $1)`, [neu.id])

  for (const auch of [false, true]) {
    await x.zurueck(datei, { rechteDerSicherung: true, auchGeloeschte: auch }); const g = new Map((await q(`SELECT * FROM freigabe WHERE widerrufen_am IS NULL AND zweck = 'coach'`)).map(f => [f.bereich, f]))
    if (!auch) for (const [n, [, , soll]] of Object.entries(faelle)) { const f = g.get(n); assert.equal(!!f, !!soll, n); if (soll?.tage) assert.equal(Math.round((f.bis.getTime() - Date.now()) / 864e5), soll.tage, n); if (soll && 'felder' in soll) assert.deepEqual(f.felder, soll.felder, n); if (soll && 'mit_notizen' in soll) assert.equal(f.mit_notizen, soll.mit_notizen, n) }
    if (auch) break
    assert.deepEqual(Object.fromEntries((await q('SELECT name, aktiv FROM verbindung')).map(v => [v.name, v.aktiv])), { gleich: true, art: false, richtung: false, rechte: false, damals_aus: false })
    assert.deepEqual((await q('SELECT v.name, b.benutzer_id = $1 AS a FROM verbindung_benutzer b JOIN verbindung v ON v.id = verbindung_id ORDER BY 1', [a.id])), ['damals_aus', 'gleich', 'rechte', 'richtung'].map(name => ({ name, a: true }))); assert.deepEqual(await q('SELECT verbindung_id AS v FROM verbindung_haushalt'), [{ v: V.gleich }])
    assert.deepEqual((await q(`SELECT convert_from(hash, 'UTF8') AS h FROM totp_wiederherstellung ORDER BY 1`)).map(z => z.h), ['damals', 'neu']); assert.deepEqual(await q('SELECT benutzer_id AS b FROM oidc_identitaet'), [{ b: neu.id }])
    const konto = async (p) => (await q('SELECT aktiv, loeschen_seit IS NOT NULL AS loeschen FROM benutzer WHERE id = $1', [p.id]))[0], ruht = async (p) => (await q('SELECT ruht FROM haushalt_mitglied WHERE benutzer_id = $1 AND haushalt_id = $2', [p.id, h]))[0].ruht
    assert.deepEqual([await konto(leute.damals_gesperrt), await konto(leute.im_loeschen), await ruht(leute.ruhte), await ruht(leute.ruht_jetzt), await ruht(b)], [{ aktiv: false, loeschen: false }, { aktiv: false, loeschen: true }, true, true, false])
    // Der Haushalt, aus dem jetzt alle weg sind: Genau ein Verwalter ruht nicht mehr, das einfache Mitglied schon
    const hzNeu = await q('SELECT benutzer_id AS p, rolle, ruht FROM haushalt_mitglied WHERE haushalt_id = $1', [hz]); assert.equal(hzNeu.length, 3); assert.ok(hzNeu.filter(m => !m.ruht).length >= 1 && hzNeu.filter(m => !m.ruht).every(m => m.rolle === 'verwalter')); assert.equal(hzNeu.find(m => m.p === b.id).ruht, true)
    assert.deepEqual([(await q('SELECT 1 FROM stempel')).length, (await q('SELECT 1 FROM zugriff')).length, (await q('SELECT 1 FROM bereich_geloescht')).length, (await q('SELECT 1 FROM haushalt_antrag UNION ALL SELECT 1 FROM haushalt_einladung')).length], [1, 1, 1, 0])
  }
  assert.deepEqual(await q('SELECT aktiv, loeschen_seit FROM benutzer WHERE id = $1', [leute.im_loeschen.id]), [{ aktiv: false, loeschen_seit: null }], 'samt Gelöschten: kommt zurück, bleibt aber gesperrt')
})

test('Rechte der Sicherung: Eine Freigabe zwischen Personen, die in beiden Ständen gilt, bleibt dieselbe, samt ihrem Hinweis; wirken kann sie erst, wenn beide Mitgliedschaften es tun', async (t) => {
  const { x, k, a, b, h } = await zwei(t), c = await k('carl'), d = await k('dora'); for (const p of [c, d]) await mitglied(x, h, p.id); await bereichSetzen(x.pool, a.id, 'blaetter')
  const gib = async (p) => { const r = await anfrage(x.app, 'PUT', '/api/v1/freigaben', { cookie: a.cookie, kopf: { 'x-forwarded-for': '10.1.1.1' }, daten: { bereich: 'blaetter', zweck: 'sehen', empfaenger: p.id, textfassung: 2 } }); assert.equal(r.status, 200, r.body); return r.json.id }, zuB = await gib(b), zuC = await gib(c), zuD = await gib(d)
  // Damals ruhte Carl, jetzt nicht; Dora ist inzwischen gegangen
  await x.q('UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1 AND haushalt_id = $2', [c.id, h]); const datei = await sichern(x.e, 'hand'); await x.q('UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1 AND haushalt_id = $2', [c.id, h]); await transaktion(x.pool, (y) => mitgliedschaftBeenden(y, h, d.id, x.fach))
  await x.zurueck(datei, { rechteDerSicherung: true }); assert.deepEqual(await x.q('SELECT id, empfaenger FROM freigabe WHERE geber = $1 AND widerrufen_am IS NULL AND NOT ruht ORDER BY id', [a.id]), [{ id: zuB, empfaenger: b.id }, { id: zuC, empfaenger: c.id }]); assert.deepEqual([await sieht(x, b, a), await sieht(x, c, a), await sieht(x, d, a)], [200, 404, 404])
  await x.q('UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1 AND haushalt_id = $2', [c.id, h]); assert.equal(await sieht(x, c, a), 200, 'ein Verwalter hat ihn bestätigt')
  // Jede Sitzung ist jetzt jünger: Der Hinweis nennt die Freigabe, solange sie läuft, sofort und nach der Frist
  const { cookie } = await sitzungOeffnen({ pool: x.p }, a.id), nennt = async () => (await stroemeAbgleichen(x.app, cookie, [])).hinweise.filter(y => y.art === 'freigabe.neu').map(y => [y.angaben.empfaenger, y.darf, y.angaben.freigabe]).sort()
  const soll = (darf) => [[b.id, darf, zuB], [c.id, darf, zuC]].sort(); assert.deepEqual(await nennt(), soll(false)); await x.q(`UPDATE hinweis SET am = now() - interval '8 days'`); assert.deepEqual(await nennt(), [...soll(true), [d.id, true, null]].sort()); assert.ok(zuD)
})

test('Befehle rund um ein offenes Zurückspielen', async (t) => {
  const { x, a } = await zwei(t), datei = join(x.e.sicherung.ordner, await sichern(x.e, 'hand')); await x.zu(); const kaputt = fachLesen({ ...probe, beimZurueckspielen: async () => { throw new Error('mittendrin') } }); await assert.rejects(wiederherstellen(x.e, x.p, kaputt, { datei }), /mittendrin/)
  await assert.rejects(wiederherstellen(x.e, x.p, x.fach, { fortsetzen: true, rechteDerSicherung: true }), /behält die Schalter/)
  // Die Datei eines anderen Servers passt nicht zu den gemerkten Rechten
  const y = await mitBefehl(t), fremd = join(y.e.sicherung.ordner, await sichern(y.e, 'hand')); await assert.rejects(wiederherstellen(x.e, x.p, x.fach, { fortsetzen: true, datei: fremd }), /anderen Server/)
  const alt = { ...process.env }; Object.assign(process.env, { ...befehlsUmgebung(x.e) }); const err = t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {})
  try { for (const b of [['sichern'], ['admin-passwort', 'anna'], ['migrieren']]) await befehl(probe, b); assert.equal(err.mock.callCount(), 3); assert.match(err.mock.calls[0].arguments[0], /--fortsetzen/); await befehl(probe, ['wiederherstellen', '--fortsetzen']); assert.equal(err.mock.callCount(), 3) } finally { process.exitCode = 0; for (const n of Object.keys(process.env)) if (!(n in alt)) delete process.env[n]; Object.assign(process.env, alt) }
  assert.equal(await abgebrochen(x.p), false); await x.q(`CREATE SCHEMA ${SCHEMA}; CREATE TABLE ${SCHEMA}.lauf (ohne_stand boolean); INSERT INTO ${SCHEMA}.lauf VALUES (NULL)`); await assert.rejects(wiederherstellen(x.e, x.p, x.fach, { fortsetzen: true }), /unvollständig/); assert.ok(a.id)
})
