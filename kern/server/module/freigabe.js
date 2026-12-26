// Freigaben, Daten anderer Personen, Zugriffe und Kontoereignisse, Hinweise, Daten eines Bereichs löschen, persönliche Schlüssel. Bereich, Person zum
// Ansehen und Zeitraum stehen nie in der Adresse: Sie landete in den Protokollen von Server und Firewall.
import { auszug, freieFelder } from '../../gemeinsam/bereiche.js'
import { GRENZEN, aktivPruefen } from '../abgleich.js'
import { grosseAntwort } from '../anmeldeschutz.js'
import { bereichLoeschen, bereichZaehlen, passtZu } from '../bereich.js'
import { beantwortet, ereignis, frischPruefen, hinweisErledigen, hinweisen } from '../ereignis.js'
import { ZWISCHEN_PERSONEN, freigabeGeben, freigabeZurueckholen, freigabenBestaetigen, moeglicheEmpfaenger } from '../freigabe.js'
import { Fehler } from '../hilfen.js'
import { BESTEHT, HAENGT, bereichAn, geltendeFreigaben, personPruefen } from '../rechte.js'
import { neuesToken } from '../schluessel.js'
import { imSchnappschuss, mitSperren, person as pBesitzer } from '../sperren.js'
import { LESEN, TAG, UUID } from './abgleich.js'
import { protokoll } from './sitzung.js'

const TEXT = { type: 'string' }, ZEITPUNKT = { type: 'string', format: 'date-time' }
const leer = (s) => ({ ...s, type: [s.type, 'null'] })
const objekt = (properties, required = Object.keys(properties)) => ({ type: 'object', required, additionalProperties: false, properties })
const liste = (properties) => ({ type: 'array', items: { type: 'object', properties } })
const NAME = { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' }
const ID = { type: 'object', required: ['id'], properties: { id: UUID } }
const FREIGABE = { id: TEXT, bereich: TEXT, zweck: TEXT, empfaenger: TEXT, empfaenger_name: leer(TEXT), felder: { type: ['array', 'null'], items: TEXT }, mit_notizen: { type: 'boolean' }, ab: ZEITPUNKT, bis: leer(ZEITPUNKT), hilfe: { type: 'boolean' }, ruht: { type: 'boolean' },
  ruht_wegen: { ...leer(TEXT), description: 'bereich: war ausgeschaltet; sicherung: Der Server kam aus einer Sicherung, was seitdem widerrufen wurde, ist unbekannt. Beides, bis die Person bestätigt' }, textfassung: { type: 'integer' } }
const MEINE_FREIGABE = { ...FREIGABE, haengt: { ...leer(TEXT), description: 'Warum sie zwischen Personen nicht wirkt, auch wenn sie nicht ruht; leer: Sie wirkt. konto: Das Konto des Empfängers ist aus; andere, ich: Seine oder die eigene Mitgliedschaft wartet nach einer Sicherung auf Bestätigung; nie: kein gemeinsamer Haushalt, und als Admin hilft der Empfänger auch nicht (mehr)' } }
const SCHLUESSEL = { id: TEXT, name: TEXT, art: TEXT, klasse: leer(TEXT), token_anfang: TEXT, erstellt_am: ZEITPUNKT, zuletzt_am: leer(ZEITPUNKT), laeuft_ab: leer(ZEITPUNKT) }
/** Persönliche Schlüssel je Person; Tage, nach denen einer abläuft, der lesen darf. */
const SCHLUESSEL_MAX = 20, CHAT_TAGE = 90

export default async function (app) {
  const { pool, fach } = app, { abgleich } = fach, { bereiche } = abgleich
  const NAMEN = Object.keys(bereiche), BEREICH = NAMEN.length ? { enum: NAMEN } : { type: 'string', maxLength: 0 }

  /** Unter der Sperre der eigenen Person und weiterer. */
  const alsIch = (req, fn, dazu = []) => mitSperren(pool, { person: req.benutzer.id, besitzer: async (db) => [pBesitzer(req.benutzer.id), ...(dazu.length ? (await moeglicheEmpfaenger(db, req.benutzer.id, dazu)).map(pBesitzer) : [])] }, async (c) => { await aktivPruefen(c, req.benutzer.id); return fn(c) })

  /** Dasselbe für eine eigene Freigabe aus der Adresse: Ist ihr Empfänger eine Person, gehört seine Sperre dazu. fn(Transaktion, Freigabe). */
  const anFreigabe = async (req, fn) => {
    const { rows: [f] } = await pool.query('SELECT zweck, empfaenger FROM freigabe WHERE id = $1 AND geber = $2', [req.params.id, req.benutzer.id])
    return alsIch(req, (c) => fn(c, f), f && ZWISCHEN_PERSONEN.includes(f.zweck) ? [f.empfaenger] : [])
  }

  // ---- Eigene Freigaben ----

  app.get('/freigaben', { config: { recht: 'angemeldet' }, schema: { summary: 'Eigene Freigaben, alle Bereiche mit ihren Feldern und wer wählbar ist',
    response: { 200: { type: 'object', properties: { textfassung: { type: 'integer' }, freigaben: liste(MEINE_FREIGABE), waehlbar: liste({ id: TEXT, name: TEXT, ueber: { enum: ['haushalt', 'admin'] } }),
      bereiche: liste({ id: TEXT, name: TEXT, an: { type: 'boolean' }, empfindlich: { type: 'boolean' }, zwecke: liste({ zweck: TEXT, felder: liste({ feld: TEXT, name: TEXT, notiz: { type: 'boolean' }, seit: { type: 'integer' } }) }) }) } } } }
  }, async (req) => imSchnappschuss(pool, req.benutzer.id, async (c) => {
    const ich = req.benutzer.id
    // Was abgelaufen ist oder an jemanden ging, den es nicht mehr gibt, bewirkt nichts und steht nicht mehr da
    const { rows } = await c.query(`SELECT f.*, coalesce(b.anzeigename, v.name) AS empfaenger_name, ${HAENGT} AS haengt FROM freigabe f LEFT JOIN benutzer b ON b.id::text = f.empfaenger LEFT JOIN verbindung v ON v.id::text = f.empfaenger
      WHERE f.geber = $1 AND ${BESTEHT} ORDER BY f.bereich, f.zweck, empfaenger_name`, [ich])
    const { rows: waehlbar } = await c.query(`SELECT id, name, ueber FROM (SELECT b.id, b.anzeigename AS name, CASE WHEN EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN haushalt_mitglied y USING (haushalt_id) WHERE x.benutzer_id = $1 AND y.benutzer_id = b.id AND NOT x.ruht AND NOT y.ruht) THEN 'haushalt' WHEN b.rolle = 'admin' THEN 'admin' END AS ueber
      FROM benutzer b WHERE b.id <> $1 AND b.aktiv AND b.loeschen_seit IS NULL) x WHERE ueber IS NOT NULL ORDER BY ueber DESC, name, id`, [ich])
    const alle = []
    for (const [id, b] of Object.entries(bereiche)) alle.push({ id, name: b.name, an: await bereichAn(c, bereiche, ich, id), empfindlich: b.empfindlich,
      zwecke: Object.keys(b.zwecke).map(zweck => ({ zweck, felder: Object.entries(freieFelder(b, zweck, { felder: null, mit_notizen: true, textfassung: abgleich.fassung })).flatMap(([t, felder]) => felder.map(f => { const a = b.tabellen[t].felder[f]; return { feld: `${t}.${f}`, name: a.name, notiz: a.notiz, seit: a.seit } })) })) })
    return { textfassung: abgleich.fassung, freigaben: rows, waehlbar, bereiche: alle }
  }))

  app.put('/freigaben', {
    config: { recht: 'angemeldet', rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { summary: 'Freigabe geben oder ändern', description: 'textfassung: Fassung der Liste, deren Text gezeigt wurde. Zu jemand anderem länger als 7 Tage nur mit frischer Anmeldung (POST /ich/bestaetigen). hilfe: ein Admin ohne gemeinsamen Haushalt, höchstens 7 Tage. tage statt bis: Der Server rechnet das Ende mit seiner Uhr; beides zugleich geht nicht. id: die Freigabe, die sich ändert; gibt es sie nicht mehr, kommt 404 (freigabe.beendet), und nichts gilt wieder.',
      body: { not: { required: ['bis', 'tage'] }, ...objekt({ id: UUID, bereich: BEREICH, zweck: { type: 'string', maxLength: 20 }, empfaenger: { type: 'string', minLength: 1, maxLength: 40 }, felder: { type: ['array', 'null'], maxItems: 200, items: { type: 'string', maxLength: 110 } }, mit_notizen: { type: 'boolean' }, bis: { type: ['string', 'null'], format: 'date-time', maxLength: 40 }, tage: { type: 'integer', minimum: 1, maximum: 3650 }, hilfe: { type: 'boolean' }, textfassung: { type: 'integer', minimum: 1, maximum: 1e6 } }, ['bereich', 'zweck', 'empfaenger', 'textfassung']) },
      response: { 200: { type: 'object', properties: FREIGABE } } }
  }, async (req) => {
    const { zweck, empfaenger } = req.body, istPerson = ZWISCHEN_PERSONEN.includes(zweck) && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(empfaenger)
    return alsIch(req, async (c) => {
      const id = await freigabeGeben(c, fach, req.benutzer.id, req.body, req.sitzungHash)
      return (await c.query('SELECT * FROM freigabe WHERE id = $1', [id])).rows[0]
    }, istPerson ? [empfaenger] : [])
  })

  app.delete('/freigaben/:id', { config: { recht: 'angemeldet' }, schema: { summary: 'Freigabe widerrufen', params: ID } }, async (req, reply) => {
    await anFreigabe(req, async (c, f) => {
      if (!(await c.query('UPDATE freigabe SET widerrufen_am = now() WHERE id = $1 AND geber = $2 AND widerrufen_am IS NULL', [req.params.id, req.benutzer.id])).rowCount) throw new Fehler(404, 'fehler.unbekannt')
      if (f.zweck === 'eintragen') await beantwortet(c, 'haushalt.neu', { person: f.empfaenger }, req.benutzer.id)
    })
    return reply.code(204).send()
  })

  app.post('/freigaben/:id/zurueckholen', {
    config: { recht: 'angemeldet', rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { summary: 'Eben widerrufene Freigabe zurückholen, wie sie war', description: 'Bis eine Minute nach dem Widerruf. Gilt sie noch länger als 7 Tage, nur mit frischer Anmeldung.', params: ID, response: { 200: { type: 'object', properties: FREIGABE } } }
  }, async (req) => anFreigabe(req, async (c) => {
    await freigabeZurueckholen(c, fach, req.benutzer.id, req.params.id, req.sitzungHash)
    return (await c.query('SELECT * FROM freigabe WHERE id = $1', [req.params.id])).rows[0]
  }))

  app.post('/freigaben/bestaetigen', { config: { recht: 'angemeldet' }, schema: { summary: 'Ruhende Freigaben bestätigen (nach dem Zurückspielen oder Wiedereinschalten eines Bereichs)', body: objekt({ ids: { type: 'array', minItems: 1, maxItems: 200, uniqueItems: true, items: UUID } }), response: { 200: { type: 'object', properties: { bestaetigt: { type: 'integer' } } } } } },
    async (req) => alsIch(req, async (c) => ({ bestaetigt: await freigabenBestaetigen(c, fach, req.benutzer.id, req.body.ids) })))

  // ---- Andere Personen ansehen ----

  app.get('/personen', { config: { recht: 'angemeldet' }, schema: { summary: 'Wer mir etwas freigegeben hat', response: { 200: liste({ id: TEXT, name: TEXT, bereiche: liste({ id: TEXT, name: TEXT, felder: { type: ['array', 'null'], items: TEXT }, mit_notizen: { type: 'boolean' }, bis: leer(ZEITPUNKT) }) }) } } },
    async (req) => imSchnappschuss(pool, req.benutzer.id, async (c) => {
      const da = await geltendeFreigaben(c, bereiche, { zweck: 'sehen', empfaenger: req.benutzer.id }), je = Map.groupBy(da, f => f.geber)
      const { rows } = await c.query('SELECT id, anzeigename AS name FROM benutzer WHERE id = ANY($1) ORDER BY anzeigename, id', [[...je.keys()]])
      return rows.map(p => ({ ...p, bereiche: je.get(p.id).map(f => ({ id: f.bereich, name: bereiche[f.bereich].name, felder: f.felder, mit_notizen: f.mit_notizen, bis: f.bis })) }))
    }))

  app.post('/personen/zeilen/lesen', {
    config: { recht: 'person', zweck: 'sehen', packen: true },
    schema: { summary: 'Freigegebene Zeilen einer anderen Person', description: 'Nur die Felder, die sie freigegeben hat. Bereiche ohne Freigabe stehen in nicht_frei; ist keiner frei, gibt es die Person nicht. Bei mehr als einer Seite weiter unverändert mitschicken.',
      body: objekt({ person: UUID, bereiche: { type: 'array', minItems: 1, maxItems: 40, uniqueItems: true, items: { type: 'string', maxLength: 40 } }, von: TAG, bis: TAG, weiter: { ...objekt({ tabelle: { type: 'string', maxLength: 60 }, tag: leer(TAG), id: UUID }), type: ['object', 'null'] } }, ['person', 'bereiche', 'von', 'bis']),
      response: { 200: { type: 'object', properties: { zeilen: { type: 'object', additionalProperties: liste({ id: TEXT, version: { type: 'integer' }, daten: { type: 'object', additionalProperties: true } }) }, nicht_frei: { type: 'array', items: TEXT }, weiter: { type: ['object', 'null'], properties: { tabelle: TEXT, tag: leer(TEXT), id: TEXT } } } } } }
  }, grosseAntwort(async (req) => {
    const { person, bereiche: gewollt, von, bis, weiter: ab = null } = req.body, ich = req.benutzer.id
    const r = await imSchnappschuss(pool, ich, async (c) => {
      const { frei, nicht_frei } = await personPruefen(c, bereiche, { person, empfaenger: ich, zweck: 'sehen', gewollt })
      req.freigabeGeprueft = true
      const tabellen = [...abgleich.tabellen.values()].filter(d => [...frei].some(([b, f]) => Object.hasOwn(freieFelder(bereiche[b], 'sehen', f), d.name))), aus = {}
      let zeilen = LESEN.zeilen, byte = GRENZEN.seiteByte, weiter = null, i = ab ? tabellen.findIndex(d => d.name === ab.tabelle) : 0
      // Schon die Abfrage lässt weg, was zu keinem freien Bereich gehört: Sonst verriete die Marke der nächsten Seite Tag und Kennung davon
      const nurFreie = (f, t) => [...f.keys()].filter(b => Object.hasOwn(bereiche[b].tabellen, t)).map(b => ['true', ...passtZu(bereiche[b].tabellen[t].wo)].join(' AND ')).join(' OR ')
      if (i < 0) throw new Fehler(400, 'fehler.eingabe')
      for (; i < tabellen.length && !weiter; i++) {
        const d = tabellen[i], s = await abgleich.zeilenLesen(c, d, person, { von, bis, ab: ab?.tabelle === d.name ? ab : null, filter: nurFreie(frei, d.name) }, { zeilen: Math.max(1, zeilen), byte: Math.max(1, byte) })
        const sichtbar = s.zeilen.map(z => ({ id: z.id, version: Number(z.version), daten: auszug(bereiche, 'sehen', frei, d.name, abgleich.inhalt(d.name, z)) })).filter(z => z.daten)
        if (sichtbar.length) aus[d.name] = sichtbar
        zeilen -= s.zeilen.length; byte -= s.byte
        if (s.weiter) weiter = { tabelle: d.name, ...s.weiter }
      }
      return { frei: [...frei.keys()], zeilen: aus, nicht_frei, weiter }
    })
    // Eine Ansicht zählt einmal, auch wenn sie mehrere Seiten braucht. Eingetragen wird immer: Die Angabe weiter kommt vom Betrachter
    try {
      for (const b of r.frei) await pool.query(`INSERT INTO zugriff AS z (geber, betrachter, bereich, tag, betrachter_name) VALUES ($1, $2, $3, current_date, $4)
        ON CONFLICT (geber, betrachter, bereich, tag) DO UPDATE SET anzahl = z.anzahl + $5, zuletzt = now(), betrachter_name = EXCLUDED.betrachter_name`, [person, ich, b, req.benutzer.anzeigename, ab ? 0 : 1])
    } catch (err) { throw err.code === '23503' ? new Fehler(404, 'person.unbekannt') : err } // das Konto ist gerade verschwunden
    return r
  }))

  app.get('/zugriffe', { config: { recht: 'angemeldet' }, schema: { summary: 'Wer was von mir angesehen hat, und Ereignisse am eigenen Konto (365 Tage)', response: { 200: { type: 'object', properties: {
    zugriffe: liste({ betrachter: { ...TEXT, description: 'Kennung der Person; der Name ist der von damals' }, name: TEXT, bereich: TEXT, tag: TEXT, anzahl: { type: 'integer' }, zuletzt: ZEITPUNKT }), ereignisse: liste({ art: TEXT, von: leer(TEXT), am: ZEITPUNKT }) } } } } },
  async (req) => ({
    zugriffe: (await pool.query('SELECT betrachter, betrachter_name AS name, bereich, tag, anzahl, zuletzt FROM zugriff WHERE geber = $1 ORDER BY zuletzt DESC LIMIT 1000', [req.benutzer.id])).rows,
    ereignisse: (await pool.query('SELECT art, von_name AS von, am FROM kontoereignis WHERE benutzer_id = $1 ORDER BY id DESC LIMIT 1000', [req.benutzer.id])).rows
  }))

  app.post('/hinweise/:id/erledigt', { config: { recht: 'angemeldet' }, schema: { summary: 'Hinweis erledigen', params: ID } },
    async (req) => { await hinweisErledigen(pool, req.benutzer.id, req.params.id, req.sitzungHash); return { ok: true } })

  // Lesen über POST: Der Bereich steht nie in der Adresse
  app.post('/bereiche/daten/zaehlen', {
    config: { recht: 'angemeldet' }, schema: { summary: 'Was das Löschen eines Bereichs nähme', description: 'eintraege: eigene, ohne Gelöschtes; seit: ihr frühester Tag. sicherungen: So viele nächtliche Sicherungen enthalten Gelöschtes noch.', body: objekt({ bereich: BEREICH }),
      response: { 200: { type: 'object', properties: { eintraege: { type: 'integer' }, seit: leer(TEXT), sicherungen: { type: 'integer' } } } } }
  }, async (req) => ({ ...await imSchnappschuss(pool, req.benutzer.id, (c) => bereichZaehlen(c, fach, req.benutzer.id, req.body.bereich)), sicherungen: app.e.sicherung.anzahl }))

  app.post('/bereiche/daten/loeschen', {
    config: { recht: 'angemeldet', rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { summary: 'Alle eigenen Daten eines Bereichs endgültig löschen', description: 'Sicherungen enthalten sie noch, bis sie ablaufen.', body: objekt({ bereich: BEREICH }), response: { 200: { type: 'object', properties: { geloescht: { type: 'integer' } } } } }
  }, async (req) => alsIch(req, async (c) => ({ geloescht: await bereichLoeschen(c, fach, req.benutzer.id, req.body.bereich) })))

  // ---- Persönliche Schlüssel ----
  // Sie sieht und erneuert nur die Person selbst, kein Admin. geraet liefert nur und läuft nicht ab, chat darf lesen und läuft ab.

  const MEINE = `SELECT id, name, art, klasse, token_anfang, erstellt_am, zuletzt_am, laeuft_ab FROM verbindung WHERE besitzer_id = $1`
  const ablauf = (art) => (art === 'chat' ? new Date(Date.now() + CHAT_TAGE * 86400_000) : null)
  const melden = async (c, req, id, name, art) => { await ereignis(c, req.benutzer.id, 'schluessel.neu'); await hinweisen(c, req.benutzer.id, 'schluessel.neu', { schluessel: id, name, art }, req.sitzungHash); await protokoll(c, req.benutzer.id, 'schluessel.neu', req.benutzer.id, { art }) }

  app.get('/ich/schluessel', { config: { recht: 'angemeldet' }, schema: { summary: 'Eigene Schlüssel', response: { 200: liste(SCHLUESSEL) } } }, async (req) => (await pool.query(MEINE + ' ORDER BY name, id', [req.benutzer.id])).rows)

  app.post('/ich/schluessel', {
    config: { recht: 'angemeldet', rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { summary: 'Neuer Schlüssel; nur diese Antwort zeigt ihn. Verlangt eine frische Anmeldung', body: objekt({ name: NAME, art: { enum: ['geraet', 'chat'] }, klasse: { enum: ['uhr', 'handy', null] } }, ['name', 'art']), response: { 201: { type: 'object', properties: { schluessel: { type: 'object', properties: SCHLUESSEL }, token: TEXT } } } }
  }, async (req, reply) => {
    const { name, art, klasse = null } = req.body, t = neuesToken(), ich = req.benutzer.id
    const r = await alsIch(req, async (c) => {
      await frischPruefen(c, req.sitzungHash)
      if ((await c.query('SELECT count(*)::int AS n FROM verbindung WHERE besitzer_id = $1', [ich])).rows[0].n >= SCHLUESSEL_MAX) throw new Fehler(429, 'fehler.zu_viele')
      let id
      try { id = (await c.query(`INSERT INTO verbindung (name, token_hash, token_anfang, art, besitzer_id, klasse, aktiv, richtung, laeuft_ab, erstellt_von) VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $5) RETURNING id`, [name.trim(), t.hash, t.anfang, art, ich, klasse, art === 'geraet' ? 'schreiben' : 'beide', ablauf(art)])).rows[0].id }
      catch (err) { throw err.code === '23505' ? new Fehler(409, 'verbindung.name_vergeben') : err }
      await melden(c, req, id, name.trim(), art)
      return (await c.query(MEINE + ' AND id = $2', [ich, id])).rows[0]
    })
    reply.code(201)
    return { schluessel: r, token: t.token }
  })

  app.post('/ich/schluessel/:id/token', {
    config: { recht: 'angemeldet', rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { summary: 'Schlüssel erneuern, der alte gilt nicht mehr. Verlangt eine frische Anmeldung', params: ID, response: { 200: { type: 'object', properties: { schluessel: { type: 'object', properties: SCHLUESSEL }, token: TEXT } } } }
  }, async (req) => {
    const t = neuesToken(), ich = req.benutzer.id
    return alsIch(req, async (c) => {
      const { rows: [v] } = await c.query(MEINE + ' AND id = $2', [ich, req.params.id])
      if (!v) throw new Fehler(404, 'fehler.unbekannt')
      await frischPruefen(c, req.sitzungHash)
      await c.query('UPDATE verbindung SET token_hash = $2, token_anfang = $3, laeuft_ab = $4 WHERE id = $1', [v.id, t.hash, t.anfang, ablauf(v.art)])
      await melden(c, req, v.id, v.name, v.art)
      return { schluessel: (await c.query(MEINE + ' AND id = $2', [ich, v.id])).rows[0], token: t.token }
    })
  })

  app.delete('/ich/schluessel/:id', { config: { recht: 'angemeldet' }, schema: { summary: 'Schlüssel löschen', params: ID } }, async (req, reply) => {
    await alsIch(req, async (c) => {
      if (!(await c.query('DELETE FROM verbindung WHERE id = $1 AND besitzer_id = $2', [req.params.id, req.benutzer.id])).rowCount) throw new Fehler(404, 'fehler.unbekannt')
      await protokoll(c, req.benutzer.id, 'schluessel.geloescht', req.benutzer.id)
    })
    return reply.code(204).send()
  })
}
