// Verbindungen zu anderen Apps, ab Werk aus. Admins legen eine Verbindung an (Name, Richtung, Personen), sehen das Token genau einmal, schalten sie
// ein und aus, erneuern das Token oder löschen sie; persönliche Schlüssel (geraet, chat) sehen sie hier nicht. Die andere App (Art app) meldet sich mit
// „Authorization: Bearer <token>“ an und gleicht über dieselben Änderungsnummern ab wie die eigene, aber nur im Strom ich. Welche Bereiche und Felder
// hinausgehen, entscheidet allein die Freigabe der Person mit Zweck app; die Zuordnung durch den Admin engt nur weiter ein. Geschriebenes trägt die Herkunft verbindung:<id>; Konflikte laufen wie im Abgleich, nichts geht verloren.
// Cookies gelten hier nicht, deshalb auch keine Prüfung der Herkunft (Origin); jeder Zugriff mit Daten steht im Protokoll.
import { transaktion } from '../db.js'
import { auszug } from '../../gemeinsam/bereiche.js'
import { Fehler } from '../hilfen.js'
import { freiJeBereich, schreibgrenze } from '../rechte.js'
import { neuesToken, verbindungLesen } from '../schluessel.js'
import { protokoll } from './sitzung.js'
import { stromVon } from '../abgleich.js'
import { imSchnappschuss, mitSperren } from '../sperren.js'
import { NUMMER, UUID, doppeltePruefen, korbSchema } from './abgleich.js'

const ID = { type: 'object', required: ['id'], additionalProperties: false, properties: { id: UUID } }
const NAME = { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' }
/** Arten, die ein Admin verwaltet. */
const ART = { enum: ['haus', 'app'] }
const RICHTUNG = { enum: ['lesen', 'schreiben', 'beide'] }
const BENUTZER_IDS = { type: 'array', maxItems: 500, uniqueItems: true, items: UUID }
const PERSON = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, anzeigename: { type: 'string' } } }
const VERBINDUNG = {
  type: 'object', properties: {
    id: { type: 'string' }, name: { type: 'string' }, art: { type: 'string' }, aktiv: { type: 'boolean' }, richtung: { type: 'string' }, token_anfang: { type: 'string' },
    erstellt_am: { type: 'string', format: 'date-time' }, letzter_abgleich: { type: ['string', 'null'], format: 'date-time' },
    token_von: { type: ['string', 'null'] }, benutzer: { type: 'array', items: PERSON }
  }
}
const ZEILE = {
  type: 'object', properties: {
    tabelle: { type: 'string' }, id: { type: 'string' }, version: { type: 'integer' }, aenderung_nr: { type: 'integer' },
    geloescht: { type: 'boolean' }, geaendert_geraet: { type: ['string', 'null'] }, herkunft: { type: 'string' },
    daten: { type: ['object', 'null'], additionalProperties: true }
  }
}
const ERGEBNIS = { type: 'object', properties: {
  tabelle: { type: 'string' }, id: { type: 'string' }, status: { type: 'string' }, fehler: { type: 'string' },
  gewinner: { enum: ['geraet', 'server'], description: 'Bei gleichzeitiger Änderung: welche Fassung gilt (geraet = die gesendete, server = die gespeicherte).' },
  zeile: { ...ZEILE, type: ['object', 'null'] } } }

async function liste(db, id = null) {
  const { rows } = await db.query(
    `SELECT v.id, v.name, v.art, v.aktiv, v.richtung, v.token_anfang, v.erstellt_am, v.letzter_abgleich, a.name AS token_von,
            COALESCE(json_agg(json_build_object('id', b.id, 'name', b.name, 'anzeigename', b.anzeigename) ORDER BY b.name) FILTER (WHERE b.id IS NOT NULL), '[]') AS benutzer
       FROM verbindung v LEFT JOIN verbindung_benutzer vb ON vb.verbindung_id = v.id LEFT JOIN benutzer b ON b.id = vb.benutzer_id
       LEFT JOIN benutzer a ON a.id = v.erstellt_von
      WHERE v.besitzer_id IS NULL AND ($1::uuid IS NULL OR v.id = $1) GROUP BY v.id, a.name ORDER BY v.name`, [id])
  return rows
}

async function benutzerSetzen(c, id, ids) {
  if (ids.length && (await c.query('SELECT count(*)::int AS n FROM benutzer WHERE id = ANY($1)', [ids])).rows[0].n !== ids.length)
    throw new Fehler(400, 'benutzer.unbekannt')
  await c.query('DELETE FROM verbindung_benutzer WHERE verbindung_id = $1', [id])
  if (ids.length) await c.query('INSERT INTO verbindung_benutzer (verbindung_id, benutzer_id) SELECT $1, unnest($2::uuid[])', [id, ids])
}

/** Zeile ohne Inhalt für Verbindungen, die nur schreiben: Kennung, Version und Zeiten reichen, um eine Änderung zu wiederholen. */
const ohneInhalt = ({ daten, ...z }) => z

export default async function (app) {
  const { pool, fach } = app, abgleich = fach.abgleich
  const { schreiben: SCHREIBEN } = fach.verbindungsarten.app, { bereiche } = abgleich
  /** Tabellen, aus denen eine Verbindung überhaupt etwas bekommen kann: Bereiche mit Zweck app, nur der Strom ich. */
  const LESETABELLEN = abgleich.namen.filter(t => abgleich.tabellen.get(t).strom === 'ich' && Object.values(bereiche).some(b => Object.hasOwn(b.zwecke, 'app') && Object.hasOwn(b.tabellen, t)))

  /** Herkunft ohne Personen: Wer für jemanden eingetragen hat, geht die andere App nichts an. */
  const herkunft = (h) => (h.startsWith('person:') ? 'app' : h)
  /** Zeile des Abgleichs → Form für die Verbindung, null: gehört zu keinem freigegebenen Bereich. Gelöschte kommen ohne Inhalt. */
  function fuerVerbindung(frei, tabelle, z) {
    const daten = auszug(bereiche, 'app', frei, tabelle, abgleich.inhalt(tabelle, z))
    if (!daten || abgleich.tabellen.get(tabelle).strom !== 'ich') return null
    const { erstellt_von, geaendert_von, ...aus } = abgleich.ausgabe(tabelle, z)
    return { ...aus, herkunft: herkunft(aus.herkunft), daten: aus.geloescht ? null : daten }
  }
  const freigaben = (c, ich, v) => freiJeBereich(c, bereiche, { geber: ich, zweck: 'app', empfaenger: v.id })
  /**
   * Änderungen im Strom der Person seit einer Nummer, mit Herkunft je Zeile (damit die andere App ihre eigenen Änderungen erkennt). Jede Freigabe trägt eine
   * Nummer: Wurde seit dem Stand etwas gegeben, geändert oder widerrufen, lädt die App neu, sonst kämen ältere Zeilen nie an.
   */
  async function lesenMitHerkunft(c, ich, v, seit, bereinigt = 0) {
    const frei = await freigaben(c, ich, v), { rows: [n] } = await c.query(`SELECT coalesce(max(aenderung_nr), 0) AS nr FROM freigabe WHERE geber = $1 AND zweck = 'app' AND empfaenger = $2`, [ich, v.id])
    const [{ aenderungen, stand, mehr, voll, bereinigt: bis }] = await abgleich.stroemeLesen(c, ich, [{ strom: stromVon('ich', ich), seit, bereinigt }],
      { tabellen: LESETABELLEN.filter(t => [...frei.keys()].some(b => Object.hasOwn(bereiche[b].tabellen, t))), bisMindestens: Number(n.nr), form: (d, z) => fuerVerbindung(frei, d.name, z) })
    return { aenderungen, stand, mehr, ...(voll ? { voll } : {}), bereinigt: bis }
  }
  const admin = { recht: 'admin' }

  // ---- Verwaltung durch Admins (Einstellungen „Verbindungen“) ----

  app.get('/verbindungen', { config: admin, schema: { response: { 200: { type: 'array', items: VERBINDUNG } } } }, async () => liste(pool))

  app.post('/verbindungen', {
    config: { ...admin, rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: NAME, art: ART, richtung: RICHTUNG, benutzer: BENUTZER_IDS } },
      response: { 201: { type: 'object', properties: { verbindung: VERBINDUNG, token: { type: 'string' } } } } }
  }, async (req, reply) => {
    const { name, art = 'app', richtung = art === 'haus' ? 'lesen' : 'beide', benutzer = [] } = req.body
    const t = neuesToken()
    const id = await transaktion(pool, async (c) => {
      let neu
      try {
        neu = (await c.query(`INSERT INTO verbindung (name, token_hash, token_anfang, richtung, erstellt_von, art) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [name.trim(), t.hash, t.anfang, richtung, req.benutzer.id, art])).rows[0].id
      } catch (err) { if (err.code === '23505') throw new Fehler(409, 'verbindung.name_vergeben'); throw err }
      await benutzerSetzen(c, neu, benutzer)
      await protokoll(c, req.benutzer.id, 'verbindung.angelegt', neu, { verbindung: neu, name: name.trim(), richtung, benutzer: benutzer.length })
      return neu
    })
    reply.code(201)
    return { verbindung: (await liste(pool, id))[0], token: t.token }
  })

  app.patch('/verbindungen/:id', {
    config: admin,
    schema: { params: ID, body: { type: 'object', minProperties: 1, additionalProperties: false, properties: { name: NAME, aktiv: { type: 'boolean' }, richtung: RICHTUNG, benutzer: BENUTZER_IDS } },
      response: { 200: VERBINDUNG } }
  }, async (req) => {
    const { id } = req.params
    const b = req.body
    await transaktion(pool, async (c) => {
      const { rows: [alt] } = await c.query('SELECT id FROM verbindung WHERE id = $1 AND besitzer_id IS NULL FOR UPDATE', [id])
      if (!alt) throw new Fehler(404, 'verbindung.unbekannt')
      try {
        await c.query(`UPDATE verbindung SET name = COALESCE($2, name), aktiv = COALESCE($3, aktiv), richtung = COALESCE($4, richtung) WHERE id = $1`,
          [id, b.name?.trim() ?? null, b.aktiv ?? null, b.richtung ?? null])
      } catch (err) { if (err.code === '23505') throw new Fehler(409, 'verbindung.name_vergeben'); throw err }
      if (b.benutzer) await benutzerSetzen(c, id, b.benutzer)
      await protokoll(c, req.benutzer.id, 'verbindung.geaendert', id, { verbindung: id, ...b, ...(b.benutzer ? { benutzer: b.benutzer.length } : {}) })
    })
    return (await liste(pool, id))[0]
  })

  app.post('/verbindungen/:id/token', {
    config: { ...admin, rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { params: ID, response: { 200: { type: 'object', properties: { verbindung: VERBINDUNG, token: { type: 'string' } } } } }
  }, async (req) => {
    const t = neuesToken()
    const { rowCount } = await pool.query('UPDATE verbindung SET token_hash = $2, token_anfang = $3, erstellt_von = $4 WHERE id = $1 AND besitzer_id IS NULL', [req.params.id, t.hash, t.anfang, req.benutzer.id])
    if (!rowCount) throw new Fehler(404, 'verbindung.unbekannt')
    await protokoll(pool, req.benutzer.id, 'verbindung.token_neu', req.params.id, { verbindung: req.params.id })
    return { verbindung: (await liste(pool, req.params.id))[0], token: t.token }
  })

  app.delete('/verbindungen/:id', { config: admin, schema: { params: ID } }, async (req, reply) => {
    const { rows: [v] } = await pool.query('DELETE FROM verbindung WHERE id = $1 AND besitzer_id IS NULL RETURNING name', [req.params.id])
    if (!v) throw new Fehler(404, 'verbindung.unbekannt')
    await protokoll(pool, req.benutzer.id, 'verbindung.geloescht', req.params.id, { verbindung: req.params.id, name: v.name })
    return reply.code(204).send()
  })

  app.get('/verbindungen/:id/protokoll', {
    config: admin,
    schema: { params: ID, response: { 200: { type: 'array', items: { type: 'object', properties: {
      zeit: { type: 'string', format: 'date-time' }, aktion: { type: 'string' }, wer: { type: ['string', 'null'] }, ziel: { type: ['string', 'null'] },
      angaben: { type: 'object', additionalProperties: true } } } } } }
  }, async (req) => (await pool.query(
    `SELECT p.zeit, p.aktion, b.name AS wer, z.name AS ziel, p.angaben FROM protokoll p
       LEFT JOIN benutzer b ON b.id = p.wer LEFT JOIN benutzer z ON z.id = p.ziel
      WHERE p.angaben ? 'verbindung' AND p.angaben ->> 'verbindung' = $1::text ORDER BY p.id DESC LIMIT 200`, [req.params.id])).rows)

  // Eingeschaltete Verbindungen, denen die Person zugeordnet ist: Empfänger, denen sie etwas freigeben kann. Von sich aus bekommen sie nichts.
  app.get('/ich/verbindungen', { config: { recht: 'angemeldet' }, schema: { response: { 200: { type: 'array', items: { type: 'object', properties: {
    id: { type: 'string' }, name: { type: 'string' }, art: { type: 'string' }, richtung: { type: 'string' } } } } } } }, async (req) => (await pool.query(
    `SELECT v.id, v.name, v.art, v.richtung FROM verbindung v JOIN verbindung_benutzer vb ON vb.verbindung_id = v.id
      WHERE vb.benutzer_id = $1 AND v.aktiv ORDER BY v.name`, [req.benutzer.id])).rows)

  // ---- Schnittstelle für die andere App (Bearer-Token) ----

  // Ratenbegrenzung je Adresse läuft beim Eingang (onRequest), die Prüfung des Tokens danach (preParsing), noch vor dem
  // Lesen und Prüfen der Eingaben. So bremst die Grenze auch Versuche mit falschem Token.
  const grenze = { recht: 'verbindung', rateLimit: { max: 120, timeWindow: '1 minute' } }
  const tokenPruefen = async (req, reply, nutzlast) => {
    req.verbindung = await verbindungLesen(pool, req.headers.authorization, 'app')
    if (!req.verbindung) throw new Fehler(401, 'verbindung.token')
    return nutzlast
  }
  /** Person der Verbindung; fremde oder unbekannte IDs sehen gleich aus (404). */
  async function person(req) {
    const { rows: [b] } = await pool.query(
      `SELECT b.id FROM verbindung_benutzer vb JOIN benutzer b ON b.id = vb.benutzer_id WHERE vb.verbindung_id = $1 AND b.id = $2 AND b.aktiv AND b.loeschen_seit IS NULL`,
      [req.verbindung.id, req.params.id])
    if (!b) throw new Fehler(404, 'benutzer.unbekannt')
    return b.id
  }
  const darfLesen = (v) => v.richtung !== 'schreiben'
  const darfSchreiben = (v) => v.richtung !== 'lesen'
  const merken = (id) => pool.query('UPDATE verbindung SET letzter_abgleich = now() WHERE id = $1', [id])

  app.get('/verbindung/ich', {
    config: grenze, preParsing: tokenPruefen,
    schema: { summary: 'Angaben zur eigenen Verbindung', description: 'Name, Richtung, die zugeordneten Personen und welche Tabellen die Verbindung lesen und schreiben darf.', response: { 200: { type: 'object', properties: {
      id: { type: 'string' }, name: { type: 'string' }, richtung: { type: 'string' }, benutzer: { type: 'array', items: { ...PERSON, properties: { ...PERSON.properties, bereiche: { type: 'array', items: { type: 'string' }, description: 'Was diese Person der Verbindung gerade freigibt' } } } },
      lesen: { type: 'array', items: { type: 'string' } },
      schreiben: { type: 'array', items: { type: 'string' } } } } } }
  }, async (req) => {
    const v = req.verbindung
    const { rows } = await pool.query(`SELECT b.id, b.name, b.anzeigename FROM verbindung_benutzer vb JOIN benutzer b ON b.id = vb.benutzer_id
      WHERE vb.verbindung_id = $1 AND b.aktiv AND b.loeschen_seit IS NULL ORDER BY b.name`, [v.id])
    for (const b of rows) b.bereiche = [...(await freigaben(pool, b.id, v)).keys()]
    await merken(v.id)
    await protokoll(pool, null, 'verbindung.personen', null, { verbindung: v.id, anzahl: rows.length })
    return { id: v.id, name: v.name, richtung: v.richtung, benutzer: rows,
      lesen: darfLesen(v) ? LESETABELLEN : [], schreiben: darfSchreiben(v) ? SCHREIBEN : [] }
  })

  app.get('/verbindung/benutzer/:id/aenderungen', {
    config: grenze, preParsing: tokenPruefen,
    schema: { summary: 'Änderungen einer Person seit einer Änderungsnummer lesen',
      description: 'Liefert die Zeilen der Tabellen, die die Verbindung lesen darf, mit aenderung_nr > seit, höchstens 1000; bei mehr=true mit stand weiterfragen. Gelöschte Zeilen kommen als geloescht=true. herkunft nennt, wer zuletzt geschrieben hat (app, server oder verbindung:<id>).', params: ID, querystring: { type: 'object', additionalProperties: false, properties: { seit: { type: 'string', pattern: '^[0-9]{1,15}$' }, bereinigt: { type: 'string', pattern: '^[0-9]{1,15}$' } } },
      response: { 200: { type: 'object', properties: { aenderungen: { type: 'array', items: ZEILE }, stand: { type: 'integer' }, mehr: { type: 'boolean' }, voll: { type: 'boolean', description: 'true: Gelöschte Einträge älter als 30 Tage sind entfernt und der Stand seit ist älter. Dann ab seit=0 alles neu lesen, dabei bereinigt (aus dieser Antwort) mitschicken, und Einträge verwerfen, die danach fehlen.' }, bereinigt: { type: 'integer' } } } } }
  }, async (req) => {
    const v = req.verbindung
    if (!darfLesen(v)) throw new Fehler(403, 'verbindung.richtung')
    const ich = await person(req)
    // Aus einem Schnappschuss: Sonst läse jede Tabelle für sich, und eine gleichzeitig geschriebene Änderung mit kleinerer Nummer könnte
    // dauerhaft übersprungen werden.
    const r = await imSchnappschuss(pool, ich, (c) => lesenMitHerkunft(c, ich, v, Number(req.query.seit || 0), Number(req.query.bereinigt || 0)))
    await merken(v.id)
    if (r.aenderungen.length) await protokoll(pool, null, 'verbindung.gelesen', ich, { verbindung: v.id, anzahl: r.aenderungen.length })
    return r
  })

  app.post('/verbindung/benutzer/:id/aenderungen', {
    config: grenze, preParsing: tokenPruefen, bodyLimit: 1024 * 1024,
    schema: { summary: 'Zeilen einer Person schreiben',
      description: 'Bis zu 300 Änderungen. id ist eine UUID, die die verbundene App selbst vergibt und behält. version_basis ist die zuletzt bekannte Version (neu: null). daten nach #/components/schemas/<Tabelle>, alle Felder; geloescht=true ohne daten löscht. Gleiche Änderung zweimal gesendet ändert nichts. Bei gleichzeitiger Änderung gewinnt die spätere geaendert_geraet; die unterlegene Fassung bleibt erhalten (status konflikt). Mit seit kommen danach die Änderungen wie beim Lesen zurück.', params: ID,
      body: { type: 'object', required: ['aenderungen'], additionalProperties: false, properties: {
        seit: NUMMER, bereinigt: NUMMER, aenderungen: korbSchema(SCHREIBEN) } },
      response: { 200: { type: 'object', properties: {
        ergebnisse: { type: 'array', items: ERGEBNIS }, aenderungen: { type: 'array', items: ZEILE }, stand: { type: 'integer' }, mehr: { type: 'boolean' }, voll: { type: 'boolean', description: 'true: Gelöschte Einträge älter als 30 Tage sind entfernt und der Stand seit ist älter. Dann ab seit=0 alles neu lesen, dabei bereinigt (aus dieser Antwort) mitschicken, und Einträge verwerfen, die danach fehlen.' }, bereinigt: { type: 'integer' } } } } }
  }, async (req) => {
    const v = req.verbindung
    if (!darfSchreiben(v)) throw new Fehler(403, 'verbindung.richtung')
    const ich = await person(req)
    const { aenderungen } = req.body
    doppeltePruefen(aenderungen)
    const herkunft = 'verbindung:' + v.id
    const geschrieben = !aenderungen.length ? [] : await mitSperren(pool, { person: ich, besitzer: (db) => abgleich.besitzerBestimmen(db, ich, aenderungen) }, async (c, gesperrt) => {
      // Während des Wartens kann ein Admin sie ausgeschaltet, gelöscht oder die Zuordnung aufgehoben haben
      if (!(await c.query(`SELECT 1 FROM verbindung v JOIN verbindung_benutzer vb ON vb.verbindung_id = v.id WHERE v.id = $1 AND vb.benutzer_id = $2 AND v.aktiv AND v.richtung <> 'lesen' FOR SHARE OF v, vb`, [v.id, ich])).rowCount) throw new Fehler(404, 'benutzer.unbekannt')
      const { rows: geloescht } = await c.query('SELECT bereich, am::date AS tag FROM bereich_geloescht WHERE benutzer_id = $1', [ich])
      const e = await abgleich.korbSchreiben(c, req, ich, aenderungen, { gesperrt, herkunft, durch: schreibgrenze(bereiche, 'app', await freigaben(c, ich, v), geloescht) })
      await protokoll(c, null, 'verbindung.geschrieben', ich, { verbindung: v.id, anzahl: aenderungen.length, uebernommen: e.filter(x => x.status !== 'abgelehnt').length })
      return e
    })
    const r = await imSchnappschuss(pool, ich, async (c) => {
      const frei = await freigaben(c, ich, v), da = new Map()
      const ergebnisse = await abgleich.ergebnisseLesen(c, ich, geschrieben)
      for (const [t, l] of Map.groupBy(ergebnisse.filter(e => e.zeile), e => e.tabelle)) for (const z of (await c.query(`SELECT * FROM ${t} WHERE id = ANY($1)`, [l.map(e => e.zeile.id)])).rows) da.set(t + z.id, z)
      // Was außerhalb der Freigabe liegt, sieht aus wie eine fremde Zeile
      const zeile = (e) => { const z = e.zeile && e.fehler !== 'abgleich.fremd' ? fuerVerbindung(frei, e.tabelle, da.get(e.tabelle + e.zeile.id)) : null; return z && !darfLesen(v) ? ohneInhalt(z) : z }
      return { ergebnisse: ergebnisse.map(e => ({ ...e, zeile: zeile(e) })), ...(darfLesen(v) && req.body.seit !== undefined ? await lesenMitHerkunft(c, ich, v, req.body.seit, req.body.bereinigt || 0) : {}) }
    })
    if (r.aenderungen?.length) await protokoll(pool, null, 'verbindung.gelesen', ich, { verbindung: v.id, anzahl: r.aenderungen.length })
    await merken(v.id)
    return r
  })
}
