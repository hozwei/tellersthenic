// Zurückspielen in eine leere Datenbank (neuer Rechner).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { umgebung, frischeDb, einstellungen } from './hilfe.js'
import { pool as neuerPool } from '../server/db.js'
import { migrieren } from '../server/migration.js'
import { wiederherstellen } from '../server/zurueckspielen.js'
import * as sicherung from '../server/sicherung.js'
test('Zurückspielen in eine leere Datenbank (neuer Rechner): Nummer springt, alle bekommen „voll“', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const datei = await sicherung.sichern(u.e, 'hand')
  const leer = await frischeDb(); t.after(() => leer.loeschen())
  const e = await einstellungen(leer.name)
  const p = neuerPool(e.db, 'app-befehl'); t.after(() => p.end())
  assert.equal((await wiederherstellen(e, p, u.fach, { datei: join(u.e.sicherung.ordner, datei) })).ohne_stand, true)
  const n = Number((await p.query('SELECT last_value FROM aenderung_nr_folge')).rows[0].last_value)
  assert.ok(n >= 1000000000); assert.equal((await p.query(`SELECT wert FROM einstellung WHERE schluessel = 'abgleich_neu_ab'`)).rows[0].wert, n)
  // Auch ein Strom, den es in der Sicherung noch nicht gab, lädt neu; das Neuladen selbst endet
  const person = (await p.query('SELECT id FROM benutzer')).rows[0].id, lesen = async (q) => (await u.fach.abgleich.stroemeLesen(p, person, [{ strom: 'empfindlich:' + person, ...q }]))[0]
  assert.deepEqual([(await lesen({ seit: 5 })).voll, (await lesen({ seit: 0, bereinigt: n })).stand, (await lesen({ seit: n, bereinigt: n })).voll], [true, n, false])
  assert.deepEqual(await migrieren(p, { ordner: u.fach.migrationen }), [], 'nichts offen')
})
