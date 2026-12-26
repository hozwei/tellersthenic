// Bereiche: was eine Person einzeln führen, freigeben und löschen kann. Aus einer Liste entstehen der Text der Freigabe und der Datenfluss: Was dort
// nicht steht, geht nicht hinaus. App und Server benutzen dieselben Funktionen, das Fach liefert die Liste.

/** Zwecke einer Freigabe. sehen und eintragen gelten zwischen Personen, haus, app und chat für eine Verbindung, coach und trainingsapp für einen selbst. */
export const ZWECKE = ['sehen', 'eintragen', 'coach', 'anbieter', 'haus', 'trainingsapp', 'chat', 'app']
/** Dorthin gehen Notizen nie, auch nicht mit Haken. */
export const OHNE_NOTIZEN = ['haus', 'trainingsapp', 'eintragen']

/** Angaben je Bereich, die das Fach nennt. */
export const BEREICHSFELDER = {
  name: 'Bezeichnung für die Seite',
  tabellen: 'Tabelle → {felder, wo, loeschen}: Zeilen, die zum Bereich gehören',
  zwecke: 'Zweck → true (alle Felder) oder {Tabelle: [Felder]}: was hinausgehen darf. Ein Zweck, der fehlt, lässt sich nicht freigeben',
  abWerk: 'true: gilt als eingeschaltet, solange die Person nichts eingestellt hat',
  empfindlich: 'true: liegt ab Werk nicht auf dem Gerät'
}
/** Angaben je Tabelle eines Bereichs. */
export const TABELLENFELDER = {
  felder: 'Spalte → {name, seit, notiz, immer, schluessel}',
  wo: 'Spalte → [Werte]: Nur Zeilen mit einem dieser Werte gehören zum Bereich',
  loeschen: 'false: Beim Löschen der Daten des Bereichs bleiben die Zeilen stehen, sie gehören vor allem zu einem anderen'
}
/** Angaben je Feld. */
export const FELDANGABEN = {
  name: 'Bezeichnung für die Seite',
  seit: 'Fassung der Liste, seit der es darin steht (Vorgabe 1): Ältere Freigaben liefern es nicht mit',
  notiz: 'true: geht nur mit eigenem Haken hinaus',
  immer: 'true: geht mit, sobald ein anderes Feld der Tabelle hinausgeht (etwa der Tag)',
  schluessel: 'Bei JSON: Namen in Objekten, die hinausgehen dürfen. Ohne diese Angabe bleiben Objekte ganz weg'
}

/**
 * @typedef {{name: string, seit: number, notiz: boolean, immer: boolean, schluessel: string[]|null}} Feld
 * @typedef {{felder: Record<string, Feld>, wo: Record<string, any[]>, loeschen: boolean}} BereichTabelle
 * @typedef {{name: string, tabellen: Record<string, BereichTabelle>, zwecke: Record<string, true|Record<string, string[]>>, abWerk: boolean, empfindlich: boolean}} Bereich
 * @typedef {{felder: string[]|null, mit_notizen: boolean, textfassung: number}} Umfang Teil einer Freigabe, der bestimmt, was hinausgeht
 */

const unbekannte = (o, erlaubt, wo) => { for (const k of Object.keys(o)) if (!Object.hasOwn(erlaubt, k)) throw new Error(`${wo}: unbekannte Angabe „${k}“`) }

/** Prüft die Bereiche des Fachs und ergänzt Vorgaben. @returns {Record<string, Bereich>} */
export function bereicheLesen(/** @type {Record<string, any>} */ roh) {
  return Object.fromEntries(Object.entries(roh).map(([id, b]) => {
    const wo = `Bereich „${id}“`
    // #freigaben/server ist die Übersicht beim Abschnitt über den Betreiber
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(id) || id === 'server') throw new Error(`${wo}: ungültiger Name`)
    unbekannte(b, BEREICHSFELDER, wo)
    if (!b.tabellen || Array.isArray(b.tabellen)) throw new Error(`${wo}: tabellen fehlt`)
    const tabellen = Object.fromEntries(Object.entries(b.tabellen).map(([t, x]) => {
      unbekannte(x, TABELLENFELDER, `${wo}, ${t}`)
      const felder = Object.fromEntries(Object.entries(x.felder || {}).map(([f, a]) => {
        unbekannte(a, FELDANGABEN, `${wo}, ${t}.${f}`)
        if (!a.name) throw new Error(`${wo}, ${t}.${f}: name fehlt`)
        return [f, { name: a.name, seit: a.seit ?? 1, notiz: !!a.notiz, immer: !!a.immer, schluessel: a.schluessel ?? null }]
      }))
      return [t, { felder, wo: x.wo || {}, loeschen: x.loeschen !== false }]
    }))
    for (const [z, liste] of Object.entries(b.zwecke || {})) {
      if (!ZWECKE.includes(z)) throw new Error(`${wo}: unbekannter Zweck „${z}“`)
      if (liste === true) continue
      for (const [t, felder] of Object.entries(liste)) for (const f of felder) {
        if (!tabellen[t]?.felder[f]) throw new Error(`${wo}, Zweck „${z}“: „${t}.${f}“ gibt es nicht`)
        if (tabellen[t].felder[f].notiz && OHNE_NOTIZEN.includes(z)) throw new Error(`${wo}, Zweck „${z}“: „${t}.${f}“ ist eine Notiz`)
      }
    }
    return [id, { name: b.name ?? id, tabellen, zwecke: b.zwecke || {}, abWerk: !!b.abWerk, empfindlich: !!b.empfindlich }]
  }))
}

/** Fassung der ganzen Liste: die höchste, seit der ein Feld darin steht. */
export const listenfassung = (/** @type {Record<string, Bereich>} */ bereiche) => Math.max(1, ...Object.values(bereiche).flatMap(b => Object.values(b.tabellen).flatMap(t => Object.values(t.felder).map(f => f.seit))))

/** Felder, die eine Freigabe hinauslässt: Tabelle → Spalten. @returns {Record<string, string[]>} */
export function freieFelder(/** @type {Bereich} */ bereich, /** @type {string} */ zweck, /** @type {Umfang} */ umfang) {
  const erlaubt = Object.hasOwn(bereich.zwecke, zweck) ? bereich.zwecke[zweck] : {}, aus = {}
  for (const [t, { felder }] of Object.entries(bereich.tabellen)) {
    const alle = (erlaubt === true ? Object.keys(felder) : erlaubt[t] ?? []).filter(f => felder[f].seit <= umfang.textfassung && (!felder[f].notiz || (umfang.mit_notizen && !OHNE_NOTIZEN.includes(zweck))))
    const gewaehlt = alle.filter(f => !felder[f].immer && (!umfang.felder || umfang.felder.includes(`${t}.${f}`)))
    if (gewaehlt.length) aus[t] = alle.filter(f => felder[f].immer || gewaehlt.includes(f))
  }
  return aus
}

/** Gehört eine Zeile mit diesem Inhalt zum Bereich? */
export function imBereich(/** @type {Bereich} */ bereich, tabelle, daten) {
  const t = Object.hasOwn(bereich.tabellen, tabelle) ? bereich.tabellen[tabelle] : null
  return !!t && Object.entries(t.wo ?? {}).every(([s, werte]) => werte.includes(daten[s] ?? null))
}

const istObjekt = (w) => w !== null && typeof w === 'object' && !Array.isArray(w)
/** JSON-Wert auf die erlaubten Namen gekürzt. Objekte ohne erlaubte Namen fallen weg. */
export function kuerzen(wert, schluessel) {
  if (Array.isArray(wert)) return wert.filter(x => !istObjekt(x) || schluessel).map(x => kuerzen(x, schluessel))
  if (!istObjekt(wert)) return wert
  return schluessel ? Object.fromEntries(Object.entries(wert).filter(([k]) => schluessel.includes(k)).map(([k, w]) => [k, istObjekt(w) || Array.isArray(w) ? kuerzen(w, schluessel) : w])) : null
}

/**
 * Was von einer Zeile hinausgeht: die einzige Stelle, durch die Daten einer Person zu jemand anderem gelangen. Eine Tabelle kann zu mehreren
 * Bereichen gehören; es zählt, was irgendeiner von ihnen frei gibt. null: nichts davon ist frei.
 * @param {Record<string, Bereich>} bereiche
 * @param {string} zweck
 * @param {Map<string, Umfang>} frei gültige Freigaben je Bereich
 */
export function auszug(bereiche, zweck, frei, tabelle, daten) {
  const felder = daten ? Object.entries(freieSchluessel(bereiche, zweck, frei, tabelle, daten)) : []
  return felder.length ? Object.fromEntries(felder.map(([f, namen]) => [f, kuerzen(daten[f] ?? null, namen.length ? namen : null)])) : null
}

/** Namen in JSON, die für diese Zeile hinausgehen, je freier Spalte (leer: Objekte gehen nicht hinaus). Geben zwei Bereiche dieselbe Spalte frei, zählen die Namen beider. */
export function freieSchluessel(bereiche, zweck, frei, tabelle, daten) {
  const aus = {}
  for (const [id, umfang] of frei) if (Object.hasOwn(bereiche, id) && imBereich(bereiche[id], tabelle, daten))
    for (const f of freieFelder(bereiche[id], zweck, umfang)[tabelle] ?? []) aus[f] = [...new Set([...(aus[f] ?? []), ...(bereiche[id].tabellen[tabelle].felder[f].schluessel ?? [])])]
  return aus
}
