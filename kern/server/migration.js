// Nummerierte SQL-Migrationen in zwei Reihen: der Kern K0001, K0002 … und das Fach 0001, 0002 … Erst laufen alle offenen des Kerns, dann
// die des Fachs. Eine Migration des Kerns nimmt deshalb nie etwas weg, das eine des Fachs braucht. Jede Datei läuft in einer eigenen Transaktion.
// Eine Sperre verhindert parallele Läufe; vor der ersten offenen Migration wird gesichert.
import { readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

/** Ordner der Kern-Migrationen. */
export const KERN = fileURLToPath(new URL('./migrationen/', import.meta.url))
const MUSTER = /^K?\d{4}_[a-z0-9_]+\.sql$/
/** Nummer mit Reihe aus dem Dateinamen: „K0001“ oder „0001“. */
export const nummer = (name) => name.slice(0, name.indexOf('_'))
const istKern = (name) => name.startsWith('K')
/** Erst der Kern, dann das Fach, je nach Nummer. */
const reihenfolge = (a, b) => Number(istKern(b)) - Number(istKern(a)) || (a < b ? -1 : a > b ? 1 : 0)

const SPERRE = 7461_2026 // feste Kennung der Advisory-Sperre

export class MigrationsFehler extends Error {}

/**
 * Migrationen aus allen Ordnern in der Reihenfolge, in der sie laufen. Eine SQL-Datei mit anderem Namen oder eine doppelte Nummer bricht ab:
 * Still übergangen fehlte sie erst im Betrieb.
 */
export async function dateien(ordner = [KERN]) {
  const liste = []
  for (const o of ordner) {
    for (const name of (await readdir(o)).filter(n => n.endsWith('.sql'))) {
      if (!MUSTER.test(name)) throw new MigrationsFehler(`Migration mit ungültigem Namen: ${name}`)
      if (istKern(name) !== (o === KERN)) throw new MigrationsFehler(`Migration in der falschen Reihe: ${name}`)
      const sql = await readFile(join(o, name), 'utf8')
      liste.push({ name, sql, pruefsumme: createHash('sha256').update(sql).digest('hex') })
    }
  }
  liste.sort((a, b) => reihenfolge(a.name, b.name))
  const doppelt = liste.find((m, i) => i && nummer(m.name) === nummer(liste[i - 1].name))
  if (doppelt) throw new MigrationsFehler(`Nummer der Migration doppelt: ${doppelt.name}`)
  return liste
}

/** Stand beider Reihen als Text: „K0002.0013“ (0000: noch keine). Steht im Namen der Sicherung vor einem Update. */
export function standText(namen) {
  const letzte = (kern) => namen.filter(n => istKern(n) === kern).map(nummer).sort().at(-1)
  return `${letzte(true) ?? 'K0000'}.${letzte(false) ?? '0000'}`
}

/**
 * @param {import('pg').Pool} pool
 * @param {{vorher?: (stand: string, ziel: string) => Promise<void>, ordner?: string[], log?: (s:string)=>void}} [opt]
 *   vorher: vor der ersten offenen Migration, wenn schon welche angewendet sind; Stand davor und danach (standText)
 * @returns {Promise<string[]>} angewendete Migrationen
 */
export async function migrieren(pool, opt = {}) {
  const log = opt.log || (() => {})
  const liste = await dateien(opt.ordner)
  const c = await pool.connect()
  try {
    await c.query('SELECT pg_advisory_lock($1)', [SPERRE])
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      name text PRIMARY KEY, pruefsumme text NOT NULL, angewendet_am timestamptz NOT NULL DEFAULT now())`)
    const { rows } = await c.query('SELECT name, pruefsumme FROM schema_migration ORDER BY name')
    const bekannt = new Map(rows.map(r => [r.name, r.pruefsumme]))
    const imImage = new Set(liste.map(m => m.name))
    const neuer = rows.filter(r => !imImage.has(r.name)).map(r => r.name)
    if (neuer.length) throw new MigrationsFehler(`Die Datenbank ist neuer als dieses Image (unbekannt: ${neuer.join(', ')}). Neueres Image verwenden oder Sicherung zurückspielen.`)
    for (const m of liste) {
      const s = bekannt.get(m.name)
      if (s && s !== m.pruefsumme) throw new MigrationsFehler(`Migration ${m.name} wurde nach dem Anwenden geändert (Prüfsumme weicht ab).`)
    }
    const offen = liste.filter(m => !bekannt.has(m.name))
    if (!offen.length) return []
    if (rows.length && opt.vorher) await opt.vorher(standText(rows.map(r => r.name)), standText([...rows, ...offen].map(m => m.name)))
    for (const m of offen) {
      log(`Migration ${m.name}`)
      await c.query('BEGIN')
      try {
        await c.query(m.sql)
        await c.query('INSERT INTO schema_migration (name, pruefsumme) VALUES ($1, $2)', [m.name, m.pruefsumme])
        await c.query('COMMIT')
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {})
        throw new MigrationsFehler(`Migration ${m.name} fehlgeschlagen: ${e.message}`)
      }
    }
    return offen.map(m => m.name)
  } finally {
    await c.query('SELECT pg_advisory_unlock($1)', [SPERRE]).catch(() => {})
    c.release()
  }
}
