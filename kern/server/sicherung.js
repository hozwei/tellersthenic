// Sicherung mit pg_dump (Format custom), Aufbewahrung, Zeitplan. Zurückspielen: zurueckspielen.js.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { MARKE } from '../../marke.js'

const ausfuehren = promisify(execFile)
const SPERRE = 7461_2027
export const ARTEN = ['sicherung', 'hand', 'vor-update', 'vor-wiederherstellen']
export const MUSTER = /^(sicherung|hand|vor-update|vor-wiederherstellen)-[0-9A-Za-z._-]{1,80}\.dump$/

function zeitstempel(d = new Date()) {
  const z = (n, l = 2) => String(n).padStart(l, '0')
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}-${z(d.getMilliseconds(), 3)}${randomBytes(2).toString('hex')}`
}

export function werkzeug(e, name) { return e.sicherung.pgBin ? join(e.sicherung.pgBin, name) : name }

export function pgUmgebung(db) {
  const env = { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH || '', PGHOST: db.host, PGPORT: String(db.port), PGDATABASE: db.database, PGUSER: db.user, PGCONNECT_TIMEOUT: '10', PGAPPNAME: MARKE.technisch + '-sicherung' }
  if (db.password) env.PGPASSWORD = db.password
  return env
}

export const meldung = (err) => (String(err.stderr ?? '').trim() || err.message).trim().split('\n').slice(-3).join(' ')

/** Schreibt eine Sicherung und gibt den Dateinamen zurück. `behalte` nimmt eine Datei vom Aufräumen aus. */
export async function sichern(e, art = 'sicherung', zusatz = '', behalte = null) {
  if (!ARTEN.includes(art)) throw new Error('unbekannte Art')
  await mkdir(e.sicherung.ordner, { recursive: true, mode: 0o700 })
  // Vor dem Schreiben: Ist die Platte voll, schaffen sie gerade den fehlenden Platz
  await resteEntfernen(e)
  const name = `${art}-${zusatz ? zusatz.replace(/[^0-9A-Za-z._-]/g, '_') + '-' : ''}${zeitstempel()}.dump`
  const ziel = join(e.sicherung.ordner, name)
  const teil = ziel + '.teil'
  try {
    await ausfuehren(werkzeug(e, 'pg_dump'), ['--format=custom', '--exclude-schema=zurueckspielen', '--no-owner', '--no-privileges', ...e.sicherung.ohne.map(t => `--exclude-table-data=public.${t}`), '--file', teil], { env: pgUmgebung(e.db), maxBuffer: 1 << 20 })
    await rename(teil, ziel)
  } catch (err) {
    await rm(teil, { force: true })
    throw new Error(`Sicherung fehlgeschlagen: ${meldung(err)}`)
  }
  await aufraeumen(e, behalte)
  return name
}

/**
 * Sicherung vor einer Anpassung der Datenbank (Art vor-update, im Namen Stand vorher und Ziel beider Reihen: vor-update-K0002.0009-K0002.0011-…).
 * Scheitert eine Anpassung mittendrin, startet der Container neu und versucht es wieder, dann mit einem halb angepassten
 * Stand. Gibt es für dasselbe Ziel schon eine Sicherung aus einem älteren Stand, bleibt sie die Sicherung dieses Updates
 * (Rückweg zum alten Image), und es entsteht keine neue; sonst verdrängten die Neustarts sie nach drei Versuchen.
 * @param {string} von Stand vorher  @param {string} ziel Stand danach (migration.js, standText)
 * @returns {Promise<{name: string, neu: boolean}>}
 */
export async function vorUpdateSichern(e, von, ziel) {
  const [kern, fach] = von.split('.')
  const frueher = (await liste(e)).find(s => {
    const m = /^vor-update-(K\d{4})\.(\d{4})-(K\d{4}\.\d{4})-/.exec(s.name)
    return m && m[3] === ziel && m[1] <= kern && m[2] <= fach && `${m[1]}.${m[2]}` !== von
  })
  if (frueher) return { name: frueher.name, neu: false }
  return { name: await sichern(e, 'vor-update', `${von}-${ziel}`), neu: true }
}

function artVon(name) { return ARTEN.find(a => name.startsWith(a + '-')) }

export async function liste(e) {
  let namen = []
  try { namen = await readdir(e.sicherung.ordner) } catch (err) { if (err.code !== 'ENOENT') throw err }
  const out = []
  for (const name of namen.filter(n => MUSTER.test(n))) {
    const s = await stat(join(e.sicherung.ordner, name))
    out.push({ name, groesse: s.size, zeit: s.mtime.toISOString() })
  }
  return out.sort((a, b) => b.zeit.localeCompare(a.zeit) || b.name.localeCompare(a.name))
}

/** Reste einer Sicherung, die mit dem Server endete. Eine laufende ist jünger als ein Tag. Lässt sich einer nicht löschen, hält das keine Sicherung auf. */
async function resteEntfernen(e) {
  for (const n of await readdir(e.sicherung.ordner).catch(() => [])) {
    if (!n.endsWith('.dump.teil') || !MUSTER.test(n.slice(0, -5))) continue
    const s = await stat(join(e.sicherung.ordner, n)).catch(() => null)
    if (s && Date.now() - s.mtimeMs > 864e5) await rm(join(e.sicherung.ordner, n), { force: true }).catch(err => console.error(`[${MARKE.technisch}] Rest einer Sicherung nicht gelöscht: ${err.message}`))
  }
}

/**
 * Je Art die jüngsten behalten: nächtliche N, Hand-, Update- und Wiederherstellungs-Sicherungen je 3. Von diesen verschwinden nach hoechstTage alle bis
 * auf die jüngste je Art: Sonst läge jemand, der sein Konto gelöscht hat, womöglich noch Jahre darin. Läuft nach jeder Sicherung, also jede Nacht.
 */
export async function aufraeumen(e, behalte = null) {
  const grenze = { 'sicherung': e.sicherung.anzahl, 'hand': e.sicherung.vorUpdateAnzahl, 'vor-update': e.sicherung.vorUpdateAnzahl, 'vor-wiederherstellen': e.sicherung.vorUpdateAnzahl }
  const zaehler = {}
  for (const s of await liste(e)) {
    const art = artVon(s.name)
    zaehler[art] = (zaehler[art] || 0) + 1
    const alt = art !== 'sicherung' && zaehler[art] > 1 && Date.now() - new Date(s.zeit).getTime() > e.sicherung.hoechstTage * 864e5
    if ((zaehler[art] > grenze[art] || alt) && s.name !== behalte) await rm(join(e.sicherung.ordner, s.name), { force: true })
  }
}

/** Millisekunden bis zur nächsten Uhrzeit HH:MM in lokaler Zeit (TZ). */
export function bisNaechste(uhrzeit, jetzt = new Date()) {
  const [h, m] = uhrzeit.split(':').map(Number)
  const ziel = new Date(jetzt)
  ziel.setHours(h, m, 0, 0)
  // Die Uhrzeit noch einmal setzen: Gab es sie heute nicht (Beginn der Sommerzeit), steht sie sonst auch morgen eine Stunde zu spät
  if (ziel <= jetzt) { ziel.setDate(ziel.getDate() + 1); ziel.setHours(h, m, 0, 0) }
  return ziel.getTime() - jetzt.getTime()
}

/** Letzte fällige Uhrzeit HH:MM vor jetzt (lokale Zeit). */
export function letzteFaellige(uhrzeit, jetzt = new Date()) {
  const [h, m] = uhrzeit.split(':').map(Number)
  const ziel = new Date(jetzt)
  ziel.setHours(h, m, 0, 0)
  if (ziel > jetzt) { ziel.setDate(ziel.getDate() - 1); ziel.setHours(h, m, 0, 0) }
  return ziel
}

/** Fehlt die nächtliche Sicherung seit der letzten fälligen Uhrzeit (Server war aus oder sie ist gescheitert)? */
async function faellig(e, jetzt = new Date()) {
  const letzte = (await liste(e)).find(s => artVon(s.name) === 'sicherung')
  return !letzte || new Date(letzte.zeit) < letzteFaellige(e.sicherung.uhrzeit, jetzt)
}

const NACHHOLEN = 5 * 60_000, NACH_FEHLER = 3600_000

/**
 * Startet den täglichen Zeitplan; gibt eine Stopp-Funktion zurück. War der Server zur Uhrzeit aus, holt er die Sicherung
 * kurz nach dem Start nach; scheitert sie, versucht er es jede Stunde wieder. nachher: läuft nach jeder gelungenen Sicherung (Aufräumen).
 */
export function zeitplan(e, pool, log, nachher = async () => {}) {
  let timer, ende = false
  const planen = async () => {
    const naechste = bisNaechste(e.sicherung.uhrzeit)
    const fehlt = await faellig(e).catch(() => true)
    if (ende) return
    timer = setTimeout(lauf, fehlt ? Math.min(naechste, gelaufen ? NACH_FEHLER : NACHHOLEN) : naechste)
    timer.unref()
  }
  let gelaufen = false
  async function lauf() {
    gelaufen = true
    const c = await pool.connect().catch(() => null)
    try {
      if (!c) throw new Error('keine Datenbankverbindung')
      const { rows } = await c.query('SELECT pg_try_advisory_lock($1) AS frei', [SPERRE])
      if (!rows[0].frei) return log.info('Sicherung läuft schon in einem anderen Container')
      try {
        const name = await sichern(e)
        await c.query(`INSERT INTO einstellung (schluessel, wert) VALUES ('letzte_sicherung', $1)
          ON CONFLICT (schluessel) DO UPDATE SET wert = EXCLUDED.wert, geaendert_am = now()`, [JSON.stringify({ name, zeit: new Date().toISOString() })])
        log.info(`Sicherung geschrieben: ${name}`)
        await nachher()
      } finally { await c.query('SELECT pg_advisory_unlock($1)', [SPERRE]) }
    } catch (err) { log.error(err.message) } finally { c?.release(); await planen() }
  }
  planen()
  return () => { ende = true; clearTimeout(timer) }
}
