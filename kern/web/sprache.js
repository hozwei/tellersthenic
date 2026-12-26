// Texte der Oberfläche aus sprachen/<code>.json von Kern und Fach (kern/web/bau.mjs bündelt sie als „app:sprachen“).
// Sprache: die erste Sprache des Browsers, für die es eine Datei gibt, sonst Deutsch. Fehlende Schlüssel fallen auf Deutsch zurück.
import SPRACHEN from 'app:sprachen'
import { MARKE } from '../../marke.js'

const de = SPRACHEN.de
function waehlen() {
  const liste = typeof navigator === 'undefined' ? [] : (navigator.languages?.length ? navigator.languages : [navigator.language || ''])
  for (const l of liste) {
    if (Object.hasOwn(SPRACHEN, l)) return l
    const kurz = String(l).slice(0, 2).toLowerCase()
    if (Object.hasOwn(SPRACHEN, kurz)) return kurz
  }
  return 'de'
}
export const sprache = waehlen()
if (typeof document !== 'undefined') document.documentElement.lang = sprache
/** Text zu einem Schlüssel; {name} setzt einen Wert ein, {app} immer den Namen der App. */
export function t(schluessel, werte = {}) {
  werte = { app: MARKE.name, ...werte }
  const text = SPRACHEN[sprache]?.[schluessel] ?? de[schluessel] ?? schluessel
  // Endet ein Wert mit Punkt („Do., 17.12.“), kommt am Satzende kein zweiter dazu.
  return text.replace(/\{(\w+)\}(\.(?!\.))?/g, (_, k, punkt = '') => { const w = k in werte ? String(werte[k]) : `{${k}}`; return punkt && w.endsWith('.') ? w : w + punkt })
}
