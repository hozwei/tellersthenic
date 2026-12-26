import pg from 'pg'
import { MARKE } from '../../marke.js'

// Kalenderdaten (date) bleiben Text 'JJJJ-MM-TT': ein lokaler Tag hat keine Uhrzeit und keine Zeitzone.
pg.types.setTypeParser(1082, (v) => v)

/** Zeitzone, in der die App läuft (TZ). Ist die Angabe unbrauchbar, rechnet Node in UTC. */
const zone = () => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return z && z !== 'Etc/Unknown' ? z : 'UTC' }

/**
 * @param {import('./einstellungen.js').Einstellungen['db']} db
 * @param {string} name steht in pg_stat_activity; wiederherstellen erkennt daran den laufenden Server
 */
export function pool(db, name = MARKE.technisch) {
  // Tage (current_date, ::date) rechnet jede Verbindung in der Zeitzone der App. Sonst gälte die des Datenbankservers, im Container meist UTC, und was
  // kurz nach Mitternacht geschieht, zählte zum Vortag. Kennt die Datenbank den Namen nicht, bleibt es bei ihrer eigenen
  const onConnect = async (c) => { await c.query(`SELECT set_config('TimeZone', $1, false)`, [zone()]).catch(err => console.error(`[${MARKE.technisch}] Zeitzone der Datenbankverbindung: ${err.message}`)) }
  const p = new pg.Pool({ ...db, max: 10, idleTimeoutMillis: 30_000, application_name: name, onConnect })
  // Fehler einer ruhenden Verbindung (z. B. Neustart der Datenbank) nur melden; ohne Empfänger endete der Prozess
  p.on('error', (err) => console.error(`[${MARKE.technisch}] Datenbankverbindung: ${err.message}`))
  // Dasselbe für ausgeliehene Verbindungen (Transaktion, Sicherung): pg-pool nimmt seinen Empfänger beim Ausleihen weg. Die
  // laufende Abfrage scheitert ohnehin, und release() wirft eine kaputte Verbindung weg.
  p.on('connect', (c) => c.on('error', () => {}))
  return p
}

/** Führt fn in einer Transaktion aus. */
export async function transaktion(p, fn) {
  const c = await p.connect()
  try {
    await c.query('BEGIN')
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally { c.release() }
}
