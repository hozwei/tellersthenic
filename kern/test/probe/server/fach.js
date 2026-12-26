// Probe-Fach: Übergabe an den Kern. Beweist, dass der Kern ohne das eigentliche Fach läuft.
import { fileURLToPath } from 'node:url'
import { zusammenfuehren } from '../../../server/beschreibung.js'
import { BEREICHE, OHNE_BEREICH } from '../gemeinsam/bereiche.js'
import { TABELLEN } from '../gemeinsam/tabellen.js'

const hier = (pfad) => fileURLToPath(new URL(pfad, import.meta.url))
const KB = 1024
const DATUM = { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', format: 'date' }
const ZEIT = { type: 'string', format: 'date-time', maxLength: 40 }
const UUID = { type: 'string', format: 'uuid' }
const leer = (s) => ({ ...s, type: [s.type, 'null'] })
const NAME = (max) => ({ type: 'string', minLength: 1, maxLength: max, pattern: '\\S' })

/** Summe je Tag: Zahl der Zeilen aus Notizbuch und Tagebuch, Summe von zahl. Schreibt nur bei Änderung; ein Tag ohne Zeilen behält seine Zeile mit 0. */
async function summeRechnen(c, zeilen, { person }) {
  const tage = [...new Set(zeilen.flatMap(({ alt, neu }) => [alt?.datum, neu.datum]).filter(Boolean))].sort()
  for (const tag of tage) {
    await c.query(`INSERT INTO summe AS s (id, benutzer_id, datum, anzahl, zahl, intern, herkunft)
        SELECT uuidv7(), $1, $2::date, count(*)::int, sum(zahl), 'gerechnet aus ' || count(*), 'server' FROM (
          SELECT zahl FROM notizbuch WHERE benutzer_id = $1 AND datum = $2::date AND geloescht_am IS NULL
          UNION ALL SELECT NULL FROM tagebuch WHERE benutzer_id = $1 AND datum = $2::date AND geloescht_am IS NULL) x
      ON CONFLICT (benutzer_id, datum) DO UPDATE SET anzahl = EXCLUDED.anzahl, zahl = EXCLUDED.zahl, intern = EXCLUDED.intern
        WHERE (s.anzahl, s.zahl) IS DISTINCT FROM (EXCLUDED.anzahl, EXCLUDED.zahl)`, [person, tag])
  }
}

/** Löschen darf im Haushalt, wer eine Zeile anlegte, oder ein Verwalter. */
const loeschenDarf = (alt, daten, k) => daten !== null || !alt || alt.geloescht || alt.erstellt_von === k.person || k.rolle === 'verwalter'
/** Inhalt ohne die Zeiten, zum Vergleichen. */
const ohneAm = (d) => JSON.stringify({ artikel: d.artikel, text: d.text, anteile: d.anteile.map(x => [x.schluessel, x.menge ?? null, !!x.weg]) })

/** Offene Zeilen im Korb: Abgeschlossenes ist fest, und ein neuer Anteil öffnet eine abgehakte Zeile wieder. */
function korbzeilePruefen(daten, alt, k) {
  if (alt && !alt.geloescht && alt.abschluss_id) {
    if (!daten) return { uebergehen: true }
    // Das Gerät kannte den Abschluss noch nicht: bloßes Abhaken übergehen, alles andere ist ein neuer Wunsch
    if (daten.erledigt_am && ohneAm(daten) === ohneAm(alt)) return { uebergehen: true }
    return { ablehnen: 'probe.abgeschlossen' }
  }
  if (daten?.erledigt_am && k.vereinigt) {
    const kannte = (f, x) => f.erledigt_am && f.anteile.some(y => y.schluessel === x.schluessel && !y.weg)
    if (daten.anteile.some(x => !x.weg && !kannte(k.vereinigt.server, x) && !kannte(k.vereinigt.geraet, x))) daten.erledigt_am = null
  }
}

const SERVER = {
  zettel: {
    spalten: { titel: ['text', NAME(200)], kuerzel: ['text', leer(NAME(20))], inhalt: ['json', leer({ type: 'object' })], bild_id: ['text', leer(UUID)] },
    darf: loeschenDarf, verlauf: true, papierkorb: 'alle', grenze: { zeilen: 500, byte: 1024 * KB }
  },
  randnotiz: {
    spalten: { zettel_id: ['text', UUID], text: ['text', NAME(500)] },
    // Ändern und löschen nur, wer sie schrieb. Gibt es das Konto nicht mehr, darf ein Verwalter löschen
    darf: (alt, daten, k) => !alt || alt.erstellt_von === k.person || (alt.erstellt_von === null && daten === null && k.rolle === 'verwalter'),
    papierkorb: 'eigene',
    grenze: { zeilen: 2000, byte: 500 * KB }
  },
  korbzeile: {
    spalten: {
      artikel: ['text', NAME(80)], text: ['text', leer({ type: 'string', maxLength: 200 })], erledigt_am: ['zeit', leer(ZEIT)],
      anteile: ['json', { type: 'array', maxItems: 20, items: { type: 'object', required: ['schluessel', 'am'], additionalProperties: false, properties: {
        schluessel: { type: 'string', minLength: 1, maxLength: 80 }, menge: { type: 'number' }, am: ZEIT, weg: { type: 'boolean' } } } }]
    },
    lesen: { erledigt_von: 'text', abschluss_id: 'text', datum: 'datum' }, personen: ['erledigt_von'],
    zusatz: (alt, daten, k) => ({ erledigt_von: !daten.erledigt_am ? null : alt?.erledigt_am ? alt.erledigt_von : k.person }),
    vereinigen: { anteile: 'schluessel' }, pruefen: korbzeilePruefen, grenze: { zeilen: 2000, byte: 500 * KB }
  },
  tagebuch: {
    spalten: { datum: ['datum', DATUM], text: ['text', NAME(500)], zettel_id: ['text', leer(UUID)] },
    lesen: { angelegt_von: 'text' }, personen: ['angelegt_von'], danach: summeRechnen,
    pruefen: (daten) => (daten?.text === 'unzulässig' ? { ablehnen: 'abgleich.schema' } : undefined),
    grenze: { zeilen: 1000, byte: 500 * KB }
  },
  gabe: {
    spalten: { an_benutzer_id: ['text', leer(UUID)], datum: ['datum', DATUM], text: ['text', { type: 'string', minLength: 1, maxLength: 600 }] },
    lesen: { stand: 'text' }, nurServer: ['ziel_id', 'ziel_version'], personen: ['an_benutzer_id'], grenze: { zeilen: 1000, byte: 500 * KB }
  },
  geheimnis: {
    spalten: { datum: ['datum', DATUM], stufe: ['int', { type: 'integer', minimum: 1, maximum: 4 }], notiz: ['text', leer({ type: 'string', maxLength: 500 })] },
    grenze: { zeilen: 1000, byte: 500 * KB }
  },
  notizbuch: {
    // „zahl“ schickt eine ältere App noch nicht
    optional: { zahl: null, merkmale: null },
    spalten: {
      datum: ['datum', DATUM], titel: ['text', NAME(120)], text: ['text', leer({ type: 'string', maxLength: 2000 })],
      zahl: ['zahl', leer({ type: 'number', minimum: -1000000, maximum: 1000000 }), 3], fertig_am: ['zeit', leer(ZEIT)], merkmale: ['json', leer({ type: 'object' })]
    },
    lesen: { zuerst_fertig_am: 'zeit' },
    zusatz: (alt, daten) => (daten.fertig_am && !alt?.zuerst_fertig_am ? { zuerst_fertig_am: daten.fertig_am } : {}),
    pruefen(daten) {
      if (!daten) return
      daten.titel = daten.titel.replace(/\s+/g, ' ').trim()
      if (daten.fertig_am && daten.fertig_am.slice(0, 10) < daten.datum) return { ablehnen: 'abgleich.schema' }
      // Eine Vorlage der App, die nie eine Zeile werden soll
      if (daten.titel === 'Übergehen') return { uebergehen: true }
    },
    danach: summeRechnen,
    grenze: { zeilen: 200, byte: 100 * KB }
  },
  kasten: { spalten: { name: ['text', NAME(60)] }, grenze: { zeilen: 5000, byte: 1024 * KB } },
  ding: { spalten: { kasten_id: ['text', UUID], menge: ['int', { type: 'integer', minimum: 0, maximum: 100000 }] }, grenze: { zeilen: 20000, byte: 100 * KB } },
  vorliebe: {
    vereinigen: { worte: null },
    spalten: {
      worte: ['json', { type: 'array', maxItems: 40, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 60 } }],
      farbe: ['text', leer({ type: 'string', maxLength: 40 })], form: ['text', leer({ type: 'string', maxLength: 40 })],
      gesetzt: ['json', { type: 'object', additionalProperties: ZEIT }]
    },
    // „form“ kam später dazu
    optional: { form: null },
    grenze: { zeilen: 1, byte: 10 * KB }
  },
  tagblatt: { spalten: { datum: ['datum', DATUM], stufe: ['int', { type: 'integer', minimum: 1, maximum: 4 }] }, grenze: { zeilen: 5000, byte: 100 * KB } },
  summe: { spalten: { datum: ['datum'], anzahl: ['int'], zahl: ['zahl'] }, nurServer: ['intern'], grenze: { zeilen: 5000, byte: 100 * KB } }
}

/** Was die Aufträge der Probe tun; Tests setzen hier ihre eigene Funktion ein.
 * @type {Record<'leicht'|'ki'|'meldung'|'plan', (k: any) => Promise<any>>} */
export const LAUF = { leicht: async (k) => ({ ergebnis: { echo: k.daten } }), ki: async () => {}, meldung: async (k) => { await k.melden(k.daten) }, plan: async () => {} }

export const fach = {
  tabellen: zusammenfuehren(TABELLEN, SERVER),
  bereiche: BEREICHE,
  ohneBereich: OHNE_BEREICH,
  migrationen: hier('./migrationen/'),
  sprachen: hier('./sprachen/'),
  web: hier('../web/dist/'),
  module: [async (app) => {
    app.get('/probe', { config: { recht: 'angemeldet' }, schema: { summary: 'Route des Probe-Fachs', response: { 200: { type: 'object', properties: { person: { type: 'string' } } } } } },
      async (req) => ({ person: req.benutzer.id }))
  }],
  // Jedes Konto hat von Anfang an seine Vorliebe. Legt nur an, was fehlt.
  beimAnlegen: async (c, person) => { await c.query(`INSERT INTO vorliebe (id, benutzer_id, worte, herkunft) VALUES ($1, $1, '[]', 'server') ON CONFLICT (id) DO NOTHING`, [person]) },
  // Merker gehen mit dem Konto; mit einem Bereich verschwinden die, die nach ihm heißen, mit einem Haushalt seine Ablage
  beimLoeschen: async (c, { person, bereich, haushalt, bis = null }) => {
    if (haushalt) return c.query('DELETE FROM ablage WHERE haushalt_id = $1', [haushalt])
    await c.query('DELETE FROM merker WHERE benutzer_id = $1 AND ($2::text IS NULL OR wort = $2)', [person, bereich ?? null])
    if (bereich) await c.query('DELETE FROM ablage WHERE benutzer_id = $1 AND wort = $2 AND ($3::timestamptz IS NULL OR am <= $3)', [person, bereich, bis])
    if (!bereich) for (const t of ['stempel', 'ablage']) await c.query(`DELETE FROM ${t} WHERE benutzer_id = $1`, [person])
  },
  beimAustritt: async (c, { haushalt, person }) => { await c.query('DELETE FROM ablage WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person]) },
  aufbewahrung: [async (pool, { jetzt }) => { await pool.query(`DELETE FROM merker WHERE am < ${jetzt} - interval '7 days'`) }],
  // Eine Ablage „sichtbar“ gilt nur, solange die Person etwas freigegeben hat
  beimZurueckspielen: async (c) => { await c.query(`DELETE FROM ablage a WHERE wort = 'sichtbar' AND NOT EXISTS (SELECT 1 FROM freigabe WHERE geber = a.benutzer_id AND widerrufen_am IS NULL)`) },
  sicherungOhne: ['merker'],
  rechteTabellen: ['stempel'],
  inhaltTabellen: ['ablage'],
  startschritte: [async (pool, log) => { log(`Probe-Fach: ${(await pool.query('SELECT count(*)::int AS n FROM merker')).rows[0].n} Merker`) }],
  auftraege: {
    'probe.leicht': { platz: 'leicht', lauf: (k) => LAUF.leicht(k) }, 'probe.ki': { platz: 'ki', frist: 100, lauf: (k) => LAUF.ki(k) }, 'probe.meldung': { platz: 'meldung', lauf: (k) => LAUF.meldung(k) },
    'probe.plan': { platz: 'leicht', wiederholen: 0, lauf: (k) => LAUF.plan(k) }, 'probe.schwer': { platz: 'schwer', wiederholen: 1, datei: new URL('./schwer.js', import.meta.url) }
  },
  zeitplan: [{ art: 'probe.plan', uhrzeit: '04:20', zufall: 40 }],
  ziele: {
    fest: { namen: ['dienst.example', '*.unter.example'], frist: 1, hoechstens: 1000, gesamt: { anzahl: 500, minuten: 1 } },
    offen: { namen: 'oeffentlich', frist: 1, hoechstens: 1000, typen: ['text/html'], jePerson: { anzahl: 20, minuten: 60 } },
    eigen: { umgebung: 'APP_PROBE_URL', frist: 1, hoechstens: 1000 },
    strom: { namen: ['dienst.example'], ohneDaten: 1, hoechstens: 1_000_000 }
  },
  anlaesse: ['wecker', 'stille'],
  verbindungsarten: { app: { schreiben: ['notizbuch', 'tagblatt'] } }
}
