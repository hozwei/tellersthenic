// Legt beim ersten Start den ersten Admin an (APP_ADMIN_NAME). Ohne Passwort wird eines erzeugt und einmal ausgegeben.
import { hashen, regelVerletzt, zufallsPasswort } from './passwort.js'
import { EinstellungsFehler } from './einstellungen.js'
import { personAnlegen } from './person.js'
import { transaktion } from './db.js'
import { MARKE } from '../../marke.js'

export const STANDARDNAMEN = ['admin', 'administrator', 'root', 'sa', 'postgres', 'superuser', 'test', 'user', 'benutzer']

export async function sicherstellen(pool, e, log, fach = null) {
  const { rows } = await pool.query('SELECT name FROM benutzer WHERE erster_admin')
  if (rows[0]) return null
  const name = (e.admin.name || '').trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9._-]{1,39}$/.test(name)) throw new EinstellungsFehler('APP_ADMIN_NAME fehlt oder ist ungültig (2–40 Zeichen: a–z, 0–9, . _ -). Er wird beim ersten Start gebraucht.')
  // keine erratbaren Standardnamen (ASVS 6.3.2)
  if (STANDARDNAMEN.includes(name)) throw new EinstellungsFehler(`APP_ADMIN_NAME „${name}“ ist ein üblicher Standardname und leicht zu erraten; bitte einen eigenen Namen wählen`)
  let passwort = e.admin.passwort
  const erzeugt = !passwort
  if (erzeugt) passwort = zufallsPasswort()
  const regel = regelVerletzt(passwort, [name])
  if (regel) throw new EinstellungsFehler(`APP_ADMIN_PASSWORT: ${regel === 'passwort.zu_kurz' ? 'mindestens 10 Zeichen' : regel === 'passwort.kontext' ? 'enthält den Namen oder „' + MARKE.technisch + '“' : 'zu häufig oder zu lang'}`)
  // Ein erzeugtes Passwort gilt 72 Stunden (ASVS 6.4.1; danach neues mit dem Befehl admin-passwort)
  const hash = await hashen(passwort)
  await transaktion(pool, async (c) => {
    await personAnlegen(c, fach, { name, anzeigename: name, rolle: 'admin', erster_admin: true, passwort_hash: hash, passwort_aendern: true }, erzeugt)
    await c.query(`INSERT INTO protokoll (aktion, angaben) VALUES ('benutzer.erster_admin', $1)`, [{ name }])
  })
  if (erzeugt) log(`Erster Admin „${name}“ angelegt. Einmaliges Passwort: ${passwort}  (gilt 72 Stunden, beim ersten Anmelden ändern)`)
  else log(`Erster Admin „${name}“ angelegt.`)
  return name
}
