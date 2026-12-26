// Wiederkehrende Angaben als Text: Tage, Uhrzeiten, Zahlen, Einzahl und Mehrzahl. Ohne Zustand und ohne Bausteine.
import { t } from './sprache.js'
import { lokal } from '../gemeinsam/zeit.js'

export const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin' } catch { return 'Europe/Berlin' } }
export const jetztIso = () => new Date().toISOString()
/** Tag (JJJJ-MM-TT) eines Zeitpunkts in der Zeitzone des Geräts. */
export const tagVon = (zeit) => lokal(zeit, zone()).datum
export const heuteDatum = () => tagVon(Date.now())
const mittags = (tag) => new Date(tag + 'T12:00:00')
const am = (zeit, form) => new Date(zeit).toLocaleDateString('de-DE', form)
// Ein Tag aus einem anderen Jahr nennt es immer: „22.12.2025“, „22. Dezember 2025“
const mitJahr = (tag) => (tag.slice(0, 4) === heuteDatum().slice(0, 4) ? {} : { year: 'numeric' })
/** „Di., 22.12.“ */
export const datumText = (tag) => am(mittags(tag), { weekday: 'short', day: '2-digit', month: '2-digit', ...mitJahr(tag) })
/** „Di., 22. Dezember“ */
export const tagLang = (tag) => am(mittags(tag), { weekday: 'short', day: 'numeric', month: 'long', ...mitJahr(tag) })
/** „heute“, sonst „16.12.“ */
export const tagKurz = (tag) => (tag === heuteDatum() ? t('zeit.heute') : am(mittags(tag), { day: '2-digit', month: '2-digit', ...mitJahr(tag) }))
/** „heute“, sonst „23. Juni“ */
export const tagMonat = (tag) => (tag === heuteDatum() ? t('zeit.heute') : am(mittags(tag), { day: 'numeric', month: 'long', ...mitJahr(tag) }))
/** Genau dieser Tag im Satz: „heute“, „am 23. Juni“ */
export const amTag = (tag) => (tag === heuteDatum() ? t('zeit.heute') : t('zeit.am', { tag: tagMonat(tag) }))
/** Seit wann, so genau wie nötig: „heute“, „am 3. Dezember“, „im Juli“, „im Juli 2025“ */
export const wannText = (tag) => (tag === heuteDatum() ? t('zeit.heute') : tag.slice(0, 7) === heuteDatum().slice(0, 7) ? t('zeit.am', { tag: tagMonat(tag) }) : t('zeit.im', { monat: am(mittags(tag), { month: 'long', ...mitJahr(tag) }) }))
/** Tage von heute bis zu diesem Tag, vorbei sind sie negativ. */
const abstand = (tag) => Math.round((mittags(tag) - mittags(heuteDatum())) / 86400000)
/**
 * Ein Tag, so nah wie möglich: „gestern“, „heute“, „morgen“, sonst „24. Januar“. Das Jahr steht nur dabei, wo der Tag sonst mehrdeutig wäre: bei
 * Vergangenem aus einem anderen, bei Kommendem erst nach mehr als zehn Monaten.
 */
export const tagNah = (tag) => { const n = abstand(tag); return n === -1 ? t('zeit.gestern') : n === 1 ? t('zeit.morgen') : n > 1 && n <= 300 ? am(mittags(tag), { day: 'numeric', month: 'long' }) : tagMonat(tag) }
/** Dasselbe im Satz: „heute“, „gestern“, „am 22. Dezember“ */
export const amTagNah = (tag) => (Math.abs(abstand(tag)) < 2 ? tagNah(tag) : t('zeit.am', { tag: tagNah(tag) }))
/** „22.12.2026“ */
export const datumJahr = (zeit) => am(zeit, { day: '2-digit', month: '2-digit', year: 'numeric' })
export const wochentag = (tag, art = 'short') => am(mittags(tag), { weekday: art }).replace('.', '')
/** „heute“, „gestern“, „morgen“ oder „Freitag, 18.12.“ */
export function tagWort(tag) {
  const n = abstand(tag)
  return n === 0 ? t('zeit.heute') : n === -1 ? t('zeit.gestern') : n === 1 ? t('zeit.morgen') : am(mittags(tag), { weekday: 'long', day: '2-digit', month: '2-digit', ...mitJahr(tag) })
}
/** Dasselbe im Satz: „heute“, „gestern“, „am Freitag, 18.12.“ */
export const amTagWort = (tag) => (Math.abs(mittags(tag) - mittags(heuteDatum())) < 1.5 * 86400000 ? tagWort(tag) : t('zeit.am', { tag: tagWort(tag) }))
export const uhrText = (zeit) => (zeit ? new Date(zeit).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '')
/** „Di., 22.12., 18:00“ */
export const zeitText = (zeit) => new Date(zeit).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', ...mitJahr(tagVon(zeit)), hour: '2-digit', minute: '2-digit' })
/** Vor Kurzem mit Uhrzeit, sonst genügt der Tag: „heute, 08:10“, „gestern, 22:14“, „22. Dezember“ */
export const neulich = (zeit) => { const tag = tagVon(zeit); return [0, -1].includes(abstand(tag)) ? tagWort(tag) + ', ' + uhrText(zeit) : tagMonat(tag) }
/** Am Anfang eines Satzes: „Gestern um 21:05“, „Am 22. Dezember um 08:10“ */
export const umText = (zeit) => { const tag = tagVon(zeit), wort = abstand(tag) === -1 ? t('zeit.gestern') : amTag(tag); return t('zeit.um', { tag: gross(wort), uhr: uhrText(zeit) }) }
export const minutenZwischen = (von, bis = Date.now()) => Math.max(0, Math.round((new Date(bis) - new Date(von)) / 60000))
export const zahlText = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','))
/** Unterschied mit Vorzeichen: „+0,5“, „−0,5“ (echtes Minus), 0 ohne. */
export const mitVorzeichen = (d) => { if (d === undefined || d === null) return d; const x = Math.round(d * 100) / 100; return (x > 0 ? '+' : x < 0 ? '−' : '') + zahlText(Math.abs(x)) }
/** Getipptes, wie es in einem Zahlenfeld stehen darf: Ziffern, mit dezimal dazu ein Minus vorn und ein Trennzeichen („12,,5“ wird „12,5“). */
export function zahlTippen(text, dezimal = false) {
  if (!dezimal) return text.replace(/[^0-9]/g, '')
  const [ganz, ...rest] = text.replace(/[^0-9.,]/g, '').split(/(?<=[.,])/)
  return (/^\s*-/.test(text) ? '-' : '') + ganz + rest.join('').replace(/[.,]/g, '')
}
/** „1:05“ für die Uhr in der Bühne. */
export const uhrLauf = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** „20 s“, „90 s“, ab zwei Minuten „2 min“ und „2:30 min“. */
export const sekunden = (n) => (n >= 120 ? t('zeit.min', { n: n % 60 ? uhrLauf(n) : n / 60 }) : t('zeit.s', { n }))
/** „Ben“, „Ben und Mia“, „Ben, Mia und Tom“ */
export const namen = (liste) => new Intl.ListFormat('de', { type: 'conjunction' }).format(liste)
/** Ein Satz je nach Zahl: eins oder viele. */
export const anzahl = (schluessel, n, werte = {}) => t(schluessel + (n === 1 ? '_1' : '_n'), { n, ...werte })
/** Am Anfang eines Satzes. */
export const gross = (text) => text.charAt(0).toUpperCase() + text.slice(1)
