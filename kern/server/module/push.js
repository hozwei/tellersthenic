// Abo für Meldungen auf diesem Gerät. Es hängt an der Sitzung: Mit ihr endet es, und nach einer neuen Anmeldung legt die App es neu an.
import { transaktion } from '../db.js'
import { Fehler } from '../hilfen.js'
import { PUSH, punktGueltig, pushSchluessel } from '../push.js'

export default async function (app) {
  const { pool, fach } = app, rateLimit = { max: 30, timeWindow: '10 minutes' }
  let schluessel = null

  app.get('/push/schluessel', { config: { recht: 'angemeldet' }, schema: { summary: 'Öffentlicher Schlüssel des Servers für Meldungen und die Anlässe, die es gibt',
    response: { 200: { type: 'object', properties: { schluessel: { type: 'string' }, anlaesse: { type: 'array', items: { type: 'string' } } } } } } },
  async () => ({ schluessel: (schluessel ??= (await pushSchluessel(pool, app.geheim, app.log)).oeffentlich), anlaesse: fach.anlaesse }))

  app.put('/push/abo', { config: { recht: 'angemeldet', rateLimit }, schema: {
    summary: 'Meldungen auf diesem Gerät einschalten oder ändern; ersetzt sein bisheriges Abo',
    body: { type: 'object', required: ['adresse', 'schluessel', 'anlaesse'], additionalProperties: false, properties: {
      adresse: { type: 'string', maxLength: 1000 },
      schluessel: { type: 'object', required: ['p256dh', 'auth'], additionalProperties: false, properties: { p256dh: { type: 'string', pattern: '^[A-Za-z0-9_-]{87}=?$' }, auth: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}(==)?$' } } },
      anlaesse: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: { type: 'string', maxLength: 40 } }
    } },
    response: { 200: { type: 'object', properties: { bis: { type: 'string', description: 'Bis dahin kommen Meldungen, wenn die App nicht benutzt wird' } } } }
  } }, async (req) => {
    const { adresse, anlaesse } = req.body, p256dh = Buffer.from(req.body.schluessel.p256dh, 'base64url'), auth = Buffer.from(req.body.schluessel.auth, 'base64url')
    if (!app.ausgang.erlaubt('push', adresse)) throw new Fehler(400, 'push.dienst')
    if (!punktGueltig(p256dh) || auth.length !== 16 || !anlaesse.every(a => fach.anlaesse.includes(a))) throw new Fehler(400, 'fehler.eingabe')
    return transaktion(pool, async (c) => {
      await c.query('SELECT 1 FROM benutzer WHERE id = $1 FOR NO KEY UPDATE', [req.benutzer.id])
      // Dasselbe Gerät mit einer früheren Anmeldung, auch der eines anderen Kontos: Es bekommt nur noch Meldungen für dieses
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['push:' + adresse])
      await c.query('DELETE FROM push_abo WHERE adresse = $1 AND sitzung <> $2', [adresse, req.sitzungHash])
      const { rows: [s] } = await c.query(`INSERT INTO push_abo (sitzung, benutzer_id, adresse, p256dh, auth, anlaesse) SELECT token_hash, benutzer_id, $2, $3, $4, $5 FROM sitzung WHERE token_hash = $1
        ON CONFLICT (sitzung) DO UPDATE SET adresse = EXCLUDED.adresse, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, anlaesse = EXCLUDED.anlaesse, abgelehnt = 0, erneuert_am = now() RETURNING id, (SELECT laeuft_ab FROM sitzung WHERE token_hash = $1) AS bis`, [req.sitzungHash, adresse, p256dh, auth, JSON.stringify(anlaesse)])
      if (!s) throw new Fehler(401, 'fehler.nicht_angemeldet')
      // Zu viele: Das am längsten nicht erneuerte fällt weg. Die App erneuert ihres bei jedem Start
      await c.query('DELETE FROM push_abo WHERE id IN (SELECT id FROM push_abo WHERE benutzer_id = $1 AND id <> $2 ORDER BY erneuert_am DESC, id DESC OFFSET $3)', [req.benutzer.id, s.id, PUSH.abos - 1])
      return { bis: s.bis.toISOString() }
    })
  })

  app.delete('/push/abo', { config: { recht: 'angemeldet', rateLimit }, schema: { summary: 'Meldungen auf diesem Gerät ausschalten' } }, async (req, reply) => {
    await pool.query('DELETE FROM push_abo WHERE sitzung = $1', [req.sitzungHash])
    return reply.code(204).send()
  })
}
