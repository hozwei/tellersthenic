// Haushalt, was sich ohne Seite entscheiden lässt: welche Seite ein Haushalt bekommt, wer nach mir verwaltet, was ein Austritt nach sich zieht, welche Fragen
// beim Beitreten offen sind, Tage und Fehler in Worten. h ist ein Haushalt aus GET /haushalte oder vom Gerät (useHaushalte); wer dort auf Bestätigung wartet
// (ruhende), seit wann jemand dabei ist und ein Antrag kommen nur vom Server.
import { t } from './sprache.js'
import { anzahl } from './worte.js'

/** Höchstens so viele Haushalte je Person; der Server prüft es ohnehin. */
export const HOECHSTENS = 5
/** Alle im Haushalt, auch wer auf Bestätigung wartet: Beim Austreten und bei Freigaben zählen beide. */
export const alle = (h) => [...(h.mitglieder ?? []), ...(h.ruhende ?? [])]
/** Bestätigte Mitglieder außer mir. */
export const andere = (h, ich) => (h.mitglieder ?? []).filter(m => m.id !== ich)
/** Andere Verwalter, soweit bekannt. */
export const verwalter = (h, ich) => andere(h, ich).filter(m => m.rolle === 'verwalter')
const nurIch = (h, ich) => !h.ruht && alle(h).every(m => m.id === ich)

/** Welche Seite: wartet (ich bin noch nicht bestätigt), bestaetigen (alle anderen warten auf mich), allein, verwalter, mitglied. */
export function seiteFuer(h, ich) {
  if (h.ruht) return 'wartet'
  if (h.rolle !== 'verwalter') return 'mitglied'
  return andere(h, ich).length ? 'verwalter' : h.ruhende?.length ? 'bestaetigen' : 'allein'
}
/** Der eigene Antrag auf die Verwalterrolle, solange ihm niemand widersprochen hat. */
export const meinAntrag = (h, ich) => (h.antrag?.person === ich && !h.antrag.widersprochen ? h.antrag : null)

/** Bliebe nach meinem Austritt niemand, der verwaltet? Dann muss ich jemanden aussuchen. */
export const nachfolgeNoetig = (h, ich) => h.rolle === 'verwalter' && andere(h, ich).length > 0 && !verwalter(h, ich).length
/** Mit wem ich außer h keinen Haushalt teile: Freigaben zwischen uns enden, wenn einer von beiden h verlässt. */
export const ohneAnderen = (haushalte, h, ich, personen = alle(h).filter(m => m.id !== ich)) => personen.filter(p => !haushalte.some(x => x.id !== h.id && alle(x).some(m => m.id === p.id)))
/** Wohin Kopien beim Austritt aus h gehen: der älteste Haushalt, in dem ich allein bin. Gibt es keinen, legt der Server einen an; dann null. */
export const zielDerKopie = (haushalte, h, ich) => haushalte.find(x => x.id !== h.id && nurIch(x, ich)) ?? null
/** Habe ich nach dem Austritt einen neuen eigenen Haushalt? kopie: Ich nehme etwas mit. */
export function danachEigener(haushalte, h, ich, kopie) {
  const rest = haushalte.filter(x => x.id !== h.id && !x.ruht)
  return !rest.length || (kopie && alle(h).some(m => m.id !== ich) && !zielDerKopie(haushalte, h, ich))
}

// ---- Beitreten ----
/** Der bisherige Haushalt: aus ihm kommt mit, was ich mitnehme. Wer dort noch wartet, sieht ihn nicht; dann null. allein: Nur dann fragt die Seite, ob er bleibt. */
export function bisheriger(haushalte, ich) { const h = haushalte.find(x => x.vorgabe && !x.ruht); return h ? { ...h, allein: nurIch(h, ich) } : null }
/** Der Code, wie der Server ihn vergleicht: Groß und klein, Trennzeichen und Verwechselbares zählen nicht. */
export const codeKern = (code) => code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '')
/** Was dem Code noch fehlt, als Satz für den Hauptknopf. */
export const codeFehlt = (code) => { const n = codeKern(code).length; return !n ? t('haushalt.erst_code') : n < 10 && t('haushalt.erst_zeichen') }
/** Welche Fragen noch offen sind. fragen und antworten: {mitnehmen, behalten}, je Frage ob sie gestellt ist und die Antwort. */
export const offeneFragen = (fragen, antworten) => ['mitnehmen', 'behalten'].filter(f => fragen[f] && !antworten[f])

// ---- Worte ----
/** Sätze über die Verwalter: Einer hat einen Namen, bei keinem oder mehreren heißt es „ein Verwalter“. */
export const verwalterSatz = (schluessel, liste, werte = {}) => t(schluessel + (liste.length === 1 ? '_1' : '_n'), { name: liste[0]?.name, ...werte })
/** Zahlen je Tabelle in Worten, ohne die leeren: [[tabelle, n]] → [„6 Zettel“, „1 Notiz“]. Das Wort je Tabelle nennt das Fach. */
export const inWorten = (zahlen) => zahlen.filter(([, n]) => n > 0).map(([tabelle, n]) => anzahl('fach.zahl_' + tabelle, n))
/** Für lange Aufzählungen: höchstens vier Namen, sonst drei und „5 weitere“. */
export const kurz = (namen) => (namen.length <= 4 ? namen : [...namen.slice(0, 3), t('haushalt.weitere', { n: namen.length - 3 })])
/** Ein Name, der neben anderem in eine Zeile soll: Ab 21 Zeichen drückte er dort alles andere zusammen. */
export const langerName = (name) => name.length > 20
/** Ein Fehler mit genauerem Satz als dem des Servers: {schluessel: Satz}. */
export const mitSatz = (e, saetze) => (e && Object.hasOwn(saetze, e.schluessel) ? { status: e.status, schluessel: e.schluessel, message: saetze[e.schluessel] } : e)
