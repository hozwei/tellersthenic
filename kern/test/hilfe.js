// Testhilfen: je Testdatei eine frische Datenbank auf dem Test-PostgreSQL (APP_TEST_DB_*), der Server mit dem Probe-Fach ohne Netz (inject).
import pg from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lesen } from '../server/einstellungen.js'
import { pool as neuerPool, transaktion } from '../server/db.js'
import { tokenHash } from '../server/hilfen.js'
import { personAnlegen } from '../server/person.js'
import { migrieren } from '../server/migration.js'
import { sicherstellen } from '../server/erster-admin.js'
import { bauen } from '../server/app.js'
import { fachLesen } from '../server/fach.js'
import { fach as probe } from './probe/server/fach.js'
import { MARKE } from '../../marke.js'
import * as TOTP from '../server/totp.js'

// Ein Ordner je Testprozess für alles, was die Tests ablegen (Sicherungen); am Ende ist er wieder weg.
const ORDNER = mkdtempSync(join(tmpdir(), 'app-test-'))
process.env.TMPDIR = ORDNER
process.on('exit', () => rmSync(ORDNER, { recursive: true, force: true }))

// Zweiter Faktor in Tests: Die Hilfen richten TOTP automatisch ein und geben bei der Anmeldung den Code ein. Ein Code
// gilt nur einmal je Zeitschritt; damit mehrere Anmeldungen hintereinander gehen, rückt die Uhr der Prüfung je Code um
// einen Schritt vor (dieselbe Modulinstanz wie im Server, der per inject im selben Prozess läuft).
let versatz = 0
TOTP.uhr.jetzt = () => Date.now() + versatz
/** @type {WeakMap<object, Map<string, Buffer>>} */
const SCHLUESSEL = new WeakMap()
export function totpSchluessel(app, name) { return SCHLUESSEL.get(app)?.get(name) }
/** Nächster gültiger Code für ein Konto mit eingerichtetem TOTP (rückt die Uhr vor). */
export function totpCode(app, name) {
  versatz += TOTP.SCHRITT_S * 1000
  return TOTP.hotp(totpSchluessel(app, name), TOTP.schritt())
}
/** Uhr der Prüfung vorrücken, ohne einen Code zu erzeugen. */
export function uhrVor(schritte = 1) { versatz += schritte * TOTP.SCHRITT_S * 1000 }
const schrittCookieAus = (r) => [].concat(r.headers['set-cookie'] || []).map(s => s.split(';')[0]).find(s => new RegExp(`^(__Host-)?${MARKE.kurz}z=.`).test(s))

/** Richtet TOTP für die Sitzung ein (Pflichtseite) und gibt das neue Cookie und die Wiederherstellungscodes zurück. */
export async function totpEinrichten(app, cookie, passwort) {
  const ich = await anfrage(app, 'GET', '/api/v1/ich', { cookie, roh: true })
  const s = await anfrage(app, 'POST', '/api/v1/ich/totp/start', { cookie, daten: passwort ? { passwort } : {}, roh: true })
  if (s.status !== 200) throw new Error('TOTP-Start: ' + s.body)
  const key = TOTP.base32Lesen(new URL(s.json.uri).searchParams.get('secret'))
  if (!SCHLUESSEL.has(app)) SCHLUESSEL.set(app, new Map())
  versatz += TOTP.SCHRITT_S * 1000
  const b = await anfrage(app, 'POST', '/api/v1/ich/totp/bestaetigen', { cookie, daten: { code: TOTP.hotp(key, TOTP.schritt()) }, roh: true })
  if (b.status !== 200) throw new Error('TOTP-Bestätigung: ' + b.body)
  SCHLUESSEL.get(app).set(ich.json.name, key)
  return { cookie: b.cookie, codes: b.json.wiederherstellung }
}

export const URL_APP = 'http://app.test'
const basis = {
  host: process.env.APP_TEST_DB_HOST || '127.0.0.1', port: Number(process.env.APP_TEST_DB_PORT || 5432),
  user: process.env.APP_TEST_DB_BENUTZER || 'postgres', password: process.env.APP_TEST_DB_PASSWORT || undefined
}

export async function frischeDb() {
  const name = 'eg_test_' + randomBytes(5).toString('hex')
  const c = new pg.Client({ ...basis, database: 'postgres' })
  await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end()
  return {
    name,
    async loeschen() { const d = new pg.Client({ ...basis, database: 'postgres' }); await d.connect(); await d.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await d.end() }
  }
}

export async function einstellungen(dbName, extra = {}) {
  const ordner = await mkdtemp(join(tmpdir(), 'app-sich-'))
  return lesen({
    APP_URL: URL_APP, APP_DB_HOST: basis.host, APP_DB_PORT: String(basis.port), APP_DB_NAME: dbName, APP_DB_BENUTZER: basis.user,
    ...(basis.password ? { APP_DB_PASSWORT: basis.password } : {}),
    APP_GEHEIM_SCHLUESSEL: 'nur-fuer-tests-'.repeat(3), APP_ADMIN_NAME: 'chef', APP_ADMIN_PASSWORT: 'Start-Passwort-1', APP_SICHERUNG_ORDNER: ordner,
    APP_PG_BIN: process.env.APP_PG_BIN || '', ...extra
  }, probe)
}

/** Umgebungsvariablen für einen eigenen Prozess (Befehl, Server) mit derselben Datenbank und demselben Sicherungsordner. Das Passwort gehört dazu: Lokal braucht es oft keines, in der CI schon. */
export const befehlsUmgebung = (e) => ({ APP_DB_HOST: e.db.host, APP_DB_PORT: String(e.db.port), APP_DB_NAME: e.db.database, APP_DB_BENUTZER: e.db.user, ...(e.db.password ? { APP_DB_PASSWORT: e.db.password } : {}),
  APP_GEHEIM_SCHLUESSEL: e.geheimSchluessel, APP_SICHERUNG_ORDNER: e.sicherung.ordner, APP_PG_BIN: e.sicherung.pgBin })

/** Frische Datenbank, migriert, erster Admin, App. extra: Umgebungsvariablen; fach: Änderungen am Probe-Fach; logger wie in app.js. */
export async function umgebung(extra = {}, { fach: aenderungen = {}, logger = !!process.env.APP_TEST_LOG } = {}) {
  const db = await frischeDb()
  const e = await einstellungen(db.name, extra)
  const pool = neuerPool(e.db)
  const fach = fachLesen({ ...probe, ...aenderungen })
  await migrieren(pool, { ordner: fach.migrationen })
  await sicherstellen(pool, e, () => {}, fach)
  const app = await bauen(e, pool, fach, { logger })
  await app.ready()
  return { e, pool, app, db, fach, async ende() { await app.close(); await pool.end(); await db.loeschen() } }
}

/** Anfrage mit Herkunft der App und optionalem Cookie. */
/**
 * roh: ohne die Automatik für den zweiten Faktor. Sonst gibt eine Anmeldung mit eingerichtetem TOTP den Code selbst
 * ein, und nach Anmeldung oder Passwortwechsel richtet sie TOTP ein, wenn die Sitzung es verlangt.
 */
export async function anfrage(app, methode, url, { daten, cookie, origin = URL_APP, kopf = {}, roh = false } = {}) {
  const r = await anfrageRoh(app, methode, url, { daten, cookie, origin, kopf })
  if (roh || r.status !== 200 || methode !== 'POST') return r
  if (url === '/api/v1/anmeldung' && r.json?.zweiter_faktor && totpSchluessel(app, daten.name.trim().toLowerCase())) {
    const z = schrittCookieAus(r)
    return anfrage(app, 'POST', '/api/v1/anmeldung/code', { daten: { code: totpCode(app, daten.name.trim().toLowerCase()) }, cookie: [cookie, z].filter(Boolean).join('; '), origin, kopf })
  }
  if (['/api/v1/anmeldung', '/api/v1/anmeldung/code', '/api/v1/ich/passwort'].includes(url) && r.cookie) {
    const ich = await anfrageRoh(app, 'GET', '/api/v1/ich', { cookie: r.cookie, origin, kopf })
    if (ich.json?.totp_einrichten && !ich.json.passwort_aendern) {
      const t = await totpEinrichten(app, r.cookie)
      return { ...r, cookie: t.cookie, json: url === '/api/v1/ich/passwort' ? r.json : { ...r.json, totp: true, totp_einrichten: false } }
    }
  }
  return r
}

async function anfrageRoh(app, methode, url, { daten, cookie, origin = URL_APP, kopf = {} } = {}) {
  const headers = { ...kopf }
  if (origin) headers.origin = origin
  if (cookie) headers.cookie = cookie
  const r = await app.inject({ method: methode, url, headers, ...(daten !== undefined ? { payload: daten } : {}) })
  const setCookie = [].concat(r.headers['set-cookie'] || []).map(s => s.split(';')[0]).find(s => new RegExp(`^(__Host-)?${MARKE.kurz}=.`).test(s))
  let json = null
  try { json = r.json() } catch {}
  return { status: r.statusCode, json, cookie: setCookie, headers: r.headers, body: r.body }
}

export async function anmelden(app, name, passwort) {
  const r = await anfrage(app, 'POST', '/api/v1/anmeldung', { daten: { name, passwort } })
  if (r.status !== 200) throw new Error(`Anmeldung ${name}: ${r.status} ${r.body}`)
  return r.cookie
}

/** Erster Admin, Passwort schon geändert. */
export async function adminCookie(app) {
  const c = await anmelden(app, 'chef', 'Start-Passwort-1')
  const r = await anfrage(app, 'POST', '/api/v1/ich/passwort', { cookie: c, daten: { alt: 'Start-Passwort-1', neu: 'Eigenes-Passwort-2' } })
  if (r.status !== 200) throw new Error('Passwortwechsel: ' + r.body)
  return r.cookie
}

/** Weiteres Konto mit eigenem Passwort, angemeldet: {id, cookie}. */
export async function konto(app, admin, name) {
  const { json } = await anfrage(app, 'POST', '/api/v1/benutzer', { cookie: admin, daten: { name, anzeigename: name } })
  const c = await anmelden(app, name, json.passwort)
  const r = await anfrage(app, 'POST', '/api/v1/ich/passwort', { cookie: c, daten: { alt: json.passwort, neu: 'Eigenes-Passwort-3' } })
  return { id: json.benutzer.id, cookie: r.cookie }
}

/** Kennungen wie vom Gerät (UUIDv7-Form), fortlaufend und damit in Reihenfolge. */
let zaehler = 0
export const neueId = () => `019b0000-0000-7000-8000-${(++zaehler).toString(16).padStart(12, '0')}`
/** Gültiger Inhalt je Probe-Tabelle. */
export const INHALT = {
  notizbuch: (d = {}) => ({ datum: '2026-12-01', titel: 'Notiz', text: null, zahl: null, fertig_am: null, ...d }),
  kasten: (d = {}) => ({ name: 'Kasten', ...d }),
  ding: (kasten_id, d = {}) => ({ kasten_id, menge: 1, ...d }),
  vorliebe: (d = {}) => ({ worte: [], farbe: null, ...d }),
  tagblatt: (d = {}) => ({ datum: '2026-12-01', stufe: 2, ...d }),
  zettel: (d = {}) => ({ titel: 'Zettel', kuerzel: null, inhalt: null, bild_id: null, ...d }),
  randnotiz: (zettel_id, d = {}) => ({ zettel_id, text: 'Randnotiz', ...d }),
  korbzeile: (d = {}) => ({ artikel: 'milch', text: null, erledigt_am: null, anteile: [], ...d }),
  tagebuch: (d = {}) => ({ datum: '2026-12-01', text: 'Eintrag', zettel_id: null, ...d }),
  gabe: (an_benutzer_id, d = {}) => ({ an_benutzer_id, datum: '2026-12-01', text: 'für dich', ...d }),
  geheimnis: (d = {}) => ({ datum: '2026-12-01', stufe: 2, notiz: null, ...d })
}
/** Konto mit offener, frischer Sitzung direkt in der Datenbank, ohne den Weg über die Anmeldung: {id, name, cookie, sitzung}. */
export async function schnellesKonto(u, name, { rolle = 'benutzer' } = {}) {
  const id = await transaktion(u.pool, (c) => personAnlegen(c, u.fach, { name, anzeigename: name, rolle }))
  return { id, name, ...await sitzungOeffnen(u, id) }
}
/** Weitere Sitzung eines Kontos: {cookie, sitzung}. */
export async function sitzungOeffnen(u, id, { frisch = true } = {}) {
  const token = randomBytes(32).toString('base64url'), sitzung = tokenHash(token)
  await u.pool.query(`INSERT INTO sitzung (token_hash, benutzer_id, art, laeuft_ab, hart_bis, frisch_am) VALUES ($1, $2, 'oidc', now() + interval '1 day', now() + interval '1 day', $3)`, [sitzung, id, frisch ? new Date() : null])
  await u.pool.query('UPDATE benutzer SET zuletzt_am = now() WHERE id = $1', [id])
  return { cookie: `${MARKE.kurz}=${token}`, sitzung }
}
/** Freigabe direkt in der Datenbank. mehr: weitere Spalten. */
export async function freigabeSetzen(pool, geber, bereich, zweck, empfaenger, mehr = {}) {
  const f = { geber, bereich, zweck, empfaenger, ...mehr }, n = Object.keys(f)
  return (await pool.query(`INSERT INTO freigabe (${n}) VALUES (${n.map((_, i) => '$' + (i + 1))}) RETURNING id`, Object.values(f).map(w => (Array.isArray(w) ? JSON.stringify(w) : w)))).rows[0].id
}
/** Führt einen Bereich ab jetzt (oder nicht mehr). */
export async function bereichSetzen(pool, person, bereich, an = true) {
  await pool.query(`INSERT INTO bereich_einstellung (id, benutzer_id, bereich, an) VALUES (uuidv7(), $1, $2, $3) ON CONFLICT (benutzer_id, bereich) DO UPDATE SET an = $3`, [person, bereich, an])
}
/** Eine Verbindung darf Bereiche einer Person sehen. */
export async function verbindungFreigeben(pool, person, verbindung, bereichListe = ['blaetter', 'spitzen']) {
  for (const b of bereichListe) { await bereichSetzen(pool, person, b); await freigabeSetzen(pool, person, b, 'app', verbindung) }
}
/** Kennung der Person zu einem Cookie. */
const PERSON = new Map()
export async function ichId(app, cookie) {
  if (!PERSON.has(cookie)) PERSON.set(cookie, (await anfrage(app, 'GET', '/api/v1/ich', { cookie })).json?.id)
  return PERSON.get(cookie)
}
/** Körper für POST /abgleich. stroeme: [{strom, seit, laden_bis, bereinigt}] */
export const korb = (stroeme = [], aenderungen = [], rest = {}) => ({ stroeme, aenderungen, ...(aenderungen.length ? { anfrage: randomUUID() } : {}), ...rest })
/** Abgleich mit beliebigen Strömen; Ergebnis ist die Antwort (json) samt status, dazu von(strom). */
export async function stroemeAbgleichen(app, cookie, stroeme, aenderungen = [], rest = {}) {
  // Mit APP_PROXY kommt jede Anfrage von einer anderen Adresse: Lange Tests stießen sonst an die Grenze der Anfragen je Minute
  const kopf = app.e.proxy.length ? { 'x-forwarded-for': `10.${randomBytes(3).join('.')}` } : {}
  const r = await anfrage(app, 'POST', '/api/v1/abgleich', { cookie, daten: korb(stroeme, aenderungen, rest), kopf })
  return { status: r.status, body: r.body, ...r.json, von: (strom) => r.json.stroeme.find(s => s.strom === strom) }
}
/** Abgleich nur mit dem eigenen Strom: {seit, bereinigt, …} und Änderungen; der Strom steht flach in der Antwort. */
export async function abgleichen(app, cookie, aenderungen = [], { seit = 0, bereinigt = 0, ...rest } = {}) {
  const { stroeme, von, ...r } = await stroemeAbgleichen(app, cookie, [{ strom: 'ich:' + await ichId(app, cookie), seit, bereinigt }], aenderungen, rest)
  return { ...r, ...stroeme?.[0] }
}

/** Name eines Cookies ohne https: Kürzel der App und Zusatz (z, g, a, _oidc). */
export const cookieHeisst = (zusatz = '') => MARKE.kurz + zusatz
