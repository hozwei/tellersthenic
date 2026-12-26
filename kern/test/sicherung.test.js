import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { umgebung, anfrage, adminCookie, frischeDb, einstellungen } from './hilfe.js'
import * as sicherung from '../server/sicherung.js'
import { wiederherstellen } from '../server/zurueckspielen.js'
import { pool as neuerPool } from '../server/db.js'
import { KERN, dateien as migrationen, migrieren } from '../server/migration.js'

test('Sicherung, Aufbewahrung, kein Download, Wiederherstellen', async (t) => {
  const u = await umgebung({ APP_SICHERUNG_ANZAHL: '2' })
  const befehlPool = neuerPool(u.e.db, 'app-befehl')
  t.after(async () => { await befehlPool.end(); await u.ende() })
  const { app, pool, e } = u
  const admin = await adminCookie(app)

  const r = await anfrage(app, 'POST', '/api/v1/sicherungen', { cookie: admin })
  assert.equal(r.status, 201)
  assert.match(r.json.name, /^hand-\d{8}-\d{6}-\d{3}[0-9a-f]{4}\.dump$/, 'Handsicherung zählt nicht zu den nächtlichen')
  // Eine Sicherung enthält die Daten aller: Herunterladen gibt es nicht, auch nicht für Admins
  assert.equal((await anfrage(app, 'GET', '/api/v1/sicherungen/' + r.json.name, { cookie: admin })).status, 404)
  assert.deepEqual((await anfrage(app, 'GET', '/api/v1/sicherungen', { cookie: admin })).json.map(s => s.name), [r.json.name])

  // Aufbewahrung je Art: nächtliche 2 (Einstellung), Hand und vor-update je 3
  const alt = (n) => join(e.sicherung.ordner, n)
  const dateien = [['sicherung-20260101-000000.dump', 30], ['sicherung-20260102-000000.dump', 20], ['sicherung-20260103-000000.dump', 10],
    ['vor-update-K0001.0001-K0001.0002-20260101-000000.dump', 25], ['hand-20260101-000000.dump', 40], ['hand-20260102-000000.dump', 39], ['hand-20260103-000000.dump', 38]]
  for (const [n, tage] of dateien) { await writeFile(alt(n), 'x'); const d = new Date(Date.now() - tage * 864e5); await utimes(alt(n), d, d) }
  await sicherung.aufraeumen(e, 'hand-20260101-000000.dump')
  const da = (await readdir(e.sicherung.ordner)).sort()
  assert.deepEqual(da, [r.json.name, 'hand-20260101-000000.dump', 'hand-20260102-000000.dump', 'hand-20260103-000000.dump', 'sicherung-20260102-000000.dump', 'sicherung-20260103-000000.dump', 'vor-update-K0001.0001-K0001.0002-20260101-000000.dump'].sort(), 'geschützte Datei bleibt')
  await sicherung.aufraeumen(e)
  assert.ok(!(await readdir(e.sicherung.ordner)).includes('hand-20260101-000000.dump'))

  // Wiederherstellen: Änderungen und Tabellen einer späteren Migration verschwinden, vorher wird gesichert
  await pool.query(`INSERT INTO benutzer (name, anzeigename) VALUES ('spaeter', 'Später')`)
  await pool.query(`CREATE TABLE spaetere_migration (x int); INSERT INTO schema_migration (name, pruefsumme) VALUES ('0099_spaeter.sql', 'x')`)
  // läuft der Server noch (Verbindung mit dem Namen der App), wird abgebrochen
  await assert.rejects(wiederherstellen(e, befehlPool, u.fach, { datei: join(e.sicherung.ordner, r.json.name), warten: 300 }), /Server läuft noch/)
  // eine Verbindung, die erst während des Wartens endet, hält das Zurückspielen nicht auf (docker compose stop, dann sofort der Befehl)
  const nachzuegler = await pool.connect(), schliessen = pool.end.bind(pool)
  pool.end = async () => {}
  setTimeout(() => { nachzuegler.release(); schliessen() }, 400)
  const { vorher } = await wiederherstellen(e, befehlPool, u.fach, { datei: join(e.sicherung.ordner, r.json.name) })
  assert.match(vorher, /^vor-wiederherstellen-/)
  const { rows } = await befehlPool.query(`SELECT name FROM benutzer ORDER BY name`)
  assert.deepEqual(rows.map(x => x.name), ['chef', 'spaeter'], 'Konten gelten wie im jetzigen Stand')
  assert.equal((await befehlPool.query(`SELECT to_regclass('spaetere_migration') AS t`)).rows[0].t, null)
  const alleMigrationen = (await migrationen(u.fach.migrationen)).map(m => m.name).sort()
  assert.deepEqual((await befehlPool.query('SELECT name FROM schema_migration')).rows.map(x => x.name).sort(), alleMigrationen, 'spätere Migration ist weg, alle eigenen sind da')
  await assert.rejects(wiederherstellen(e, befehlPool, u.fach, { datei: join(e.sicherung.ordner, 'sicherung-20260102-000000.dump') }), /Keine gültige Sicherung/)
})

test('Nach 90 Tagen bleibt von Hand-, Update- und Wiederherstellungs-Sicherungen nur die jüngste je Art, nächtliche zählen nach Anzahl', async (t) => {
  const o = await mkdtemp(join(tmpdir(), 'app-alt-')), e = { sicherung: { ...(await einstellungen('x')).sicherung, ordner: o, anzahl: 3 } }, legen = async (n, tage) => { await writeFile(join(o, n), 'x'); const d = new Date(Date.now() - tage * 864e5); await utimes(join(o, n), d, d) }
  for (const [n, tage] of [['hand-1.dump', 200], ['hand-2.dump', 100], ['hand-3.dump', 89], ['vor-update-1.dump', 300], ['vor-update-2.dump', 200], ['vor-wiederherstellen-1.dump', 500], ['sicherung-1.dump', 400], ['sicherung-2.dump', 300], ['sicherung-3.dump', 1], ['fremd.dump', 999], ['hand-4.dump.teil', 2], ['sicherung-5.dump.teil', 0], ['fremd.dump.teil', 9]]) await legen(n, tage)
  // Ein Rest, der sich nicht löschen lässt (hier ein Ordner), hält nichts auf
  await mkdir(join(o, 'hand-9.dump.teil')); const d9 = new Date(Date.now() - 9 * 864e5); await utimes(join(o, 'hand-9.dump.teil'), d9, d9); const err = t.mock.method(console, 'error', () => {}); await assert.rejects(sicherung.sichern({ ...e, db: {}, sicherung: { ...e.sicherung, pgBin: '/gibt/es/nicht' } }), /Sicherung fehlgeschlagen/); assert.equal(err.mock.callCount(), 1); await rm(join(o, 'hand-9.dump.teil'), { recursive: true })
  // Reste gehen schon vor dem Schreiben, auch wenn es dann scheitert (Platte voll)
  await assert.rejects(sicherung.sichern({ ...e, db: {}, sicherung: { ...e.sicherung, pgBin: '/gibt/es/nicht' } }), /fehlgeschlagen/); await sicherung.aufraeumen(e); assert.deepEqual((await readdir(o)).sort(), ['fremd.dump', 'fremd.dump.teil', 'hand-3.dump', 'sicherung-1.dump', 'sicherung-2.dump', 'sicherung-3.dump', 'sicherung-5.dump.teil', 'vor-update-2.dump', 'vor-wiederherstellen-1.dump']); assert.ok(t)
})

test('Aufträge und Abos kommen in keine Sicherung', async (t) => {
  const u = await umgebung(); t.after(() => u.ende()); for (const tabelle of ['auftrag', 'auftrag_anhang', 'push_abo', 'anmeldeversuch', 'merker']) assert.ok(u.e.sicherung.ohne.includes(tabelle), tabelle)
  await u.app.auftraege.einreihen({ art: 'probe.ki', person: (await u.pool.query('SELECT id FROM benutzer')).rows[0].id, daten: { was: 'NUR-IM-AUFTRAG' }, eingang: { typ: 'image/jpeg', name: 'NUR-IM-ANHANG', daten: Buffer.from('x') } })
  const name = await sicherung.sichern(u.e, 'hand'), { stdout } = await promisify(execFile)(sicherung.werkzeug(u.e, 'pg_restore'), ['--data-only', '--file', '-', join(u.e.sicherung.ordner, name)], { env: sicherung.pgUmgebung(u.e.db), maxBuffer: 1 << 26 }); assert.ok(stdout.includes('chef') && !stdout.includes('NUR-IM'))
})

test('Zeitplan rechnet bis zur nächsten Uhrzeit', () => {
  const jetzt = new Date(2026, 11, 20, 3, 0, 0)
  assert.equal(sicherung.bisNaechste('03:15', jetzt), 15 * 60_000)
  assert.equal(sicherung.bisNaechste('02:00', jetzt), 23 * 3600_000)
  // Eine Uhrzeit, die es am Tag der Umstellung nicht gibt, steht am nächsten wieder richtig
  const alt = process.env.TZ; process.env.TZ = 'Europe/Berlin'
  try { const ab = new Date(2027, 2, 28, 4, 0), z = new Date(ab.getTime() + sicherung.bisNaechste('02:30', ab)); assert.deepEqual([z.getDate(), z.getHours(), z.getMinutes()], [29, 2, 30]); const l = sicherung.letzteFaellige('02:30', new Date(2027, 2, 29, 1, 0)); assert.equal(l.getDate(), 28); const g = sicherung.letzteFaellige('02:30', new Date(2027, 2, 28, 1, 0)); assert.deepEqual([g.getDate(), g.getHours()], [27, 2]) } finally { if (alt === undefined) delete process.env.TZ; else process.env.TZ = alt }
})

test('Abgebrochenes Update: die Sicherung vor dem ersten Versuch bleibt, Neustarts sichern nicht neu', async (t) => {
  const db = await frischeDb()
  const e = await einstellungen(db.name)
  const pool = neuerPool(e.db)
  t.after(async () => { await pool.end(); await db.loeschen() })
  const neu = await mkdtemp(join(tmpdir(), 'app-mig-')), ordner = [KERN, neu], k = (await migrationen()).at(-1).name.slice(0, 5)
  await migrieren(pool, { ordner })
  // Neues Image: 0001 gelingt, 0002 scheitert; der Container startet danach immer wieder (restart: unless-stopped).
  await writeFile(join(neu, '0001_dazu.sql'), 'CREATE TABLE dazu (x int);')
  await writeFile(join(neu, '0002_kaputt.sql'), 'SELECT gibtsnicht();')
  const start = () => migrieren(pool, { ordner, vorher: async (von, ziel) => { await sicherung.vorUpdateSichern(e, von, ziel) } })
  for (let i = 0; i < 5; i++) await assert.rejects(start(), /0002_kaputt.*fehlgeschlagen/)
  const vorUpdate = async () => (await readdir(e.sicherung.ordner)).filter(n => n.startsWith('vor-update-')).sort()
  const erste = await vorUpdate()
  assert.equal(erste.length, 1, 'eine Sicherung je Update, nicht je Neustart')
  assert.ok(erste[0].startsWith(`vor-update-${k}.0000-${k}.0002-`), 'Stand vor dem ersten Versuch (Rückweg zum alten Image)')
  assert.deepEqual(await sicherung.vorUpdateSichern(e, `${k}.0001`, `${k}.0002`), { name: erste[0], neu: false })
  // Nach dem Rückweg (Stand wieder ohne 0001) sichert ein neuer Versuch desselben Updates den jetzigen Stand
  await pool.query(`DROP TABLE dazu; DELETE FROM schema_migration WHERE name = '0001_dazu.sql'`)
  await assert.rejects(start(), /0002_kaputt/)
  assert.equal((await vorUpdate()).length, 2)
})
