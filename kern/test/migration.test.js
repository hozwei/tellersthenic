import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { frischeDb, einstellungen } from './hilfe.js'
import { pool as neuerPool } from '../server/db.js'
import { KERN, dateien, migrieren, MigrationsFehler } from '../server/migration.js'

test('Migrationen: einmal anwenden, Sicherung nur mit Vorstand, Prüfsumme und Rückschritt', async (t) => {
  const db = await frischeDb()
  const e = await einstellungen(db.name)
  const pool = neuerPool(e.db)
  t.after(async () => { await pool.end(); await db.loeschen() })

  const fach = await mkdtemp(join(tmpdir(), 'app-mig-')), ordner = [KERN, fach], kern = (await dateien()).map(m => m.name)
  const vorher = []
  assert.deepEqual(await migrieren(pool, { ordner, vorher: async (...x) => vorher.push(x) }), kern)
  assert.equal(vorher.length, 0, 'leere Datenbank wird nicht gesichert')
  assert.deepEqual(await migrieren(pool, { ordner }), [])

  await writeFile(join(fach, '0001_test.sql'), 'CREATE TABLE probe (x int);')
  assert.deepEqual(await migrieren(pool, { ordner, vorher: async (...x) => vorher.push(x) }), ['0001_test.sql'])
  const k = kern.at(-1).slice(0, 5)
  assert.deepEqual(vorher, [[k + '.0000', k + '.0001']], 'beide Stände, vorher und danach')

  await writeFile(join(fach, '0001_test.sql'), 'CREATE TABLE probe (y int);')
  await assert.rejects(migrieren(pool, { ordner }), /geändert/)
  await assert.rejects(migrieren(pool), (err) => err instanceof MigrationsFehler && /neuer als dieses Image/.test(err.message))

  await writeFile(join(fach, '0001_test.sql'), 'CREATE TABLE probe (x int);')
  await writeFile(join(fach, '0002_kaputt.sql'), 'CREATE TABLE probe2 (x int); SELECT gibtsnicht();')
  await assert.rejects(migrieren(pool, { ordner }), /0002_kaputt.*fehlgeschlagen/)
  const { rows } = await pool.query(`SELECT to_regclass('probe2') AS t`)
  assert.equal(rows[0].t, null, 'fehlgeschlagene Migration hinterlässt nichts')
})

test('Zwei Reihen: erst alle des Kerns, dann die des Fachs; falsche und doppelte Namen brechen ab', async () => {
  const fach = async (...namen) => { const o = await mkdtemp(join(tmpdir(), 'app-mig-')); for (const n of namen) await writeFile(join(o, n), 'SELECT 1;'); return [KERN, o] }
  const namen = (await dateien(await fach('0002_b.sql', '0001_a.sql', '0010_c.sql', 'LIESMICH.txt'))).map(m => m.name)
  assert.deepEqual(namen.slice(-3), ['0001_a.sql', '0002_b.sql', '0010_c.sql']); assert.ok(namen.slice(0, -3).length >= 1 && namen.slice(0, -3).every(n => n.startsWith('K')))
  await assert.rejects(dateien(await fach('1_kurz.sql')), /ungültigem Namen/)
  await assert.rejects(dateien(await fach('0001_Gross.sql')), /ungültigem Namen/)
  await assert.rejects(dateien(await fach('K0099_fremd.sql')), /falschen Reihe/)
  await assert.rejects(dateien(await fach('0001_a.sql', '0001_b.sql')), /doppelt/)
})

test('Datenbank schützt den ersten Admin', async (t) => {
  const db = await frischeDb()
  const e = await einstellungen(db.name)
  const pool = neuerPool(e.db)
  t.after(async () => { await pool.end(); await db.loeschen() })
  await migrieren(pool)
  await pool.query(`INSERT INTO benutzer (name, anzeigename, rolle, erster_admin) VALUES ('erster', 'E', 'admin', true)`)
  await assert.rejects(pool.query(`UPDATE benutzer SET rolle = 'benutzer' WHERE name = 'erster'`), /erster_admin_bleibt_admin/)
  await assert.rejects(pool.query(`UPDATE benutzer SET aktiv = false WHERE name = 'erster'`), /erster_admin_bleibt_admin/)
  await assert.rejects(pool.query(`UPDATE benutzer SET erster_admin = false WHERE name = 'erster'`), /bleibt der erste Admin/)
  await assert.rejects(pool.query(`DELETE FROM benutzer WHERE name = 'erster'`), /nicht gelöscht/)
  await assert.rejects(pool.query(`INSERT INTO benutzer (name, anzeigename, rolle, erster_admin) VALUES ('zweiter', 'Z', 'admin', true)`), /benutzer_nur_ein_erster/)
})
