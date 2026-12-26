// Gemeinsame Hilfen ohne Abhängigkeiten zu den Modulen.
import { createHash } from 'node:crypto'
import { MARKE } from '../../marke.js'

/** Fachlicher Fehler mit Sprachschlüssel. */
export class Fehler extends Error {
  constructor(status, schluessel, werte) { super(schluessel); this.status = status; this.schluessel = schluessel; this.werte = werte }
}

export function tokenHash(token) { return createHash('sha256').update(token).digest() }

/** SQL: Kurzkennung einer Sitzung, die ersten 8 Byte des Hash. Sie lässt keinen Schluss auf das Token zu und genügt, um die eigene Sitzung zu beenden. */
export const SITZUNG_KURZ = `encode(substring(token_hash from 1 for 8), 'hex')`

/** Name eines Cookies: Kürzel der App und Zusatz, mit https mit dem Präfix __Host- (verlangt Secure). */
export function cookieNamen(e, zusatz = '') { return (e.sicher ? '__Host-' : '') + MARKE.kurz + zusatz }

/** Cookie der Sitzung. */
export function cookieName(e) { return cookieNamen(e) }

/** Merker „in diesem Browser ausdrücklich abgemeldet“ (nur für die Anmeldung über OIDC). */
export function abgemeldetCookie(e) { return cookieNamen(e, 'a') }

/** Gleiche Optionen beim Setzen und Löschen (Browser verwerfen __Host- ohne Secure).
 * @returns {{path: string, httpOnly: boolean, secure: boolean, sameSite: 'lax'}} */
export function cookieOptionen(e) { return { path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax' } }
