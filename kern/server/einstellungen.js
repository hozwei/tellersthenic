// Liest und prüft die Umgebungsvariablen. Fehler brechen den Start mit klarer Meldung ab.
import { readFileSync } from 'node:fs'
import { neueSperre, netzDazu } from './ausgang.js'
import { MARKE } from '../../marke.js'

export class EinstellungsFehler extends Error {}

/** Wert aus VAR oder aus der Datei in VAR_DATEI (Docker-Secret). */
function geheim(env, name) {
  const datei = env[name + '_DATEI']
  if (datei) {
    try { return readFileSync(datei, 'utf8').replace(/\r?\n$/, '') }
    catch (e) {
      // Compose hängt Secret-Dateien mit Besitzer und Rechten vom Rechner ein; ohne Leserecht für diese UID bricht der Start ab
      const uid = e.code === 'EACCES' && process.getuid ? `; der Dienst läuft als UID ${process.getuid()} und braucht Leserecht auf die Datei` : ''
      throw new EinstellungsFehler(`${name}_DATEI: Datei ${datei} nicht lesbar (${e.code}${uid})`)
    }
  }
  return env[name] || undefined
}

function zahl(env, name, vorgabe, min, max) {
  const roh = env[name]
  if (roh === undefined || roh === '') return vorgabe
  const n = Number(roh)
  if (!Number.isInteger(n) || n < min || n > max) throw new EinstellungsFehler(`${name}: ganze Zahl zwischen ${min} und ${max} erwartet, nicht „${roh}“`)
  return n
}

/** Tabellen des Kerns, deren Inhalt in keine Sicherung kommt. Beim Zurückspielen bleiben sie leer (zurueckspielen.js). */
export const OHNE_SICHERUNG = ['anmeldeversuch', 'auftrag_anhang', 'auftrag', 'push_abo']

/** Was fremde Dienste über den Betreiber erfahren, gesperrte Netze und die Adressen der Ziele, die er selbst festlegt (ausgang.js). */
function ausgang(env, ziele) {
  const kontakt = env.APP_KONTAKT || MARKE.quelle
  // Steht in einer Kopfzeile: nur druckbares ASCII
  if (!/^[!-~]+$/.test(kontakt) || (!/^[^\s@()<>;,]+@[^\s@()<>;,]+\.[a-z]{2,}$/i.test(kontakt) && !/^https:\/\/[^\s()<>;,]+$/.test(kontakt))) throw new EinstellungsFehler('APP_KONTAKT: eine E-Mail-Adresse oder eine Adresse mit https://')
  const gesperrt = (env.APP_AUSGANG_GESPERRT || '').split(',').map(s => s.trim()).filter(Boolean), probe = neueSperre()
  for (const n of gesperrt) try { netzDazu(probe, n) } catch (e) { throw new EinstellungsFehler(`APP_AUSGANG_GESPERRT: ${e.message}`) }
  /** @type {Record<string, string>} */
  const adressen = {}
  for (const [name, { umgebung }] of Object.entries(ziele)) {
    if (!umgebung || !env[umgebung]) continue
    let u
    try { u = new URL(env[umgebung]) } catch { throw new EinstellungsFehler(`${umgebung} ist keine gültige Adresse`) }
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || /[?#]/.test(env[umgebung])) throw new EinstellungsFehler(`${umgebung}: http:// oder https:// ohne Benutzername, Passwort, ? und #`)
    adressen[name] = u.href
  }
  return { kontakt, gesperrt, adressen }
}

/**
 * Rechnet dieser Prozess mit der Zeitzone wirklich so, wie sie heißt? Bei einer unbekannten nimmt Node ohne ein Wort UTC, und Tage begännen zur falschen
 * Zeit. Intl kennt mehr Schreibweisen als TZ (europe/berlin, +02:00, CET), deshalb zählt der Vergleich im Winter und im Sommer.
 */
function zoneGilt(tz) {
  const alt = process.env.TZ
  try {
    process.env.TZ = tz
    return [Date.UTC(2027, 0, 15, 12), Date.UTC(2027, 6, 15, 12)].every(z => new Date(z).getHours() * 60 + new Date(z).getMinutes() === new Intl.DateTimeFormat('de', { timeZone: tz.replace(/^:/, ''), hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(z).reduce((n, t) => (t.type === 'hour' ? n + 60 * Number(t.value) : t.type === 'minute' ? n + Number(t.value) : n), 0))
  } catch { return false } finally { if (alt === undefined) delete process.env.TZ; else process.env.TZ = alt }
}

/** @typedef {ReturnType<typeof lesen>} Einstellungen */

/**
 * @param {Record<string,string|undefined>} env
 * @param {{sicherungOhne?: string[], ziele?: Record<string, any>}} [fach] Angaben des Fachs (fach.js)
 */
export function lesen(env = process.env, { sicherungOhne = [], ziele = {} } = {}) {
  if (!env.APP_URL) throw new EinstellungsFehler('APP_URL fehlt (öffentliche Adresse, z. B. https://essen.example.org)')
  let url
  try { url = new URL(env.APP_URL) } catch { throw new EinstellungsFehler(`APP_URL ist keine gültige Adresse: ${env.APP_URL}`) }
  if (!['https:', 'http:'].includes(url.protocol)) throw new EinstellungsFehler('APP_URL muss mit https:// beginnen')
  if (url.pathname !== '/' || url.search || url.hash) throw new EinstellungsFehler('APP_URL ohne Pfad angeben (eigene Domain oder Subdomain)')

  const uhr = env.APP_SICHERUNG_UHRZEIT || '03:15'
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(uhr)) throw new EinstellungsFehler(`APP_SICHERUNG_UHRZEIT im Format HH:MM, nicht „${uhr}“`)

  const db = {
    host: env.APP_DB_HOST || 'db',
    port: zahl(env, 'APP_DB_PORT', 5432, 1, 65535),
    database: env.APP_DB_NAME || MARKE.technisch,
    user: env.APP_DB_BENUTZER || MARKE.technisch,
    password: geheim(env, 'APP_DB_PASSWORT')
  }

  let oidc = null
  if (!env.APP_OIDC_AUSSTELLER && ['APP_OIDC_CLIENT_ID', 'APP_OIDC_GRUPPE', 'APP_OIDC_CLIENT_SECRET', 'APP_OIDC_CLIENT_SECRET_DATEI'].some(n => env[n])) throw new EinstellungsFehler('APP_OIDC_AUSSTELLER fehlt, aber andere Angaben zu OIDC sind gesetzt')
  if (env.APP_OIDC_AUSSTELLER) {
    // http nur für Tests mit lokalem Anbieter, im Image (NODE_ENV=production) nie
    const unsicher = env.APP_OIDC_UNSICHER_HTTP === 'ja' && env.NODE_ENV !== 'production'
    if (!(unsicher ? /^https?:\/\/[^\s/]/ : /^https:\/\/[^\s/]/).test(env.APP_OIDC_AUSSTELLER) || !URL.canParse(env.APP_OIDC_AUSSTELLER)) throw new EinstellungsFehler(`APP_OIDC_AUSSTELLER: ganze Adresse mit https:// angeben, nicht „${env.APP_OIDC_AUSSTELLER}“`)
    const fehlt = ['APP_OIDC_CLIENT_ID', 'APP_OIDC_GRUPPE'].filter(n => !env[n])
    const secret = geheim(env, 'APP_OIDC_CLIENT_SECRET')
    if (!secret) fehlt.push('APP_OIDC_CLIENT_SECRET')
    if (fehlt.length) throw new EinstellungsFehler(`OIDC eingeschaltet (APP_OIDC_AUSSTELLER), es fehlt: ${fehlt.join(', ')}`)
    if (env.APP_OIDC_ALG && !/^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/.test(env.APP_OIDC_ALG)) throw new EinstellungsFehler(`APP_OIDC_ALG: nur asymmetrische Verfahren (RS256, PS256, ES256, EdDSA …), nicht „${env.APP_OIDC_ALG}“`)
    oidc = {
      aussteller: env.APP_OIDC_AUSSTELLER,
      clientId: env.APP_OIDC_CLIENT_ID,
      clientSecret: secret,
      gruppe: env.APP_OIDC_GRUPPE,
      gruppenClaim: env.APP_OIDC_GRUPPEN_CLAIM || 'groups',
      name: env.APP_OIDC_NAME || 'Nextcloud',
      scope: env.APP_OIDC_SCOPE || 'openid profile email groups',
      unsicherHttp: unsicher,
      // Signaturverfahren des ID-Tokens (geprüft gegen die Schlüssel des Anbieters, ASVS 9.1.1; nur asymmetrische)
      alg: env.APP_OIDC_ALG || 'RS256'
    }
  }

  // Adressen des Reverse Proxys (IP oder CIDR, durch Komma getrennt). Ohne Angabe wird X-Forwarded-For ignoriert.
  const proxy = (env.APP_PROXY || '').split(',').map(s => s.trim()).filter(Boolean)
  for (const p of proxy) try { netzDazu(neueSperre(), p) } catch (e) { throw new EinstellungsFehler(`APP_PROXY: ${e.message}`) }
  if (env.TZ && !zoneGilt(env.TZ)) throw new EinstellungsFehler(`TZ: Mit der Zeitzone „${env.TZ}“ kann der Server nicht rechnen (Schreibweise wie Europe/Berlin)`)

  // Hauptschlüssel für alles Verschlüsselte in der Datenbank (geheim.js). Pflicht: Läge ersatzweise einer in der Datenbank, wäre er in jeder Sicherung.
  const geheimSchluessel = geheim(env, 'APP_GEHEIM_SCHLUESSEL')
  if (!geheimSchluessel) throw new EinstellungsFehler('APP_GEHEIM_SCHLUESSEL oder APP_GEHEIM_SCHLUESSEL_DATEI fehlt (erzeugen mit: openssl rand -base64 32). Gut aufheben: Ohne ihn sind die zweiten Faktoren aus einer Sicherung nicht lesbar.')
  if (geheimSchluessel.length < 32) throw new EinstellungsFehler('APP_GEHEIM_SCHLUESSEL: mindestens 32 Zeichen (z. B. openssl rand -base64 32)')

  return {
    url: url.origin,
    geheimSchluessel,
    proxy,
    sicher: url.protocol === 'https:',
    port: zahl(env, 'APP_PORT', 8080, 1, 65535),
    db,
    admin: { name: env.APP_ADMIN_NAME, passwort: geheim(env, 'APP_ADMIN_PASSWORT') },
    oidc,
    ausgang: ausgang(env, ziele),
    sicherung: {
      ordner: env.APP_SICHERUNG_ORDNER || '/sicherung',
      uhrzeit: uhr,
      anzahl: zahl(env, 'APP_SICHERUNG_ANZAHL', 14, 1, 365),
      vorUpdateAnzahl: 3,
      // Sicherungen von Hand, vor einem Update und vor dem Zurückspielen: nach so vielen Tagen bleibt nur die jüngste je Art
      hoechstTage: 90,
      pgBin: env.APP_PG_BIN || '',
      ohne: [...OHNE_SICHERUNG, ...sicherungOhne]
    },
    // Sitzung: gültig 30 Tage ab der letzten Nutzung, höchstens 90 Tage (lokal) bzw. APP_OIDC_SITZUNG_TAGE (OIDC, Vorgabe 14)
    sitzung: { tage: 30, maxTage: 90, oidcTage: zahl(env, 'APP_OIDC_SITZUNG_TAGE', 14, 1, 90) }
  }
}
