// Befehle im Container (der Einstieg der App ruft befehl(fach) auf):
//   migrieren                   Datenbank anpassen (macht auch der Start)
//   sichern                     Handsicherung jetzt schreiben (Art hand, wie „Jetzt sichern“ in der App)
//   sicherungen                 vorhandene Sicherungen auflisten
//   wiederherstellen <datei>    Sicherung zurückspielen (Dienst vorher stoppen): Inhalte aus der Sicherung, Rechte aus dem jetzigen Stand
//     --rechte-der-sicherung    auch Konten, Passwörter und Mitgliedschaften aus der Sicherung; --auch-geloeschte: samt seither gelöschten
//     --fortsetzen [<datei>]    nach einem Abbruch weitermachen, auf Wunsch mit einer anderen Sicherung
//   haushalt-zurueckgeben [<haushalt>]        aufgelösten Haushalt zurückgeben; ohne Angabe: Liste
//   haushalt-verwalter <haushalt> <name>      ein Mitglied zum Verwalter machen, beendet auch sein Ruhen
//   admin-passwort <name>       neues Einmalpasswort (72 Stunden) für ein lokales Konto
//   totp-zuruecksetzen <name>   zweiten Faktor zurücksetzen (Handy verloren); bei der nächsten Anmeldung neu einrichten
import { basename, join } from 'node:path'
import { lesen } from './einstellungen.js'
import { pool as neuerPool } from './db.js'
import { migrieren } from './migration.js'
import * as sicherung from './sicherung.js'
import { hashen, zufallsPasswort } from './passwort.js'
import { totpZuruecksetzen } from './module/benutzer.js'
import { alleBeenden, zurueckgesetzt } from './module/sitzung.js'
import { ereignis } from './ereignis.js'
import { verwalterMachen, zurueckgeben } from './haushalt.js'
import { haushalt, mitSperren, person } from './sperren.js'
import { abgebrochen, wiederherstellen } from './zurueckspielen.js'
import { fachLesen } from './fach.js'
import { MARKE } from '../../marke.js'

const log = (s) => console.log(s)

/** Steht in den Kontoereignissen der Person. */
const BEFEHL = 'Befehl im Container'
const SCHALTER = ['--fortsetzen', '--rechte-der-sicherung', '--auch-geloeschte']

async function ausfuehren(befehl, /** @type {string[]} */ [arg, zweites], schalter, fach) {
  for (const x of schalter) if (befehl !== 'wiederherstellen' || !SCHALTER.includes(x)) throw new Error(`Unbekannter Schalter ${x}`)
  const e = lesen({ APP_URL: 'http://localhost', ...process.env }, fach)
  const pool = neuerPool(e.db, MARKE.technisch + '-befehl')
  try {
    // Dazwischen gälte alles nur bis zum Ende des Zurückspielens, und eine Sicherung enthielte einen halben Stand
    if (befehl && !['wiederherstellen', 'sicherungen'].includes(befehl) && await abgebrochen(pool)) throw new Error('Ein Zurückspielen ist abgebrochen. Zuerst beenden: wiederherstellen --fortsetzen')
    switch (befehl) {
      case 'migrieren':
        log((await migrieren(pool, { log, ordner: fach.migrationen, vorher: async (von, ziel) => { const v = await sicherung.vorUpdateSichern(e, von, ziel); log(`${v.neu ? 'gesichert' : 'Sicherung besteht schon'}: ${v.name}`) } })).length ? 'fertig' : 'nichts zu tun'); break
      // Handsicherung wie „Jetzt sichern“ in der App: zählt nicht zu den nächtlichen (eigene Aufbewahrung)
      case 'sichern': log(await sicherung.sichern(e, 'hand')); break
      case 'sicherungen': for (const s of await sicherung.liste(e)) log(`${s.zeit}  ${(s.groesse / 1024).toFixed(0).padStart(8)} KB  ${s.name}`); break
      case 'wiederherstellen': {
        const p = arg && (arg.includes('/') ? arg : join(e.sicherung.ordner, basename(arg)))
        await wiederherstellen(e, pool, fach, { datei: p, fortsetzen: schalter.has('--fortsetzen'), rechteDerSicherung: schalter.has('--rechte-der-sicherung'), auchGeloeschte: schalter.has('--auch-geloeschte'), log })
        log(`Zurückgespielt${p ? ': ' + p : ''}. Jetzt den Dienst wieder starten. Danach melden sich alle neu an.`)
        break
      }
      case 'haushalt-zurueckgeben': {
        if (!arg) {
          const { rows } = await pool.query('SELECT id, name, aufgeloest_am FROM haushalt WHERE aufgeloest_am IS NOT NULL AND aufgeloest_von IS NOT NULL ORDER BY aufgeloest_am')
          for (const h of rows) log(`${h.id}  aufgelöst ${h.aufgeloest_am.toISOString().slice(0, 10)}  ${h.name}`)
          if (!rows.length) log('Kein aufgelöster Haushalt')
          break
        }
        const besitzer = async (db) => { const { rows: [h] } = await db.query('SELECT aufgeloest_von AS p FROM haushalt WHERE id::text = $1', [arg]); return h ? [haushalt(arg), ...(h.p ? [person(h.p)] : [])] : [] }
        log(`Zurückgegeben: ${await mitSperren(pool, { besitzer }, async (c) => { if (!(await besitzer(c)).length) throw new Error('Diesen aufgelösten Haushalt gibt es nicht'); return zurueckgeben(c, arg) })}`)
        break
      }
      case 'haushalt-verwalter': {
        const { rows: [m] } = await pool.query('SELECT m.benutzer_id AS id FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id::text = $1 AND b.name = $2', [arg ?? '', (zweites ?? '').toLowerCase()])
        if (!m) throw new Error('Haushalt und Benutzernamen eines Mitglieds angeben: haushalt-verwalter <haushalt> <name>')
        await mitSperren(pool, { besitzer: () => [haushalt(arg), person(m.id)] }, async (c) => {
          await c.query('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1 AND benutzer_id = $2', [arg, m.id])
          await verwalterMachen(c, arg, m.id)
          await ereignis(c, m.id, 'haushalt.verwalter', BEFEHL)
        })
        log(`${zweites} ist jetzt Verwalter`)
        break
      }
      case 'admin-passwort': {
        if (!arg) throw new Error('Benutzernamen angeben')
        const pw = zufallsPasswort()
        // nur lokale Konten (nicht Konten, die sich nur über OIDC anmelden); ein deaktiviertes Konto bleibt deaktiviert
        const { rows: k } = await pool.query(`SELECT id, aktiv, passwort_hash IS NOT NULL AS lokal, EXISTS (SELECT 1 FROM oidc_identitaet o WHERE o.benutzer_id = b.id) AS oidc FROM benutzer b WHERE name = $1`, [arg.toLowerCase()])
        if (!k[0]) throw new Error(`Kein Konto „${arg}“`)
        if (k[0].oidc && !k[0].lokal) throw new Error(`„${arg}“ meldet sich nur über OIDC an und bekommt kein Passwort`)
        const r = await pool.query(`UPDATE benutzer SET passwort_hash = $2, passwort_aendern = true, einmal_bis = now() + interval '72 hours' WHERE id = $1 RETURNING id`, [k[0].id, await hashen(pw)])
        if (!k[0].aktiv) log(`Hinweis: „${arg}“ ist deaktiviert; ein Admin kann es in der Benutzerverwaltung wieder aktivieren.`)
        await pool.query('DELETE FROM anmeldeschritt WHERE benutzer_id = $1', [r.rows[0].id])
        await pool.query('DELETE FROM anmeldeversuch WHERE name = $1', [arg.toLowerCase()])
        await alleBeenden(pool, r.rows[0].id)
        await zurueckgesetzt(pool, r.rows[0].id, 'passwort.zurueckgesetzt', BEFEHL)
        await pool.query(`INSERT INTO protokoll (aktion, ziel) VALUES ('benutzer.passwort_befehl', $1)`, [r.rows[0].id])
        log(`Einmalpasswort für ${arg} (gilt 72 Stunden): ${pw}`)
        break
      }
      case 'totp-zuruecksetzen': {
        if (!arg) throw new Error('Benutzernamen angeben')
        const { rows: k } = await pool.query('SELECT id, totp_seit IS NOT NULL AS totp FROM benutzer WHERE name = $1', [arg.toLowerCase()])
        if (!k[0]) throw new Error(`Kein Konto „${arg}“`)
        await totpZuruecksetzen(pool, k[0].id)
        await zurueckgesetzt(pool, k[0].id, 'totp.zurueckgesetzt', BEFEHL)
        await pool.query(`INSERT INTO protokoll (aktion, ziel) VALUES ('benutzer.totp_befehl', $1)`, [k[0].id])
        log(k[0].totp ? `Zweiter Faktor für ${arg} zurückgesetzt; alle Sitzungen beendet. Bei der nächsten Anmeldung neu einrichten.` : `${arg} hatte keinen zweiten Faktor; alle Sitzungen beendet.`)
        break
      }
      default:
        log('Befehle: migrieren | sichern | sicherungen | wiederherstellen <datei> | admin-passwort <name> | totp-zuruecksetzen <name> | haushalt-zurueckgeben [<haushalt>] | haushalt-verwalter <haushalt> <name>')
        process.exitCode = befehl ? 2 : 0
    }
  } finally { await pool.end() }
}

/** @param {any} fachRoh Übergabe des Fachs */
export async function befehl(fachRoh, argumente = process.argv.slice(2)) {
  const [name, ...rest] = argumente
  try { await ausfuehren(name, rest.filter(x => !x.startsWith('--')), new Set(rest.filter(x => x.startsWith('--'))), fachLesen(fachRoh)) } catch (err) { console.error(`Fehler: ${err.message}`); process.exitCode = 1 }
}
