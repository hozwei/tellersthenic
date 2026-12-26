// Sitzungen anlegen, auflisten und beenden.
import { randomBytes } from 'node:crypto'
import { geraetMerken, geraetSetzen } from '../anmeldeschutz.js'
import { transaktion } from '../db.js'
import { ereignis, geraeteVergessen, hinweisen } from '../ereignis.js'
import { Fehler, SITZUNG_KURZ, cookieName, cookieOptionen, tokenHash } from '../hilfen.js'

/**
 * Legt eine Sitzung an. Gültig `e.sitzung.tage` ab der letzten Nutzung, höchstens bis zur harten Grenze: lokal `e.sitzung.maxTage`, über OIDC
 * `e.sitzung.oidcTage` (danach Anmeldung beim Anbieter, ASVS 7.6.1). frisch_am: Lokal kam gerade das Passwort; eine stille Anmeldung beim Anbieter
 * bestätigt nichts.
 * @param {any} c Transaktion, die das Konto schon geändert und damit gesperrt hat: Wer gerade das Passwort zurücksetzt, kommt davor oder beendet auch diese
 * @param {'lokal'|'oidc'} art
 * @param {Buffer|null} kennung Hash der Gerätekennung; ersetzt die Sitzung eine andere, deren Kennung: Das Gerät bleibt dasselbe
 * @returns {Promise<{hash: Buffer, token: string, tage: number}>} für sitzungMerken nach dem Festschreiben
 */
export async function anlegen(c, e, benutzerId, geraet, art, kennung) {
  const token = randomBytes(32).toString('base64url')
  const tage = art === 'oidc' ? e.sitzung.oidcTage : e.sitzung.maxTage
  await c.query('UPDATE benutzer SET letzte_anmeldung = now(), zuletzt_am = now() WHERE id = $1', [benutzerId])
  await c.query(
    `INSERT INTO sitzung (token_hash, benutzer_id, art, hart_bis, laeuft_ab, geraet, frisch_am, kennung)
     VALUES ($1, $2, $5, now() + make_interval(days => $6), now() + make_interval(days => LEAST($3, $6)), $4, CASE WHEN $5 = 'lokal' THEN now() END, $7)`,
    [tokenHash(token), benutzerId, e.sitzung.tage, geraet ? String(geraet).slice(0, 200) : null, art, tage, kennung])
  return { hash: tokenHash(token), token, tage }
}

/** Cookie der neuen Sitzung, erst nach dem Festschreiben: Scheitert es, behält der Browser die vorige. */
export function sitzungMerken(e, reply, { token, tage }) {
  reply.setCookie(cookieName(e), token, { ...cookieOptionen(e), maxAge: tage * 86400 })
}

/**
 * Beendet alle Sitzungen eines Benutzers, auf Wunsch außer einer, und seine persönlichen Schlüssel, die lesen dürfen: Sonst behielte ein Eindringling
 * seinen Zugang. Schlüssel, die nur liefern (Art geraet), laufen weiter.
 * @returns {Promise<Buffer[]>} Kennungen der Geräte, an denen eine endete
 */
export async function alleBeenden(db, benutzerId, ausserHash = null) {
  const { rows } = await db.query('DELETE FROM sitzung WHERE benutzer_id = $1 AND ($2::bytea IS NULL OR token_hash <> $2) RETURNING kennung', [benutzerId, ausserHash])
  await db.query(`DELETE FROM verbindung WHERE besitzer_id = $1 AND art = 'chat'`, [benutzerId])
  return rows.flatMap(z => z.kennung ?? [])
}

/** Jemand anderes hat Passwort oder zweiten Faktor zurückgesetzt: Kontoereignis, und ein Hinweis, falls ein Schlüssel weiterläuft. */
export async function zurueckgesetzt(db, benutzerId, art, von) {
  await ereignis(db, benutzerId, art, von)
  const { rows } = await db.query(`SELECT id FROM verbindung WHERE besitzer_id = $1 AND art = 'geraet' ORDER BY id`, [benutzerId])
  if (rows.length) await hinweisen(db, benutzerId, 'schluessel.laeuft_weiter', { schluessel: rows.map(z => z.id) })
}

/**
 * Neue Anmeldung in einer Transaktion: Gerätekennung, Sitzung und, wenn der Server das Gerät noch nicht kennt, Ereignis und Hinweis. Scheitert etwas davon,
 * bleibt nichts, auch kein Cookie: Sonst gälte das Gerät beim zweiten Versuch schon als bekannt. Eine vorhandene Sitzung dieses Browsers endet (auch
 * bei einem anderen Konto), ASVS 7.2.4.
 *
 * Zuerst kommt die Sperre des Kontos. Was vorher geprüft wurde, gilt danach vielleicht nicht mehr: Setzt jemand das Passwort zurück oder schaltet das
 * Konto ab, öffnet diese Anmeldung nichts.
 * @param {{geraet: Buffer|null, passwort?: string|null, schritt?: Buffer|null}} geprueft geraet: Kennung, die der Browser mitschickte; passwort: der
 *   gespeicherte Hash, zu dem das Passwort passte; schritt: Zwischenschritt, den der richtige Code verbraucht. Ein neues Passwort löscht ihn
 * @returns {Promise<boolean>} false: Konto oder Passwort sind inzwischen andere
 */
export async function beginnen(app, req, reply, benutzerId, art, geprueft) {
  const { e } = app, { geraet: vorhanden, passwort = null, schritt = null } = geprueft, browser = req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 200) : null
  const r = await transaktion(app.pool, async (c) => {
    if (!(await c.query('SELECT 1 FROM benutzer WHERE id = $1 AND aktiv AND ($2::text IS NULL OR passwort_hash = $2) FOR NO KEY UPDATE', [benutzerId, passwort])).rowCount) return null
    if (schritt && !(await c.query('DELETE FROM anmeldeschritt WHERE token_hash = $1', [schritt])).rowCount) throw new Fehler(401, 'anmeldung.schritt_abgelaufen')
    if (req.sitzungHash) await c.query('DELETE FROM sitzung WHERE token_hash = $1', [req.sitzungHash])
    const geraet = await geraetSetzen(c, e, req, benutzerId, vorhanden), sitzung = await anlegen(c, e, benutzerId, browser, art, geraet.kennung)
    if (geraet.cookie) await neuesGeraet(c, benutzerId, sitzung.hash, browser)
    return { sitzung, geraet }
  })
  if (!r) return false
  sitzungMerken(e, reply, r.sitzung)
  if (r.geraet.cookie) geraetMerken(e, reply, r.geraet.cookie)
  return true
}

/** Anmeldung an einem Gerät ohne Kennung. Die allererste eines Kontos ist kein Anlass für einen Hinweis. */
async function neuesGeraet(db, benutzerId, sitzung, geraet) {
  await ereignis(db, benutzerId, 'anmeldung.neu')
  if ((await db.query('SELECT 1 FROM anmeldegeraet WHERE benutzer_id = $1 AND laeuft_ab > now() OFFSET 1 LIMIT 1', [benutzerId])).rowCount) await hinweisen(db, benutzerId, 'anmeldung.neu', { geraet }, sitzung)
}

/** Sitzungen eines Benutzers; `id` ist die Kurzkennung. */
export async function liste(db, benutzerId, aktuellHash) {
  const { rows } = await db.query(
    `SELECT ${SITZUNG_KURZ} AS id, art, geraet, erstellt_am, zuletzt_am, laeuft_ab,
            token_hash = $2::bytea AS aktuell
       FROM sitzung WHERE benutzer_id = $1 AND laeuft_ab > now() ORDER BY zuletzt_am DESC`, [benutzerId, aktuellHash])
  return rows
}

/**
 * Führt fn(c, kennung) aus, wenn die eigene Sitzung unter der Sperre des Kontos noch besteht. Meldeten sich zwei Eindringlinge zugleich gegenseitig ab,
 * verschwänden sonst beide samt ihren Hinweisen. kennung: die des eigenen Geräts.
 */
const alsSitzung = (pool, benutzerId, hash, fn) => transaktion(pool, async (c) => {
  await c.query('SELECT 1 FROM benutzer WHERE id = $1 FOR NO KEY UPDATE', [benutzerId])
  const { rows: [ich] } = await c.query('SELECT kennung FROM sitzung WHERE token_hash = $1', [hash])
  if (!ich) throw new Fehler(401, 'fehler.nicht_angemeldet')
  return fn(c, ich.kennung)
})

/** Beendet eine Sitzung des Benutzers über ihre Kurz-ID; gibt zurück, ob es die aktuelle war, oder null. */
export const beenden = (pool, benutzerId, id, aktuellHash) => alsSitzung(pool, benutzerId, aktuellHash, async (c, eigenes) => {
  const { rows } = await c.query(
    `DELETE FROM sitzung WHERE benutzer_id = $1 AND substring(token_hash from 1 for 8) = decode($2, 'hex') RETURNING token_hash = $3::bytea AS aktuell, kennung`,
    [benutzerId, id, aktuellHash])
  await geraeteVergessen(c, benutzerId, { eigenes, kennungen: rows.flatMap(z => z.kennung ?? []), durch: aktuellHash })
  return rows.length ? rows.some(r => r.aktuell) : null
})

/** Meldet alle anderen Geräte ab, auch die, von denen gerade niemand angemeldet ist. */
export const andereBeenden = (pool, benutzerId, aktuellHash) => alsSitzung(pool, benutzerId, aktuellHash, async (c, eigenes) => {
  await alleBeenden(c, benutzerId, aktuellHash)
  await geraeteVergessen(c, benutzerId, { eigenes })
})

export async function protokoll(db, wer, aktion, ziel = null, angaben = {}) {
  await db.query('INSERT INTO protokoll (wer, aktion, ziel, angaben) VALUES ($1, $2, $3, $4)', [wer, aktion, ziel, angaben])
}
