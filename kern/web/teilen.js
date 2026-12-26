// Freigaben in Worten und was die Seite daraus schließt: wer gerade etwas sieht, was ruht, bis wann es gilt, was hinausgeht und was an den Server geht.
// Ohne Zustand und ohne Bausteine (freigaben.jsx zeichnet). Ob etwas erlaubt ist, entscheidet immer der Server.
import { datumPlus, lokalZuZeit } from '../gemeinsam/zeit.js'
import { t } from './sprache.js'
import { anzahl, gross, heuteDatum, namen, tagNah, tagVon, uhrText, zone } from './worte.js'

/**
 * Sätze, die das Fach je Bereich unter „fach.bereich_<id>_…“ mitbringt: was („dein Essen“, im vierten Fall), frage, sieht und nicht (Umfang für andere),
 * aus und an (Zustand als Satz), hilfe (Anlass, einen Admin mitsehen zu lassen), loeschen und bleibt (was beim Löschen geht und was nicht).
 */
export const BEREICHSTEXTE = ['was', 'frage', 'sieht', 'nicht', 'aus', 'an', 'hilfe', 'loeschen', 'bleibt']
export const bereichText = (id, was) => t('fach.bereich_' + id + '_' + was)

const TAG = 86400_000, WOCHE = 7 * TAG
const klein = (s) => s[0].toLowerCase() + s.slice(1)

// ---- Zeit ----
const nah = (tag) => Math.abs(Date.parse(tag) - Date.parse(heuteDatum())) < 1.5 * TAG
const um = (tag, uhr) => t('zeit.um', { tag, uhr })
/** Wann etwas war: „heute um 12:40“, „18. Dezember“ */
export function wann(zeit) { const tag = tagVon(zeit); return nah(tag) ? um(tagNah(tag), uhrText(zeit)) : tagNah(tag) }
export const seitWann = (zeit) => t('freigaben.seit', { tag: tagNah(tagVon(zeit)) })
/** „Stand von heute um 13:40“ */
export function standSatz(zeit) { const tag = tagVon(zeit); return nah(tag) ? t('freigaben.stand', { wann: wann(zeit) }) : t('freigaben.stand_vom', { tag: tagNah(tag), uhr: uhrText(zeit) }) }
/** Letzter Tag, an dem etwas gilt. Wer einen Tag wählt, meint ihn ganz: Das Ende ist dann Mitternacht und gehört noch zu ihm. */
export const letzterTag = (bis) => tagVon(new Date(bis).getTime() - 1)
/** „morgen“, „24. Januar“; mit Uhrzeit, wo sie zählt: „morgen um 18:00“ */
export function bisWort(bis, { uhr = false } = {}) { const tag = letzterTag(bis); return uhr && nah(tag) && tagVon(bis) === tag ? um(tagNah(tag), uhrText(bis)) : tagNah(tag) }
/** „Dauerhaft“, „Bis 24. Januar“, „Hilfe, bis morgen um 18:00“ */
export const dauerWort = (f) => (!f.bis ? t('freigaben.dauerhaft') : f.hilfe ? t('freigaben.hilfe_bis', { bis: bisWort(f.bis, { uhr: true }) }) : t('freigaben.bis', { bis: bisWort(f.bis, { uhr: true }) }))
export const dauerAngabe = (f) => klein(f.bis ? t('freigaben.bis', { bis: bisWort(f.bis, { uhr: true }) }) : t('freigaben.dauerhaft'))

// ---- Wer was bekommt ----
/** Zwecke zwischen Personen; die übrigen gelten für den Coach, einen Anbieter oder eine Verbindung. */
const PERSONEN = ['sehen', 'eintragen']
export const nameVon = (f) => f.empfaenger_name ?? t(f.zweck === 'coach' ? 'fach.zweck_coach' : 'freigaben.andere_apps')
/** „Ben sieht dein Essen“, „Ben trägt für dich ein“, „Home Assistant bekommt dein Essen“ */
export const satzVon = (f) => t('freigaben.satz_' + (PERSONEN.includes(f.zweck) ? f.zweck : 'andere'), { name: nameVon(f), was: bereichText(f.bereich, 'was') })
/** Dasselbe, nachdem es geendet hat: „Ben sieht dein Essen nicht mehr“ */
export const endeSatz = (f) => t('freigaben.ende_' + (PERSONEN.includes(f.zweck) ? f.zweck : 'andere'), { name: nameVon(f), was: bereichText(f.bereich, 'was') })
/** Was das Beenden bewirkt, für die Rückfrage davor. traegtEin: Die Person darf auch eintragen, und das bleibt. */
export const folgeSatz = (f, traegtEin = false) => (f.ruht || f.haengt ? t('freigaben.beenden_ruht') : t(f.zweck === 'sehen' ? 'freigaben.folge_sehen' : 'freigaben.folge_andere', { name: nameVon(f), was: bereichText(f.bereich, 'was') }) + (traegtEin && f.zweck === 'sehen' ? ' ' + t('freigaben.eintragen_bleibt', { name: nameVon(f) }) : ''))
/**
 * Was eine Freigabe gerade bewirkt. gilt; ruht: erst wieder, wenn die Person es bestätigt; haengt: Sie wirkt aus einem Grund nicht, den der Server nennt
 * (GET /freigaben, haengt): konto, andere, ich oder nie. nie: Sie wirkt auch nach einem Ja nicht mehr, es bleibt nur, sie zu beenden.
 */
export const wirkung = (f) => (f.ruht ? 'ruht' : f.haengt ? 'haengt' : 'gilt')
/** Angabe an der Zeile, solange sie nicht gilt. */
export const wirkungWort = (f) => (f.haengt === 'nie' ? t('freigaben.gilt_nicht_mehr') : f.ruht ? t('freigaben.ruht') : f.haengt ? t(f.haengt === 'konto' ? 'freigaben.gilt_gerade_nicht' : 'freigaben.haengt') : undefined)
/** Wer etwas sieht, dann wer einträgt, dann alles Übrige; dauerhafte zuerst, dann nach Ende und Name. */
const rang = (f) => (PERSONEN.indexOf(f.zweck) + 1 || PERSONEN.length + 1)
const geordnet = (l) => [...l].sort((a, b) => rang(a) - rang(b) || (a.bis ? 1 : 0) - (b.bis ? 1 : 0) || (a.bis && b.bis ? Date.parse(a.bis) - Date.parse(b.bis) : 0) || nameVon(a).localeCompare(nameVon(b), 'de'))
/**
 * Freigaben eines Bereichs nach dem, was sie bedeuten. stand: Antwort von GET /freigaben. sehende: sehen es gerade; sehen: alle, die es sehen sollen;
 * andere: Coach, Anbieter und Verbindungen, die etwas bekommen; gilt: Irgendetwas davon wirkt; wieder: ruhende, die nach einem Ja wieder wirken können;
 * fragt: Alle ruhen, die Person muss erst sagen, welche wieder gelten; sicherung: warum; haushalt: Es gibt welche für Personen aus einem Haushalt.
 */
export function teilung({ freigaben }, id) {
  const alle = geordnet(freigaben.filter(f => f.bereich === id)).map(f => ({ ...f, wirkung: wirkung(f) })), sehen = alle.filter(f => f.zweck === 'sehen'), gilt = (f) => f.wirkung === 'gilt', wieder = alle.filter(f => f.ruht && f.haengt !== 'nie')
  return { id, alle, sehen, sehende: sehen.filter(gilt), andere: alle.filter(f => !PERSONEN.includes(f.zweck) && gilt(f)), gilt: alle.some(gilt), wieder, fragt: wieder.length > 0 && alle.every(f => f.ruht), sicherung: alle.some(f => f.ruht_wegen === 'sicherung'), haushalt: alle.some(f => PERSONEN.includes(f.zweck) && !f.hilfe) }
}
/** Was einem Ja noch im Weg steht: [[Grund, Namen]] der Freigaben, die auch danach erst einmal nicht wirken. */
export const hindernisse = (wieder) => [...Map.groupBy(wieder.filter(f => f.haengt), f => f.haengt)].map(([grund, l]) => [grund, [...new Set(l.map(nameVon))]])
/**
 * Ein Bereich ist auf diesem Gerät aus. teil: teilung oder leer, wenn die Freigaben nicht da sind; umgestellt: Der Server weiß noch nichts davon
 * (bereiche.js; null: nicht gelesen). Ergebnis {offen, noch}. offen: Es ruht noch nichts; noch: wer es deshalb noch sieht, als Satz, sonst leer.
 */
export function ausStand(teil, umgestellt, netz) {
  const offen = umgestellt !== false && (teil ? teil.gilt : !!umgestellt), wo = netz ? 'bald' : 'netz'
  return { offen, noch: !offen ? null : !teil ? t('freigaben.noch_unklar_' + wo) : teil.sehende.length || teil.andere.some(f => f.zweck !== 'coach') ? t('freigaben.noch_' + wo) : null }
}

const einzeln = (l) => { const kurz = l.filter(f => f.bis); return kurz.length === 1 ? [l.filter(f => !f.bis).map(nameVon), kurz[0]] : [l.map(nameVon), null] }
/** Antwort auf „Wer sieht …?“: „In der App nur du“, „Ben und Mia“, „Ben, und bis morgen Jonas“ */
export function werSieht(sehende) {
  if (!sehende.length) return t('freigaben.nur_du')
  if (sehende.length > 3) return t('freigaben.personen', { n: sehende.length })
  const [fest, kurz] = einzeln(sehende)
  if (!kurz) return namen(fest)
  const teil = t('freigaben.bis_name', { bis: bisWort(kurz.bis), name: nameVon(kurz) })
  return fest.length ? t('freigaben.und_bis', { namen: namen(fest), teil }) : gross(teil)
}
/** Dasselbe als Zeile der Übersicht: „Ben sieht es, bis morgen auch Jonas“, „Home Assistant bekommt es“ */
export function zeileSieht({ sehende, andere, fragt, wieder }) {
  if (fragt) { const wer = wieder.filter(f => f.zweck === 'sehen').map(nameVon); return wer.length ? anzahl('freigaben.wieder_sehen', wer.length, { namen: namen(wer) }) : t('freigaben.welche') }
  const teile = [], [fest, kurz] = einzeln(sehende)
  if (fest.length) teile.push(anzahl('freigaben.sieht_es', fest.length, { namen: namen(fest) }))
  if (kurz) teile.push(fest.length ? t('freigaben.bis_auch', { bis: bisWort(kurz.bis), name: nameVon(kurz) }) : t('freigaben.sieht_es_bis', { bis: bisWort(kurz.bis), name: nameVon(kurz) }))
  if (andere.length) teile.push(anzahl('freigaben.bekommt_es', andere.length, { namen: namen(andere.map(nameVon)) }))
  return teile.length ? teile.join(', ') : t('freigaben.nur_du')
}
/** Bühne der Übersicht: {antwort, text}. je: Ergebnis von teilung, name: Bezeichnung des Bereichs. */
export function uebersicht(je) {
  const geteilt = je.filter(b => b.sehende.length), wer = [...new Map(geteilt.flatMap(b => b.sehende).map(f => [f.empfaenger, nameVon(f)])).values()], text = []
  if (geteilt.length === 1) text.push(t(wer.length === 1 ? 'freigaben.sieht_nur' : wer.length === 2 ? 'freigaben.beide_nur' : 'freigaben.alle_nur', { name: wer[0], was: bereichText(geteilt[0].id, 'was') }))
  // Der Coach bleibt in der App; jede Verbindung bringt etwas hinaus
  const hinaus = Map.groupBy(je.flatMap(b => b.andere.filter(f => f.zweck !== 'coach').map(f => ({ ...f, bereichname: b.name }))), f => f.zweck + ' ' + f.empfaenger)
  for (const l of hinaus.values()) text.push(t(l[0].zweck === 'haus' ? 'freigaben.bekommt_haus' : 'freigaben.bekommt', { name: nameVon(l[0]), was: namen(l.map(f => f.bereichname)) }))
  text.push(...(geteilt.length > 1 || hinaus.size ? [t('freigaben.alles_andere')] : [...(wer.length ? [] : [t('freigaben.nur_freigegeben')]), t('freigaben.neue_aus')]))
  return { antwort: geteilt.length > 1 ? anzahl('freigaben.einen_teil', wer.length, { namen: wer.length > 3 ? t('freigaben.personen', { n: wer.length }) : namen(wer) }) : werSieht(geteilt[0]?.sehende ?? []), text: text.join(' ') }
}

// ---- Was hinausgeht ----
const zweckVon = (stand, id, zweck) => stand?.bereiche.find(b => b.id === id)?.zwecke.find(z => z.zweck === zweck)?.felder ?? []
/** Hat der Bereich Notizen, die mitgehen könnten? stand: Antwort von GET /freigaben. */
export const mitNotizen = (stand, id, zweck = 'sehen') => zweckVon(stand, id, zweck).some(f => f.notiz)
/** Bezeichnungen der Felder, die eine Freigabe mit diesem Umfang hinauslässt, wie der Server sie nennt. Was seit ihrer Fassung dazukam, geht nicht mit. */
export const felderNamen = (stand, id, zweck, { felder = null, mit_notizen = false, textfassung }) =>
  [...new Set(zweckVon(stand, id, zweck).filter(f => f.seit <= textfassung && (!f.notiz || mit_notizen) && (!felder || felder.includes(f.feld))).map(f => f.name))]

// ---- Geben ----
/** Ein Kalendertag endet überall gleich, auch wenn die Uhr des Geräts falsch geht. */
const endeDesTages = (tag) => lokalZuZeit(datumPlus(tag, 1), zone())
/**
 * Ende einer Wahl als Zeitpunkt, null: nie. Bei einer Zahl von Tagen nur für die Anzeige, dann rechnet der Server mit seiner Uhr. bisher: Ende der Freigabe,
 * die sich ändert. Bleibt ihr letzter Tag gewählt, bleibt es auf die Minute: Sonst endete sie später, und wer nur die Notizen wegnimmt, müsste sich neu anmelden.
 */
export const ende = (dauer, tag, bisher = null) => (dauer === 'immer' ? null : dauer !== 'tag' ? Date.now() + Number(dauer) * TAG : bisher && letzterTag(bisher) === tag ? Date.parse(bisher) : endeDesTages(tag))
/** Länger als 7 Tage: Dann prüft der Server, ob die Person es wirklich ist. */
export const lange = (bis) => bis === null || new Date(bis).getTime() > Date.now() + WOCHE
/** Letzter Tag, den das Datumsfeld annimmt; dahinter rechnet kein Kalender mehr. */
export const TAG_MAX = '2999-12-31'
/** Was an der Wahl der Dauer noch fehlt: 'dauer', 'tag' oder null. */
export const dauerFehlt = (dauer, tag) => (!dauer ? 'dauer' : dauer === 'tag' && !(tag >= heuteDatum() && tag <= TAG_MAX) ? 'tag' : null)
/** Verlangt der Server für diese Wahl eine frische Anmeldung? f: die Freigabe, die sich ändert; kürzer oder gleich geht immer. */
export function wirdGeprueft({ dauer, tag, notizen }, f = null) { const bis = ende(dauer, tag, f?.bis); return lange(bis) && (!f || f.wirkung !== 'gilt' || (!!f.bis && (bis === null || bis > Date.parse(f.bis))) || (notizen && !f.mit_notizen)) }
/** „Endet am 24. Januar um 14:00. Bei mehr als 7 Tagen prüft die App gleich, ob du es bist.“ */
export function dauerSatz(dauer, tag, geprueft = false, bisher = null) {
  const bis = ende(dauer, tag, bisher), am = bis && tagVon(bis)
  return [dauer === 'immer' ? t('freigaben.gilt_bis_ende') : dauer === 'tag' && bis === endeDesTages(tag) ? t('freigaben.endet_nach') : t('freigaben.endet', { wann: um(nah(am) ? tagNah(am) : t('zeit.am', { tag: tagNah(am) }), uhrText(bis)) }), ...(geprueft ? [t('freigaben.prueft')] : [])].join(' ')
}
/**
 * Körper für PUT /freigaben. auftrag: {bereich, zweck, empfaenger, dauer, tag, hilfe, notizen, felder, textfassung, aendert, bisher}; textfassung: Fassung der
 * Liste, deren Text die Person gesehen hat; aendert, bisher: Kennung und Ende der Freigabe, die sich ändert. Eine Zahl von Tagen rechnet der Server: Geht
 * die Uhr des Geräts vor, wären 7 Tage sonst mehr als 7.
 */
export const anfrage = ({ bereich, zweck = 'sehen', empfaenger, dauer, tag, hilfe = false, notizen = false, felder = null, textfassung, aendert, bisher }) => ({
  ...(aendert && { id: aendert }), bereich, zweck, empfaenger, felder, mit_notizen: notizen, hilfe, textfassung, ...(dauer === 'immer' ? {} : dauer === 'tag' ? { bis: new Date(ende(dauer, tag, bisher)).toISOString() } : { tage: Number(dauer) }) })
/** Steht im Stand vom Server, was dieser Auftrag wollte? Ergebnis: die Freigabe oder undefined. Für jede Person gibt es je Bereich und Zweck höchstens eine. */
export function erfuellt({ freigaben }, auftrag) {
  const soll = anfrage(auftrag), zeit = (x) => (x ? Date.parse(x) : null)
  return freigaben.find(f => f.bereich === soll.bereich && f.zweck === soll.zweck && f.empfaenger === soll.empfaenger && !!f.mit_notizen === soll.mit_notizen
    // Eine Zahl von Tagen rechnet der Server mit seiner Uhr: Dann ist ihr Ende ein anderes als vorher und liegt auf einen halben Tag genau da, wo es soll
    && (soll.tage ? !!f.bis && zeit(f.bis) !== zeit(auftrag.bisher) && Math.abs(zeit(f.bis) - Date.now() - soll.tage * TAG) < TAG / 2 : zeit(f.bis) === zeit(soll.bis)))
}
/** „Mia soll dein Essen bis 24. Januar sehen.“ */
export const sollSatz = ({ bereich, name, dauer, tag, bisher }) => t(dauer === 'immer' ? 'freigaben.soll_immer' : 'freigaben.soll_bis', { name, was: bereichText(bereich, 'was'), bis: dauer === 'immer' ? '' : bisWort(ende(dauer, tag, bisher)) })
/** Beenden fragt vorher, wenn „Rückgängig“ sie nicht ohne Weiteres zurückbrächte: Über 7 Tage verlangt der Server eine neue Anmeldung. Eine ruhende fragt auch: Ihr Ende sieht niemand, bis die Person sie wieder erlauben will. */
export const beendenFragt = (f) => f.ruht || (f.zweck !== 'eintragen' && f.zweck !== 'coach' && lange(f.bis))

/** Ein Zugriff: „heute, 3-mal“ */
export const zugriffWort = (z) => anzahl('freigaben.mal', z.anzahl, { tag: tagNah(tagVon(z.zuletzt)) })
