// Anmeldung über OpenID Connect (z. B. Nextcloud). Konten entstehen nur für Mitglieder der festgelegten Gruppe,
// immer mit Rolle „benutzer“. Lokale Konten werden nie automatisch verknüpft.
import * as client from 'openid-client'
import { Fehler, abgemeldetCookie, cookieNamen, cookieOptionen } from '../hilfen.js'
import { geraetPruefen } from '../anmeldeschutz.js'
import { personAnlegen } from '../person.js'
import { FRISCH_MIN, ereignis } from '../ereignis.js'
import { beginnen, protokoll } from './sitzung.js'

/** Zwischencookie für state, nonce und PKCE. */
function cookieName(e) { return cookieNamen(e, '_oidc') }

/** Gruppen aus einem Claim: Liste oder durch Komma getrennt (nicht an Leerzeichen: „Gäste sport“ ist eine Gruppe). */
export function gruppen(claims, name) {
  const w = claims?.[name]
  if (Array.isArray(w)) return w.map(String)
  if (typeof w === 'string') return w.split(',').map(g => g.trim()).filter(Boolean)
  return []
}

/** Aus einem Vorschlag einen gültigen, freien Benutzernamen machen. */
export async function freierName(db, vorschlag) {
  let basis = String(vorschlag || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/ß/g, 'ss').replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 32)
  if (basis.length < 2) basis = 'nutzer'
  for (let i = 0; i < 1000; i++) {
    const name = i ? `${basis}-${i + 1}` : basis
    const { rows } = await db.query('SELECT 1 FROM benutzer WHERE name = $1', [name])
    if (!rows.length) return name
  }
  throw new Error('kein freier Name')
}

/** Gilt eine verlangte Bestätigung? Dasselbe Konto beim Start, beim Anbieter und in der Sitzung; zeit: auth_time in Sekunden, höchstens 10 Minuten alt, oder null. */
export const bestaetigt = ({ konto, verlangt, sitzung, zeit }) => !!konto && konto === verlangt && konto === sitzung && (zeit === null || Date.now() / 1000 - zeit <= FRISCH_MIN * 60)

export default async function (app) {
  const { pool, e } = app
  if (!e.oidc) return
  const o = e.oidc
  const rueckruf = `${e.url}/api/v1/oidc/rueckruf`
  const COOKIE = cookieName(e)
  let konfig = null

  async function konfiguration() {
    if (konfig) return konfig
    const opts = o.unsicherHttp ? { execute: [client.allowInsecureRequests] } : undefined
    konfig = await client.discovery(new URL(o.aussteller), o.clientId, { client_secret: o.clientSecret, id_token_signed_response_alg: o.alg }, undefined, opts)
    // Signatur des ID-Tokens gegen die Schlüssel des Anbieters (JWKS) prüfen, nur mit dem festgelegten Verfahren (ASVS 9.1.1, 9.1.2)
    client.enableNonRepudiationChecks(konfig)
    return konfig
  }

  app.get('/oidc/start', { config: { recht: 'oeffentlich', rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { frisch: { const: '1', description: 'Neue Eingabe beim Anbieter verlangen; macht danach die vorhandene Sitzung für 10 Minuten frisch' } } } } }, async (req, reply) => {
    const frisch = req.query.frisch === '1'
    if (frisch && !req.benutzer) return reply.redirect('/anmelden', 302)
    // Nur aus der App selbst oder direkt aufgerufen, nicht von einer fremden Seite (stille Anmeldung; ASVS 7.6.2)
    if (req.headers['sec-fetch-site'] === 'cross-site') return reply.redirect('/anmelden', 302)
    let k
    try { k = await konfiguration() } catch (err) { req.log.error(err, 'OIDC-Discovery fehlgeschlagen'); throw new Fehler(502, 'oidc.nicht_erreichbar') }
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState()
    const nonce = client.randomNonce()
    const url = client.buildAuthorizationUrl(k, {
      redirect_uri: rueckruf, scope: o.scope, state, nonce,
      code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      ...(frisch ? { prompt: 'login', max_age: '0' } : req.cookies[abgemeldetCookie(e)] ? { prompt: 'login' } : {})
    })
    reply.setCookie(COOKIE, JSON.stringify({ verifier, state, nonce, ...(frisch ? { frisch: req.benutzer.id } : {}) }), {
      path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax', signed: true, maxAge: 600
    })
    return reply.redirect(url.href, 302)
  })

  app.get('/oidc/rueckruf', { config: { recht: 'oeffentlich', rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const fehlschlag = (grund) => reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax' }).redirect(`/anmelden?fehler=${grund}`, 302)
    const roh = req.cookies[COOKIE] && req.unsignCookie(req.cookies[COOKIE])
    if (!roh?.valid) return fehlschlag('oidc.ablauf')
    let gespeichert
    try { gespeichert = JSON.parse(roh.value) } catch { return fehlschlag('oidc.ablauf') }

    let claims, tokens
    try {
      const k = await konfiguration()
      const aktuell = new URL(req.url, e.url)
      tokens = await client.authorizationCodeGrant(k, aktuell, {
        pkceCodeVerifier: gespeichert.verifier, expectedState: gespeichert.state, expectedNonce: gespeichert.nonce, idTokenExpected: true
      })
      claims = tokens.claims()
      if (!gruppen(claims, o.gruppenClaim).length && tokens.access_token) {
        const info = await client.fetchUserInfo(k, tokens.access_token, claims.sub)
        claims = { ...info, ...claims, [o.gruppenClaim]: info[o.gruppenClaim] }
      }
    } catch (err) {
      req.log.warn({ sicherheit: 'anmeldung.fehlschlag', art: 'oidc', err: err.message }, 'OIDC-Rückruf abgelehnt')
      // Lehnt der Anbieter die erzwungene neue Anmeldung (prompt=login) ab, geht der nächste Versuch wieder ohne sie
      if (req.query.error) reply.clearCookie(abgemeldetCookie(e), cookieOptionen(e))
      return fehlschlag('oidc.fehler')
    }
    const aussteller = claims.iss
    const subjekt = String(claims.sub)
    if (!gruppen(claims, o.gruppenClaim).includes(o.gruppe)) {
      req.log.warn({ sicherheit: 'anmeldung.fehlschlag', art: 'oidc', grund: 'gruppe', subjekt }, 'OIDC-Anmeldung ohne Gruppe abgelehnt')
      return fehlschlag('oidc.keine_gruppe')
    }

    const { rows } = await pool.query(
      `SELECT b.id, b.aktiv, b.name FROM oidc_identitaet i JOIN benutzer b ON b.id = i.benutzer_id WHERE i.aussteller = $1 AND i.subjekt = $2`, [aussteller, subjekt])
    let id = rows[0]?.id, name = rows[0]?.name
    const deaktiviert = () => {
      req.log.warn({ sicherheit: 'anmeldung.fehlschlag', art: 'oidc', grund: 'deaktiviert', benutzer: id }, 'OIDC-Anmeldung eines deaktivierten Kontos')
      return fehlschlag('oidc.deaktiviert')
    }
    if (rows[0] && !rows[0].aktiv) return deaktiviert()
    if (gespeichert.frisch) {
      // Nur bestätigen: dasselbe Konto, dieselbe Sitzung, und die Eingabe gerade eben. Ohne auth_time bleibt nur, dass sie verlangt wurde
      const zeit = typeof claims.auth_time === 'number' ? claims.auth_time : null
      if (!bestaetigt({ konto: id, verlangt: gespeichert.frisch, sitzung: req.benutzer?.id, zeit })) {
        req.log.warn({ sicherheit: 'anmeldung.frisch_abgelehnt', benutzer: gespeichert.frisch }, 'Bestätigung über OIDC abgelehnt')
        return reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax' }).redirect('/?fehler=oidc.nicht_bestaetigt', 302)
      }
      await pool.query('UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1', [req.sitzungHash])
      if (zeit === null) await ereignis(pool, id, 'anmeldung.frisch_unbestaetigt')
      return reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax' }).redirect('/', 302)
    }
    if (!id) {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        await c.query('SELECT pg_advisory_xact_lock(74612028)')
        const nochmal = await c.query('SELECT i.benutzer_id, b.name FROM oidc_identitaet i JOIN benutzer b ON b.id = i.benutzer_id WHERE i.aussteller = $1 AND i.subjekt = $2', [aussteller, subjekt])
        id = nochmal.rows[0]?.benutzer_id
        name = nochmal.rows[0]?.name
        if (!id) {
          name = await freierName(c, claims.preferred_username || claims.email?.split('@')[0] || claims.name)
          const anzeige = String(claims.name || claims.preferred_username || name).slice(0, 80)
          const email = typeof claims.email === 'string' && claims.email.length <= 254 ? claims.email : null
          id = await personAnlegen(c, app.fach, { name, anzeigename: anzeige, email, rolle: 'benutzer' })
          await c.query('INSERT INTO oidc_identitaet (aussteller, subjekt, benutzer_id) VALUES ($1, $2, $3)', [aussteller, subjekt, id])
          await protokoll(c, null, 'benutzer.oidc_angelegt', id, { aussteller })
        }
        await c.query('COMMIT')
      } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err } finally { c.release() }
    }
    // Gerätekennung wie bei der Anmeldung mit Passwort: Eine zweite Anmeldung am selben Gerät ergibt kein neues Gerät
    if (!await beginnen(app, req, reply, id, 'oidc', { geraet: await geraetPruefen(pool, e, req, name) })) return deaktiviert()
    reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure: e.sicher, sameSite: 'lax' })
    reply.clearCookie(abgemeldetCookie(e), cookieOptionen(e))
    await protokoll(pool, id, 'anmeldung.erfolg', id, { art: 'oidc', adresse: req.ip })
    req.log.info({ sicherheit: 'anmeldung.erfolg', art: 'oidc', benutzer: id }, 'Angemeldet über OIDC')
    return reply.redirect('/', 302)
  })
}
