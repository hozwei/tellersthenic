// Texte aus sprachen/<code>.json; fehlende Schlüssel fallen auf Deutsch zurück. Der Kern bringt seine Texte mit, das Fach ergänzt
// seine beim Start (fach.js). Kein Schlüssel darf in beiden stehen: Sonst gälte still der eine oder der andere Text.
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MARKE } from '../../marke.js'

/** @type {Record<string, Record<string, string>>} */
export const SPRACHEN = {}
const geladen = new Set()

/** Alle Sprachdateien eines Ordners dazunehmen (jeder Ordner einmal). Ein Schlüssel, den es schon gibt, bricht ab. */
export function sprachenErgaenzen(ordner) {
  const wo = resolve(ordner)
  if (geladen.has(wo)) return
  const neu = readdirSync(wo).filter(n => /^[a-z]{2}(-[A-Z]{2})?\.json$/.test(n)).map(n => [n.slice(0, -5), JSON.parse(readFileSync(join(wo, n), 'utf8'))])
  for (const [code, texte] of neu) {
    const doppelt = Object.keys(texte).filter(k => Object.hasOwn(SPRACHEN[code] ?? {}, k))
    if (doppelt.length) throw new Error(`Sprachtext doppelt (${code}, ${wo}): ${doppelt.join(', ')}`)
  }
  for (const [code, texte] of neu) SPRACHEN[code] = { ...SPRACHEN[code], ...texte }
  geladen.add(wo)
}
sprachenErgaenzen(fileURLToPath(new URL('./sprachen/', import.meta.url)))

/** Text zu einem Schlüssel; {name} setzt einen Wert ein, {app} immer den Namen der App. */
export function t(schluessel, werte = {}, sprache = 'de') {
  werte = { app: MARKE.name, ...werte }
  const text = (Object.hasOwn(SPRACHEN, sprache) ? SPRACHEN[sprache][schluessel] : undefined) ?? SPRACHEN.de[schluessel] ?? schluessel
  // Endet ein Wert mit Punkt („17.12.“), kommt am Satzende kein zweiter dazu (wie kern/web/sprache.js).
  return text.replace(/\{(\w+)\}(\.(?!\.))?/g, (_, k, punkt = '') => { const w = k in werte ? String(werte[k]) : `{${k}}`; return punkt && w.endsWith('.') ? w : w + punkt })
}

/** Erste Sprache aus Accept-Language, für die es eine Datei gibt; sonst Deutsch. */
export function spracheAus(kopf) {
  for (const teil of String(kopf || '').split(',').slice(0, 10)) {
    const l = teil.split(';')[0].trim()
    if (Object.hasOwn(SPRACHEN, l)) return l
    const kurz = l.slice(0, 2).toLowerCase()
    if (Object.hasOwn(SPRACHEN, kurz)) return kurz
  }
  return 'de'
}
