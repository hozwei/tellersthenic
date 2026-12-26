// Lokale Anmeldung, Abmeldung, eigenes Konto, Passwort ändern, eigene Sitzungen.
import { aboGeben, aboNehmen } from '../push.js'
import { Fehler, abgemeldetCookie, cookieName, cookieNamen, cookieOptionen, tokenHash } from '../hilfen.js'
import { hashen, pruefen, regelVerletzt, veraltet } from '../passwort.js'
import { alleBeenden, andereBeenden, anlegen, beenden, beginnen, liste, protokoll, sitzungMerken } from './sitzung.js'
import { erfolg, fehlversuch, geraetPruefen, nacheinander, sperrePruefen } from '../anmeldeschutz.js'
import { geraeteVergessen } from '../ereignis.js'
import * as totp from '../totp.js'
import { randomBytes } from 'node:crypto'
import { transaktion } from '../db.js'
import { MARKE } from '../../../marke.js'

export { sperrMinuten } from '../anmeldeschutz.js'

const ICH = {
  type: 'object',
  properties: {
    id: { type: 'string' }, name: { type: 'string' }, anzeigename: { type: 'string' }, email: { type: ['string', 'null'] },
    rolle: { type: 'string' }, erster_admin: { type: 'boolean' }, passwort_aendern: { type: 'boolean' }, lokal: { type: 'boolean' },
    totp: { type: 'boolean' }, totp_einrichten: { type: 'boolean' },
    anbieter: { type: ['string', 'null'], description: 'Name des Anmeldedienstes, wenn das Konto hier kein Passwort hat' },
    // nur nach richtigem Passwort bei eingerichtetem zweitem Faktor: weiter mit POST /anmeldung/code
    zweiter_faktor: { type: 'boolean' }
  }
}
const CODES = { type: 'object', properties: { wiederherstellung: { type: 'array', items: { type: 'string' } } } }

// Zwischenschritt der Anmeldung (Passwort richtig, Code fehlt): eigenes Cookie, 5 Minuten, nur für POST /anmeldung/code.
export const SCHRITT_MIN = 5
export const SCHRITT_FEHLER = 5
/** Ab so vielen falschen TOTP-Codes ohne vollständige Anmeldung gelten nur noch Wiederherstellungscodes (NIST SP 800-63B 5.2.2: höchstens 100). */
export const TOTP_HOECHSTENS = 50
/** Auf der Pflichtseite geht das Einrichten ohne erneutes Passwort nur in einer so jungen Sitzung (Minuten). */
export const FRISCH_MIN = 10
export function schrittCookie(e) { return cookieNamen(e, 'z') }
const schrittOptionen = (e) => ({ path: '/', httpOnly: true, secure: e.sicher, sameSite: /** @type {'strict'} */ ('strict') })

/** Angaben zum eigenen Konto wie im Sitzungs-Hook (app.js); art: Art der Sitzung. */
export async function ichLaden(db, id, art) {
  const { rows } = await db.query(`SELECT id, name, anzeigename, email, rolle, erster_admin, passwort_aendern, (passwort_hash IS NOT NULL) AS lokal,
    (totp_seit IS NOT NULL) AS totp FROM benutzer WHERE id = $1`, [id])
  const b = rows[0]
  return { ...b, totp_einrichten: totpPflicht(b, art) }
}
/** Pflicht zum Einrichten: Sitzung mit lokalem Passwort, Konto ohne zweiten Faktor. */
export function totpPflicht(b, art) { return Boolean(b.lokal && art === 'lokal' && !b.totp) }

/** Zehn neue Wiederherstellungscodes (die alten verfallen); gespeichert nur als Hash. */
async function neueCodes(db, id) {
  const codes = Array.from({ length: totp.CODES }, () => totp.wiederherstellungscode())
  await db.query('DELETE FROM totp_wiederherstellung WHERE benutzer_id = $1', [id])
  await db.query('INSERT INTO totp_wiederherstellung (benutzer_id, hash) SELECT $1, unnest($2::bytea[])', [id, codes.map(totp.codeHash)])
  return codes
}
const SITZUNG = {
  type: 'object',
  properties: {
    id: { type: 'string' }, art: { type: 'string' }, geraet: { type: ['string', 'null'] }, aktuell: { type: 'boolean' },
    erstellt_am: { type: 'string', format: 'date-time' }, zuletzt_am: { type: 'string', format: 'date-time' }, laeuft_ab: { type: 'string', format: 'date-time' }
  }
}

export default async function (app) {
  const { pool, e } = app
  const mitAnbieter = (b) => ({ ...b, anbieter: b.lokal ? null : e.oidc?.name ?? null })

  app.get('/anmeldung/optionen', { config: { recht: 'oeffentlich' },
    schema: { response: { 200: { type: 'object', properties: { oidc: { type: ['object', 'null'], properties: { name: { type: 'string' } } } } } } }
  }, async () => ({ oidc: e.oidc ? { name: e.oidc.name } : null }))

  app.post('/anmeldung', {
    config: { recht: 'oeffentlich', rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['name', 'passwort'], additionalProperties: false, properties: {
      name: { type: 'string', minLength: 1, maxLength: 40 }, passwort: { type: 'string', minLength: 1, maxLength: 200 } } },
      response: { 200: ICH } }
  }, async (req, reply) => {
    const name = req.body.name.trim().toLowerCase()
    return nacheinander('name:' + name, async () => {
      const geraet = await geraetPruefen(pool, e, req, name)
      await sperrePruefen(pool, name, geraet, req.log)
      const { rows } = await pool.query('SELECT id, passwort_hash, aktiv, einmal_bis, (totp_seit IS NOT NULL) AS totp FROM benutzer WHERE name = $1', [name])
      const b = rows[0]
      const ok = await pruefen(req.body.passwort, b?.passwort_hash, Boolean(geraet))
      if (!ok || !b.aktiv) {
        await fehlversuch(pool, name, req.ip, geraet)
        req.log.warn({ sicherheit: 'anmeldung.fehlschlag', art: 'lokal', bekannt: Boolean(b), ...(b ? { benutzer: b.id } : {}), mitGeraet: Boolean(geraet) }, 'Anmeldung abgelehnt')
        if (b) await protokoll(pool, null, 'anmeldung.fehlschlag', b.id, { art: 'lokal', adresse: req.ip })
        throw new Fehler(401, 'anmeldung.falsch')
      }
      if (b.einmal_bis && b.einmal_bis.getTime() < Date.now()) {
        req.log.warn({ sicherheit: 'anmeldung.einmal_abgelaufen', benutzer: b.id }, 'Einmalpasswort abgelaufen')
        throw new Fehler(401, 'anmeldung.einmal_abgelaufen')
      }
      let passwort = b.passwort_hash
      if (veraltet(passwort)) {
        const neu = await hashen(req.body.passwort)
        if ((await pool.query('UPDATE benutzer SET passwort_hash = $2 WHERE id = $1 AND passwort_hash = $3', [b.id, neu, passwort])).rowCount) passwort = neu
      }
      if (b.totp) {
        // Zweiter Faktor eingerichtet: erst der Code öffnet die Sitzung. Die Fehlversuche bleiben stehen, bis beides
        // stimmt (sonst ließe sich mit dem Passwort der Zähler für das Raten des Codes immer wieder leeren).
        const token = randomBytes(32).toString('base64url')
        await pool.query('DELETE FROM anmeldeschritt WHERE laeuft_ab < now()')
        // Nur zum geprüften Passwort: Setzt es gerade jemand zurück, wartet diese Zeile und entsteht dann nicht mehr
        const { rowCount } = await pool.query(`INSERT INTO anmeldeschritt (token_hash, benutzer_id, geraet, laeuft_ab) SELECT $1, id, $3, now() + make_interval(mins => $4) FROM benutzer WHERE id = $2 AND passwort_hash = $5 FOR SHARE`,
          [tokenHash(token), b.id, geraet, SCHRITT_MIN, passwort])
        if (!rowCount) throw ueberholt(req, b.id)
        reply.setCookie(schrittCookie(e), token, { ...schrittOptionen(e), maxAge: SCHRITT_MIN * 60 })
        req.log.info({ sicherheit: 'anmeldung.passwort_ok', benutzer: b.id }, 'Passwort richtig, zweiter Faktor fehlt')
        return { zweiter_faktor: true }
      }
      await erfolg(pool, name, geraet)
      return angemeldet(req, reply, b.id, { geraet, passwort }, { art: 'lokal', adresse: req.ip })
    })
  })

  /** Das Konto wurde gesperrt oder bekam ein neues Passwort, während diese Anmeldung lief. */
  function ueberholt(req, id) {
    req.log.warn({ sicherheit: 'anmeldung.fehlschlag', art: 'lokal', bekannt: true, benutzer: id, ueberholt: true }, 'Anmeldung überholt: Passwort oder Konto sind inzwischen geändert')
    return new Fehler(401, 'anmeldung.falsch')
  }

  /** Schließt die Anmeldung ab: neue Sitzung, Gerätekennung, Protokoll. geprueft: wie beginnen (sitzung.js). */
  async function angemeldet(req, reply, id, geprueft, angaben) {
    if (!await beginnen(app, req, reply, id, 'lokal', geprueft)) throw ueberholt(req, id)
    await protokoll(pool, id, 'anmeldung.erfolg', id, angaben)
    req.log.info({ sicherheit: 'anmeldung.erfolg', art: 'lokal', benutzer: id, zweiter_faktor: angaben.zweiter_faktor }, 'Angemeldet')
    return mitAnbieter(await ichLaden(pool, id, 'lokal'))
  }

  // Zweiter Schritt: TOTP-Code oder Wiederherstellungscode. Falsche Codes zählen in die Sperre wie falsche Passwörter;
  // nach 5 falschen Codes endet der Zwischenschritt (Passwort neu eingeben).
  app.post('/anmeldung/code', {
    config: { recht: 'oeffentlich', rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: { type: 'string', minLength: 6, maxLength: 40 } } },
      response: { 200: ICH } }
  }, async (req, reply) => {
    const roh = req.cookies?.[schrittCookie(e)]
    const schritt = roh && roh.length <= 100
      ? (await pool.query(`SELECT s.token_hash, s.benutzer_id, s.geraet, b.name FROM anmeldeschritt s JOIN benutzer b ON b.id = s.benutzer_id
          WHERE s.token_hash = $1 AND s.laeuft_ab > now() AND b.aktiv`, [tokenHash(roh)])).rows[0]
      : null
    if (!schritt) {
      reply.clearCookie(schrittCookie(e), schrittOptionen(e))
      throw new Fehler(401, 'anmeldung.schritt_abgelaufen')
    }
    return nacheinander('name:' + schritt.name, async () => {
      await sperrePruefen(pool, schritt.name, schritt.geraet, req.log)
      // im Lauf je Name frisch prüfen: eine gleichzeitige Anfrage kann den Schritt schon verbraucht haben
      if (!(await pool.query('SELECT 1 FROM anmeldeschritt WHERE token_hash = $1 AND laeuft_ab > now()', [schritt.token_hash])).rows[0]) {
        reply.clearCookie(schrittCookie(e), schrittOptionen(e))
        throw new Fehler(401, 'anmeldung.schritt_abgelaufen')
      }
      const { rows } = await pool.query('SELECT totp_schluessel, totp_schritt, totp_fehler FROM benutzer WHERE id = $1', [schritt.benutzer_id])
      const art = totp.istWiederherstellungscode(req.body.code) ? 'wiederherstellung' : 'totp'
      let ok = false
      if (art === 'wiederherstellung') {
        ok = (await pool.query('DELETE FROM totp_wiederherstellung WHERE benutzer_id = $1 AND hash = $2', [schritt.benutzer_id, totp.codeHash(req.body.code)])).rowCount === 1
      } else if (rows[0]?.totp_fehler >= TOTP_HOECHSTENS) {
        req.log.warn({ sicherheit: 'totp.gesperrt', benutzer: schritt.benutzer_id }, 'Zu viele falsche Codes: nur noch Wiederherstellungscodes')
      } else if (rows[0]?.totp_schluessel) {
        const s = totp.pruefen(totpSchluessel(schritt.benutzer_id, rows[0].totp_schluessel, req), req.body.code, rows[0].totp_schritt)
        // Zeitschritt nur vorwärts: derselbe Code gilt auch bei gleichzeitigen Anfragen nur einmal (ASVS 6.5.1)
        if (s !== null) ok = (await pool.query('UPDATE benutzer SET totp_schritt = $2 WHERE id = $1 AND (totp_schritt IS NULL OR totp_schritt < $2)', [schritt.benutzer_id, s])).rowCount === 1
      }
      if (!ok) {
        await fehlversuch(pool, schritt.name, req.ip, schritt.geraet)
        if (art === 'totp') await pool.query('UPDATE benutzer SET totp_fehler = totp_fehler + 1 WHERE id = $1', [schritt.benutzer_id])
        const { rows: f } = await pool.query('UPDATE anmeldeschritt SET fehler = fehler + 1 WHERE token_hash = $1 RETURNING fehler', [schritt.token_hash])
        if ((f[0]?.fehler ?? SCHRITT_FEHLER) >= SCHRITT_FEHLER) {
          await pool.query('DELETE FROM anmeldeschritt WHERE token_hash = $1', [schritt.token_hash])
          reply.clearCookie(schrittCookie(e), schrittOptionen(e))
        }
        req.log.warn({ sicherheit: 'anmeldung.code_falsch', benutzer: schritt.benutzer_id, art }, 'Zweiter Faktor falsch')
        await protokoll(pool, null, 'anmeldung.fehlschlag', schritt.benutzer_id, { art: 'lokal', zweiter_faktor: art, adresse: req.ip })
        throw new Fehler(401, (rows[0]?.totp_fehler ?? 0) + (art === 'totp' ? 1 : 0) >= TOTP_HOECHSTENS ? 'anmeldung.totp_gesperrt' : 'anmeldung.code_falsch')
      }
      reply.clearCookie(schrittCookie(e), schrittOptionen(e))
      await pool.query('UPDATE benutzer SET totp_fehler = 0 WHERE id = $1', [schritt.benutzer_id])
      await erfolg(pool, schritt.name, schritt.geraet)
      if (art === 'wiederherstellung') req.log.warn({ sicherheit: 'totp.wiederherstellung_benutzt', benutzer: schritt.benutzer_id }, 'Wiederherstellungscode benutzt')
      return angemeldet(req, reply, schritt.benutzer_id, { geraet: schritt.geraet, schritt: schritt.token_hash }, { art: 'lokal', zweiter_faktor: art, adresse: req.ip })
    })
  })

  /** Entschlüsselter TOTP-Schlüssel; passt der Schlüssel nicht (APP_GEHEIM_SCHLUESSEL geändert), klarer Fehler im Log. */
  function totpSchluessel(id, blob, req) {
    try { return app.geheim.entschluesseln('totp', id, blob) } catch {
      req.log.error({ sicherheit: 'totp.entschluesseln', benutzer: id }, 'TOTP-Schlüssel nicht lesbar (APP_GEHEIM_SCHLUESSEL geändert?). Zweiten Faktor zurücksetzen: Befehl totp-zuruecksetzen <name>')
      throw new Fehler(500, 'fehler.intern')
    }
  }

  app.post('/abmeldung', { config: { recht: 'oeffentlich' } }, async (req, reply) => {
    if (req.sitzungHash) {
      await pool.query('DELETE FROM sitzung WHERE token_hash = $1', [req.sitzungHash])
      await protokoll(pool, req.benutzer.id, 'abmeldung', req.benutzer.id)
      req.log.info({ sicherheit: 'abmeldung', benutzer: req.benutzer.id }, 'Abgemeldet')
    }
    // Der Anmeldedienst fragt danach wieder nach dem Passwort. Auch beim zweiten Mal, wenn die Antwort des ersten verloren ging: Dann gibt es die Sitzung nicht
    // mehr, und niemand weiß, wie sie begann
    if (e.oidc && req.sitzungArt !== 'lokal') reply.setCookie(abgemeldetCookie(e), '1', { ...cookieOptionen(e), maxAge: 365 * 86400 })
    // Das Cookie der Sitzung bleibt stehen (ebenso app.js): Es ist wertlos, und eine Antwort, die erst nach der nächsten Anmeldung ankommt, löschte deren
    return { ok: true }
  })

  app.get('/ich', { config: { recht: 'angemeldet', trotzPasswortPflicht: true }, schema: { response: { 200: ICH } } }, async (req) => mitAnbieter(req.benutzer))

  /**
   * Prüft das Passwort des angemeldeten Kontos vor einer Änderung der Anmeldedaten. Ein falsches Passwort zählt wie ein
   * Fehlversuch bei der Anmeldung (ASVS 6.3.1). fn läuft danach im selben Lauf je Name.
   */
  async function mitPasswort(req, passwort, fehlerSchluessel, fn) {
    const b = req.benutzer
    return nacheinander('name:' + b.name, async () => {
      const geraet = await geraetPruefen(pool, e, req, b.name)
      await sperrePruefen(pool, b.name, geraet, req.log)
      const { rows } = await pool.query('SELECT passwort_hash FROM benutzer WHERE id = $1', [b.id])
      if (!(await pruefen(passwort, rows[0].passwort_hash, true))) {
        await fehlversuch(pool, b.name, req.ip, geraet)
        req.log.warn({ sicherheit: 'passwort.alt_falsch', benutzer: b.id }, 'Falsches Passwort bei einer Änderung der Anmeldedaten')
        throw new Fehler(400, fehlerSchluessel)
      }
      await erfolg(pool, b.name, geraet)
      return fn(rows[0].passwort_hash)
    })
  }

  /**
   * Ein neues Passwort oder ein neuer zweiter Faktor meldet alle Geräte ab und beantwortet damit auch „Warst du das?“ zu denen, die sich vorher selbst
   * abgemeldet haben. pflicht: Ein Admin hat zurückgesetzt, und die Person muss erst neu einrichten. Was bis dahin geschah, hat sie noch nicht gesehen: Dann
   * gilt es nur für die, die sie eben selbst abmeldet.
   */
  async function abmelden(c, id, eigenes, pflicht) { const beendet = await alleBeenden(c, id); await geraeteVergessen(c, id, { eigenes, kennungen: pflicht ? beendet : null }) }

  app.post('/ich/passwort', {
    config: { recht: 'angemeldet', trotzPasswortPflicht: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['alt', 'neu'], additionalProperties: false, properties: {
      alt: { type: 'string', minLength: 1, maxLength: 200 }, neu: { type: 'string', minLength: 1, maxLength: 200 } } } }
  }, async (req, reply) => {
    const b = req.benutzer
    if (!b.lokal) throw new Fehler(400, 'passwort.nur_lokal')
    return mitPasswort(req, req.body.alt, 'passwort.alt_falsch', async (altHash) => {
      const fehler = regelVerletzt(req.body.neu, [b.name, b.anzeigename, b.email])
      if (fehler) throw new Fehler(400, fehler)
      if (req.body.neu === req.body.alt) throw new Fehler(400, 'passwort.gleich')
      const hash = await hashen(req.body.neu)
      // alle Sitzungen und offenen Anmeldeschritte (mit dem alten Passwort begonnen) beenden und eine neue Sitzung für
      // dieses Gerät (gleiche Art wie bisher), in einer Transaktion: Setzt danach ein Admin das Passwort zurück, endet auch die
      const neu = await transaktion(pool, async (c) => {
        const r = await c.query('UPDATE benutzer SET passwort_hash = $2, passwort_aendern = false, einmal_bis = NULL WHERE id = $1 AND passwort_hash = $3', [b.id, hash, altHash])
        if (r.rowCount !== 1) throw new Fehler(409, 'passwort.alt_falsch')
        const abo = await aboNehmen(c, req.sitzungHash), { rows: [alt] } = await c.query('DELETE FROM sitzung WHERE token_hash = $1 RETURNING kennung', [req.sitzungHash])
        if (!alt) throw new Fehler(401, 'fehler.nicht_angemeldet')
        await c.query('DELETE FROM anmeldeschritt WHERE benutzer_id = $1', [b.id])
        await abmelden(c, b.id, alt.kennung, b.passwort_aendern)
        const neu = await anlegen(c, e, b.id, req.headers['user-agent'], req.sitzungArt, alt.kennung)
        await aboGeben(c, abo, neu.hash)
        return neu
      })
      sitzungMerken(e, reply, neu)
      await protokoll(pool, b.id, 'passwort.geaendert', b.id)
      req.log.info({ sicherheit: 'passwort.geaendert', benutzer: b.id }, 'Passwort geändert')
      return { ok: true }
    })
  })

  // Vor Heiklem (neue Schlüssel, neue Freigaben): Das Passwort macht diese Sitzung für 10 Minuten frisch. Konten über OIDC: /oidc/start?frisch=1
  app.post('/ich/bestaetigen', {
    config: { recht: 'angemeldet', rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { summary: 'Passwort noch einmal eingeben, macht die Sitzung für 10 Minuten frisch', body: { type: 'object', required: ['passwort'], additionalProperties: false, properties: { passwort: { type: 'string', minLength: 1, maxLength: 200 } } } }
  }, async (req) => {
    if (!req.benutzer.lokal) throw new Fehler(400, 'passwort.nur_lokal')
    return mitPasswort(req, req.body.passwort, 'totp.passwort_falsch', async () => {
      if (!(await pool.query('UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1', [req.sitzungHash])).rowCount) throw new Fehler(401, 'fehler.nicht_angemeldet')
      return { ok: true }
    })
  })

  // Zweiter Faktor (TOTP). Einrichten geht auf der Pflichtseite ohne erneutes Passwort (es wurde in dieser Sitzung gerade
  // eingegeben, höchstens FRISCH_MIN Minuten alt); sonst nur mit dem Passwort.
  app.get('/ich/totp', {
    config: { recht: 'angemeldet', trotzTotpPflicht: true },
    schema: { response: { 200: { type: 'object', properties: { eingerichtet: { type: 'boolean' }, seit: { type: ['string', 'null'], format: 'date-time' }, codes: { type: 'integer' } } } } }
  }, async (req) => {
    const { rows } = await pool.query(`SELECT totp_seit, (SELECT count(*)::int FROM totp_wiederherstellung w WHERE w.benutzer_id = b.id) AS codes FROM benutzer b WHERE id = $1`, [req.benutzer.id])
    return { eingerichtet: Boolean(rows[0].totp_seit), seit: rows[0].totp_seit, codes: rows[0].codes }
  })

  app.post('/ich/totp/start', {
    config: { recht: 'angemeldet', trotzTotpPflicht: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', additionalProperties: false, properties: { passwort: { type: 'string', minLength: 1, maxLength: 200 } } },
      response: { 200: { type: 'object', properties: { schluessel: { type: 'string' }, uri: { type: 'string' } } } } }
  }, async (req) => {
    const b = req.benutzer
    if (!b.lokal) throw new Fehler(400, 'passwort.nur_lokal')
    const starten = async () => {
      const k = totp.neuerSchluessel()
      await pool.query(`UPDATE benutzer SET totp_neu = $2, totp_neu_bis = now() + interval '15 minutes' WHERE id = $1`, [b.id, app.geheim.verschluesseln('totp', b.id, k)])
      return { schluessel: totp.base32(k).match(/.{1,4}/g).join(' '), uri: totp.uri(k, MARKE.name, `${b.name}@${new URL(e.url).host}`) }
    }
    // ohne Passwort nur auf der Pflichtseite und nur in einer frischen Sitzung: Wer nur ein altes Sitzungscookie hat,
    // kann keinen eigenen Faktor an das Konto binden
    const { rows: s } = await pool.query(`SELECT erstellt_am > now() - make_interval(mins => $2) AS frisch FROM sitzung WHERE token_hash = $1`, [req.sitzungHash, FRISCH_MIN])
    if (b.totp_einrichten && s[0]?.frisch) return starten()
    if (!req.body?.passwort) throw new Fehler(400, 'totp.passwort_noetig')
    return mitPasswort(req, req.body.passwort, 'totp.passwort_falsch', starten)
  })

  app.post('/ich/totp/bestaetigen', {
    config: { recht: 'angemeldet', trotzTotpPflicht: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: { type: 'string', minLength: 6, maxLength: 10 } } },
      response: { 200: CODES } }
  }, async (req, reply) => {
    const b = req.benutzer
    return nacheinander('name:' + b.name, async () => {
      const { rows } = await pool.query('SELECT totp_neu FROM benutzer WHERE id = $1 AND totp_neu_bis > now()', [b.id])
      if (!rows[0]?.totp_neu) throw new Fehler(400, 'totp.einrichtung_abgelaufen')
      const s = totp.pruefen(totpSchluessel(b.id, rows[0].totp_neu, req), req.body.code)
      if (s === null) {
        req.log.warn({ sicherheit: 'totp.bestaetigung_falsch', benutzer: b.id }, 'Code bei der Einrichtung falsch')
        throw new Fehler(400, 'totp.code_falsch')
      }
      const { codes, neu } = await transaktion(pool, async (c) => {
        const r = await c.query(`UPDATE benutzer SET totp_schluessel = totp_neu, totp_seit = now(), totp_schritt = $2, totp_fehler = 0, totp_neu = NULL, totp_neu_bis = NULL WHERE id = $1 AND totp_neu = $3`, [b.id, s, rows[0].totp_neu])
        if (r.rowCount !== 1) throw new Fehler(400, 'totp.einrichtung_abgelaufen')
        const abo = await aboNehmen(c, req.sitzungHash), { rows: [alt] } = await c.query('DELETE FROM sitzung WHERE token_hash = $1 RETURNING kennung', [req.sitzungHash])
        if (!alt) throw new Fehler(401, 'fehler.nicht_angemeldet')
        const codes = await neueCodes(c, b.id)
        // Mit dem neuen Faktor enden alle Sitzungen; dieses Gerät bekommt eine neue (ASVS 7.2.4)
        await abmelden(c, b.id, alt.kennung, b.totp_einrichten)
        await protokoll(c, b.id, b.totp ? 'totp.neu_eingerichtet' : 'totp.eingerichtet', b.id)
        const neu = await anlegen(c, e, b.id, req.headers['user-agent'], req.sitzungArt, alt.kennung)
        await aboGeben(c, abo, neu.hash)
        return { codes, neu }
      })
      sitzungMerken(e, reply, neu)
      req.log.info({ sicherheit: 'totp.eingerichtet', benutzer: b.id }, 'Zweiter Faktor eingerichtet')
      return { wiederherstellung: codes }
    })
  })

  app.post('/ich/totp/codes', {
    config: { recht: 'angemeldet', rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['passwort'], additionalProperties: false, properties: { passwort: { type: 'string', minLength: 1, maxLength: 200 } } },
      response: { 200: CODES } }
  }, async (req) => {
    const b = req.benutzer
    if (!b.totp) throw new Fehler(400, 'totp.nicht_eingerichtet')
    return mitPasswort(req, req.body.passwort, 'totp.passwort_falsch', async () => {
      const codes = await transaktion(pool, (c) => neueCodes(c, b.id))
      await protokoll(pool, b.id, 'totp.neue_codes', b.id)
      req.log.info({ sicherheit: 'totp.neue_codes', benutzer: b.id }, 'Neue Wiederherstellungscodes')
      return { wiederherstellung: codes }
    })
  })

  // Eigene Sitzungen ansehen und beenden (ASVS 7.5.2). Auch für Konten nur mit OIDC.
  app.get('/ich/sitzungen', { config: { recht: 'angemeldet', trotzPasswortPflicht: true }, schema: { response: { 200: { type: 'array', items: SITZUNG } } } },
    async (req) => liste(pool, req.benutzer.id, req.sitzungHash))

  app.delete('/ich/sitzungen/:id', {
    config: { recht: 'angemeldet', trotzPasswortPflicht: true },
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[0-9a-f]{16}$' } } } }
  }, async (req, reply) => {
    const aktuell = await beenden(pool, req.benutzer.id, req.params.id, req.sitzungHash)
    if (aktuell === null) throw new Fehler(404, 'sitzung.unbekannt')
    await protokoll(pool, req.benutzer.id, 'sitzung.beendet', req.benutzer.id)
    if (aktuell) reply.clearCookie(cookieName(e), cookieOptionen(e))
    reply.code(204)
  })

  app.post('/ich/sitzungen/andere-beenden', { config: { recht: 'angemeldet', trotzPasswortPflicht: true } }, async (req) => {
    await andereBeenden(pool, req.benutzer.id, req.sitzungHash)
    await protokoll(pool, req.benutzer.id, 'sitzung.andere_beendet', req.benutzer.id)
    return { ok: true }
  })
}
