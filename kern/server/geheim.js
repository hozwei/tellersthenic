// Verschlüsseln, was in der Datenbank liegen muss, aber niemand daraus lesen soll (Schlüssel des zweiten Faktors, später Zugänge zu anderen
// Diensten). AES-256-GCM. Der Hauptschlüssel APP_GEHEIM_SCHLUESSEL liegt außerhalb der Datenbank: Eine Sicherung oder ein Abzug allein
// verrät nichts. Deshalb gibt es keinen Ersatz aus der Datenbank; ohne ihn startet der Server nicht.
// - Je Zweck ein eigener, abgeleiteter Schlüssel (HKDF).
// - Zweck und Kennung der Zeile sind gebundene Angaben: Ein verschlüsselter Wert lässt sich weder in ein anderes Konto noch in ein anderes
//   Feld kopieren.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { MARKE } from '../../marke.js'

const FORMAT = 1
const angabe = (zweck, kennung) => Buffer.from(`${zweck}\0${kennung}`, 'utf8')

/** @typedef {ReturnType<typeof geheim>} Geheim */

/** @param {string} hauptschluessel mindestens 32 Zeichen (einstellungen.js prüft es) */
export function geheim(hauptschluessel) {
  if (typeof hauptschluessel !== 'string' || hauptschluessel.length < 32) throw new Error('APP_GEHEIM_SCHLUESSEL fehlt oder ist zu kurz')
  /** @type {Map<string, Buffer>} */
  const schluessel = new Map()
  /** Schlüssel für einen Zweck, 32 Byte. */
  function ableiten(zweck) {
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(zweck)) throw new Error('Zweck: ' + zweck)
    if (!schluessel.has(zweck)) schluessel.set(zweck, Buffer.from(hkdfSync('sha256', Buffer.from(hauptschluessel, 'utf8'), MARKE.salz, 'v1:' + zweck, 32)))
    return /** @type {Buffer} */ (schluessel.get(zweck))
  }
  return {
    ableiten,
    /** Ergebnis: Format (1 Byte) | IV (12) | Prüfwert (16) | Daten. */
    verschluesseln(zweck, kennung, klar) {
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', ableiten(zweck), iv)
      c.setAAD(angabe(zweck, kennung))
      const daten = Buffer.concat([c.update(klar), c.final()])
      return Buffer.concat([Buffer.from([FORMAT]), iv, c.getAuthTag(), daten])
    },
    /** Wirft, wenn Schlüssel, Zweck oder Kennung nicht passen oder der Wert verändert ist. */
    entschluesseln(zweck, kennung, blob) {
      if (!blob || blob.length < 29 || blob[0] !== FORMAT) throw new Error('unbekanntes Format')
      const d = createDecipheriv('aes-256-gcm', ableiten(zweck), blob.subarray(1, 13), { authTagLength: 16 })
      d.setAAD(angabe(zweck, kennung))
      d.setAuthTag(blob.subarray(13, 29))
      return Buffer.concat([d.update(blob.subarray(29)), d.final()])
    }
  }
}
