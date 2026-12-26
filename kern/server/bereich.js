// Daten eines Bereichs endgültig löschen. Anders als beim Löschen einer Zeile bleibt kein Grabstein: Jeder betroffene Strom bekommt eine neue Nummer
// in abgleich_bereinigt, und alle Geräte laden ihn neu. Der Aufrufer hält die Sperre der Person.
import { stromVon } from './abgleich.js'

/** SQL-Bedingungen für wo einer Bereichstabelle. */
export const passtZu = (wo, spalte = (s) => s) => Object.entries(wo).map(([s, werte]) => `(${[...(werte.some(w => w !== null) ? [`${spalte(s)}::text IN (${werte.filter(w => w !== null).map(w => `'${String(w).replaceAll("'", "''")}'`).join(', ')})`] : []), ...(werte.includes(null) ? [`${spalte(s)} IS NULL`] : [])].join(' OR ')})`)

const eigeneTabellen = (fach, b) => [...fach.abgleich.tabellen.values()].filter(d => Object.hasOwn(b.tabellen, d.name) && b.tabellen[d.name].loeschen)

/**
 * Was bereichLoeschen nähme, für die Frage davor: Einträge der Person und ihr frühester Tag. Gelöschtes und was der Server nur ausrechnet, zählt nicht.
 * @returns {Promise<{eintraege: number, seit: string|null}>}
 */
export async function bereichZaehlen(c, fach, person, bereich) {
  const b = fach.abgleich.bereiche[bereich]
  let eintraege = 0, seit = null
  for (const d of eigeneTabellen(fach, b).filter(d => !d.nurLesen)) {
    const { rows: [z] } = await c.query(`SELECT count(*)::int AS n, ${d.tag ? `min(${d.tag})::text` : 'NULL'} AS seit FROM ${d.name} WHERE benutzer_id = $1 AND geloescht_am IS NULL${passtZu(b.tabellen[d.name].wo).map(x => ' AND ' + x).join('')}`, [person])
    eintraege += z.n
    if (z.seit && (!seit || z.seit < seit)) seit = z.seit
  }
  return { eintraege, seit }
}

/**
 * @param {any} c
 * @param {import('./fach.js').Fach} fach
 * @param {string} person
 * @param {string} bereich
 * @param {{bis?: Date|null, stand?: string|null}} [angaben] bis: nur Zeilen, die bis dahin geändert wurden (Zurückspielen einer Sicherung); Vermerk und Nummern entfallen dann;
 *   stand: Tabelle (tabelle, id, geaendert_am) mit den Zeiten von vor den Migrationen
 * @returns {Promise<number>} gelöschte Zeilen
 */
export async function bereichLoeschen(c, fach, person, bereich, { bis = null, stand = null } = {}) {
  const b = fach.abgleich.bereiche[bereich], stroeme = new Set(), folgen = []
  let n = 0
  await fach.beimLoeschen(c, { person, bereich, bis })
  const tabellen = eigeneTabellen(fach, b)
  // Erst, was die Person schrieb, dann seine Folgen, zuletzt, was der Server daraus rechnete: Sonst entstünde es neu
  for (const gerechnet of [false, true]) {
    for (const d of tabellen.filter(d => d.nurLesen === gerechnet)) {
      const { wo } = b.tabellen[d.name], filter = passtZu(wo).map(x => ' AND ' + x).join('')
      const { rows } = await c.query(`DELETE FROM ${d.name} WHERE benutzer_id = $1 AND ($2::timestamptz IS NULL OR ${stand ? `coalesce((SELECT s.geaendert_am FROM ${stand} s WHERE s.tabelle = '${d.name}' AND s.id = ${d.name}.id), geaendert_am)` : 'geaendert_am'} <= $2)${filter} RETURNING *`, [person, bis])
      await c.query(`DELETE FROM abgleich_konflikt WHERE benutzer_id = $1 AND tabelle = $2 AND ($3::timestamptz IS NULL OR erstellt_am <= $3)${passtZu(wo, s => `(unterlegen ->> '${s}')`).map(x => ' AND ' + x).join('')}`, [person, d.name, bis])
      if (!rows.length) continue
      n += rows.length
      stroeme.add(d.strom)
      if (!gerechnet) folgen.push(...rows.map(z => ({ d, besitzer: person, alt: z, neu: { ...z, geloescht_am: new Date() } })))
    }
    if (!gerechnet && folgen.length) await fach.abgleich.folgen(c, folgen, { herkunft: 'server', jetzt: new Date() })
  }
  if (bis) return n
  // Eine neue Nummer, nicht die höchste gelöschte: Hier verschwinden lebende Zeilen, und ein Gerät mit aktuellem Stand erführe sonst nichts
  for (const s of stroeme) await c.query(`INSERT INTO abgleich_bereinigt (strom, bis_nr) VALUES ($1, nextval('aenderung_nr_folge')) ON CONFLICT (strom) DO UPDATE SET bis_nr = EXCLUDED.bis_nr`, [stromVon(s, person)])
  await c.query('INSERT INTO bereich_geloescht (benutzer_id, bereich) VALUES ($1, $2) ON CONFLICT (benutzer_id, bereich) DO UPDATE SET am = now()', [person, bereich])
  return n
}
