// Ein Konto löschen, in Schritten: Jeder läuft unter den Sperren der betroffenen Besitzer und lässt sich wiederholen. Bricht der Server mittendrin ab,
// setzt der Nachtlauf fort, was mit loeschen_seit begonnen hat. Von selbst löscht die Datenbank nichts, was an einem Konto hängt: Sie änderte sonst
// Zeilen, deren Besitzer nicht gesperrt sind.
import { stromVon } from './abgleich.js'
import { mitgliedschaftBeenden } from './haushalt.js'
import { haushalt, mitSperren, person as pBesitzer } from './sperren.js'

/** Spalten mit Personen je Tabelle: die der Beschreibung, beim Haushalt dazu, wer die Zeile anlegte und änderte. */
const spaltenVon = (d) => [...d.personen, ...(d.besitz === 'haushalt' ? ['erstellt_von', 'geaendert_von'] : [])]

/** Entfernt einen Haushalt mit allem darin. Der Aufrufer hält seine Sperre. */
export async function haushaltLoeschen(c, fach, id) {
  await fach.beimLoeschen(c, { haushalt: id })
  for (const d of [...fach.abgleich.tabellen.values()].toReversed()) if (d.besitz === 'haushalt') await c.query(`DELETE FROM ${d.name} WHERE haushalt_id = $1`, [id])
  for (const t of ['verlauf', 'haushalt_mitglied', 'haushalt_einladung', 'haushalt_antrag', 'verbindung_haushalt']) await c.query(`DELETE FROM ${t} WHERE haushalt_id = $1`, [id])
  for (const t of ['abgleich_konflikt', 'abgleich_bereinigt']) await c.query(`DELETE FROM ${t} WHERE strom = $1`, [stromVon('h', id)])
  await c.query('DELETE FROM haushalt WHERE id = $1', [id])
}

/** Verweise auf die Person bei einem Besitzer leeren, ohne neue Nummer und Version: Mit keiner Eingabe darf das zusammenstoßen. */
export async function verweiseLeeren(c, fach, besitzer, person) {
  await c.query(`SELECT set_config('abgleich.schreiben', 'still', true)`)
  for (const d of fach.abgleich.tabellen.values()) {
    if (besitzer.startsWith('h:') !== (d.besitz === 'haushalt')) continue
    const id = besitzer.slice(2)
    if (d.spiegelt) await c.query(`UPDATE ${d.name} SET ziel_id = NULL, ziel_version = NULL, stand = 'uebernommen' WHERE ${d.besitzer} = $1 AND ${d.spiegelt.person} = $2`, [id, person])
    for (const s of spaltenVon(d)) await c.query(`UPDATE ${d.name} SET ${s} = NULL WHERE ${d.besitzer} = $1 AND ${s} = $2`, [id, person])
    await c.query(`UPDATE ${d.name} SET herkunft = 'server' WHERE ${d.besitzer} = $1 AND herkunft = $2`, [id, 'person:' + person])
  }
  await c.query(`SELECT set_config('abgleich.schreiben', '', true)`)
  // Auch in unterlegenen und früheren Fassungen
  const [art, id] = besitzer.split(':')
  for (const d of fach.abgleich.tabellen.values()) for (const s of d.personen) {
    if ((art === 'h') !== (d.besitz === 'haushalt')) continue
    await c.query('UPDATE abgleich_konflikt SET unterlegen = unterlegen || $3::jsonb WHERE strom = $1 AND tabelle = $2 AND unterlegen ->> $4 = $5', [stromVon(d.strom, id), d.name, JSON.stringify({ [s]: null }), s, person])
    if (d.verlauf) await c.query('UPDATE verlauf SET daten = daten || $3::jsonb WHERE haushalt_id = $1 AND tabelle = $2 AND daten ->> $4 = $5', [id, d.name, JSON.stringify({ [s]: null }), s, person])
  }
  if (besitzer.startsWith('h:')) await c.query('UPDATE verlauf SET von = NULL WHERE haushalt_id = $1 AND von = $2', [besitzer.slice(2), person])
}

/** Alle Besitzer, bei denen ein Verweis auf die Person steht. */
export async function besitzerMitVerweis(db, fach, person) {
  const menge = new Set()
  for (const d of fach.abgleich.tabellen.values()) {
    const { rows } = await db.query(`SELECT DISTINCT ${d.besitzer} AS id FROM ${d.name} WHERE herkunft = $2 OR $1::uuid IN (${[...spaltenVon(d), 'NULL::uuid'].join(', ')})`, [person, 'person:' + person])
    for (const z of rows) menge.add(d.besitz === 'haushalt' ? haushalt(z.id) : pBesitzer(z.id))
  }
  for (const z of (await db.query('SELECT DISTINCT haushalt_id AS id FROM verlauf WHERE von = $1', [person])).rows) menge.add(haushalt(z.id))
  for (const d of fach.abgleich.tabellen.values()) for (const s of d.personen) {
    const { rows } = await db.query(`SELECT strom FROM abgleich_konflikt WHERE tabelle = $1 AND unterlegen ->> $2 = $3 UNION SELECT 'h:' || haushalt_id FROM verlauf WHERE tabelle = $1 AND daten ->> $2 = $3`, [d.name, s, person])
    for (const z of rows) { const [art, id] = z.strom.split(':'); menge.add(art === 'h' ? haushalt(id) : pBesitzer(id)) }
  }
  menge.delete(pBesitzer(person))
  return menge
}

/** Alles, was einer Person gehört, bis auf das Konto selbst. Der Aufrufer hält ihre Sperre. */
export async function zeilenDerPersonLoeschen(c, fach, person) {
  await fach.beimLoeschen(c, { person })
  for (const d of [...fach.abgleich.tabellen.values()].toReversed()) if (d.besitz === 'person') await c.query(`DELETE FROM ${d.name} WHERE benutzer_id = $1`, [person])
  for (const t of ['abgleich_konflikt', 'abgleich_anfrage', 'bereich_geloescht', 'kontoereignis', 'hinweis', 'haushalt_antrag']) await c.query(`DELETE FROM ${t} WHERE benutzer_id = $1`, [person])
  await c.query('DELETE FROM abgleich_bereinigt WHERE strom = ANY($1)', [['ich', 'empfindlich'].map(a => stromVon(a, person))])
  await c.query('DELETE FROM zugriff WHERE geber = $1', [person])
  await c.query('DELETE FROM freigabe WHERE geber = $1 OR empfaenger = $1::text', [person])
  await c.query('DELETE FROM haushalt_einladung WHERE erstellt_von = $1', [person])
}

/**
 * @param {import('pg').Pool} pool
 * @param {import('./fach.js').Fach} fach
 * @param {string} person
 */
export async function kontoLoeschen(pool, fach, person) {
  const ich = pBesitzer(person)
  // 1 Ab jetzt schreibt niemand mehr für dieses Konto, auch kein Abgleich, der gerade wartet
  await mitSperren(pool, { besitzer: () => [ich] }, async (c) => {
    await c.query('UPDATE benutzer SET loeschen_seit = coalesce(loeschen_seit, now()), aktiv = false WHERE id = $1', [person])
    for (const t of ['auftrag', 'push_abo', 'sitzung', 'anmeldeschritt', 'anmeldegeraet', 'verbindung_benutzer']) await c.query(`DELETE FROM ${t} WHERE benutzer_id = $1`, [person])
    await c.query('DELETE FROM verbindung WHERE besitzer_id = $1', [person])
  })
  // 2 Verweise bei anderen, je Besitzer einzeln
  for (const b of await besitzerMitVerweis(pool, fach, person)) await mitSperren(pool, { besitzer: () => [b] }, (c) => verweiseLeeren(c, fach, b, person))
  // 3 Haushalte verlassen. War sie das letzte Mitglied, verschwindet der Haushalt sofort, ebenso jeder, den sie früher als Letzte verlassen hat
  const { rows: haushalte } = await pool.query('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1 UNION SELECT id FROM haushalt WHERE aufgeloest_von = $1', [person])
  for (const { id } of haushalte) await mitSperren(pool, { besitzer: () => [ich, haushalt(id)] }, async (c) => {
    await mitgliedschaftBeenden(c, id, person, fach)
    if ((await c.query('SELECT 1 FROM haushalt h WHERE id = $1 AND aufgeloest_von = $2 AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = h.id)', [id, person])).rowCount) await haushaltLoeschen(c, fach, id)
    else await c.query('UPDATE haushalt SET aufgeloest_von = NULL WHERE id = $1 AND aufgeloest_von = $2', [id, person])
  })
  // 4 Zeilen der Person und das Konto
  await mitSperren(pool, { besitzer: () => [ich] }, async (c) => {
    await zeilenDerPersonLoeschen(c, fach, person)
    // Ihr Name steht sonst noch 30 Tage in Hinweisen anderer
    await c.query(`DELETE FROM hinweis WHERE angaben ->> 'person' = $1::text`, [person])
    // Der über eine Freigabe an sie bleibt, ohne Namen: Mit dem Konto verschwände sonst die Spur eines Eindringlings
    await c.query(`UPDATE hinweis SET angaben = angaben || '{"empfaenger": null, "empfaenger_name": null}' WHERE art = 'freigabe.neu' AND angaben ->> 'empfaenger' = $1::text`, [person])
    await c.query('DELETE FROM benutzer WHERE id = $1', [person])
  })
}
