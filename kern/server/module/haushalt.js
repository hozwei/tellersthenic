// Haushalte: ansehen, anlegen, einladen, beitreten, Rollen, austreten, entfernen, Antrag, Papierkorb und frühere Fassungen. Was dabei geschieht, steht in
// ../haushalt.js. Die zentrale Prüfung (app.js) lehnt Fremde früh ab; unter der Sperre wird jedes Recht noch einmal gelesen, denn bis dahin kann die
// Mitgliedschaft geendet haben. Adressen nennen nur zufällige Kennungen, nie Tabelle oder Code.
import { randomUUID } from 'node:crypto'
import { aktivPruefen } from '../abgleich.js'
import { fehlversuch, nacheinander } from '../anmeldeschutz.js'
import { beantwortet, hinweisen } from '../ereignis.js'
import { freigabeGeben } from '../freigabe.js'
import * as H from '../haushalt.js'
import { Fehler } from '../hilfen.js'
import { mitgliedPruefen } from '../rechte.js'
import { haushalt as hBesitzer, imSchnappschuss, mitSperren, person as pBesitzer } from '../sperren.js'
import { UUID } from './abgleich.js'
import { protokoll } from './sitzung.js'

const TEXT = { type: 'string' }, NAME = { type: 'string', minLength: 1, maxLength: 60, pattern: '\\S' }, ZEITPUNKT = { type: 'string', format: 'date-time' }
const leer = (s) => ({ ...s, type: [s.type, 'null'] })
const objekt = (properties, required = Object.keys(properties)) => ({ type: 'object', required, additionalProperties: false, properties })
const liste = (properties) => ({ type: 'array', items: { type: 'object', properties } })
const OK = { 200: { type: 'object', properties: { ok: { type: 'boolean' } } } }
const KENNUNG = { type: 'object', properties: { haushalt: TEXT } }
const HAUSHALT = { type: 'object', properties: {
  id: TEXT, name: TEXT, ruht: { type: 'boolean' }, rolle: TEXT, vorgabe: { type: 'boolean' },
  mitglieder: liste({ id: TEXT, name: TEXT, rolle: TEXT, seit: ZEITPUNKT, darf_ich_eintragen: { type: 'boolean' } }),
  ruhende: { ...liste({ id: TEXT, name: TEXT, rolle: TEXT }), description: 'Mitglieder, die nach dem Zurückspielen einer Sicherung auf Bestätigung warten' },
  antrag: { type: ['object', 'null'], properties: { person: TEXT, name: TEXT, am: ZEITPUNKT, bis: { ...ZEITPUNKT, description: 'Ab dann gilt er, wenn bis dahin kein Verwalter die App benutzt oder widerspricht' }, widersprochen: { type: 'boolean' } } } } }
const CODE = { type: 'string', minLength: 1, maxLength: 40 }
/** Falsche Codes je Person und Stunde. */
export const VERSUCHE = 10
/** Zeilen im Papierkorb je Antwort, die zuletzt gelöschten zuerst. */
const PAPIERKORB = 300

export default async function (app) {
  const { pool, fach } = app, { abgleich } = fach
  const params = (...namen) => ({ type: 'object', required: ['haushalt', ...namen], properties: { haushalt: UUID, ...Object.fromEntries(namen.map(n => [n, UUID])) } })
  const meine = async (db, person) => (await db.query('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1', [person])).rows.map(z => hBesitzer(z.id))

  /**
   * Etwas am Haushalt aus dem Pfad ändern, unter seiner Sperre und der der handelnden Person. dazu: weitere Besitzer.
   * @param {any} req
   * @param {(c: any) => Promise<any>} fn
   * @param {{dazu?: (db: any) => Promise<string[]>, ruhend?: boolean}} [mehr]
   */
  async function aendern(req, fn, { dazu = async () => [], ruhend = false } = {}) {
    const ich = req.benutzer.id, { haushalt } = req.params, verwalter = req.routeOptions.config.recht === 'verwalter'
    return mitSperren(pool, { person: ich, besitzer: async (db) => [pBesitzer(ich), hBesitzer(haushalt), ...await dazu(db)] }, async (c) => {
      await aktivPruefen(c, ich)
      await mitgliedPruefen(c, haushalt, ich, { verwalter, auchRuhend: ruhend })
      return fn(c)
    })
  }

  app.get('/haushalte', { config: { recht: 'angemeldet' }, schema: { summary: 'Eigene Haushalte mit Mitgliedern', response: { 200: { type: 'array', items: HAUSHALT } } } },
    async (req) => imSchnappschuss(pool, req.benutzer.id, async (c) => {
      const da = await abgleich.haushalteLesen(c, req.benutzer.id), ids = da.filter(h => !h.ruht).map(h => h.id)
      const { rows: m } = await c.query('SELECT m.haushalt_id AS h, m.benutzer_id AS id, b.anzeigename AS name, m.rolle, m.seit, m.ruht FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = ANY($1) AND b.loeschen_seit IS NULL ORDER BY m.seit, m.benutzer_id', [ids])
      const { rows: a } = await c.query('SELECT a.haushalt_id AS h, a.benutzer_id AS person, b.anzeigename AS name, a.am, a.am + make_interval(days => $2) AS bis, a.widerspruch_am IS NOT NULL AS widersprochen FROM haushalt_antrag a JOIN benutzer b ON b.id = a.benutzer_id WHERE a.haushalt_id = ANY($1)', [ids, H.HAUSHALT.antragTage])
      return da.map(h => (h.ruht ? h : { ...h, mitglieder: h.mitglieder.map(x => ({ ...x, seit: m.find(y => y.h === h.id && y.id === x.id)?.seit })), ruhende: m.filter(x => x.h === h.id && x.ruht), antrag: a.find(x => x.h === h.id) ?? null }))
    }))

  app.post('/haushalte', {
    config: { recht: 'angemeldet' }, schema: { summary: 'Einen weiteren Haushalt anlegen', description: 'id: Kennung, die die App vergibt. Kommt dieselbe Anfrage noch einmal (Antwort verloren), antwortet der Server mit dem Haushalt von vorhin und seinem Namen.',
      body: objekt({ name: NAME, id: UUID }, ['name']), response: { 201: { type: 'object', properties: { haushalt: TEXT, name: TEXT } } } }
  }, async (req, reply) => {
    const ich = req.benutzer.id, neu = req.body.id ?? randomUUID(), name = await mitSperren(pool, { person: ich, besitzer: () => [pBesitzer(ich), hBesitzer(neu)] }, async (c) => {
      await aktivPruefen(c, ich)
      const { rows: [da] } = await c.query('SELECT h.name, m.benutzer_id AS ich FROM haushalt h LEFT JOIN haushalt_mitglied m ON m.haushalt_id = h.id AND m.benutzer_id = $2 WHERE h.id = $1', [neu, ich])
      if (da?.ich) return da.name
      if (da) throw new Fehler(400, 'fehler.eingabe')
      if ((await c.query(`SELECT count(*)::int AS n FROM protokoll WHERE zeit > now() - interval '1 day' AND wer = $1 AND aktion = 'haushalt.angelegt'`, [ich])).rows[0].n >= H.HAUSHALT.amTag) throw new Fehler(409, 'haushalt.zu_viele')
      await H.haushaltAnlegen(c, ich, req.body.name.trim(), neu)
      await H.anzahlPruefen(c, ich)
      await protokoll(c, ich, 'haushalt.angelegt', neu)
      return req.body.name.trim()
    })
    reply.code(201)
    return { haushalt: neu, name }
  })

  app.patch('/haushalte/:haushalt', { config: { recht: 'verwalter' }, schema: { summary: 'Haushalt umbenennen', params: params(), body: objekt({ name: NAME }), response: OK } },
    async (req) => aendern(req, async (c) => { await c.query('UPDATE haushalt SET name = $2 WHERE id = $1', [req.params.haushalt, req.body.name.trim()]); return { ok: true } }))

  app.put('/haushalte/:haushalt/vorgabe', { config: { recht: 'mitglied' }, schema: { summary: 'Neues kommt ab jetzt in diesen Haushalt', params: params(), response: OK } },
    async (req) => aendern(req, async (c) => {
      await c.query('UPDATE haushalt_mitglied SET vorgabe = false WHERE benutzer_id = $1 AND vorgabe', [req.benutzer.id])
      await c.query('UPDATE haushalt_mitglied SET vorgabe = true WHERE benutzer_id = $1 AND haushalt_id = $2', [req.benutzer.id, req.params.haushalt])
      return { ok: true }
    }))

  // ---- Einladen und beitreten ----

  app.get('/haushalte/:haushalt/einladungen', {
    config: { recht: 'verwalter' }, schema: { summary: 'Offene Codes, ohne den Code selbst', params: params(), response: { 200: liste({ id: TEXT, von: TEXT, erstellt_am: ZEITPUNKT, laeuft_ab: ZEITPUNKT }) } }
  }, async (req) => H.offeneEinladungen(pool, req.params.haushalt))

  app.post('/haushalte/:haushalt/einladungen', {
    config: { recht: 'verwalter' }, schema: { summary: 'Neuer Code, 7 Tage gültig, einmal nutzbar; nur diese Antwort zeigt ihn', params: params(), response: { 201: { type: 'object', properties: { id: TEXT, code: TEXT, laeuft_ab: ZEITPUNKT } } } }
  }, async (req, reply) => { const r = await aendern(req, (c) => H.einladen(c, req.params.haushalt, req.benutzer.id)); reply.code(201); return r })

  app.delete('/haushalte/:haushalt/einladungen/:id', { config: { recht: 'verwalter' }, schema: { summary: 'Einladung zurückziehen', params: params('id') } },
    async (req, reply) => {
      await aendern(req, async (c) => { if (!(await c.query('DELETE FROM haushalt_einladung WHERE id = $1 AND haushalt_id = $2', [req.params.id, req.params.haushalt])).rowCount) throw new Fehler(404, 'fehler.unbekannt') })
      return reply.code(204).send()
    })

  /** Führt fn aus und zählt falsche Codes: Über der Grenze antwortet jeder Code gleich, auch ein richtiger. */
  const mitVersuchen = (req, fn) => {
    const name = 'einladung:' + req.benutzer.id // kein Benutzername: Der enthält keinen Doppelpunkt
    return nacheinander(name, async () => {
      if ((await pool.query(`SELECT count(*)::int AS n FROM anmeldeversuch WHERE name = $1 AND zeit > now() - interval '1 hour'`, [name])).rows[0].n >= VERSUCHE) throw new Fehler(429, 'fehler.zu_viele')
      try { return await fn() } catch (err) { if (err instanceof Fehler && err.schluessel === 'einladung.ungueltig') await fehlversuch(pool, name, req.ip, null); throw err }
    })
  }

  app.post('/haushalte/einladung/pruefen', {
    config: { recht: 'angemeldet' }, schema: { summary: 'Zu welchem Haushalt gehört ein Code, und ist dort Platz?', body: objekt({ code: CODE }),
      response: { 200: { type: 'object', properties: { haushalt: TEXT, name: TEXT, dabei: { type: 'boolean', description: 'Ich gehöre schon dazu' }, mitglieder: liste({ id: TEXT, name: TEXT, waehlbar: { type: 'boolean', description: 'Darf unter eintragen stehen: Das Konto ist aktiv' } }) } } } }
  }, async (req) => mitVersuchen(req, async () => {
    const e = await H.einladungFinden(pool, req.body.code)
    if (!e) throw new Fehler(400, 'einladung.ungueltig')
    const { dabei } = await H.platzPruefen(pool, e.haushalt, req.benutzer.id)
    const { rows: [h] } = await pool.query('SELECT name FROM haushalt WHERE id = $1', [e.haushalt])
    const { rows } = await pool.query('SELECT b.id, b.anzeigename AS name, b.aktiv AS waehlbar FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1 AND NOT m.ruht AND b.loeschen_seit IS NULL ORDER BY m.seit, b.id', [e.haushalt])
    return { haushalt: e.haushalt, name: h.name, dabei, mitglieder: rows }
  }))

  app.post('/haushalte/beitreten', {
    config: { recht: 'angemeldet' },
    schema: { summary: 'Mit einem Code beitreten', description: 'eintragen: Mitglieder, die für mich eintragen dürfen. mitnehmen: eigene Zeilen aus dem bisherigen Haushalt kopieren. bisherigen_behalten zählt nur, wenn man dort allein ist; false löst ihn auf.',
      body: objekt({ code: CODE, eintragen: { type: 'array', maxItems: 12, uniqueItems: true, items: UUID }, mitnehmen: { type: 'boolean' }, bisherigen_behalten: { type: 'boolean' } }, ['code']), response: { 200: KENNUNG } }
  }, async (req) => mitVersuchen(req, async () => {
    const ich = req.benutzer.id, { code, eintragen = [], mitnehmen = false, bisherigen_behalten: behalten = true } = req.body
    const haushalt = await mitSperren(pool, { person: ich, besitzer: async (db) => { const e = await H.einladungFinden(db, code); return [pBesitzer(ich), ...await meine(db, ich), ...(e ? [hBesitzer(e.haushalt)] : []), ...(e ? (await db.query('SELECT benutzer_id AS id FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = ANY($2)', [e.haushalt, eintragen])).rows.map(z => pBesitzer(z.id)) : [])] } }, async (c, gesperrt) => {
      await aktivPruefen(c, ich)
      const e = await H.einladungFinden(c, code)
      if (!e || !gesperrt.has(hBesitzer(e.haushalt))) throw new Fehler(400, 'einladung.ungueltig')
      const h = await H.beitreten(c, fach, { person: ich, einladung: e, kopieren: mitnehmen, behalten })
      const { rows } = await c.query('SELECT benutzer_id AS id FROM haushalt_mitglied WHERE haushalt_id = $1 AND NOT ruht AND benutzer_id <> $2', [h, ich]), da = new Set(rows.map(z => z.id))
      if (!eintragen.every(p => da.has(p) && gesperrt.has(pBesitzer(p)))) throw new Fehler(400, 'freigabe.empfaenger')
      for (const p of eintragen) for (const bereich of abgleich.eintragBereiche) await freigabeGeben(c, fach, ich, { bereich, zweck: 'eintragen', empfaenger: p, textfassung: abgleich.fassung }, req.sitzungHash)
      await protokoll(c, ich, 'haushalt.beigetreten', h)
      return h
    })
    return { haushalt }
  }))

  // ---- Mitglieder ----

  app.patch('/haushalte/:haushalt/mitglieder/:person', { config: { recht: 'verwalter' }, schema: { summary: 'Rolle eines Mitglieds', params: params('person'), body: objekt({ rolle: { enum: ['verwalter', 'mitglied'] } }), response: OK } },
    async (req) => aendern(req, async (c) => {
      await H.rolleSetzen(c, req.params.haushalt, req.params.person, req.body.rolle, req.benutzer.id)
      await protokoll(c, req.benutzer.id, 'haushalt.rolle', req.params.person, { haushalt: req.params.haushalt, rolle: req.body.rolle })
      return { ok: true }
    }))

  app.post('/haushalte/:haushalt/austreten', {
    config: { recht: 'mitglied', auchRuhend: true }, schema: { summary: 'Haushalt verlassen', description: 'nachfolge: Mitglied, das Verwalter wird, wenn sonst keiner bliebe. Bleibt einer, zählt die Angabe nicht.', params: params(), body: objekt({ mitnehmen: { type: 'boolean' }, nachfolge: UUID }, []),
      response: { 200: { type: 'object', properties: { kopiert: { type: 'integer' } } } } }
  }, async (req) => {
    const ich = req.benutzer.id, neu = randomUUID()
    return aendern(req, async (c) => {
      const { ruht } = await mitgliedPruefen(c, req.params.haushalt, ich, { auchRuhend: true })
      // Wer ruht, sieht den Haushalt nicht und kann deshalb auch nichts mitnehmen
      const { nachfolge } = req.body, r = await H.austreten(c, fach, { haushalt: req.params.haushalt, person: ich, kopieren: !!req.body.mitnehmen && !ruht, nachfolge, neu })
      if (r.uebergeben) await protokoll(c, ich, 'haushalt.rolle', nachfolge, { haushalt: req.params.haushalt, rolle: 'verwalter' })
      await protokoll(c, ich, 'haushalt.ausgetreten', req.params.haushalt)
      return r
    }, { dazu: async (db) => [hBesitzer(neu), ...await meine(db, ich)], ruhend: true })
  })

  app.delete('/haushalte/:haushalt/mitglieder/:person', {
    config: { recht: 'verwalter' }, schema: { summary: 'Jemand anderen entfernen', description: 'Selbst Angelegtes bekommt die Person immer als Kopie. angelegtes_loeschen löscht es zusätzlich hier.', params: params('person'), body: { ...objekt({ angelegtes_loeschen: { type: 'boolean' } }, []), type: ['object', 'null'] } }
  }, async (req, reply) => {
    const { haushalt, person } = req.params, ich = req.benutzer.id, neu = randomUUID()
    if (person === ich) throw new Fehler(403, 'haushalt.keine_rechte')
    await aendern(req, async (c) => {
      if (!(await c.query('SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person])).rowCount) throw new Fehler(404, 'person.unbekannt')
      await H.entfernen(c, fach, { haushalt, person, durch: ich, angelegtesLoeschen: !!req.body?.angelegtes_loeschen, neu })
      await protokoll(c, ich, 'haushalt.entfernt', person, { haushalt })
    }, { dazu: async (db) => ((await db.query('SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person])).rowCount ? [pBesitzer(person), hBesitzer(neu), ...await meine(db, person)] : []) })
    return reply.code(204).send()
  })

  app.post('/haushalte/:haushalt/antrag', { config: { recht: 'mitglied' }, schema: { summary: 'Verwalter werden, weil keiner mehr die App benutzt', params: params(), response: OK } },
    async (req) => aendern(req, async (c) => {
      if ((await mitgliedPruefen(c, req.params.haushalt, req.benutzer.id)).rolle === 'verwalter') throw new Fehler(409, 'haushalt.verwalter_da')
      await H.antragStellen(c, req.params.haushalt, req.benutzer.id)
      return { ok: true }
    }))
  app.post('/haushalte/:haushalt/antrag/widersprechen', { config: { recht: 'verwalter' }, schema: { summary: 'Einem Antrag widersprechen', params: params(), response: OK } },
    async (req) => aendern(req, async (c) => {
      const { haushalt } = req.params, { rows: [a] } = await c.query('UPDATE haushalt_antrag SET widerspruch_am = coalesce(widerspruch_am, now()) WHERE haushalt_id = $1 RETURNING benutzer_id AS person', [haushalt])
      if (!a) throw new Fehler(404, 'fehler.unbekannt')
      await beantwortet(c, 'haushalt.antrag', { haushalt, person: a.person })
      return { ok: true }
    }))

  app.post('/haushalte/:haushalt/bestaetigen', { config: { recht: 'verwalter' }, schema: { summary: 'Ruhende Mitglieder nach dem Zurückspielen bestätigen', params: params(), body: objekt({ personen: { type: 'array', minItems: 1, maxItems: 12, uniqueItems: true, items: UUID } }), response: { 200: { type: 'object', properties: { bestaetigt: { type: 'integer' }, dabei: { type: 'array', items: TEXT, description: 'Wer von den Genannten jetzt bestätigt dazugehört; wer fehlt, ist inzwischen gegangen' } } } } } },
    async (req) => aendern(req, async (c) => {
      const { rows } = await c.query('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1 AND benutzer_id = ANY($2) AND ruht RETURNING benutzer_id AS id', [req.params.haushalt, req.body.personen])
      const { rows: [h] } = await c.query('SELECT name FROM haushalt WHERE id = $1', [req.params.haushalt])
      if (rows.length) await hinweisen(c, rows.map(z => z.id), 'haushalt.bestaetigt', { haushalt: req.params.haushalt, haushalt_name: h.name })
      const { rows: dabei } = await c.query('SELECT benutzer_id AS id FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = ANY($2) AND NOT ruht', [req.params.haushalt, req.body.personen])
      return { bestaetigt: rows.length, dabei: dabei.map(z => z.id) }
    }))

  // ---- Papierkorb und frühere Fassungen ----

  const NAMEN = (c, ids) => c.query('SELECT id, anzeigename AS name FROM benutzer WHERE id = ANY($1)', [[...new Set(ids.filter(Boolean))]]).then(r => new Map(r.rows.map(z => [z.id, z.name])))

  app.get('/haushalte/:haushalt/papierkorb', {
    config: { recht: 'mitglied', packen: true }, schema: { summary: 'Gelöschte Zeilen des Haushalts', params: params(), response: { 200: { type: 'object', properties: { mehr: { type: 'boolean' },
      zeilen: liste({ tabelle: TEXT, id: TEXT, version: { type: 'integer' }, geloescht_am: ZEITPUNKT, von: leer(TEXT), daten: { type: 'object', additionalProperties: true } }) } } } }
  }, async (req) => imSchnappschuss(pool, req.benutzer.id, async (c) => {
    await mitgliedPruefen(c, req.params.haushalt, req.benutzer.id)
    const alle = []
    for (const d of abgleich.tabellen.values()) if (d.papierkorb) alle.push(...(await c.query(`SELECT * FROM ${d.name} WHERE haushalt_id = $1 AND geloescht_am IS NOT NULL${d.papierkorb === 'eigene' ? ' AND erstellt_von = $2' : ' AND $2::uuid IS NOT NULL'} ORDER BY geloescht_am DESC, id LIMIT $3`, [req.params.haushalt, req.benutzer.id, PAPIERKORB + 1])).rows.map(z => ({ d, z })))
    alle.sort((a, b) => b.z.geloescht_am - a.z.geloescht_am)
    const seite = alle.slice(0, PAPIERKORB), namen = await NAMEN(c, seite.map(x => x.z.geaendert_von))
    return { mehr: alle.length > PAPIERKORB, zeilen: seite.map(({ d, z }) => ({ tabelle: d.name, id: z.id, version: Number(z.version), geloescht_am: z.geloescht_am, von: namen.get(z.geaendert_von) ?? null, daten: abgleich.inhalt(d.name, z) })) }
  }))

  app.delete('/haushalte/:haushalt/papierkorb', { config: { recht: 'verwalter' }, schema: { summary: 'Papierkorb endgültig leeren', params: params() } },
    async (req, reply) => {
      await aendern(req, async (c) => { const n = await H.papierkorbLeeren(c, fach, req.params.haushalt); await protokoll(c, req.benutzer.id, 'haushalt.papierkorb', req.params.haushalt, { zeilen: n }) })
      return reply.code(204).send()
    })

  // Eine Tabelle in der Adresse stünde in den Protokollen von Server und Firewall: deshalb POST
  app.post('/haushalte/:haushalt/verlauf', {
    config: { recht: 'mitglied', packen: true }, schema: { summary: 'Frühere Fassungen einer Zeile', params: params(), body: objekt({ tabelle: { type: 'string', maxLength: 60 }, id: UUID }), response: { 200: liste({ version: { type: 'integer' }, am: ZEITPUNKT, von: leer(TEXT), daten: { type: 'object', additionalProperties: true } }) } }
  }, async (req) => imSchnappschuss(pool, req.benutzer.id, async (c) => {
    const { haushalt } = req.params, d = abgleich.tabellen.get(req.body.tabelle)
    await mitgliedPruefen(c, haushalt, req.benutzer.id)
    if (!d?.verlauf) throw new Fehler(404, 'fehler.unbekannt')
    const { rows: [z] } = await c.query(`SELECT geloescht_am, erstellt_von FROM ${d.name} WHERE id = $1 AND haushalt_id = $2`, [req.body.id, haushalt])
    if (!z || (z.geloescht_am && d.papierkorb !== 'alle' && z.erstellt_von !== req.benutzer.id)) throw new Fehler(404, 'fehler.unbekannt')
    const { rows } = await c.query('SELECT version, am, von, daten FROM verlauf WHERE haushalt_id = $1 AND tabelle = $2 AND zeile_id = $3 ORDER BY version DESC', [haushalt, d.name, req.body.id]), namen = await NAMEN(c, rows.map(x => x.von))
    return rows.map(x => ({ ...x, version: Number(x.version), von: namen.get(x.von) ?? null }))
  }))
}
