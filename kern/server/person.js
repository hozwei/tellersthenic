// Ein Konto anlegen: an drei Stellen gleich (erster Start, Admin, erste Anmeldung über OIDC). Was jedes Konto von Anfang an hat, entsteht in
// derselben Transaktion: ein eigener Haushalt und die Zeilen des Fachs (beimAnlegen). Sonst gäbe es überall den Fall „noch ohne“.
import { haushaltAnlegen } from './haushalt.js'

const SPALTEN = ['name', 'anzeigename', 'email', 'rolle', 'erster_admin', 'passwort_hash', 'passwort_aendern']

/**
 * @param {import('pg').PoolClient} c Verbindung mit offener Transaktion
 * @param {{beimAnlegen?: Function}|null} fach
 * @param {Record<string, any>} felder Spalten von benutzer (SPALTEN)
 * @param {boolean} [einmal] Das Passwort ist ein Einmalpasswort und gilt 72 Stunden (ASVS 6.4.1)
 * @returns {Promise<string>} Kennung der Person
 */
export async function personAnlegen(c, fach, felder, einmal = false) {
  const namen = SPALTEN.filter(k => felder[k] !== undefined)
  const { rows: [b] } = await c.query(
    `INSERT INTO benutzer (${[...namen, 'einmal_bis'].join(', ')}) VALUES (${namen.map((_, i) => '$' + (i + 1)).join(', ')}, ${einmal ? `now() + interval '72 hours'` : 'NULL'}) RETURNING id`,
    namen.map(k => felder[k]))
  // Ohne Sperre: Das Konto ist noch für niemanden sichtbar
  await haushaltAnlegen(c, b.id)
  await fach?.beimAnlegen?.(c, b.id)
  return b.id
}
