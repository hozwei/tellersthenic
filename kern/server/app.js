// Baut den Fastify-Server: Sicherheitskopfzeilen, Sitzung, Rechte je Route, Module des Kerns und des Fachs, App-Dateien.
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import statisch from '@fastify/static'
import { BlockList, isIPv6 } from 'node:net'
import { adressSchluessel } from './anmeldeschutz.js'
import { Fehler, cookieName, tokenHash } from './hilfen.js'
import { existsSync } from 'node:fs'
import { antwortPacken } from './packen.js'
import { spracheAus, t } from './sprache.js'
import { totpPflicht } from './module/anmeldung.js'
import { geheim } from './geheim.js'
import { fachLesen } from './fach.js'
import anmeldung from './module/anmeldung.js'
import benutzer from './module/benutzer.js'
import oidc from './module/oidc.js'
import system from './module/system.js'
import abgleich from './module/abgleich.js'
import verbindung from './module/verbindung.js'
import haushalt from './module/haushalt.js'
import freigabe from './module/freigabe.js'
import auftrag from './module/auftrag.js'
import push from './module/push.js'
import { Auftraege } from './auftrag.js'
import { Ausgang } from './ausgang.js'
import { ZWECKE } from '../gemeinsam/bereiche.js'
import { mitgliedPruefen } from './rechte.js'
import { dokument } from './openapi.js'
import { VERSION } from './version.js'

export { Fehler }
export { VERSION } from './version.js'

/**
 * mitglied, verwalter: im Haushalt aus dem Pfad (:haushalt); person: sieht Bereiche einer anderen Person, dazu config.zweck.
 * Rechte einer Route (config.recht). Jede Route nennt eines, sonst startet der Server nicht: Eine Vorgabe wäre für irgendeine die falsche.
 */
export const RECHTE = ['oeffentlich', 'angemeldet', 'admin', 'mitglied', 'verwalter', 'person', 'verbindung']

/**
 * @param {import('./einstellungen.js').Einstellungen} e
 * @param {import('pg').Pool} pool
 * @param {any} fachRoh Übergabe des Fachs (fach.js)
 * @param {{logger?: any, ausgang?: any}} [mehr] ausgang: Netz für Tests (ausgang.js)
 */
export async function bauen(e, pool, fachRoh, { logger = true, ausgang = {} } = {}) {
  const fach = fachLesen(fachRoh)
  const app = Fastify({
    logger: logger && {
      ...(typeof logger === 'object' ? logger : {}),
      level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization'],
      // Nur das Muster der Route, nie die Adresse: Sie kann Kennungen, Tage und beim Rückruf des Anmeldedienstes den Code enthalten.
      serializers: { req: (/** @type {any} */ r) => ({ method: r.method, url: r.routeOptions?.url ?? '(unbekannt)', adresse: r.ip }) }
    },
    trustProxy: e.proxy.length ? e.proxy : false,
    bodyLimit: 256 * 1024,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allErrors: false },
      // ajv-formats lässt auch „urn:uuid:…“ zu; PostgreSQL kennt das nicht (22P02, also 500 statt 400).
      // Nur Kleinbuchstaben: Zwei Schreibweisen derselben Kennung wären sonst zwei verschiedene Werte
      onCreate: (ajv) => { ajv.addFormat('uuid', /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/) } }
  })
  app.decorate('e', e)
  app.decorate('pool', pool)
  app.decorate('fach', fach)
  app.decorate('geheim', geheim(e.geheimSchluessel))
  app.decorate('ausgang', new Ausgang(e, fach.ziele, { log: app.log, ...ausgang }))
  // Der Arbeiter läuft erst, wenn start.js ihn startet; anlegen lassen sich Aufträge vorher schon
  app.decorate('auftraege', new Auftraege({ pool, e, fach, geheim: app.geheim, ausgang: app.ausgang, log: app.log }))
  app.decorateRequest('benutzer', null)
  app.decorateRequest('sitzungHash', null)
  app.decorateRequest('sitzungArt', null)
  app.decorateRequest('verbindung', null)
  app.decorateRequest('freigabeGeprueft', false)

  await app.register(helmet, {
    contentSecurityPolicy: { directives: {
      'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'"], 'img-src': ["'self'", 'data:', 'blob:'],
      'font-src': ["'self'"], 'connect-src': ["'self'"], 'worker-src': ["'self'", 'blob:'], 'object-src': ["'none'"],
      'frame-ancestors': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'self'"],
      'upgrade-insecure-requests': e.sicher ? [] : null
    } },
    strictTransportSecurity: e.sicher ? { maxAge: 31536000 } : false,
    crossOriginEmbedderPolicy: false
  })
  // Kamera für Barcodes und Fotos, Bildschirm an beim Kochen; Mikrofon und Ort braucht die App nie
  app.addHook('onRequest', async (req, reply) => { reply.header('Permissions-Policy', 'camera=(self), screen-wake-lock=(self), microphone=(), geolocation=()') })
  await app.register(cookie, { secret: app.geheim.ableiten('cookie') })
  // Ratenbegrenzung je Adresse, IPv6 je /64
  await app.register(rateLimit, { global: false, keyGenerator: (req) => adressSchluessel(req.ip) })

  // Mit APP_PROXY nimmt die App Anfragen nur vom Reverse Proxy (und von 127.0.0.1 für den Healthcheck) an: kein
  // Klartext am Proxy und an TLS vorbei (ASVS 12.2.1). Ohne APP_PROXY Hinweis im Log, wenn X-Forwarded-For
  // ankommt (Ratenbegrenzung und Protokoll sähen sonst nur den Proxy).
  const proxyNetze = new BlockList()
  for (const p of e.proxy) {
    const [adresse, laenge] = p.split('/')
    const typ = isIPv6(adresse) ? 'ipv6' : 'ipv4'
    if (laenge) proxyNetze.addSubnet(adresse, Number(laenge), typ); else proxyNetze.addAddress(adresse, typ)
  }
  let gewarnt = 0
  app.addHook('onRequest', async (req) => {
    const roh = String(req.socket.remoteAddress || '')
    const quelle = /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(roh) ? roh.slice(7) : roh
    if (e.proxy.length) {
      if (quelle === '127.0.0.1' || quelle === '::1' || proxyNetze.check(quelle, isIPv6(quelle) ? 'ipv6' : 'ipv4')) return
      if (Date.now() - gewarnt > 60_000) { gewarnt = Date.now(); req.log.warn({ sicherheit: 'nicht_vom_proxy', quelle }, `Anfrage von ${quelle} abgelehnt: nicht in APP_PROXY`) }
      throw new Fehler(403, 'fehler.nur_proxy')
    }
    if (req.headers['x-forwarded-for'] && !gewarnt) {
      gewarnt = Date.now()
      req.log.warn({ quelle }, `X-Forwarded-For von ${quelle}, aber APP_PROXY ist leer: APP_PROXY auf die Adresse des Reverse Proxys setzen`)
    }
  })

  // CSRF: jede schreibende Anfrage nur von der eigenen Adresse. Geprüft wird jede Methode außer GET/HEAD/OPTIONS, nicht
  // nur Pfade, die roh mit /api/ beginnen: Der Router dekodiert den Pfad (/%61pi/… trifft /api/…).
  app.addHook('onRequest', async (req) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return
    // Schnittstelle der Verbindungen: Anmeldung nur mit Token im Kopf, Cookies gelten dort nicht (kein CSRF möglich).
    if (req.routeOptions.config?.recht === 'verbindung') return
    if (req.headers.origin !== e.url) throw new Fehler(403, 'fehler.herkunft')
  })

  // Sitzung lesen, wo sie gebraucht wird: App-Dateien sind öffentlich und kommen ohne die Datenbank aus.
  app.addHook('onRequest', async (req) => {
    const recht = req.routeOptions.config?.recht
    if (!recht || recht === 'verbindung' || (recht === 'oeffentlich' && !req.routeOptions.url?.startsWith('/api/'))) return
    const token = req.cookies[cookieName(e)]
    if (!token || token.length > 100) return
    const hash = tokenHash(token)
    const { rows } = await pool.query(
      `SELECT b.id, b.name, b.anzeigename, b.email, b.rolle, b.erster_admin, b.passwort_aendern, (b.passwort_hash IS NOT NULL) AS lokal,
              (b.totp_seit IS NOT NULL) AS totp, s.zuletzt_am, s.art
         FROM sitzung s JOIN benutzer b ON b.id = s.benutzer_id
        WHERE s.token_hash = $1 AND s.laeuft_ab > now() AND b.aktiv AND b.loeschen_seit IS NULL`, [hash])
    if (!rows[0]) return // Das wertlose Cookie bleibt: Eine späte Antwort löschte sonst das der nächsten Anmeldung
    const { zuletzt_am, art, ...b } = rows[0]
    req.benutzer = { ...b, totp_einrichten: totpPflicht(b, art) }
    req.sitzungHash = hash
    req.sitzungArt = art
    req.log = req.log.child({ benutzer: b.id })
    if (Date.now() - zuletzt_am.getTime() > 5 * 60_000) {
      await pool.query('UPDATE benutzer SET zuletzt_am = now() WHERE id = $1', [b.id])
      await pool.query(`UPDATE sitzung SET zuletzt_am = now(), laeuft_ab = LEAST(now() + make_interval(days => $2), hart_bis) WHERE token_hash = $1`,
        [hash, e.sitzung.tage])
    }
  })

  // Rechte je Route (RECHTE). Läuft vor der Prüfung der Eingaben, damit Unbefugte keine Auskunft über Schemas bekommen.
  // Ohne Recht ist hier nur eine Adresse, zu der es keine Route gibt (404).
  app.addHook('onRequest', async (req) => {
    const recht = req.routeOptions.config?.recht
    if (!recht || recht === 'oeffentlich') return
    // Verbindungen melden sich mit Token an; das prüft die Route selbst (preParsing), nach ihrer Ratenbegrenzung.
    if (recht === 'verbindung') return
    if (!req.benutzer) throw new Fehler(401, 'fehler.nicht_angemeldet')
    const cfg = /** @type {import('fastify').FastifyContextConfig} */ (req.routeOptions.config || {})
    if (req.benutzer.passwort_aendern && !cfg.trotzPasswortPflicht) throw new Fehler(403, 'fehler.passwort_aendern')
    // Zweiter Faktor fehlt (Sitzung mit lokalem Passwort): nur Einrichten, Konto, Sitzungen, Abmelden
    if (req.benutzer.totp_einrichten && !cfg.trotzPasswortPflicht && !cfg.trotzTotpPflicht) throw new Fehler(403, 'fehler.totp_einrichten')
    if (recht === 'admin' && req.benutzer.rolle !== 'admin') throw new Fehler(403, 'fehler.keine_rechte')
    if (recht === 'mitglied' || recht === 'verwalter') {
      const h = /** @type {any} */ (req.params).haushalt
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(h)) throw new Fehler(404, 'haushalt.kein_mitglied')
      await mitgliedPruefen(pool, h, req.benutzer.id, { verwalter: recht === 'verwalter', auchRuhend: cfg.auchRuhend })
    }
  })

  // Eine Route, die Daten einer anderen Person liefert, antwortet nur, wenn ihre Freigabe wirklich geprüft wurde (personPruefen, rechte.js)
  app.addHook('preSerialization', async (req, reply, inhalt) => {
    if (req.routeOptions.config?.recht === 'person' && reply.statusCode < 400 && !req.freigabeGeprueft) throw new Error(`${req.routeOptions.url}: Freigabe nicht geprüft`)
    return inhalt
  })

  app.setErrorHandler((/** @type {any} */ err, req, reply) => {
    const s = spracheAus(req.headers['accept-language'])
    // Abgelehnte Zugriffe als Warnung ins Log (ASVS 16.3.2)
    if (err instanceof Fehler && [401, 403, 429].includes(err.status)) req.log.warn({ sicherheit: err.schluessel, status: err.status, url: req.routeOptions.url }, 'Zugriff abgelehnt')
    else if (err.statusCode === 429) req.log.warn({ sicherheit: 'fehler.zu_viele', url: req.routeOptions.url }, 'Ratengrenze erreicht')
    if (err instanceof Fehler) return reply.code(err.status).send({ fehler: err.schluessel, meldung: t(err.schluessel, err.werte, s) })
    if (err.validation || ['22021', '22P05'].includes(err.code)) return reply.code(400).send({ fehler: 'fehler.eingabe', meldung: t('fehler.eingabe', {}, s) })
    if (err.statusCode === 429) return reply.code(429).send({ fehler: 'fehler.zu_viele', meldung: t('fehler.zu_viele', {}, s) })
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ fehler: 'fehler.anfrage', meldung: t('fehler.anfrage', {}, s) })
    // Datenfehler der Datenbank (SQLSTATE-Klasse 22: NUL im Text, UUID als urn:uuid:…, Datum außerhalb) sind Fehler der Eingabe
    if (/^22[0-9A-Z]{3}$/.test(String(err.code ?? ''))) {
      req.log.warn({ sqlstate: err.code, url: req.routeOptions.url }, 'Eingabe von der Datenbank abgelehnt')
      return reply.code(400).send({ fehler: 'fehler.eingabe', meldung: t('fehler.eingabe', {}, s) })
    }
    // Datenbank nicht erreichbar, fährt herunter oder hat keinen Platz mehr (Klassen 08, 53, 57P): Daran ist keine Eingabe schuld. Mit 503 versucht
    // die App es später noch einmal, statt nach dem Eintrag zu suchen, an dem der Server scheitert
    if (/^(08|53|57P)/.test(String(err.code ?? '')) || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH'].includes(err.code) || /^(Connection terminated|timeout exceeded when trying to connect)/.test(String(err.message))) {
      for (const k of ['detail', 'where', 'internalQuery']) delete err[k]
      req.log.error(err)
      return reply.code(503).send({ fehler: 'abgleich.besetzt', meldung: t('abgleich.besetzt', {}, s) })
    }
    // Fehler der Datenbank ohne den Inhalt der Zeile (detail: „Failing row contains (…)“, mit Passwort-Hash oder Notizen)
    for (const k of ['detail', 'where', 'internalQuery']) delete err[k]
    req.log.error(err)
    return reply.code(500).send({ fehler: 'fehler.intern', meldung: t('fehler.intern', {}, s) })
  })

  // Antworten der API sind persönlich: nicht speichern, außer die Route setzt selbst Cache-Control (OpenAPI). ASVS 14.3.2.
  app.addHook('onSend', async (req, reply, nutzlast) => {
    if (String(req.routeOptions.url || req.url).startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('Cache-Control', 'no-store')
    return nutzlast
  })
  app.addHook('onSend', antwortPacken)

  // Routen für die Beschreibung der Schnittstelle (OpenAPI) sammeln; die Schemas sind dieselben, die die Eingaben prüfen.
  // Die Dateien der App (statisch) sind öffentlich; jede andere Route nennt ihr Recht selbst.
  const web = fach.web && existsSync(fach.web) ? fach.web : null
  const routen = []
  app.addHook('onRoute', (r) => {
    const cfg = /** @type {any} */ (r.config ??= {})
    if (web && cfg.rootPath && cfg.recht === undefined) cfg.recht = 'oeffentlich'
    if (!RECHTE.includes(cfg.recht)) throw new Error(`Route ${r.method} ${r.url}: config.recht fehlt oder ist unbekannt (${cfg.recht})`)
    if (['mitglied', 'verwalter'].includes(cfg.recht) && !r.url.includes('/:haushalt')) throw new Error(`Route ${r.method} ${r.url}: ${cfg.recht} braucht :haushalt im Pfad`)
    if (cfg.recht === 'person' && !ZWECKE.includes(cfg.zweck)) throw new Error(`Route ${r.method} ${r.url}: config.zweck fehlt`)
    routen.push({ method: r.method, url: r.url, schema: r.schema, config: r.config })
  })
  app.decorate('routen', routen)

  await app.register(system, { prefix: '/api/v1' })
  await app.register(anmeldung, { prefix: '/api/v1' })
  await app.register(benutzer, { prefix: '/api/v1' })
  await app.register(oidc, { prefix: '/api/v1' })
  await app.register(abgleich, { prefix: '/api/v1' })
  await app.register(haushalt, { prefix: '/api/v1' })
  await app.register(freigabe, { prefix: '/api/v1' })
  await app.register(verbindung, { prefix: '/api/v1' })
  await app.register(auftrag, { prefix: '/api/v1' })
  await app.register(push, { prefix: '/api/v1' })
  for (const modul of fach.module) await app.register(modul, { prefix: '/api/v1' })
  // Öffentlich: Das Dokument beschreibt nur, was ohnehin im öffentlichen Quellcode steht, keine Daten der Installation.
  let openapi = null
  app.get('/api/v1/openapi.json', { config: { recht: 'oeffentlich' }, schema: { summary: 'Diese Beschreibung der Schnittstelle (OpenAPI 3.1)' } },
    async (req, reply) => reply.header('Cache-Control', 'no-cache').send(openapi ??= dokument(routen, VERSION, fach)))

  app.setNotFoundHandler((req, reply) => {
    const unbekannt = { fehler: 'fehler.unbekannt', meldung: t('fehler.unbekannt', {}, spracheAus(req.headers['accept-language'])) }
    // Rückfall auf die Startseite nur für Seiten. Eine fehlende Datei (alter Name nach einem Update) ist ein Fehler: Die Service Worker und
    // vorabLaden legten sonst die Startseite dauerhaft unter dem Namen der Datei ab.
    const pfad = req.url.split('?')[0]
    if (!reply.sendFile || pfad.startsWith('/api/') || /\.[a-z0-9]{1,12}$/i.test(pfad) || req.method !== 'GET') return reply.code(404).send(unbekannt)
    return reply.header('Cache-Control', 'no-cache').sendFile('index.html')
  })

  if (web) {
    await app.register(statisch, {
      // Texte liegen gepackt daneben (kern/web/bau.mjs: .br, .gz); ausgeliefert wird die Fassung, die der Browser annimmt.
      // index als Liste: Nur so findet das Modul die gepackte Startseite auch bei HEAD (Verfügbarkeitsprüfungen).
      root: web, index: ['index.html'], wildcard: false, preCompressed: true, globIgnore: ['**/*.{br,gz}'],
      setHeaders(reply, pfad) {
        if (/\.[0-9a-f]{12}(\.[a-z0-9]+)+$/.test(pfad)) reply.header('Cache-Control', 'public, max-age=31536000, immutable')
        else reply.header('Cache-Control', 'no-cache')
      }
    })
  }
  return app
}
