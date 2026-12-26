// Hilfen für die Tests zum Zurückspielen: Dienst stoppen, Befehl ausführen, wieder starten; Bestand vergleichen.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { umgebung, anfrage, neueId, sitzungOeffnen, stroemeAbgleichen } from '../hilfe.js'
import { bauen } from '../../server/app.js'
import { pool as neuerPool } from '../../server/db.js'
import { wiederherstellen } from '../../server/zurueckspielen.js'

/** Umgebung mit einem zweiten Pool für den Befehl: Der Server darf beim Zurückspielen nicht verbunden sein. fach: wie umgebung (hilfe.js). */
export async function mitBefehl(t, { fach } = {}) {
  const u = await umgebung({ APP_PROXY: '127.0.0.1' }, { fach }), p = neuerPool(u.e.db, 'app-befehl'); let app = u.app, pool = u.pool, offen = true
  const zu = async () => { if (!offen) return; offen = false; await app.close(); await pool.end() }
  t.after(async () => { await zu(); await p.end(); await u.db.loeschen() })
  return { p, e: u.e, fach: u.fach, get app() { return app }, get pool() { return pool },
    q: async (sql, w = []) => (await p.query(sql, w)).rows,
    /** Dienst stoppen, zurückspielen, wieder starten. */
    async zurueck(datei, mehr = {}, fach = u.fach) { await zu(); const r = await wiederherstellen(u.e, p, fach, { datei: datei && join(u.e.sicherung.ordner, datei), ...mehr }); await this.starten(fach); return r }, zu,
    async starten(fach = u.fach) { pool = neuerPool(u.e.db); app = await bauen(u.e, pool, fach, { logger: false }); await app.ready(); offen = true } }
}
export const mitglied = (x, h, p, rolle = 'mitglied', mehr = {}) => { const f = { haushalt_id: h, benutzer_id: p, rolle, ...mehr }, n = Object.keys(f); return x.q(`INSERT INTO haushalt_mitglied (${n}) VALUES (${n.map((_, i) => '$' + (i + 1))})`, Object.values(f)) }
export const haushaltVon = async (x, p) => (await x.q('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1 AND vorgabe', [p]))[0].id
export const schreibe = async (x, wer, ...l) => { const r = await stroemeAbgleichen(x.app, wer.cookie, [], l.map(([tabelle, daten, mehr = {}]) => ({ tabelle, id: neueId(), daten, ...mehr }))); assert.ok(r.ergebnisse?.every(y => y.status === 'ok'), r.body); return r.ergebnisse.map(y => y.zeile) }
export const sieht = async (x, wer, person, bereich = 'blaetter') => (await anfrage(x.app, 'POST', '/api/v1/personen/zeilen/lesen', { cookie: (await sitzungOeffnen({ pool: x.p }, wer.id)).cookie, daten: { person: person.id, bereiche: [bereich], von: '2000-01-01', bis: '2030-01-01' } })).status
/** Alles in public, ohne Zeiten und Nummern, die bei jedem Lauf andere sind. */
export async function abbild(x) {
  const aus = {}
  for (const { t } of await x.q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`)) aus[t] = [...new Set((await x.q(`SELECT to_jsonb(z) - ARRAY['aenderung_nr', 'version', 'geaendert_am', 'angewendet_am', 'am', 'id', 'zeit', 'aufgeloest_am', 'seit', 'erstellt_am'${t.startsWith('haushalt') ? ", 'haushalt_id'" : ''}] AS z FROM ${t} z`)).map(z => JSON.stringify(z.z)).filter(z => !z.includes('abgleich_neu_ab')))].sort()
  return aus
}
