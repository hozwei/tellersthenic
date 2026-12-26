// Zweiter Faktor: TOTP nach RFC 6238 (HMAC-SHA-1, 6 Stellen, 30 Sekunden, Fenster ±1 Schritt) und Wiederherstellungscodes.
// Ohne Abhängigkeiten (node:crypto). Der Schlüssel muss für die Prüfung im Klartext vorliegen und lässt sich nicht hashen; in der
// Datenbank liegt er deshalb verschlüsselt (geheim.js, Zweck „totp“, gebunden an das Konto).
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const SCHRITT_S = 30
export const STELLEN = 6
// ±1 Schritt für ungenaue Uhren am Handy (RFC 6238, Abschnitt 5.2); ein Code gilt dadurch höchstens rund 90 s, aber
// nur einmal (bewusste Abweichung von ASVS 6.5.5).
export const FENSTER = 1
export const CODES = 10

/** Uhr der Prüfung; Tests verstellen sie, um mehrere Anmeldungen in einem Zeitschritt zu prüfen. */
export const uhr = { jetzt: () => Date.now() }

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Base32 nach RFC 4648 ohne Füllzeichen (so erwarten es die Authenticator-Apps). */
export function base32(buf) {
  let bits = 0, wert = 0, aus = ''
  for (const b of buf) {
    wert = (wert << 8) | b; bits += 8
    while (bits >= 5) { aus += B32[(wert >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) aus += B32[(wert << (5 - bits)) & 31]
  return aus
}

export function base32Lesen(s) {
  const t = String(s).toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0, wert = 0
  const aus = []
  for (const z of t) {
    const i = B32.indexOf(z)
    if (i < 0) throw new Error('kein Base32')
    wert = (wert << 5) | i; bits += 5
    if (bits >= 8) { aus.push((wert >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(aus)
}

/** HOTP (RFC 4226) für einen Zähler. */
export function hotp(schluessel, zaehler) {
  const z = Buffer.alloc(8)
  z.writeBigUInt64BE(BigInt(zaehler))
  const h = createHmac('sha1', schluessel).update(z).digest()
  const o = h[h.length - 1] & 15
  const zahl = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(zahl % 10 ** STELLEN).padStart(STELLEN, '0')
}

export function schritt(ms = uhr.jetzt()) { return Math.floor(ms / 1000 / SCHRITT_S) }

/**
 * Prüft einen Code im Fenster ±1. Gibt den Zeitschritt zurück, wenn er stimmt und neuer ist als `letzter` (ein Code
 * gilt nur einmal, ASVS 6.5.1), sonst null.
 */
export function pruefen(schluessel, code, letzter = null) {
  const c = String(code || '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return null
  const jetzt = schritt()
  let treffer = null
  for (let d = -FENSTER; d <= FENSTER; d++) {
    const s = jetzt + d
    // alle Schritte rechnen (gleiche Zeit, egal wo der Treffer liegt)
    if (timingSafeEqual(Buffer.from(hotp(schluessel, s)), Buffer.from(c)) && (letzter === null || s > Number(letzter))) treffer = s
  }
  return treffer
}

/** Neuer Schlüssel: 160 Bit (RFC 4226, Abschnitt 4). */
export function neuerSchluessel() { return randomBytes(20) }

/** otpauth-URI für den QR-Code (Format der Authenticator-Apps). */
export function uri(schluessel, aussteller, konto) {
  const label = encodeURIComponent(aussteller) + ':' + encodeURIComponent(konto)
  return `otpauth://totp/${label}?secret=${base32(schluessel)}&issuer=${encodeURIComponent(aussteller)}&algorithm=SHA1&digits=${STELLEN}&period=${SCHRITT_S}`
}

// Wiederherstellungscodes: 25 Zeichen aus 32 gut lesbaren Zeichen (ohne l, o, 0, 1) = 125 Bit, in Gruppen zu 5.
// Ab 112 Bit genügt ein schneller Hash (ASVS 6.5.2); gespeichert wird nur SHA-256.
const CODEZEICHEN = 'abcdefghijkmnpqrstuvwxyz23456789'
export function wiederherstellungscode() {
  let s = ''
  for (let i = 0; i < 25; i++) s += CODEZEICHEN[randomInt(32)]
  return s.match(/.{5}/g).join('-')
}
/** Eingabe vereinheitlichen (Groß/klein, Leerzeichen, Striche) und hashen. */
export function codeHash(code) {
  const t = String(code || '').toLowerCase().replace(/[\s-]/g, '')
  return createHash('sha256').update('wiederherstellung:' + t).digest()
}
export function istWiederherstellungscode(code) { return /^[a-z2-9]{25}$/.test(String(code || '').toLowerCase().replace(/[\s-]/g, '')) }
