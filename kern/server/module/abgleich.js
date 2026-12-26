// Routen des Offline-Abgleichs: ein Endpunkt für alle Daten, die die App ohne Netz ändert, dazu die unterlegenen Fassungen. Mechanik: ../abgleich.js.
import { Fehler } from '../hilfen.js'
import { grosseAntwort } from '../anmeldeschutz.js'
import { GRENZEN } from '../abgleich.js'
import { hinweiseLesen } from '../ereignis.js'
import { mitgliedPruefen } from '../rechte.js'
import { imSchnappschuss, mitSperren } from '../sperren.js'

export const ZEIT = { type: 'string', format: 'date-time', maxLength: 40 }
export const UUID = { type: 'string', format: 'uuid' }
export const TAG = { type: 'string', format: 'date', pattern: '^[12][0-9]{3}-' }
export const NUMMER = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }

/** Zeilen je Antwort beim Lesen eines Zeitraums (Byte: GRENZEN.seiteByte). */
export const LESEN = { zeilen: 2000 }

/** Schema eines Korbs für diese Tabellen (App und Verbindungen). haushalt: Zeilen eines Haushalts nennen ihn; nachsehen: ../abgleich.js, korbSchreiben. */
export const korbSchema = (tabellen, { haushalt = false, nachsehen = false } = {}) => ({
  type: 'array', maxItems: 300, items: { type: 'object', required: ['tabelle', 'id'], additionalProperties: false, properties: {
    tabelle: tabellen.length ? { enum: tabellen } : { type: 'string', maxLength: 0 }, id: UUID, ...(haushalt ? { haushalt_id: { ...UUID, type: ['string', 'null'] } } : {}), ...(nachsehen ? { nachsehen: { const: true } } : {}),
    version_basis: { type: ['integer', 'null'], minimum: 0 }, daten: { type: ['object', 'null'] }, geaendert_geraet: { ...ZEIT, type: ['string', 'null'] }, geloescht: { type: 'boolean' } } }
})

/** Dieselbe Zeile zweimal im Korb: Welche gälte, hinge an der Reihenfolge. */
export function doppeltePruefen(aenderungen) {
  const da = new Set()
  for (const e of aenderungen) { const k = e.tabelle + ':' + e.id; if (da.has(k)) throw new Fehler(400, 'fehler.eingabe'); da.add(k) }
}

const LEER = (s) => ({ ...s, type: [s.type, 'null'] })
const TEXT = { type: 'string' }
const ZEILE = {
  type: 'object', properties: {
    tabelle: TEXT, id: TEXT, haushalt_id: LEER(TEXT), version: { type: 'integer' }, aenderung_nr: { type: 'integer' }, geloescht: { type: 'boolean' }, geaendert_geraet: LEER(TEXT), herkunft: TEXT,
    erstellt_von: LEER(TEXT), geaendert_von: LEER(TEXT), daten: { type: ['object', 'null'], additionalProperties: true, description: 'null, wenn die Zeile gelöscht ist' } }
}
const HAUSHALT = {
  type: 'object', properties: {
    id: TEXT, name: TEXT, ruht: { type: 'boolean' }, rolle: TEXT, vorgabe: { type: 'boolean' },
    mitglieder: { type: 'array', items: { type: 'object', properties: { id: TEXT, name: TEXT, rolle: TEXT, darf_ich_eintragen: { type: 'boolean' } } } } }
}
const ANTWORT = {
  type: 'object', properties: {
    ergebnisse: { type: 'array', items: { type: 'object', properties: { tabelle: TEXT, id: TEXT, status: { enum: ['ok', 'konflikt', 'abgelehnt', 'unbekannt'] }, fehler: TEXT, gewinner: { enum: ['geraet', 'server'] }, zeile: LEER(ZEILE) } } },
    stroeme: { type: 'array', items: { type: 'object', properties: { strom: TEXT, aenderungen: { type: 'array', items: ZEILE }, stand: { type: 'integer' }, mehr: { type: 'boolean' }, laden_bis: { type: 'integer' }, voll: { type: 'boolean' }, bereinigt: { type: 'integer' } } } },
    haushalte: { type: 'array', items: HAUSHALT },
    freigaben: { type: 'array', items: { type: 'object', properties: { bereich: TEXT, felder: { type: ['array', 'null'], items: TEXT }, mit_notizen: { type: 'boolean' }, bis: { type: ['string', 'null'], format: 'date-time' }, textfassung: { type: 'integer' } } } },
    konflikte: { type: 'integer' },
    hinweise: { type: 'array', items: { type: 'object', properties: { id: TEXT, art: TEXT, am: { type: 'string', format: 'date-time' }, darf: { type: 'boolean', description: 'Diese Sitzung kann ihn erledigen (POST /hinweise/:id/erledigt)' },
      angaben: { type: 'object', additionalProperties: true, description: 'Je art. anmeldung.neu: geraet, sitzung (für DELETE /ich/sitzungen/:id). schluessel.neu: name, art, schluessel (Kennung). schluessel.laeuft_weiter: schluessel ([{id, name}]). freigabe.neu: freigabe (Kennung), bereich, zweck, empfaenger, empfaenger_name, ab. haushalt.neu, haushalt.antrag, haushalt.verwalter: haushalt, haushalt_name, person, name; haushalt.neu dazu erlaubt, wenn die Person schon eintragen darf. haushalt.entfernt: haushalt, haushalt_name, ziel und ziel_name (Haushalt mit den Kopien), kopiert, ausgelassen. haushalt.bestaetigt: haushalt, haushalt_name. Hinweise zu einem Haushalt kommen nur, solange stimmt, was sie sagen. sitzung, schluessel und freigabe sind leer, wenn es dort nichts mehr zu beenden gibt.' } } } } }
}

export default async function (app) {
  const { pool } = app, abgleich = app.fach.abgleich

  app.post('/abgleich', {
    bodyLimit: 4 * 1024 * 1024,
    config: { recht: 'angemeldet', packen: true, rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: {
      summary: 'Änderungen eines Geräts schreiben und lesen, was sich in seinen Strömen geändert hat',
      description: 'anfrage ist Pflicht, sobald es Änderungen gibt: Kommt dieselbe noch einmal, wird nichts ein zweites Mal ausgeführt. nachsehen fragt nur, ob ein Eintrag aus dieser anfrage ausgeführt ist, und schickt keinen Inhalt; status unbekannt heißt nein, und dabei bleibt es. stroeme darf leer sein. Ein Strom, den die Person nicht lesen darf, fehlt in der Antwort.',
      body: { type: 'object', required: ['stroeme', 'aenderungen'], additionalProperties: false, properties: {
        benutzer_id: UUID, anfrage: UUID,
        stroeme: { type: 'array', maxItems: 20, items: { type: 'object', required: ['strom', 'seit'], additionalProperties: false, properties: {
          strom: { type: 'string', pattern: '^(ich|empfindlich|h):[0-9a-f-]{36}$' }, seit: NUMMER, laden_bis: NUMMER, bereinigt: NUMMER } } },
        fenster_ab: { type: 'object', maxProperties: 100, additionalProperties: TAG },
        aenderungen: korbSchema(abgleich.namen, { haushalt: true, nachsehen: true }) } },
      response: { 200: ANTWORT }
    }
  }, grosseAntwort(async (req) => {
    const ich = req.benutzer.id, { stroeme, aenderungen, anfrage, fenster_ab: fensterAb = {} } = req.body
    // Die Daten auf dem Gerät gehören einem anderen Konto als die Sitzung: nichts schreiben (Wechsel des Kontos am selben Gerät).
    if (req.body.benutzer_id && req.body.benutzer_id !== ich) throw new Fehler(409, 'abgleich.anderes_konto')
    doppeltePruefen(aenderungen)
    if ((aenderungen.length && !anfrage) || new Set(stroeme.map(s => s.strom)).size !== stroeme.length) throw new Fehler(400, 'fehler.eingabe')
    // Erst schreiben und festschreiben, dann lesen: Alles in der Antwort stammt aus einem Schnappschuss danach.
    const geschrieben = aenderungen.length
      ? await mitSperren(pool, { person: ich, besitzer: (db) => abgleich.besitzerBestimmen(db, ich, aenderungen) }, (c, gesperrt) => abgleich.korbSchreiben(c, req, ich, aenderungen, { gesperrt, anfrage }))
      : []
    return imSchnappschuss(pool, ich, async (c) => ({
      ergebnisse: await abgleich.ergebnisseLesen(c, ich, geschrieben),
      stroeme: await abgleich.stroemeLesen(c, ich, stroeme, { fensterAb }),
      haushalte: await abgleich.haushalteLesen(c, ich),
      freigaben: await abgleich.coachFreigaben(c, ich),
      konflikte: (await c.query('SELECT count(*)::int AS n FROM abgleich_konflikt WHERE benutzer_id = $1 AND gesehen_am IS NULL', [ich])).rows[0].n,
      hinweise: await hinweiseLesen(c, ich, req.sitzungHash)
    }))
  }))

  // Ältere Tage und Tabellen, die nicht auf dem Gerät liegen. POST, weil Tabelle und Zeitraum sonst in den Protokollen von Server und Firewall stünden.
  app.post('/zeilen/lesen', {
    config: { recht: 'angemeldet', packen: true },
    schema: { summary: 'Eigene Zeilen eines Zeitraums', description: 'Mit von und bis oder alle. Zeilen eines Haushalts nennen haushalt_id. Bei mehr als einer Seite weiter unverändert mitschicken. Tabellen ohne Tag kommen immer ganz.',
      body: { type: 'object', required: ['tabelle'], additionalProperties: false, properties: { tabelle: { enum: abgleich.namen }, haushalt_id: UUID, von: TAG, bis: TAG, alle: { const: true },
        weiter: { type: ['object', 'null'], required: ['tag', 'id'], additionalProperties: false, properties: { tag: { ...TAG, type: ['string', 'null'] }, id: UUID } } },
        oneOf: [{ required: ['von', 'bis'], not: { required: ['alle'] } }, { required: ['alle'], not: { anyOf: [{ required: ['von'] }, { required: ['bis'] }] } }] },
      response: { 200: { type: 'object', properties: { zeilen: { type: 'array', items: ZEILE }, weiter: { type: ['object', 'null'], properties: { tag: LEER(TEXT), id: TEXT } } } } } }
  }, grosseAntwort(async (req) => {
    const ich = req.benutzer.id, { tabelle, haushalt_id: h, von, bis, weiter: ab } = req.body, d = abgleich.tabellen.get(tabelle)
    if ((d.besitz === 'haushalt') !== !!h) throw new Fehler(400, 'fehler.eingabe')
    return imSchnappschuss(pool, ich, async (c) => {
      if (h) await mitgliedPruefen(c, h, ich)
      const { zeilen, weiter } = await abgleich.zeilenLesen(c, d, h ?? ich, { von, bis, ab }, { zeilen: LESEN.zeilen, byte: GRENZEN.seiteByte })
      return { zeilen: zeilen.map(z => abgleich.ausgabe(tabelle, z)), weiter }
    })
  }))

  // Unterlegene Fassungen zum Ansehen: die neuesten, höchstens 100 und GRENZEN.ansicht Byte (mindestens eine); die App lädt
  // nach „gesehen“ neu und bekommt dann die nächsten.
  app.get('/ich/konflikte', {
    config: { recht: 'angemeldet', rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: { response: { 200: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string' }, tabelle: { type: 'string' }, zeile_id: { type: 'string' }, gewinner: { type: 'string' },
      unterlegen: { type: 'object', additionalProperties: true }, unterlegen_geloescht: { type: 'boolean' },
      unterlegen_geraet: { type: ['string', 'null'], format: 'date-time' }, erstellt_am: { type: 'string', format: 'date-time' } } } } } }
  }, grosseAntwort(async (req) => (await pool.query(
    `SELECT id, tabelle, zeile_id, gewinner, unterlegen, unterlegen_geloescht, unterlegen_geraet, erstellt_am FROM (
       SELECT k.*, octet_length(unterlegen::text) AS byte, sum(octet_length(unterlegen::text)) OVER (ORDER BY erstellt_am DESC, id DESC) AS bis_hier
         FROM abgleich_konflikt k WHERE benutzer_id = $1 AND gesehen_am IS NULL ORDER BY erstellt_am DESC, id DESC LIMIT 100) x
      WHERE bis_hier - byte < $2 ORDER BY erstellt_am DESC, id DESC`, [req.benutzer.id, GRENZEN.ansicht])).rows))

  app.post('/ich/konflikte/gesehen', {
    config: { recht: 'angemeldet' },
    schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 100, items: UUID } } } }
  }, async (req) => {
    await pool.query('UPDATE abgleich_konflikt SET gesehen_am = now() WHERE benutzer_id = $1 AND id = ANY($2) AND gesehen_am IS NULL', [req.benutzer.id, req.body.ids])
    return { ok: true }
  })
}
