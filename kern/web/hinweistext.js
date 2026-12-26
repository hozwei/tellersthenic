// Hinweise in Worten: je Art des Servers (kern/server/ereignis.js) die Frage oder Nachricht, was dazu zu wissen ist, und die Antworten, die gerade gehen.
// Ohne Bausteine, damit Tests die Datei laden können; gezeichnet und beantwortet werden sie in hinweise.jsx.
import { t } from './sprache.js'
import { fach } from './fach.js'
import { amTagNah, anzahl, namen, tagNah, tagVon, uhrText } from './worte.js'

const satz = (...teile) => teile.filter(Boolean).join(' ')
/** „dein Essen“: Wie ein Bereich im Satz heißt, sagt das Fach. Kennt es ihn noch nicht (der Server ist neuer), steht sein Name da. */
export const dein = (bereich) => { const s = t('fach.bereich_' + bereich + '_was'); return s.startsWith('fach.') ? `„${fach.bereiche[bereich]?.name ?? bereich}“` : s }
/**
 * Letzter Satz zu Freigabe und Verbindung: auf einem anderen Gerät. Wo sich das nicht bestätigen lässt, steht, dass man es auch nicht muss, statt eines
 * Geräts, auf dem es ginge: Vielleicht gibt es keines.
 */
const dort = (h, satzDort) => satz(t(satzDort), !h.darf && t('hinweis.selbst_nichts'))
/** Wer etwas bekommt: der Name einer Person, der einer App in Anführungszeichen. */
export const empfaenger = (a) => (a.zweck === 'sehen' ? a.empfaenger_name : a.empfaenger_name ? `„${a.empfaenger_name}“` : t('hinweis.andere_app'))

/**
 * Je Art, etwa haushalt.neu: (Hinweis, {ich, geraetName, eintragenAus}) → {was, wissen, antworten}. antworten: was ein Tipp tut (hinweise.jsx), sein Name
 * steht unter hinweis.antwort. „Das war ich“ gibt es nur mit darf: Sonst lehnte der Server es ab, und die Frage käme bei jedem Öffnen wieder. sitzung,
 * schluessel und freigabe sind leer, wenn es dort nichts mehr zu beenden gibt.
 */
const ARTEN = {
  anmeldung: {
    neu: (h, { geraetName }) => {
      const a = h.angaben, wissen = t('hinweis.anmeldung_wissen', { geraet: geraetName(a.geraet), wann: t('hinweis.um', { tag: amTagNah(tagVon(h.am)), uhr: uhrText(h.am) }) })
      if (!a.sitzung) return { was: t('hinweis.anmeldung'), wissen: satz(wissen, t('hinweis.anmeldung_vorbei'), !h.darf && t('hinweis.nur_aeltere')), antworten: [h.darf && 'war_ich', 'war_nicht'] }
      return { was: t('hinweis.anmeldung'), wissen: satz(wissen, t(h.darf ? 'hinweis.anmeldung_sonst' : 'hinweis.nur_aeltere')), antworten: [h.darf && 'war_ich', 'abmelden'] }
    }
  },
  freigabe: {
    neu: (h) => {
      const a = h.angaben, name = empfaenger(a), was = dein(a.bereich)
      if (!a.freigabe) return { was: t('hinweis.freigabe'), wissen: t('hinweis.freigabe_vorbei', { name, was }), antworten: ['verstanden'] }
      return { was: t('hinweis.freigabe'), wissen: satz(t(a.zweck === 'sehen' ? 'hinweis.freigabe_sieht' : 'hinweis.freigabe_bekommt', { name, was, tag: tagNah(tagVon(a.ab ?? h.am)) }), dort(h, 'hinweis.freigabe_dort')), antworten: [h.darf && 'war_ich', 'freigabe'] }
    }
  },
  schluessel: {
    neu: (h) => {
      const a = h.angaben, was = t('hinweis.schluessel', { name: a.name })
      if (!a.schluessel) return { was, wissen: t('hinweis.schluessel_vorbei', { wann: amTagNah(tagVon(h.am)) }), antworten: ['verstanden'] }
      return { was, wissen: satz(t(a.art === 'chat' ? 'hinweis.schluessel_chat' : 'hinweis.schluessel_geraet', { tag: tagNah(tagVon(h.am)) }), dort(h, 'hinweis.schluessel_dort')), antworten: [h.darf && 'war_ich', 'verbindung'] }
    },
    laeuft_weiter: ({ angaben: { schluessel } }) => {
      const n = schluessel.length
      return { was: anzahl('hinweis.weiter', n, { name: schluessel[0]?.name }), wissen: anzahl('hinweis.weiter_wissen', n, { namen: namen(schluessel.map(s => `„${s.name}“`)) }), antworten: ['passt', n === 1 ? 'verbindung' : 'verbindungen'] }
    }
  },
  haushalt: {
    // Eine Frage nur, wo sie noch offen ist: Ich halte so etwas fest und habe es ihr nicht schon erlaubt
    neu: ({ angaben: a }, { eintragenAus }) => (eintragenAus || a.erlaubt
      ? { was: t('hinweis.neu_nur', { name: a.name, haushalt: a.haushalt_name }), wissen: t('hinweis.neu_tag'), antworten: ['verstanden'] }
      : { was: t('hinweis.neu', { name: a.name }), wissen: satz(t('hinweis.neu_nur', { name: a.name, haushalt: a.haushalt_name }) + '.', t('hinweis.neu_tag')), antworten: ['erlauben', 'verbieten'] }),
    entfernt: ({ angaben: { haushalt_name: haushalt, ziel_name: ziel, kopiert, ausgelassen } }) => ({
      was: t('hinweis.entfernt', { haushalt }), antworten: ['verstanden'],
      // Ohne Kopien bezöge sich „passten nicht mehr hinein“ auf nichts
      wissen: kopiert ? satz(t('fach.kopien', { haushalt: ziel }), ausgelassen > 0 && anzahl('hinweis.entfernt_fehlt', ausgelassen)) : ausgelassen > 0 ? t('fach.kopien_keine', { haushalt: ziel }) : ''
    }),
    antrag: ({ angaben: a }) => ({ was: t('hinweis.antrag', { name: a.name }), wissen: t('hinweis.antrag_wissen', { name: a.name, haushalt: a.haushalt_name }), antworten: ['verwalter', 'nein'] }),
    verwalter: ({ angaben: a }, { ich }) => ({ antworten: ['verstanden'], ...(a.person === ich.id
      ? { was: t('hinweis.verwalter_du', { haushalt: a.haushalt_name }), wissen: t('hinweis.verwalter_du_wissen') }
      : { was: t('hinweis.verwalter_andere', { name: a.name, haushalt: a.haushalt_name }), wissen: t('hinweis.verwalter_andere_wissen', { name: a.name }) }) }),
    bestaetigt: ({ angaben: a }) => ({ was: t('hinweis.bestaetigt', { haushalt: a.haushalt_name }), wissen: t('fach.wieder_da'), antworten: ['verstanden'] })
  }
}
/** Ein Hinweis des Servers in Worten; null bei einer Art, die diese Fassung der App nicht kennt. */
export function hinweisText(h, umstand) {
  const [gruppe, art] = String(h.art).split('.'), text = Object.hasOwn(ARTEN, gruppe) && Object.hasOwn(ARTEN[gruppe], art) && ARTEN[gruppe][art]
  if (!text) return null
  const { antworten, ...worte } = text(h, umstand)
  return { id: h.id, roh: h, gruppe, ...worte, antworten: antworten.filter(Boolean) }
}

/** Nach dem Zurückspielen einer Sicherung warten Mitglieder auf die Verwalterin; das steht im Stand der Haushalte (GET /haushalte), nicht in einem Hinweis. */
export const ruhendeText = (haushalte) => (haushalte || []).filter(h => !h.ruht && h.rolle === 'verwalter' && h.ruhende?.length).map(h => ({
  id: 'ruhend-' + h.id, gruppe: 'haushalt', was: t('hinweis.ruhend', { haushalt: h.name }), wissen: anzahl('hinweis.ruhend_wissen', h.ruhende.length, { namen: namen(h.ruhende.map(m => m.name)) }), ziel: haushalte.length > 1 ? 'haushalt/' + h.id : 'haushalt', antworten: []
}))
/** „Nicht übernommen“: der einzige Hinweis, der vom Gerät kommt. */
export const resteText = (n) => (n > 0 ? [{ id: 'reste', gruppe: 'eintraege', was: anzahl('hinweis.reste', n), wissen: anzahl('hinweis.reste_wissen', n), ziel: 'nicht-uebernommen', antworten: [] }] : [])

/** Worum es in mehreren Hinweisen geht, in ihrer Reihenfolge: „Freigabe“, „Freigabe und Haushalt“, „Freigabe, Haushalt und mehr“. */
export function gruppenText(liste) {
  const g = [...new Set(liste.map(h => h.gruppe))].map(x => t('hinweis.gruppe_' + x))
  return g.length > 2 ? t('hinweis.und_mehr', { liste: g.slice(0, 2).join(', ') }) : namen(g)
}
export { hinweisMarke } from './geraet.js'
