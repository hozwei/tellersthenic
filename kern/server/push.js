// Meldungen auf Geräte (Web-Push): Verschlüsselung nach RFC 8291, Ausweis des Servers nach RFC 8292. Ohne Bibliothek, node:crypto kann alles.
//
// Den Text lesen nur der Server und das Gerät. Er steht aber auf dem Sperrbildschirm: Aufrufer schreiben ihn neutral, nie mit Werten.
import { ECDH, createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'
import { Fehler } from './hilfen.js'

/** abos: höchstens je Person; byte: höchstens so viel Klartext (4.096 Byte mit Kopf und Prüfwert); abgelehnt: so oft in Folge, dann ist das Abo wertlos. */
export const PUSH = { abos: 10, byte: 3993, abgelehnt: 3 }
const KURVE = 'prime256v1', b64 = (b) => Buffer.from(b).toString('base64url')
const hkdf = (geheimnis, salz, info, n) => Buffer.from(hkdfSync('sha256', geheimnis, salz, info, n))

/** Ist das ein Punkt auf der Kurve, unkomprimiert? */
export function punktGueltig(b) { try { return b.length === 65 && b[0] === 4 && ECDH.convertKey(b, KURVE).length === 65 } catch { return false } }

/**
 * Verschlüsselt eine Nachricht für ein Gerät (aes128gcm, ein Block).
 * @param {Buffer} klar
 * @param {Buffer} p256dh öffentlicher Schlüssel des Geräts
 * @param {Buffer} auth
 * @param {{salz?: Buffer, privat?: Buffer|null}} [fest] nur für den Testvektor der Norm
 */
export function verschluesseln(klar, p256dh, auth, { salz = randomBytes(16), privat = null } = {}) {
  if (klar.length > PUSH.byte) throw new Error(`Meldung zu lang: ${klar.length} Byte`)
  const eigen = createECDH(KURVE)
  if (privat) eigen.setPrivateKey(privat); else eigen.generateKeys()
  const oeffentlich = eigen.getPublicKey()
  const ikm = hkdf(eigen.computeSecret(p256dh), auth, Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, oeffentlich]), 32)
  const c = createCipheriv('aes-128-gcm', hkdf(ikm, salz, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salz, 'Content-Encoding: nonce\0', 12))
  const block = Buffer.alloc(4)
  block.writeUInt32BE(4096)
  // Die 2 am Ende heißt: letzter Block
  return Buffer.concat([salz, block, Buffer.from([oeffentlich.length]), oeffentlich, c.update(klar), c.update(Buffer.from([2])), c.final(), c.getAuthTag()])
}

/** Ausweis für einen Push-Dienst: JWT mit ES256, gültig 12 Stunden. */
export function ausweis(schluessel, adresse, kontakt, jetzt = Date.now()) {
  const teil = (o) => b64(JSON.stringify(o)), kopf = teil({ typ: 'JWT', alg: 'ES256' })
  const inhalt = teil({ aud: new URL(adresse).origin, exp: Math.floor(jetzt / 1000) + 12 * 3600, sub: kontakt.startsWith('https://') ? kontakt : 'mailto:' + kontakt })
  return `vapid t=${kopf}.${inhalt}.${b64(sign('sha256', Buffer.from(`${kopf}.${inhalt}`), { key: schluessel.privat, dsaEncoding: 'ieee-p1363' }))}, k=${schluessel.oeffentlich}`
}

function schluesselAus(privat) {
  const k = createECDH(KURVE)
  k.setPrivateKey(privat)
  const p = k.getPublicKey()
  return { oeffentlich: b64(p), privat: createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(p.subarray(1, 33)), y: b64(p.subarray(33)), d: b64(privat) } }) }
}

/**
 * Schlüssel, mit dem sich der Server bei den Push-Diensten ausweist. Entsteht beim ersten Mal, der private liegt verschlüsselt in der Datenbank. Passt er
 * nicht zu APP_GEHEIM_SCHLUESSEL (Sicherung von einem anderen Server), entsteht ein neuer. Bisherige Abos sind dann wertlos, die App legt neue an.
 */
export async function pushSchluessel(pool, geheim, log = null) {
  for (;;) {
    const alt = (await pool.query(`SELECT wert FROM einstellung WHERE schluessel = 'push'`)).rows[0]?.wert
    if (alt) {
      try { return schluesselAus(geheim.entschluesseln('push', 'server', Buffer.from(alt.privat, 'base64'))) } catch { log?.warn('Schlüssel für Meldungen nicht lesbar, es entsteht ein neuer') }
      await pool.query(`WITH weg AS (DELETE FROM einstellung WHERE schluessel = 'push' AND wert = $1 RETURNING 1) DELETE FROM push_abo WHERE EXISTS (SELECT 1 FROM weg)`, [JSON.stringify(alt)])
    }
    const neu = createECDH(KURVE)
    neu.generateKeys()
    const roh = neu.getPrivateKey(), privat = Buffer.concat([Buffer.alloc(32 - roh.length), roh])
    // Zwei Prozesse zugleich: Der erste gewinnt, beide lesen danach seinen
    await pool.query(`INSERT INTO einstellung (schluessel, wert) VALUES ('push', $1) ON CONFLICT DO NOTHING`, [JSON.stringify({ privat: geheim.verschluesseln('push', 'server', privat).toString('base64') })])
  }
}

/** Abos, deren Anmeldung noch gilt. */
const GUELTIG = `FROM push_abo p JOIN sitzung s ON s.token_hash = p.sitzung JOIN benutzer b ON b.id = p.benutzer_id WHERE s.laeuft_ab > now() AND b.aktiv AND b.loeschen_seit IS NULL`

/** Nach dem Senden darf keine Störung der Datenbank mehr nach außen dringen: Der Auftrag liefe noch einmal, und andere Geräte bekämen alles doppelt. */
const danach = (k, abfrage) => abfrage.catch(err => k.log.error({ auftrag: k.id, code: err.code }, 'Meldung: Stand nicht gespeichert'))

/**
 * Schickt eine Nachricht an ein Gerät.
 * @returns {Promise<'gesendet'|'weg'|'spaeter'|'abgelehnt'>} weg: Das Abo gibt es nicht mehr, es ist gelöscht
 */
async function senden(k, schluessel, abo, { spaetestens, eilig, ...inhalt }) {
  const rest = spaetestens ? Math.floor((new Date(spaetestens).getTime() - Date.now()) / 1000) : 24 * 3600
  let r
  try {
    r = await k.ausgang.abrufen('push', {
      url: abo.adresse, methode: 'POST', koerper: verschluesseln(Buffer.from(JSON.stringify(inhalt)), abo.p256dh, abo.auth),
      kopf: { authorization: ausweis(schluessel, abo.adresse, k.e.ausgang.kontakt), 'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: String(Math.max(0, rest)), urgency: eilig ? 'high' : 'normal', ...(inhalt.thema ? { topic: inhalt.thema } : {}) }
    })
  } catch (err) {
    if (!(err instanceof Fehler)) throw err
    return err.status >= 500 ? 'spaeter' : 'abgelehnt'
  }
  if (r.status >= 200 && r.status < 300) { if (abo.abgelehnt) await danach(k, k.pool.query('UPDATE push_abo SET abgelehnt = 0 WHERE id = $1', [abo.id])); return 'gesendet' }
  if (r.status === 404 || r.status === 410) { await danach(k, k.pool.query('DELETE FROM push_abo WHERE id = $1 AND adresse = $2', [abo.id, abo.adresse])); return 'weg' }
  if (r.status === 429 || r.status >= 500) return 'spaeter'
  // Der Dienst nimmt es nicht an, etwa nach einem Wechsel des Schlüssels: Es bleibt nicht für immer liegen. Die App legt beim nächsten Start ein neues an
  if ([400, 401, 403].includes(r.status)) await danach(k, k.pool.query('WITH n AS (UPDATE push_abo SET abgelehnt = abgelehnt + 1 WHERE id = $1 AND abgelehnt < $2 - 1 RETURNING 1) DELETE FROM push_abo WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM n)', [abo.id, PUSH.abgelehnt]))
  return 'abgelehnt'
}
/** Wechselt eine Sitzung ihr Token (neues Passwort, neuer zweiter Faktor), bleibt das Gerät dasselbe und behält sein Abo: vorher holen, mit der neuen Sitzung wieder anlegen. */
export const aboNehmen = async (c, sitzung) => (await c.query('DELETE FROM push_abo WHERE sitzung = $1 RETURNING *', [sitzung])).rows[0] ?? null
export async function aboGeben(c, abo, sitzung) { if (abo) await c.query('INSERT INTO push_abo (id, sitzung, benutzer_id, adresse, p256dh, auth, anlaesse, erneuert_am) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [abo.id, sitzung, abo.benutzer_id, abo.adresse, abo.p256dh, abo.auth, JSON.stringify(abo.anlaesse), abo.erneuert_am]) }
const zuSpaet = (n) => !!n.spaetestens && new Date(n.spaetestens).getTime() < Date.now()

/**
 * Meldung an alle Geräte einer Person, die diesen Anlass eingeschaltet haben. Aufruf aus einem Auftrag (k.melden). Ein Gerät, dessen Dienst gerade
 * nicht antwortet, bekommt sie eine Minute später noch einmal für sich.
 * @param {any} k Kontext des Auftrags (auftrag.js)
 * @param {{person?: string, anlass: string, titel: string, text?: string, ziel?: string, spaetestens?: Date|null, thema?: string|null, eilig?: boolean}} meldung
 *   ziel: Seite der App, beginnt mit #; spaetestens: danach entfällt sie; thema: ersetzt eine frühere mit demselben (höchstens 32 Zeichen, Buchstaben, Ziffern, - und _)
 */
export async function melden(k, { person = k.person, anlass, titel, text = '', ziel = '#start', spaetestens = null, thema = null, eilig = false }) {
  if (!k.anlaesse.includes(anlass)) throw new Error(`Anlass „${anlass}“ gibt es nicht`)
  if (!ziel.startsWith('#') || (thema && !/^[A-Za-z0-9_-]{1,32}$/.test(thema))) throw new Error('Meldung: ziel oder thema')
  const nachricht = { titel, text, ziel, thema, eilig, spaetestens: spaetestens && new Date(spaetestens).toISOString() }, zahl = { gesendet: 0, weg: 0, spaeter: 0, abgelehnt: 0 }
  if (zuSpaet(nachricht)) return zahl
  const { rows } = await k.pool.query(`SELECT p.id, p.adresse, p.p256dh, p.auth, p.abgelehnt ${GUELTIG} AND p.benutzer_id = $1 AND p.anlaesse ? $2`, [person, anlass])
  if (!rows.length) return zahl
  const schluessel = await pushSchluessel(k.pool, k.geheim, k.log)
  await Promise.all(rows.map(async (abo) => {
    const r = await senden(k, schluessel, abo, nachricht)
    zahl[r]++
    if (r === 'spaeter') await danach(k, k.einreihen({ art: 'kern.zustellen', person, daten: { abo: abo.id, nachricht }, faellig: new Date(Date.now() + 60_000) }))
  }))
  k.log.info({ auftrag: k.id, anlass, ...zahl }, 'Meldung')
  return zahl
}

/** Aufträge des Kerns: eine Meldung noch einmal an ein einzelnes Gerät. */
export const ARTEN = {
  'kern.zustellen': {
    platz: 'meldung', wiederholen: 2,
    async lauf(k) {
      if (zuSpaet(k.daten.nachricht)) return
      const abo = (await k.pool.query(`SELECT p.id, p.adresse, p.p256dh, p.auth, p.abgelehnt ${GUELTIG} AND p.id = $1`, [k.daten.abo])).rows[0]
      if (abo && await senden(k, await pushSchluessel(k.pool, k.geheim, k.log), abo, k.daten.nachricht) === 'spaeter') throw new Fehler(503, 'ausgang.nicht_erreichbar')
    }
  }
}
