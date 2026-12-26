// Zurückspielen einer Sicherung: Inhalte aus der Sicherung, Rechte aus dem jetzigen Stand; Abbruch an jeder Stelle; anderer Server; Rechte der Sicherung.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { befehlsUmgebung, umgebung, frischeDb, einstellungen, anfrage, anmelden, adminCookie, schnellesKonto, sitzungOeffnen, bereichSetzen, freigabeSetzen, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { bauen } from '../server/app.js'
import { bereichLoeschen } from '../server/bereich.js'
import { pool as neuerPool, transaktion } from '../server/db.js'
import { fachLesen } from '../server/fach.js'
import { kontoLoeschen } from '../server/konto.js'
import { migrieren } from '../server/migration.js'
import { sichern } from '../server/sicherung.js'
import { SCHEMA, abgebrochen, gruppen, wiederherstellen } from '../server/zurueckspielen.js'
import { abbild, haushaltVon, mitBefehl, mitglied, schreibe, sieht } from './modell/zurueck.js'
import { fach as probe } from './probe/server/fach.js'

test('Jede Tabelle von Kern und Fach gehört zu genau einer Gruppe', async (t) => {
  const x = await mitBefehl(t), g = gruppen(x.fach), alle = Object.values(g).flat()
  assert.deepEqual([...alle].sort(), (await x.q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`)).map(z => z.t).sort())
})

test('Rechte aus dem jetzigen Stand: Nichts Widerrufenes, Gelöschtes oder Ausgeschaltetes lebt wieder auf', async (t) => {
  const x = await mitBefehl(t), k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), [a, b, weg, name1, name2] = [await k('anna'), await k('bert'), await k('weg'), await k('eins'), await k('zwei')]
  const h = await haushaltVon(x, a.id), hWeg = await haushaltVon(x, weg.id); await mitglied(x, h, b.id); await mitglied(x, h, weg.id); await mitglied(x, hWeg, a.id)
  for (const p of [a, b]) for (const s of ['blaetter', 'geheim']) await bereichSetzen(x.pool, p.id, s)
  const [z1] = await schreibe(x, a, ['notizbuch', INHALT.notizbuch({ titel: 'aus der Sicherung' })], ['tagebuch', INHALT.tagebuch()], ['geheimnis', INHALT.geheimnis()]), [zw] = await schreibe(x, weg, ['zettel', INHALT.zettel({ titel: 'von Weg' }), { haushalt_id: h }], ['zettel', INHALT.zettel(), { haushalt_id: hWeg }], ['kasten', INHALT.kasten()])
  await freigabeSetzen(x.pool, b.id, 'tagebuch', 'eintragen', weg.id); await schreibe(x, weg, ['gabe', INHALT.gabe(b.id)]); await freigabeSetzen(x.pool, weg.id, 'tagebuch', 'eintragen', a.id); await schreibe(x, a, ['gabe', INHALT.gabe(weg.id)])
  const f1 = await freigabeSetzen(x.pool, a.id, 'blaetter', 'sehen', b.id), f2 = await freigabeSetzen(x.pool, a.id, 'geheim', 'sehen', b.id); await x.q(`INSERT INTO verbindung (name, token_hash, token_anfang, aktiv) VALUES ('V', sha256('v'), 'xxxx', true)`)
  await x.q(`INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES (sha256('c'), $1, $2, now() + interval '7 days')`, [h, a.id]); await x.q(`INSERT INTO stempel VALUES ($1, 'alt')`, [a.id]); await x.q(`INSERT INTO ablage (benutzer_id, wort) VALUES ($1, 'Inhalt'), ($2, 'von Weg')`, [a.id, weg.id])
  await x.q(`INSERT INTO abgleich_konflikt (benutzer_id, strom, tabelle, zeile_id, gewinner, unterlegen) VALUES ($1, $2, 'zettel', $3, 'server', '{}'), ($1, $4, 'zettel', $3, 'server', '{}')`, [a.id, 'h:' + hWeg, zw.id, 'h:' + h])
  const datei = await sichern(x.e, 'hand')

  // Danach ändert sich vieles
  await x.q(`UPDATE freigabe SET widerrufen_am = now(), ruht_wegen = 'sicherung' WHERE id = $1`, [f2]); await x.q(`INSERT INTO hinweis (benutzer_id, art, sitzung_beginn, kennung) VALUES ($1, 'anmeldung.neu', now(), sha256('g'))`, [a.id]); await x.q('UPDATE verbindung SET aktiv = false'); await x.q('DELETE FROM haushalt_einladung'); await x.q('DELETE FROM stempel'); await x.q(`INSERT INTO stempel VALUES ($1, 'neu')`, [a.id])
  await x.q(`UPDATE benutzer SET name = CASE name WHEN 'eins' THEN 'tausch' ELSE 'eins' END WHERE id = ANY($1)`, [[name1.id, name2.id]]).catch(async () => { await x.q(`UPDATE benutzer SET name = 'tausch' WHERE id = $1`, [name1.id]); await x.q(`UPDATE benutzer SET name = 'eins' WHERE id = $1`, [name2.id]); await x.q(`UPDATE benutzer SET name = 'zwei' WHERE id = $1`, [name1.id]) })
  await x.q(`UPDATE benutzer SET passwort_hash = 'neu', aktiv = false WHERE id = $1`, [name1.id]); await bereichSetzen(x.pool, b.id, 'geheim', false); await x.q('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [hWeg, a.id]); await kontoLoeschen(x.pool, x.fach, weg.id); await x.q(`UPDATE haushalt SET name = 'Umbenannt' WHERE id = $1`, [h])
  await transaktion(x.pool, (c) => bereichLoeschen(c, x.fach, a.id, 'geheim')); const spaet = await k('spaet'); await x.q(`INSERT INTO protokoll (aktion) VALUES ('erste'), ('zweite')`); await schreibe(x, a, ['notizbuch', INHALT.notizbuch({ titel: 'nach der Sicherung' })])
  const [{ last_value: alt }] = await x.q('SELECT last_value FROM aenderung_nr_folge'), rechte = async () => { const s = await abbild(x); return Object.fromEntries(gruppen(x.fach).rechte.filter(r => r !== 'protokoll').map(r => [r, s[r]])) }, vorher = await rechte()

  const r = await x.zurueck(datei); assert.equal(r.ohne_stand, false); assert.match(r.vorher, /^vor-wiederherstellen-/); assert.deepEqual(await rechte(), vorher); assert.equal(await abgebrochen(x.p), false)
  assert.deepEqual(await x.q('SELECT titel FROM notizbuch'), [{ titel: 'aus der Sicherung' }]); assert.deepEqual(await x.q('SELECT 1 FROM geheimnis'), [], 'der Bereich bleibt gelöscht'); assert.deepEqual((await x.q('SELECT wort FROM ablage')), [{ wort: 'Inhalt' }])
  assert.deepEqual(await x.q('SELECT erstellt_von, geaendert_von FROM zettel'), [{ erstellt_von: null, geaendert_von: null }], 'Verweise auf das gelöschte Konto sind leer, sein Haushalt ist weg'); assert.deepEqual(await x.q('SELECT an_benutzer_id, stand FROM gabe'), [{ an_benutzer_id: null, stand: 'uebernommen' }])
  assert.deepEqual((await x.q('SELECT angelegt_von, herkunft FROM tagebuch WHERE benutzer_id = $1', [b.id])), [{ angelegt_von: null, herkunft: 'server' }]); assert.equal((await x.q('SELECT 1 FROM vorliebe WHERE benutzer_id = $1', [spaet.id])).length, 1, 'beimAnlegen für ein Konto, das in der Sicherung fehlt'); assert.deepEqual((await x.q('SELECT strom FROM abgleich_konflikt')), [{ strom: 'h:' + h }])
  assert.deepEqual((await x.q(`SELECT aktion FROM protokoll WHERE aktion IN ('erste', 'zweite', 'sicherung.zurueckgespielt') ORDER BY id`)).map(z => z.aktion), ['erste', 'zweite', 'sicherung.zurueckgespielt']); assert.equal((await x.q('SELECT 1 FROM sitzung')).length, 0)
  assert.deepEqual([await sieht(x, b, a), await sieht(x, b, a, 'geheim')], [200, 404])
  // Alle laden neu, das Laden endet, und Neues bekommt höhere Nummern
  const [{ wert: neuAb }] = await x.q(`SELECT wert FROM einstellung WHERE schluessel = 'abgleich_neu_ab'`); assert.ok(neuAb > Number(alt)); const s = { ...a, ...await sitzungOeffnen({ pool: x.p }, a.id) }, strom = 'ich:' + a.id
  assert.equal((await stroemeAbgleichen(x.app, s.cookie, [{ strom, seit: Number(alt) }])).von(strom).voll, true); const voll = (await stroemeAbgleichen(x.app, s.cookie, [{ strom, seit: 0, bereinigt: neuAb }])).von(strom); assert.ok(!voll.voll && voll.stand >= neuAb && voll.aenderungen.some(z => z.id === z1.id))
  const [n] = await schreibe(x, s, ['kasten', INHALT.kasten()]); assert.ok(n.aenderung_nr > neuAb); assert.ok(f1)
  // Ein zweites Mal dieselbe Sicherung: derselbe Stand
  await x.zurueck(datei); assert.deepEqual(await x.q('SELECT titel FROM notizbuch'), [{ titel: 'aus der Sicherung' }])
})

test('Bereich ausgeschaltet und ältere Sicherung zurückgespielt: Die andere Person bekommt nichts', async (t) => {
  const x = await mitBefehl(t), k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), [a, b] = [await k('anna'), await k('bert')]; await mitglied(x, await haushaltVon(x, a.id), b.id); await bereichSetzen(x.pool, a.id, 'blaetter'); await freigabeSetzen(x.pool, a.id, 'blaetter', 'sehen', b.id); await schreibe(x, a, ['notizbuch', INHALT.notizbuch()])
  assert.equal(await sieht(x, b, a), 200); const datei = await sichern(x.e, 'hand'), [z] = await x.q('SELECT id, version FROM bereich_einstellung WHERE benutzer_id = $1', [a.id])
  const r = await stroemeAbgleichen(x.app, a.cookie, [], [{ tabelle: 'bereich_einstellung', id: z.id, version_basis: Number(z.version), daten: { bereich: 'blaetter', an: false, seit: null } }]); assert.equal(r.ergebnisse[0].status, 'ok')
  for (const mehr of [{}, { rechteDerSicherung: true }]) { await x.zurueck(datei, mehr); assert.equal(await sieht(x, b, a), 404); assert.deepEqual(await x.q('SELECT an FROM bereich_einstellung WHERE benutzer_id = $1', [a.id]), [{ an: false }]) }
})

test('Abbruch nach dem Einspielen und nach jeder Migration, mit und ohne Schalter: fortsetzen führt zum selben Ergebnis', async (t) => {
  // Ein neueres Image mit zwei weiteren Migrationen, die erste rechnet an Rechten und Inhalten
  const ordner = async (kaputt) => { const o = await mkdtemp(join(tmpdir(), 'app-mig-')); await cp(probe.migrationen, o, { recursive: true }); await writeFile(join(o, '0002_dazu.sql'), kaputt === 2 ? 'SELECT gibtsnicht();' : `ALTER TABLE notizbuch ADD COLUMN spaeter int; UPDATE kasten SET name = name || '!'; ALTER TABLE stempel ADD COLUMN spaeter text;`); await writeFile(join(o, '0003_mehr.sql'), kaputt === 3 ? 'SELECT gibtsnicht();' : 'CREATE INDEX spaeter ON notizbuch (spaeter);'); return fachLesen({ ...probe, migrationen: o }) }
  const gut = await ordner(0)
  for (const schalter of [{}, { rechteDerSicherung: true }]) {
    const x = await mitBefehl(t), k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), [a, b] = [await k('anna'), await k('bert')]; await mitglied(x, await haushaltVon(x, a.id), b.id); await schreibe(x, a, ['kasten', INHALT.kasten()], ['notizbuch', INHALT.notizbuch()]); await x.q(`UPDATE benutzer SET passwort_hash = 'damals' WHERE id = $1`, [a.id])
    const datei = await sichern(x.e, 'hand'); await x.q(`UPDATE benutzer SET passwort_hash = 'jetzt' WHERE id = $1`, [a.id]); await k('spaet'); await x.zu(); const pfad = join(x.e.sicherung.ordner, datei)
    // Auf dem Stand des neuen Images, wie nach einem Update
    await migrieren(x.p, { ordner: gut.migrationen }); await wiederherstellen(x.e, x.p, gut, { datei: pfad, ...schalter }); const soll = await abbild(x); assert.deepEqual(await x.q('SELECT name FROM kasten'), [{ name: 'Kasten!' }]); assert.deepEqual(await x.q('SELECT passwort_hash AS p FROM benutzer WHERE id = $1', [a.id]), [{ p: schalter.rechteDerSicherung ? 'damals' : 'jetzt' }])
    const spaet = (await x.q(`SELECT aktiv FROM benutzer WHERE name = 'spaet'`))[0].aktiv; assert.equal(spaet, !schalter.rechteDerSicherung)
    for (const wo of ['einspielen', 2, 3, 'rechte']) {
      const kaputt = wo === 'rechte' ? fachLesen({ ...probe, migrationen: gut.migrationen.at(-1), beimAnlegen: async () => { throw new Error('mittendrin') } }) : wo === 'einspielen' ? { ...gut, migrationen: ['/gibt/es/nicht'] } : await ordner(wo)
      await x.q('UPDATE benutzer SET passwort_hash = $2 WHERE id = $1', [a.id, 'jetzt']); await x.q(`UPDATE benutzer SET aktiv = true WHERE name = 'spaet'`)
      // Der Befehl prüft das Image vorab; deshalb scheitert der Lauf erst danach
      if (wo === 'einspielen') { let n = 0; const erst = { ...gut, get migrationen() { return n++ ? ['/gibt/es/nicht'] : gut.migrationen } }; await assert.rejects(wiederherstellen(x.e, x.p, /** @type {any} */ (erst), { datei: pfad, ...schalter })) } else if (wo === 'rechte') { await x.q(`DELETE FROM vorliebe WHERE benutzer_id = (SELECT id FROM benutzer WHERE name = 'spaet')`); await assert.rejects(wiederherstellen(x.e, x.p, kaputt, { datei: pfad, ...schalter }), /mittendrin/) } else await assert.rejects(wiederherstellen(x.e, x.p, kaputt, { datei: pfad, ...schalter }), /fehlgeschlagen/)
      assert.equal(await abgebrochen(x.p), true, String(wo)); await assert.rejects(wiederherstellen(x.e, x.p, gut, { datei: pfad }), /--fortsetzen/)
      await wiederherstellen(x.e, x.p, gut, { fortsetzen: true, ...(wo === 3 ? { datei: pfad } : {}) }); const ist = await abbild(x); for (const tabelle of ['protokoll', 'kontoereignis', 'hinweis']) { delete ist[tabelle]; delete soll[tabelle] } assert.deepEqual(ist, soll, 'nach Abbruch bei ' + wo); assert.equal(await abgebrochen(x.p), false)
    }
    await assert.rejects(wiederherstellen(x.e, x.p, gut, { fortsetzen: true }), /kein abgebrochenes/)
    // Ein älteres Image kennt die Migrationen einer neueren Sicherung nicht: nichts passiert
    const neuere = join(x.e.sicherung.ordner, await sichern(x.e, 'hand')); await assert.rejects(wiederherstellen(x.e, x.p, x.fach, { datei: neuere }), /unbekannt: 0002_dazu/); assert.equal(await abgebrochen(x.p), false)
  }
})

test('Solange ein Zurückspielen offen ist, startet der Server nicht und nennt den Befehl', async (t) => {
  const x = await mitBefehl(t); await x.zu(); await x.q(`CREATE SCHEMA ${SCHEMA}`)
  const env = { ...process.env, APP_URL: 'http://localhost:18719', APP_PORT: '18719', ...befehlsUmgebung(x.e) }
  const r = await new Promise(ok => execFile(process.execPath, [fileURLToPath(new URL('./probe/server/start.js', import.meta.url))], { env, timeout: 20_000 }, (err, out, fehler) => ok({ code: err?.code, fehler }))); assert.equal(r.code, 1); assert.match(r.fehler, /wiederherstellen --fortsetzen/)
})

test('Anderer Server: Konten inaktiv bis auf den ersten Admin, Mitglieder und Freigaben ruhen, Verbindungen aus; mit Schalter gelten Konten und Mitgliedschaften', async (t) => {
  const x = await mitBefehl(t); await adminCookie(x.app); const k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), [a, b] = [await k('anna'), await k('bert')], h = await haushaltVon(x, a.id); await mitglied(x, h, b.id); await bereichSetzen(x.pool, a.id, 'blaetter'); await freigabeSetzen(x.pool, a.id, 'blaetter', 'sehen', b.id); await schreibe(x, a, ['notizbuch', INHALT.notizbuch()])
  // Eine ruhte schon wegen ihres Bereichs, eine war widerrufen
  await freigabeSetzen(x.pool, a.id, 'geheim', 'sehen', b.id, { ruht_wegen: 'bereich' }); await freigabeSetzen(x.pool, a.id, 'spitzen', 'sehen', b.id, { widerrufen_am: new Date() })
  await x.q(`INSERT INTO verbindung (name, token_hash, token_anfang, aktiv) VALUES ('V', sha256('v'), 'xxxx', true)`); await x.q(`INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES (sha256('c'), $1, $2, now() + interval '7 days')`, [h, a.id]); await x.q('INSERT INTO haushalt_antrag (haushalt_id, benutzer_id) VALUES ($1, $2)', [h, b.id]); const datei = join(x.e.sicherung.ordner, await sichern(x.e, 'hand'))
  for (const [schalter, neu] of [[false, true], [true, true], [false, false]]) {
    // Ein schon gestarteter neuer Server mit eigenem Admin, oder eine ganz leere Datenbank
    const db = await frischeDb(), e = await einstellungen(db.name), p = neuerPool(e.db, 'app-befehl'), q = async (s, w = []) => (await p.query(s, w)).rows; t.after(async () => { await p.end(); await db.loeschen() }); if (neu) await migrieren(p, { ordner: x.fach.migrationen })
    assert.equal((await wiederherstellen(e, p, x.fach, { datei, rechteDerSicherung: schalter })).ohne_stand, true)
    assert.deepEqual((await q('SELECT name, aktiv FROM benutzer ORDER BY name')), [{ name: 'anna', aktiv: schalter }, { name: 'bert', aktiv: schalter }, { name: 'chef', aktiv: true }]); assert.deepEqual((await q('SELECT rolle, ruht FROM haushalt_mitglied WHERE haushalt_id = $1 ORDER BY rolle', [h])), [{ rolle: 'mitglied', ruht: !schalter }, { rolle: 'verwalter', ruht: false }])
    assert.deepEqual(await q('SELECT bereich, ruht, ruht_wegen FROM freigabe ORDER BY bereich'), [{ bereich: 'blaetter', ruht: true, ruht_wegen: 'sicherung' }, { bereich: 'geheim', ruht: true, ruht_wegen: 'sicherung' }, { bereich: 'spitzen', ruht: false, ruht_wegen: null }]); assert.deepEqual(await q('SELECT aktiv FROM verbindung'), [{ aktiv: false }]); assert.deepEqual(await q('SELECT 1 FROM haushalt_einladung UNION ALL SELECT 1 FROM haushalt_antrag UNION ALL SELECT 1 FROM anmeldegeraet UNION ALL SELECT 1 FROM sitzung'), [])
    // Danach eine Anmeldung, freigeben, bestätigen
    if (schalter) continue
    const pool = neuerPool(e.db), app = await bauen(e, pool, x.fach, { logger: false }); try {
      await q('UPDATE benutzer SET totp_schluessel = NULL, totp_seit = NULL WHERE erster_admin'); const c = await anmelden(app, 'chef', 'Eigenes-Passwort-2'); assert.deepEqual((await anfrage(app, 'GET', '/api/v1/benutzer', { cookie: c })).json.map(z => z.verwalter_in.length), [1, 1, 0]); for (const z of [a, b]) assert.equal((await anfrage(app, 'PATCH', '/api/v1/benutzer/' + z.id, { cookie: c, daten: { aktiv: true } })).status, 200)
      const y = { app, p }, sa = await sitzungOeffnen({ pool: p }, a.id), ruf = (m, url, daten) => anfrage(app, m, '/api/v1' + url, { cookie: sa.cookie, daten }); assert.equal(await sieht(y, b, a), 404); await ruf('POST', `/haushalte/${h}/bestaetigen`, { personen: [b.id] }); assert.equal(await sieht(y, b, a), 404, 'die Freigabe ruht noch'); assert.deepEqual((await ruf('GET', '/freigaben')).json.freigaben.map(z => z.ruht_wegen), ['sicherung', 'sicherung'])
      await ruf('POST', '/freigaben/bestaetigen', { ids: (await q('SELECT id FROM freigabe')).map(z => z.id) }); assert.equal(await sieht(y, b, a), 200)
    } finally { await app.close(); await pool.end() }
  }
})

test('Rechte der Sicherung: Konten und Mitgliedschaften von damals, Freigaben und Verbindungen nur, wenn sie in beiden Ständen gelten', async (t) => {
  const x = await mitBefehl(t), k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), [a, b, c, weg, zu] = [await k('anna'), await k('bert'), await k('carl'), await k('weg'), await k('gesperrt')], h = await haushaltVon(x, a.id), hWeg = await haushaltVon(x, weg.id)
  for (const p of [b, c, weg]) await mitglied(x, h, p.id); await x.q(`UPDATE benutzer SET passwort_hash = 'damals' WHERE id = $1`, [a.id]); await x.q(`INSERT INTO oidc_identitaet VALUES ('i', 's', $1)`, [a.id]); for (const s of ['blaetter', 'geheim', 'spitzen']) await bereichSetzen(x.pool, a.id, s); await bereichSetzen(x.pool, b.id, 'blaetter'); await bereichSetzen(x.pool, b.id, 'tagebuch', false)
  const V = async (name, aktiv, token = name) => (await x.q(`INSERT INTO verbindung (name, token_hash, token_anfang, aktiv) VALUES ($1, sha256($2::bytea), 'xxxx', $3) RETURNING id`, [name, token, aktiv]))[0].id, [v1, v2, v3, v4] = [await V('beide an', true), await V('jetzt aus', true), await V('erneuert', true), await V('seither gelöscht', true)]
  for (const v of [v1, v2]) await x.q('INSERT INTO verbindung_benutzer VALUES ($1, $2)', [v, a.id]); const f = (g, s, e, m) => freigabeSetzen(x.pool, g.id, s, 'sehen', e.id, m); await f(a, 'blaetter', b, { felder: ['notizbuch.titel', 'notizbuch.zahl'], mit_notizen: true, textfassung: 1 }); const widerrufen = await f(a, 'geheim', b); await f(a, 'spitzen', c); await f(b, 'blaetter', a)
  await schreibe(x, a, ['notizbuch', INHALT.notizbuch()]); await schreibe(x, weg, ['zettel', INHALT.zettel({ titel: 'von Weg' }), { haushalt_id: h }], ['kasten', INHALT.kasten({ name: 'von Weg' })]); const datei = await sichern(x.e, 'hand')

  // Seitdem: Annas Konto ist übernommen. Der Eindringling erweitert, legt an, wirft hinaus
  await x.q(`UPDATE benutzer SET passwort_hash = 'eindringling' WHERE id = $1`, [a.id]); await x.q(`UPDATE freigabe SET felder = '["notizbuch.zahl", "notizbuch.text"]', textfassung = 2 WHERE geber = $1 AND bereich = 'blaetter'`, [a.id]); await x.q('UPDATE freigabe SET widerrufen_am = now() WHERE id = $1', [widerrufen]); await x.q(`UPDATE verbindung SET aktiv = false WHERE id = $1`, [v2]); await x.q(`UPDATE verbindung SET token_hash = sha256('neu') WHERE id = $1`, [v3]); await x.q('DELETE FROM verbindung WHERE id = $1', [v4]); await V('neu', true, 'anderes')
  await x.q('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, c.id]); await x.q('UPDATE benutzer SET aktiv = false WHERE id = $1', [zu.id]); await kontoLoeschen(x.pool, x.fach, weg.id); await bereichSetzen(x.pool, b.id, 'tagebuch', true); await bereichSetzen(x.pool, a.id, 'spitzen', false)
  const fremd = await k('fremd'); await mitglied(x, h, fremd.id, 'verwalter'); await x.q(`UPDATE benutzer SET name = 'umbenannt' WHERE id = $1`, [zu.id]); await x.q(`UPDATE benutzer SET name = 'gesperrt' WHERE id = $1`, [fremd.id]); await x.q(`UPDATE oidc_identitaet SET benutzer_id = $1`, [fremd.id]); await x.q(`INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES (sha256('c'), $1, $2, now() + interval '7 days')`, [h, fremd.id])
  await f(fremd, 'tagebuch', a); const jetzt = await sichern(x.e, 'hand', 'jetzt')

  await assert.rejects(x.zurueck(datei, { auchGeloeschte: true }), /nur zusammen/); const zeilen = []; await x.zurueck(datei, { rechteDerSicherung: true, log: (s) => zeilen.push(s) }); assert.deepEqual(await x.q('SELECT bereich FROM freigabe WHERE ruht_wegen = $1', ['bereich']), [{ bereich: 'spitzen' }])
  const text = zeilen.join('\n'); for (const m of [/Sicherung vom .*20\d\d/, /gelöscht bleiben: weg/, /inaktiv werden .*: gesperrt/, /inaktiv sind: umbenannt/, /warten: carl in „Haushalt von anna“/]) assert.match(text, m)
  assert.deepEqual(await x.q(`SELECT name, aktiv, passwort_hash AS p FROM benutzer WHERE name <> 'chef' ORDER BY name`), [{ name: 'anna', aktiv: true, p: 'damals' }, { name: 'bert', aktiv: true, p: null }, { name: 'carl', aktiv: true, p: null }, { name: 'gesperrt', aktiv: false, p: null }, { name: 'gesperrt-2', aktiv: false, p: null }]); assert.deepEqual(await x.q('SELECT benutzer_id AS b FROM oidc_identitaet'), [{ b: a.id }])
  assert.deepEqual(await x.q('SELECT b.name, m.rolle, m.ruht FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE haushalt_id = $1 ORDER BY 1', [h]), [{ name: 'anna', rolle: 'verwalter', ruht: false }, { name: 'bert', rolle: 'mitglied', ruht: false }, { name: 'carl', rolle: 'mitglied', ruht: true }])
  assert.deepEqual(await x.q('SELECT name, aktiv FROM verbindung ORDER BY name'), [{ name: 'beide an', aktiv: true }, { name: 'erneuert', aktiv: false }, { name: 'jetzt aus', aktiv: false }, { name: 'neu', aktiv: false }]); assert.deepEqual(await x.q(`SELECT token_hash = sha256('neu') AS neu FROM verbindung WHERE id = $1`, [v3]), [{ neu: true }])
  assert.deepEqual(await x.q('SELECT geber, bereich, felder, mit_notizen, textfassung, ruht FROM freigabe WHERE widerrufen_am IS NULL ORDER BY geber, bereich'), [{ geber: a.id, bereich: 'blaetter', felder: ['notizbuch.zahl'], mit_notizen: true, textfassung: 1, ruht: false }, { geber: a.id, bereich: 'spitzen', felder: null, mit_notizen: false, textfassung: 1, ruht: true }, { geber: b.id, bereich: 'blaetter', felder: null, mit_notizen: false, textfassung: 1, ruht: false }])
  assert.deepEqual(await x.q('SELECT an FROM bereich_einstellung WHERE (benutzer_id, bereich) IN (($1, $3), ($2, $4))', [a.id, b.id, 'spitzen', 'tagebuch']), [{ an: false }, { an: false }]); assert.deepEqual(await x.q('SELECT 1 FROM haushalt_einladung'), [])
  assert.deepEqual(await x.q('SELECT titel, erstellt_von FROM zettel'), [{ titel: 'von Weg', erstellt_von: null }]); assert.deepEqual(await x.q('SELECT 1 FROM kasten'), []); const regeln = async () => assert.deepEqual(await x.q(`SELECT b.name FROM benutzer b WHERE (SELECT count(*) FROM haushalt_mitglied WHERE benutzer_id = b.id AND vorgabe) <> 1 UNION ALL SELECT h.name FROM haushalt h WHERE (aufgeloest_am IS NULL) <> EXISTS (SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = h.id)`), []); await regeln()

  // Von dort aus noch einmal, samt Gelöschten: Das Konto kommt mit seinen Zeilen zurück, seine Mitgliedschaft ruht
  await x.zurueck(jetzt); await x.zurueck(datei, { rechteDerSicherung: true, auchGeloeschte: true }); assert.deepEqual(await x.q('SELECT aktiv, loeschen_seit FROM benutzer WHERE id = $1', [weg.id]), [{ aktiv: true, loeschen_seit: null }]); assert.deepEqual(await x.q('SELECT haushalt_id AS h, ruht FROM haushalt_mitglied WHERE benutzer_id = $1 ORDER BY ruht', [weg.id]), [{ h: hWeg, ruht: false }, { h, ruht: true }], 'im eigenen Haushalt ist sonst niemand')
  assert.deepEqual(await x.q('SELECT name FROM kasten'), [{ name: 'von Weg' }]); await regeln()
})
