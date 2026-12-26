// Wer darf was von wem? Eine Prüfung für alles, was Daten einer Person zu jemand anderem bringt oder jemanden für sie schreiben lässt. Sie läuft in
// derselben Transaktion wie der Zugriff und bei jedem Zugriff neu: So endet mit dem Widerruf, dem Austritt oder dem Ausschalten auch die Wirkung.

import { auszug, bereicheLesen, freieSchluessel, imBereich, kuerzen } from '../gemeinsam/bereiche.js'
import { Fehler } from './hilfen.js'

export { bereicheLesen }
/** @typedef {import('../gemeinsam/bereiche.js').Bereich} Bereich */

/** Führt die Person diesen Bereich? */
export async function bereichAn(c, bereiche, person, bereich) {
  const { rows: [z] } = await c.query('SELECT an FROM bereich_einstellung WHERE benutzer_id = $1 AND bereich = $2 AND geloescht_am IS NULL', [person, bereich])
  return z ? z.an : !!bereiche[bereich]?.abWerk
}

/** Gemeinsamer Haushalt von Geber (x) und Empfänger (y). */
const haushaltMit = (bedingung) => `EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN haushalt_mitglied y USING (haushalt_id) WHERE x.benutzer_id = f.geber AND y.benutzer_id::text = f.empfaenger AND ${bedingung})`
// Einer, in dem keine der beiden Mitgliedschaften ruht
const GEMEINSAM = haushaltMit('NOT x.ruht AND NOT y.ruht')
// Hilfe holen: ein Admin ohne gemeinsamen Haushalt, höchstens 7 Tage
const HILFE = `(f.zweck = 'sehen' AND f.hilfe AND f.ab > now() - interval '7 days' AND EXISTS (SELECT 1 FROM benutzer e WHERE e.id::text = f.empfaenger AND e.rolle = 'admin'))`
const PERSON = `f.empfaenger <> g.id::text AND EXISTS (SELECT 1 FROM benutzer e WHERE e.id::text = f.empfaenger AND e.aktiv AND e.loeschen_seit IS NULL) AND (${GEMEINSAM} OR ${HILFE})`
/** Verbindung f.empfaenger: eingeschaltet, passende Art, der Person zugeordnet oder ihre eigene. */
const VERBINDUNG = `EXISTS (SELECT 1 FROM verbindung v WHERE v.id::text = f.empfaenger AND v.art = f.zweck AND v.aktiv AND (v.laeuft_ab IS NULL OR v.laeuft_ab > now())
  AND (v.besitzer_id = g.id OR EXISTS (SELECT 1 FROM verbindung_benutzer vb WHERE vb.verbindung_id = v.id AND vb.benutzer_id = g.id)))`
const EMPFAENGER = { sehen: PERSON, eintragen: PERSON, haus: VERBINDUNG, app: VERBINDUNG, chat: VERBINDUNG, coach: `f.empfaenger = 'selbst'`, trainingsapp: `f.empfaenger = 'selbst'` }

/**
 * SQL: Besteht die Freigabe f noch? Weder widerrufen noch abgelaufen, und es gibt den Empfänger. Eine ruhende besteht. Genau diese sieht die Person auf
 * ihrer Seite; ob eine gerade wirkt, sagt geltendeFreigaben.
 */
export const BESTEHT = `f.widerrufen_am IS NULL AND (f.bis IS NULL OR f.bis > now()) AND (f.zweck IN ('coach', 'trainingsapp', 'anbieter')
  OR EXISTS (SELECT 1 FROM benutzer e WHERE e.id::text = f.empfaenger AND e.loeschen_seit IS NULL) OR EXISTS (SELECT 1 FROM verbindung v WHERE v.id::text = f.empfaenger))`
/**
 * SQL: Woran es liegt, dass eine bestehende Freigabe f zwischen Personen nicht wirkt, auch wenn sie nicht ruht; leer: an nichts. Dieselben Regeln wie
 * PERSON, nur mit Grund: Die Seite nennt ihn, sonst wartete jemand auf das Falsche.
 */
export const HAENGT = `CASE WHEN f.zweck NOT IN ('sehen', 'eintragen') THEN NULL WHEN NOT EXISTS (SELECT 1 FROM benutzer e WHERE e.id::text = f.empfaenger AND e.aktiv) THEN 'konto'
  WHEN ${GEMEINSAM} OR ${HILFE} THEN NULL WHEN ${haushaltMit('NOT x.ruht')} THEN 'andere' WHEN ${haushaltMit('true')} THEN 'ich' ELSE 'nie' END`

/**
 * Alle Freigaben, die gerade gelten: nicht widerrufen, nicht ruhend, Frist nicht vorbei, Bereich eingeschaltet, Konten aktiv, Empfänger berechtigt.
 * geber und bereich leer: alle.
 * @param {any} c
 * @param {Record<string, Bereich>} bereiche
 * @param {{geber?: string[]|null, bereich?: string|null, zweck: string, empfaenger: string}} was
 * @returns {Promise<{geber: string, bereich: string, felder: string[]|null, mit_notizen: boolean, bis: Date|null, textfassung: number, hilfe: boolean}[]>}
 */
export async function geltendeFreigaben(c, bereiche, { geber = null, bereich = null, zweck, empfaenger }) {
  if (!Object.hasOwn(EMPFAENGER, zweck)) throw new Error(`Zweck „${zweck}“ kennt noch keinen Empfänger`)
  const moegliche = Object.keys(bereiche).filter(b => Object.hasOwn(bereiche[b].zwecke, zweck))
  return (await c.query(`SELECT f.geber, f.bereich, f.felder, f.mit_notizen, f.bis, f.textfassung, f.hilfe FROM freigabe f JOIN benutzer g ON g.id = f.geber
      LEFT JOIN bereich_einstellung b ON b.benutzer_id = g.id AND b.bereich = f.bereich AND b.geloescht_am IS NULL
    WHERE f.zweck = $1 AND f.empfaenger = $2::text AND ($3::uuid[] IS NULL OR f.geber = ANY($3)) AND ($4::text IS NULL OR f.bereich = $4) AND f.bereich = ANY($5)
      AND f.widerrufen_am IS NULL AND NOT f.ruht AND (f.bis IS NULL OR f.bis > now()) AND g.aktiv AND g.loeschen_seit IS NULL AND coalesce(b.an, f.bereich = ANY($6)) AND ${EMPFAENGER[zweck]} ORDER BY f.geber, f.bereich`,
  [zweck, empfaenger, geber, bereich, moegliche, moegliche.filter(b => bereiche[b].abWerk)])).rows
}

/**
 * Welche dieser Personen lassen empfaenger bei bereich das zu? Zwecke zwischen Personen: sehen und eintragen.
 * @param {any} c
 * @param {Record<string, Bereich>} bereiche
 * @param {{geber: string[], bereich: string, zweck: 'sehen'|'eintragen', empfaenger: string}} was
 * @returns {Promise<Set<string>>}
 */
export async function erlaubtVon(c, bereiche, was) { return new Set((await geltendeFreigaben(c, bereiche, was)).map(f => f.geber)) }

/** Dasselbe für eine Person.
 * @param {{geber: string, bereich: string, zweck: 'sehen'|'eintragen', empfaenger: string}} was */
export const darf = async (c, bereiche, was) => (await erlaubtVon(c, bereiche, { ...was, geber: [was.geber] })).has(was.geber)

/** Geltende Freigaben einer Person für einen Empfänger, je Bereich. @returns {Promise<Map<string, any>>} */
export const freiJeBereich = async (c, bereiche, { geber, zweck, empfaenger }) => new Map((await geltendeFreigaben(c, bereiche, { geber: [geber], zweck, empfaenger })).map(f => [f.bereich, f]))

/**
 * Ein Empfänger will Bereiche einer Person sehen: geprüft wird jeder einzeln. Ist keiner frei, sieht das aus wie eine unbekannte Person.
 * @returns {Promise<{frei: Map<string, any>, nicht_frei: string[]}>}
 */
export async function personPruefen(c, bereiche, { person, empfaenger, zweck, gewollt }) {
  const alle = await freiJeBereich(c, bereiche, { geber: person, zweck, empfaenger })
  const frei = new Map(gewollt.filter(b => alle.has(b)).map(b => [b, alle.get(b)]))
  if (!frei.size) throw new Fehler(404, 'person.unbekannt')
  return { frei, nicht_frei: gewollt.filter(b => !frei.has(b)) }
}

/**
 * Mitgliedschaft, wie sie gerade gilt; wer etwas schreibt, prüft sie unter der Sperre noch einmal. Kein Mitglied sieht aus wie „gibt es nicht“.
 * @param {any} c
 * @param {string} haushalt
 * @param {string} person
 * @param {{verwalter?: boolean, auchRuhend?: boolean}} [mehr]
 */
export async function mitgliedPruefen(c, haushalt, person, { verwalter = false, auchRuhend = false } = {}) {
  const { rows: [m] } = await c.query('SELECT rolle, ruht FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person])
  if (!m) throw new Fehler(404, 'haushalt.kein_mitglied')
  if (m.ruht && !auchRuhend) throw new Fehler(409, 'haushalt.ruht')
  if (verwalter && m.rolle !== 'verwalter') throw new Fehler(403, 'haushalt.keine_rechte')
  return m
}

const objekt = (w) => w !== null && typeof w === 'object' && !Array.isArray(w)
const enthaeltObjekt = (w) => objekt(w) || (Array.isArray(w) && w.some(enthaeltObjekt))
/**
 * Gesendeter JSON-Wert mit den Teilen, die der Sender nicht sehen darf, aus dem gespeicherten. Er kann sie weder ändern noch dadurch entfernen, dass er
 * etwas anderes schickt. element: Schlüsselfeld einer Liste aus Objekten.
 */
function verdecktes(neu, alt, namen, element) {
  if (!Array.isArray(neu) && objekt(alt)) {
    const rest = Object.fromEntries(Object.entries(alt).filter(([k]) => !namen.includes(k)))
    if (!objekt(neu)) return Object.keys(rest).length ? rest : neu
    return { ...rest, ...Object.fromEntries(Object.entries(neu).filter(([k]) => namen.includes(k)).map(([k, w]) => [k, verdecktes(w, alt[k], namen, null)])) }
  }
  if (objekt(neu)) return Object.fromEntries(Object.entries(neu).filter(([k]) => namen.includes(k)).map(([k, w]) => [k, verdecktes(w, null, namen, null)]))
  if (!Array.isArray(neu)) return neu
  // Welches gespeicherte Element ist gemeint? Dasselbe Schlüsselfeld, sonst dieselben sichtbaren Werte, sonst bei gleicher Länge derselbe Platz
  const liste = Array.isArray(alt) ? alt : [], frei = new Set(liste.keys()), zu = new Map(), sicht = (x) => JSON.stringify(namen.map(k => kuerzen(x[k] ?? null, namen)))
  const nimm = (i, j) => { if (j >= 0 && frei.delete(j)) zu.set(i, liste[j]) }
  neu.forEach((x, i) => { if (objekt(x)) nimm(i, liste.findIndex((y, j) => frei.has(j) && objekt(y) && (element ? y[element] === x[element] : sicht(y) === sicht(x)))) })
  if (!element && neu.length === liste.length) neu.forEach((x, i) => { if (!zu.has(i) && (objekt(x) || Array.isArray(x))) nimm(i, i) })
  return neu.map((x, i) => (objekt(x) || Array.isArray(x) ? verdecktes(x, zu.get(i) ?? null, namen, element) : x))
}

/**
 * Was eine Verbindung schreiben darf: nur Zeilen in freigegebenen Bereichen, gespeichert wie gesendet. Was sie nicht sieht, kann sie nicht ändern;
 * sonst löschte jede Berichtigung die Notiz, die sie nie gesehen hat. Für Tage vor dem Löschen eines Bereichs legt sie nichts mehr an.
 * @param {Record<string, Bereich>} bereiche
 * @param {string} zweck
 * @param {Map<string, any>} frei
 * @param {{bereich: string, tag: string}[]} geloescht Bereiche, deren Daten gelöscht wurden, mit dem Tag
 */
export function schreibgrenze(bereiche, zweck, frei, geloescht) {
  const sicht = (d, daten) => auszug(bereiche, zweck, frei, d.name, daten)
  return {
    sicht,
    frei: (d, daten) => sicht(d, daten) !== null,
    /** Gesendeter Inhalt, ergänzt um alles, was die Verbindung nicht sieht: aus der gespeicherten Zeile, bei einer neuen die Vorgabe. */
    ergaenzen(d, gesendet, alt) {
      const namen = freieSchluessel(bereiche, zweck, frei, d.name, alt ?? { ...Object.fromEntries(Object.keys(d.spalten).map(n => [n, d.optional[n] ?? null])), ...gesendet }), aus = {}
      for (const n of Object.keys(d.spalten)) {
        // Ohne freie Namen sieht sie von Objekten nichts: dann zählt die Spalte wie eine verdeckte
        if (!Object.hasOwn(namen, n) || (!namen[n].length && enthaeltObjekt(alt?.[n]))) aus[n] = alt ? alt[n] : structuredClone(d.optional[n] ?? null)
        else if (Object.hasOwn(gesendet, n)) aus[n] = d.spalten[n][0] === 'json' ? verdecktes(gesendet[n], alt?.[n], namen[n], d.vereinigen[n] ?? null) : gesendet[n]
      }
      // Unbekanntes bleibt stehen, damit es am Schema scheitert statt still zu verschwinden
      for (const n of Object.keys(gesendet)) if (!Object.hasOwn(d.spalten, n)) aus[n] = gesendet[n]
      return aus
    },
    zuAlt: (d, daten) => d.tag !== null && !!daten[d.tag] && geloescht.some(g => daten[d.tag] < g.tag && Object.hasOwn(bereiche, g.bereich) && imBereich(bereiche[g.bereich], d.name, daten))
  }
}

/**
 * Die Tabelle des Kerns, in der steht, welche Bereiche jemand führt. Ausschalten lässt alle Freigaben des Bereichs ruhen, auch nach dem
 * Wiedereinschalten, bis die Person sie bestätigt.
 */
export const bereichTabelle = (/** @type {Record<string, Bereich>} */ bereiche) => ({
  spalten: { bereich: ['text', { type: 'string', maxLength: 40 }], an: ['bool', { type: 'boolean' }], seit: ['datum', { type: ['string', 'null'], format: 'date', pattern: '^[0-9]{4}-' }] },
  pruefen: (daten) => (daten && !Object.hasOwn(bereiche, daten.bereich) ? { ablehnen: 'abgleich.schema' } : undefined),
  danach: async (c, zeilen, { person }) => {
    for (const bereich of new Set(zeilen.flatMap(({ alt, neu }) => [alt?.bereich, neu.bereich]).filter(Boolean)))
      if (!await bereichAn(c, bereiche, person, bereich)) await c.query(`UPDATE freigabe SET ruht_wegen = 'bereich' WHERE geber = $1 AND bereich = $2 AND widerrufen_am IS NULL AND NOT ruht`, [person, bereich])
  },
  grenze: { zeilen: 100, byte: 1024 }
})
