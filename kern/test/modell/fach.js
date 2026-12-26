// Das Fach zum Modell: dieselben Tabellen und Regeln wie in server.js (TAB, pruefen, darf, danach), aber beschrieben für den Kern.
import { fileURLToPath } from 'node:url'
import { FENSTER, GRENZE, GRENZE_E } from './server.js'

const WERT = ['int', { type: 'integer', minimum: 1, maximum: 8 }], TAG = ['datum', { type: 'string', format: 'date' }], TEXT = { type: 'string', maxLength: 60 }, UUID = { type: 'string', format: 'uuid' }
const leer = (s) => ({ ...s, type: [s.type, 'null'] })
const VIEL = { zeilen: 100000, byte: 1e9 }
const TEILE = ['json', { type: 'array', maxItems: 2, items: { type: 'object', required: ['k', 'am'], additionalProperties: false, properties: { k: TEXT, menge: { type: 'integer' }, am: { type: 'string', format: 'date-time' }, weg: { type: 'boolean' } } } }]
const loeschenDarf = (alt, daten, k) => daten !== null || !alt || alt.geloescht || alt.erstellt_von === k.person || k.rolle === 'verwalter'

/** Reihenfolge ohne Bedeutung: einheitlich, damit gleiche Listen gleich sind. */
const ordnen = (d) => { if (d?.teile) d.teile.sort((a, b) => (a.k < b.k ? -1 : 1)) }
const passt = (d) => !d?.teile || d.teile.reduce((n, x) => n + (x.weg ? 0 : x.menge), 0) <= 6
const listePruefen = (d) => { ordnen(d); return passt(d) ? undefined : { ablehnen: 'abgleich.schema' } }
const ohneAm = (d) => JSON.stringify([d.artikel, d.wert, d.erl, d.teile.map(({ k, menge, weg }) => [k, menge, !!weg]).sort()])
function positionPruefen(d, alt, k) {
  const r = listePruefen(d)
  if (r) return r
  if (alt && !alt.geloescht && alt.ek !== null) return !d || (d.erl && ohneAm(alt) === ohneAm(d)) ? { uebergehen: true } : { ablehnen: 'einkauf.abgeschlossen' }
  if (d?.erl && k.vereinigt) {
    const kannte = (f, x) => f.erl && f.teile.some(y => y.k === x.k && !y.weg)
    if (d.teile.some(x => !x.weg && !kannte(k.vereinigt.server, x) && !kannte(k.vereinigt.geraet, x))) d.erl = false
  }
}
async function summeRechnen(c, zeilen, { person }) {
  for (const tag of [...new Set(zeilen.flatMap(({ alt, neu }) => [alt?.tag, neu.tag]).filter(Boolean))].sort()) {
    const { rows: [{ n }] } = await c.query('SELECT coalesce(sum(wert), 0)::int AS n FROM eintrag WHERE benutzer_id = $1 AND tag = $2 AND geloescht_am IS NULL', [person, tag])
    const { rows: [da] } = await c.query('SELECT id, wert FROM summe WHERE benutzer_id = $1 AND tag = $2', [person, tag])
    if (da ? da.wert === n : !n) continue
    if (da) await c.query('UPDATE summe SET wert = $2 WHERE id = $1', [da.id, n])
    else await c.query(`INSERT INTO summe (id, benutzer_id, tag, wert, herkunft) VALUES (uuidv7(), $1, $2, $3, 'server')`, [person, tag, n])
  }
}
const H = { besitz: 'haushalt', strom: 'h', grenze: VIEL }, P = { besitz: 'person', strom: 'ich', grenze: VIEL }, E = { besitz: 'person', strom: 'empfindlich', grenze: VIEL }

const alles = (t) => Object.fromEntries(Object.entries(t).map(([n, felder]) => [n, { felder: Object.fromEntries(felder.map(f => [f, { name: f }])) }]))

export const fach = {
  tabellen: {
    rezept: { ...H, tag: null, spalten: { wert: WERT }, darf: loeschenDarf, grenze: { zeilen: GRENZE, byte: 1e9 } },
    notiz: { ...H, tag: null, spalten: { rez: ['text', UUID], wert: WERT }, bezug: { rez: { ziel: 'rezept', art: 'fest' } }, darf: (alt, daten, k) => !alt || alt.erstellt_von === k.person || (alt.erstellt_von === null && daten === null && k.rolle === 'verwalter') },
    eigen: { ...H, tag: null, spalten: { ers: ['text', leer(TEXT)], wert: WERT }, schluessel: ['ers'], schluesselWo: { ers: 'gesetzt' }, darf: loeschenDarf },
    artikel: { ...H, tag: null, spalten: { artikel: ['text', TEXT], wert: WERT, teile: TEILE }, schluessel: ['artikel'], vereinigen: { teile: 'k' }, pruefen: listePruefen },
    position: { ...H, tag: 'datum', fenster: FENSTER.position, spalten: { artikel: ['text', TEXT], wert: WERT, erl: ['bool', { type: 'boolean' }], teile: TEILE }, lesen: { ek: 'text', datum: 'datum' }, schluessel: ['artikel'], schluesselWo: { ek: 'leer' }, vereinigen: { teile: 'k' }, pruefen: positionPruefen },
    profil: { ...P, tag: null, festeId: true, spalten: { wert: WERT, zwei: ['int', { ...WERT[1], type: ['integer', 'null'] }], texte: ['json', { type: 'array', maxItems: 2, items: TEXT }], gesetzt: ['json', { type: 'object', additionalProperties: { type: 'string', format: 'date-time' } }] }, vereinigen: { texte: null }, einzeln: 'gesetzt' },
    tageswert: { ...P, tag: 'tag', fenster: FENSTER.tageswert, spalten: { sl: ['text', TEXT], tag: TAG, quelle: ['text', TEXT], wert: WERT }, schluessel: ['sl'] },
    bogen: { ...P, tag: 'tag', fenster: FENSTER.bogen, spalten: { tag: TAG, wert: WERT }, schluessel: ['tag'] },
    eintrag: { ...P, tag: 'tag', fenster: FENSTER.eintrag, spalten: { tag: TAG, wert: WERT, rez: ['text', leer(UUID)], nw: ['int', { type: ['integer', 'null'] }] }, lesen: { angelegt_von: 'text' }, personen: ['angelegt_von'], bezug: { rez: { ziel: 'rezept', art: 'weich' } }, danach: summeRechnen, grenze: { zeilen: GRENZE_E, byte: 1e9 } },
    fuer_andere: { ...P, tag: 'tag', fenster: FENSTER.fuer_andere, spalten: { an: ['text', leer(UUID)], tag: TAG, wert: WERT }, lesen: { stand: 'text' }, nurServer: ['ziel_id', 'ziel_version'], personen: ['an'], spiegelt: { ziel: 'eintrag', person: 'an', felder: ['tag', 'wert'] } },
    stimmung: { ...E, tag: 'tag', spalten: { tag: TAG, wert: WERT }, schluessel: ['tag'] },
    angabe: { ...E, tag: null, festeId: true, spalten: { wert: WERT } },
    summe: { ...P, tag: 'tag', spalten: { tag: ['datum'], wert: ['int'] }, schluessel: ['tag'], nurLesen: true }
  },
  bereiche: { essen: { tabellen: alles({ eintrag: ['tag', 'wert', 'rez', 'nw', 'angelegt_von'], summe: ['tag', 'wert'] }), zwecke: { eintragen: {} }, abWerk: true }, bewegung: { tabellen: alles({ tageswert: ['sl', 'tag', 'quelle', 'wert'] }) },
    blatt: { tabellen: alles({ bogen: ['tag', 'wert'] }) }, befinden: { tabellen: alles({ stimmung: ['tag', 'wert'], angabe: ['wert'] }), empfindlich: true } },
  ohneBereich: ['profil', 'fuer_andere'],
  migrationen: fileURLToPath(new URL('./migrationen/', import.meta.url))
}
