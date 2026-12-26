// Ein Eintrag in Worten: was er ist, was darin steht, warum der Server ihn nicht übernommen hat und was dann noch geht. Was in den Tabellen des Fachs
// steht, sagt das Fach (fach.js, eintragText und eintragWerte). Ohne Bausteine, damit Tests die Datei laden können.
import { t } from './sprache.js'
import { fach } from './fach.js'
import { tagLang, tagVon, uhrText } from './worte.js'

/** Inhalt in wenigen Worten; eine Löschung nennt auch, was sie löscht. */
export function eintragText({ tabelle, daten, geloescht = false }) {
  const text = !daten ? '' : tabelle === 'bereich_einstellung' ? (fach.bereiche[daten.bereich]?.name || daten.bereich) + ' ' + t(daten.an ? 'abgleich.an' : 'abgleich.aus') : fach.eintragText(tabelle, daten)
  return [text, geloescht && t('abgleich.geloescht')].filter(Boolean).join(', ')
}
/** Mit der Art davor: „Angaben: Größe 172 cm“. */
export const eintragZeile = (x) => { const text = eintragText(x); return t('tabelle.' + x.tabelle) + (text && ': ' + text) }
/** Kurzer Name ohne Art, etwa im Satz eines Streifens; ohne Inhalt die Art. */
export const eintragTitel = ({ tabelle, daten }) => eintragText({ tabelle, daten }) || t('tabelle.' + tabelle)

/** Werte für ein Blatt: [[was, wert]], zuletzt, wann die Person ihn eingetragen, geändert oder gelöscht hat. */
export function eintragWerte({ tabelle, daten, version, geloescht = false, geaendert_geraet: zeit }) {
  const werte = daten ? fach.eintragWerte(tabelle, daten) : []
  return [...(werte.length ? werte : [[t('tabelle.' + tabelle), eintragText({ tabelle, daten })]]), [t(geloescht ? 'nichtuebernommen.geloescht' : version === null ? 'nichtuebernommen.eingetragen' : 'nichtuebernommen.geaendert'), tagLang(tagVon(zeit)) + ', ' + uhrText(zeit)]].filter(([, wert]) => wert)
}

const ohnePunkt = (s) => s.replace(/\.$/, '')
/**
 * Warum ein Eintrag abgelehnt ist (x aus speicher.js, abgelehntes): {kurz, lang}, kurz für die Zeile, lang für das Blatt. haushalte: die eigenen, wie das
 * Gerät sie kennt. Für eigene Fehler des Fachs steht der Satz unter ihrem Schlüssel in seinen Texten.
 */
export function ablehnungsgrund(x, haushalte) {
  const satz = (k, werte) => ({ kurz: t('ablehnung.' + k, werte), lang: t(`ablehnung.${k}_lang`, werte) })
  const haushalt = haushalte.find(h => h.id === x.haushalt_id)?.name ?? x.haushalt
  if (x.fehler === 'haushalt.nicht_erlaubt') {
    const id = x.daten?.[fach.tabellen[x.tabelle]?.spiegelt?.person], person = id && haushalte.flatMap(h => h.mitglieder).find(m => m.id === id)?.name
    return person ? satz('nicht_erlaubt', { person }) : satz('nicht_erlaubt_wer')
  }
  // Wieder beigetreten: „nicht mehr“ stimmt dann nicht
  if (x.fehler === 'haushalt.kein_mitglied' && haushalt) return satz(haushalte.some(h => h.id === x.haushalt_id) ? 'kein_mitglied_wieder' : 'kein_mitglied', { haushalt })
  if (x.fehler === 'haushalt.keine_rechte' && haushalt) return satz('keine_rechte', { haushalt })
  if (x.fehler === 'abgleich.entfernt') return satz('entfernt')
  const text = t(x.fehler)
  return text === x.fehler ? satz('sonst') : { kurz: ohnePunkt(text), lang: text }
}

/**
 * Was mit einem abgelehnten Eintrag geht, außer verwerfen: {art, andere}. art: „nochmal“ (derselbe Eintrag noch einmal), „wieder“ (er ist endgültig gelöscht
 * und entsteht neu) oder null: Sein Haushalt ist nicht mehr meiner. andere: Haushalte, in die er stattdessen kann. Was fest an einer anderen Zeile seines
 * Haushalts hängt, ginge dort ins Leere, und eine Löschung gibt es nur, wo die Zeile ist.
 */
export function moeglich(x, haushalte) {
  const hier = !x.haushalt_id || haushalte.some(h => h.id === x.haushalt_id), haengt = Object.values(fach.tabellen[x.tabelle]?.bezug || {}).some(b => b.art === 'fest')
  return { art: !hier ? null : x.fehler === 'abgleich.entfernt' ? 'wieder' : 'nochmal', andere: x.haushalt_id && !x.geloescht && !haengt ? haushalte.filter(h => h.id !== x.haushalt_id && !h.ruht) : [] }
}
