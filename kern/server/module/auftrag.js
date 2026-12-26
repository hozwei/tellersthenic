// Stand und Ergebnis eigener Aufträge. Ein fremder oder ein Auftrag des Servers ist hier unbekannt.
import { Fehler } from '../hilfen.js'
import { spracheAus, t } from '../sprache.js'
import { ZEITEN } from '../auftrag.js'

const ID = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } }
const text = (mehr = {}) => ({ type: ['string', 'null'], ...mehr })

export default async function (app) {
  const { pool } = app

  app.get('/auftraege/:id', { config: { recht: 'angemeldet' }, schema: {
    summary: 'Stand eines eigenen Auftrags; das Ergebnis bleibt nach dem ersten Abholen noch 5 Minuten', params: ID,
    response: { 200: { type: 'object', properties: {
      id: { type: 'string' }, art: { type: 'string' }, stand: { type: 'string', enum: ['offen', 'laeuft', 'fertig', 'gescheitert', 'verfallen'] }, ergebnis: {}, fehler: text(), meldung: text(),
      anhang: { type: ['object', 'null'], properties: { name: { type: 'string' }, typ: { type: 'string' }, groesse: { type: 'integer' } } }, erstellt_am: { type: 'string' }
    } } }
  } }, async (req) => {
    const { rows: [a] } = await pool.query(`SELECT a.id, a.art, a.stand, a.fehler, a.erstellt_am, CASE WHEN a.verfaellt_am > now() THEN a.ergebnis END AS ergebnis, a.ergebnis IS NOT NULL AND a.verfaellt_am > now() AS hat,
        d.name, d.typ, octet_length(d.daten) AS groesse
      FROM auftrag a LEFT JOIN auftrag_anhang d ON d.auftrag_id = a.id AND d.rolle = 'ergebnis' AND d.verfaellt_am > now() WHERE a.id = $1 AND a.benutzer_id = $2`, [req.params.id, req.benutzer.id])
    if (!a) throw new Fehler(404, 'fehler.unbekannt')
    // Nicht sofort löschen: Geht die Antwort unterwegs verloren, fragt das Gerät noch einmal
    if (a.hat && req.method === 'GET') await pool.query('UPDATE auftrag SET verfaellt_am = LEAST(verfaellt_am, now() + make_interval(mins => $2)) WHERE id = $1', [a.id, ZEITEN.abgeholt])
    return { id: a.id, art: a.art, stand: a.stand, ergebnis: a.ergebnis, fehler: a.fehler, meldung: a.fehler && t(a.fehler, {}, spracheAus(req.headers['accept-language'])),
      anhang: a.name ? { name: a.name, typ: a.typ, groesse: a.groesse } : null, erstellt_am: a.erstellt_am.toISOString() }
  })

  app.get('/auftraege/:id/anhang', { config: { recht: 'angemeldet' }, schema: { summary: 'Datei eines eigenen Auftrags; ist sie ganz übertragen, löscht der Server sie', params: ID } }, async (req, reply) => {
    const { rows: [d] } = await pool.query(`SELECT d.name, d.typ, d.daten FROM auftrag a JOIN auftrag_anhang d ON d.auftrag_id = a.id AND d.rolle = 'ergebnis' AND d.verfaellt_am > now() WHERE a.id = $1 AND a.benutzer_id = $2`, [req.params.id, req.benutzer.id])
    if (!d) throw new Fehler(404, 'fehler.unbekannt')
    // „finish“ kommt nur, wenn alles hinausging, nicht bei einem Abbruch. Eine Frage nach den Kopfzeilen (HEAD) holt nichts ab
    if (req.method === 'GET') reply.raw.once('finish', () => {
      pool.query(`WITH weg AS (DELETE FROM auftrag_anhang WHERE auftrag_id = $1 AND rolle = 'ergebnis') UPDATE auftrag SET stand = 'verfallen', verfaellt_am = NULL WHERE id = $1 AND stand = 'fertig' AND ergebnis IS NULL`, [req.params.id])
        .catch(err => req.log.error({ code: err.code }, 'Anhang nach dem Abholen nicht gelöscht'))
    })
    return reply.type(d.typ).header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.name).replace(/['()*]/g, z => '%' + z.charCodeAt(0).toString(16).toUpperCase())}`).send(d.daten)
  })
}
