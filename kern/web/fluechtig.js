// Was nicht auf dem Gerät liegt: ältere Tage, Empfindliches bei ausgeschaltetem Schalter, Daten anderer Personen. Die Zeilen stehen nur im
// Arbeitsspeicher, solange eine Seite sie zeigt, und nie in IndexedDB, localStorage oder einem Cache.
// Seiten schreiben immer über diese Datei (speichern, aendern …, gleich wie in speicher.js): Was auf dem Gerät liegen darf, geht in den Ausgangskorb,
// Empfindliches ohne Schalter sofort an den Server. Dann ist es erst gespeichert, wenn die Antwort da ist; ohne sie wirft der Aufruf den Fehler,
// die Seite behält das Getippte, und der nächste Versuch schickt dieselbe anfrage noch einmal.
import { api, ApiFehler, ohneServer } from './api.js'
import { status, zustand } from './abgleich.js'
import { fach } from './fach.js'
import { t } from './sprache.js'
import { uuid7 } from '../gemeinsam/uuid.js'
import * as geraet from './speicher.js'

// ---------- Lesen ----------
/** Schlüssel → {frage, v: Verbindung, zeilen: Map id → Zeile, nicht_frei, stand, lauf, nochmal: danach neu laden, am: zuletzt geladen, nachtrag, hoerer} */
const abrufe = new Map()
/** Weitester Zeitraum, den der Server annimmt: „alle Tage“ für Anfragen, die einen Zeitraum brauchen. */
export const ANFANG = '1000-01-01', ENDE = '2999-12-31'
const schluessel = (frage) => JSON.stringify([frage.person ?? null, frage.tabelle, frage.haushalt ?? null, frage.von ?? null, frage.bis ?? null])
const gueltig = (frage) => { const e = abrufe.get(schluessel(frage)); return e && e.v === geraet.verbindung() ? e : null }

async function seiten(frage) {
  const zeilen = new Map(), { person, tabelle, haushalt, von, bis } = frage
  let weiter = null, nicht_frei = []
  if (person) {
    const bereiche = Object.keys(fach.bereiche).filter(b => Object.hasOwn(fach.bereiche[b].tabellen, tabelle))
    do {
      const r = await api('/personen/zeilen/lesen', { methode: 'POST', daten: { person, bereiche, von: von ?? ANFANG, bis: bis ?? ENDE, ...(weiter && { weiter }) } })
      for (const z of r.zeilen[tabelle] || []) zeilen.set(z.id, { ...z, tabelle })
      nicht_frei = r.nicht_frei; weiter = r.weiter
    } while (weiter)
  } else do {
    const r = await api('/zeilen/lesen', { methode: 'POST', daten: { tabelle, ...(haushalt && { haushalt_id: haushalt }), ...(von ? { von, bis } : { alle: true }), ...(weiter && { weiter }) } })
    for (const z of r.zeilen) zeilen.set(z.id, z)
    weiter = r.weiter
  } while (weiter)
  return { zeilen, nicht_frei }
}
const melden = (e) => { for (const h of [...e.hoerer]) h() }
/** Eine Zeile vom Server in einen Abruf übernehmen, wenn sie dorthin gehört und keine neuere da steht. Ergebnis: Hat sich etwas geändert? */
function einsetzen({ frage, zeilen }, z) {
  if (frage.person || frage.tabelle !== z.tabelle) return false
  if (zeilen.get(z.id)?.aenderung_nr > z.aenderung_nr) return false
  const spalte = geraet.tagSpalte(z.tabelle), tag = spalte && z.daten?.[spalte]
  if (z.geloescht || !z.daten || (frage.haushalt ?? null) !== (z.haushalt_id ?? null) || (frage.von && !(tag >= frage.von && tag <= frage.bis))) return zeilen.delete(z.id)
  zeilen.set(z.id, z); return true
}
/** Ergebnis: fertig, wenn die Antwort da ist. Läuft schon ein Laden, folgt ihm noch eines: Die laufende Antwort kann überholt sein. */
function laden(e) {
  if (e.lauf) { e.nochmal = true; return e.lauf }
  e.nachtrag = []; e.nochmal = false
  const lauf = e.lauf = seiten(e.frage).then(r => ({ ...r, stand: 'da' }), (f) => ({ stand: ohneServer(f) || f.status === 408 ? 'nur_mit_netz' : 'fehler', verwehrt: [403, 404, 409].includes(f.status) && !ohneServer(f) })).then(r => {
    if (e.lauf !== lauf || e.v !== geraet.verbindung()) return
    e.lauf = null
    e.am = Date.now()
    if (r.stand === 'da') { Object.assign(e, r); for (const z of e.nachtrag) einsetzen(e, z) } else if (r.verwehrt) Object.assign(e, { zeilen: new Map(), nicht_frei: [], stand: 'fehler' }) // Freigabe widerrufen, Haushalt verlassen
    else if (e.stand !== 'da') e.stand = r.stand // schon Gezeigtes gilt weiter, wenn nur das Auffrischen scheitert
    melden(e)
    if (e.nochmal) return laden(e)
  })
  return lauf
}
/**
 * Zeilen einer Frage {person, tabelle, haushalt, von, bis} beim Server holen und halten, bis niemand mehr zuhört. bisher: was die Seite schon zeigt
 * (Tageswechsel, Schalter aus); es bleibt stehen, bis die Antwort da ist. Ergebnis: abbestellen.
 */
export function abrufen(frage, hoerer, bisher = []) {
  const k = schluessel(frage)
  let e = gueltig(frage)
  if (!e) { e = { frage, v: geraet.verbindung(), zeilen: new Map(), nicht_frei: [], stand: 'laedt', lauf: null, nochmal: false, am: 0, nachtrag: [], hoerer: new Set() }; abrufe.set(k, e); for (const z of bisher) if (z.version) einsetzen(e, z); laden(e) }
  e.hoerer.add(hoerer)
  return () => { e.hoerer.delete(hoerer); if (!e.hoerer.size && abrufe.get(k) === e) abrufe.delete(k) }
}
const LAEDT = { zeilen: new Map(), nicht_frei: [], stand: 'laedt' }
export const abrufStand = (frage) => gueltig(frage) || LAEDT
export const abrufGilt = (frage) => !!gueltig(frage)
/** Gezeigtes neu holen. nur: diese Tabellen; fehlendes: nur, was zuletzt nicht zu bekommen war oder (eigene Zeilen) älter als zwei Minuten ist. Ergebnis: Tabelle → fertig. */
const ALT_MS = 120_000
export function abrufeAuffrischen({ nur = null, fehlendes = false } = {}) {
  const laeufe = new Map(), alt = (e) => !e.frage.person && Date.now() - e.am >= ALT_MS && globalThis.document?.visibilityState !== 'hidden'
  for (const e of abrufe.values()) if (e.v === geraet.verbindung() && (!nur || nur.includes(e.frage.tabelle)) && (!fehlendes || (e.stand !== 'laedt' && (e.stand !== 'da' || alt(e))))) laeufe.set(e.frage.tabelle, Promise.all([laeufe.get(e.frage.tabelle), laden(e)]))
  return laeufe
}
// Der erste geglückte Abgleich zeigt, dass der Server wieder da ist (der Browser meldet nicht jedes Netz)
let zuletzt = null
status.addEventListener('status', () => { if (zustand.zuletzt !== zuletzt) { zuletzt = zustand.zuletzt; if (zuletzt) abrufeAuffrischen({ fehlendes: true }) } })
/** Grabsteine von Empfindlichem mit ihrer Version, für „Rückgängig“ nach dem Ausschalten: Schlüssel → {v, zeile}. */
const graeber = new Map()
/** Zeilen aus 'geaendert' mit weg: Was der Server hat und nicht auf dem Gerät liegt. Ergebnis: melden() für die Seiten, nachdem alles nachgeführt ist. */
export function abrufeNachfuehren(zeilen) {
  const betroffen = new Set(), v = geraet.verbindung()
  for (const z of zeilen) if (z.weg && z.geloescht && z.version && geraet.empfindlich(z.tabelle)) { graeber.set([v, z.tabelle, z.id].join(' '), { v, zeile: z }); if (graeber.size > 100) graeber.delete(graeber.keys().next().value) }
  for (const e of abrufe.values()) for (const z of zeilen) if (z.weg) { if (e.lauf) e.nachtrag.push(z); if (einsetzen(e, z)) betroffen.add(e) }
  return () => betroffen.forEach(melden)
}
/** Die neuere von zwei Fassungen einer Zeile. */
const neuere = (x, y) => (!x ? y : !y || (x.aenderung_nr ?? 0) >= (y.aenderung_nr ?? 0) ? x : y)
/** Eigene Zeile, die eine Seite gerade zeigt und die nicht auf dem Gerät liegt. */
function finden(tabelle, id) { let da; for (const e of abrufe.values()) if (e.v === geraet.verbindung() && !e.frage.person && e.frage.tabelle === tabelle) da = neuere(da, e.zeilen.get(id)); return da }

// ---------- Schreiben ----------
// Alles hier gilt für eine Verbindung (ein geöffnetes Konto): Nach einem Wechsel geht nichts mehr hinaus, was für das vorige gedacht war.
/** Gesendet, aber ohne Antwort: Schlüssel → {v, anfrage, e: Eintrag, daten: Inhalt, wie ihn die Seite gab (ohne mitZeiten), verloren: vielleicht ausgeführt}. */
const offen = new Map()
/** Je Zeile eins nach dem anderen: Schlüssel → {v, ende: letzter Lauf, zeile: Ergebnis des vorigen}. Zwei schnelle Eingaben bauten sonst auf derselben Version auf. */
const reihe = new Map()
/** Vom Server ersetzte Kennungen: Schlüssel → {v, nach}. Eine Seite kennt noch die alte. */
const ersetzt = new Map()
const gewechselt = () => new ApiFehler(409, { fehler: 'abgleich.anderes_konto', meldung: t('abgleich.anderes_konto') })
const jetzt = () => ({ person: geraet.offenFuer(), v: geraet.verbindung() })
const pruefen = (k) => { if (!k.person || k.v !== geraet.verbindung()) throw gewechselt() }
const schl = (k, tabelle, id) => [k.v, tabelle, id].join(' ')
function richtigeKennung(k, tabelle, id) { const gesehen = new Set(); for (let x; !gesehen.has(id) && (x = ersetzt.get(schl(k, tabelle, id))); id = x.nach) gesehen.add(id); return id }
const hatStrom = async (k) => { const { stroeme } = await geraet.lageLesen(); pruefen(k); return stroeme.some(x => x.strom === 'empfindlich:' + k.person) }

async function senden(k, s, x) {
  pruefen(k)
  let r
  try { r = await api('/abgleich', { methode: 'POST', daten: { benutzer_id: k.person, anfrage: x.anfrage, stroeme: [], aenderungen: [x.e] } }) } catch (f) {
    // Nicht angenommen und nichts ausgeführt: Der nächste Versuch beginnt neu. Außer eine frühere Antwort ging verloren, dann zählt die
    if ([400, 403, 413].includes(f.status) && !x.verloren) offen.delete(s); else x.verloren = true
    throw f
  }
  offen.delete(s)
  return r.ergebnisse[0]
}
/** Was der Server jetzt hat, für die Seiten. sofort: nur für Abrufe; liegt die Zeile inzwischen auf dem Gerät (Schalter an), führt sie der Abgleich nach. */
function zeigen(tabelle, id, zeile) {
  const zeilen = [...(zeile?.id === id ? [] : [{ tabelle, id, geloescht: true }]), ...(zeile ? [zeile] : [])].map(z => ({ ...z, weg: true, sofort: true }))
  geraet.ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: true, zeilen } }))
}
/** Zeile dieser Kennung am Server, oder die, in der ein Eintrag mit dieser Gerätezeit aufging; null: gibt es nicht (mehr). */
async function nachsehen(k, tabelle, id, zeit = null) {
  const { zeilen } = await seiten({ tabelle }); pruefen(k)
  return zeilen.get(id) ?? (zeit && [...zeilen.values()].find(z => Date.parse(z.geaendert_geraet) === Date.parse(zeit))) ?? null
}
async function direktEins(k, r, { tabelle, id, inhalt, loeschen = false, basis, zeile, nurNeu = false }) {
  pruefen(k)
  const s = schl(k, tabelle, id), vorher = offen.get(s)
  // Erst hier, wenn die vorige Eingabe an derselben Zeile fertig ist: ihre Fassung gilt, auch wenn die Seite schon verlassen ist
  let vorlage = neuere(r.zeile, neuere(finden(tabelle, id), typeof zeile === 'function' ? zeile() : zeile)) ?? null
  if (nurNeu && !vorlage) vorlage = await nachsehen(k, tabelle, id)
  // Gewann bei der vorigen Eingabe der Server, kannte die Person seine Fassung noch nicht: alte Version, damit der Konflikt sichtbar bleibt
  let stand = r.basis ?? (basis && !r.zeile ? basis.version : vorlage?.version ?? null), daten, fehlt = null
  const rechnen = () => { if (loeschen && (!vorlage || vorlage.geloescht)) throw new Error('Zeile zum Löschen fehlt'); daten = inhalt(vorlage) }
  try { rechnen() } catch (f) { if (!vorher) throw f; fehlt = f }
  const fertig = (erg, e) => {
    const z = erg.zeile
    r.basis = erg.gewinner === 'server' ? e.version_basis ?? 0 : null
    if (z && z.id !== id) ersetzt.set(s, { v: k.v, nach: z.id })
    if (erg.status !== 'abgelehnt' || z) zeigen(tabelle, id, z)
    if (erg.status === 'abgelehnt') { if (z) r.zeile = z; throw new ApiFehler(409, { fehler: erg.fehler, meldung: t(erg.fehler) }) }
    // Verlor das Löschen gegen eine spätere Änderung, lebt die Zeile: Es gibt nichts zurückzuholen
    return (r.zeile = loeschen && !(z && !z.geloescht) ? { ...vorlage, version: z?.version ?? null, aenderung_nr: z?.aenderung_nr ?? vorlage.aenderung_nr, geloescht: true } : z)
  }
  if (vorher) {
    if (!fehlt && JSON.stringify([vorher.e.geloescht, vorher.daten]) === JSON.stringify([loeschen, loeschen ? null : daten])) return fertig(await senden(k, s, vorher), vorher.e)
    // Inzwischen etwas anderes: Das Aufgegebene geht nicht noch einmal hinaus. Ob es ausgeführt ist, zeigt die Zeile am Server
    const da = await nachsehen(k, tabelle, id, vorher.e.geaendert_geraet)
    offen.delete(s)
    const unsere = !!da && Date.parse(da.geaendert_geraet) === Date.parse(vorher.e.geaendert_geraet)
    if (da) { if (da.id !== id) ersetzt.set(s, { v: k.v, nach: da.id }); zeigen(tabelle, id, da) }
    if (unsere || fehlt) { if (!da && fehlt) throw fehlt; vorlage = da; stand = da.version; id = da.id; rechnen() }
  }
  if (daten === undefined) return null
  if (loeschen) daten = null
  const zeit = new Date(Date.now()).toISOString()
  const x = { v: k.v, anfrage: uuid7(), verloren: false, daten, e: { tabelle, id, haushalt_id: null, version_basis: stand, daten: geraet.mitZeiten(tabelle, vorlage?.daten, daten, zeit), geaendert_geraet: zeit, geloescht: loeschen } }
  offen.set(s, x)
  return fertig(await senden(k, s, x), x.e)
}
function direkt(k, e) {
  for (const m of [offen, reihe, ersetzt, graeber]) for (const [n, x] of m) if (x.v !== geraet.verbindung()) m.delete(n)
  const id = richtigeKennung(k, e.tabelle, e.id), s = schl(k, e.tabelle, id), r = reihe.get(s) || { v: k.v, ende: Promise.resolve(), zeile: null }
  // Die Kennung kann sich ändern, während die vorige Eingabe unterwegs ist
  const lauf = r.ende.catch(() => {}).then(() => direktEins(k, r, { ...e, id: richtigeKennung(k, e.tabelle, id) }))
  r.ende = lauf; reihe.set(s, r)
  return lauf
}
/** Offene Aufrufe. Erst wenn keiner mehr läuft, vergisst die Reihe ihre Ergebnisse: Einer, der schon wartet, kennt sonst nur die Fassung von vorher. */
let aufrufe = 0
async function mitReihe(fn) { aufrufe++; try { return await fn() } finally { if (!--aufrufe) reihe.clear() } }
const schreiben = (eintraege) => mitReihe(() => ausfuehren(eintraege))
async function ausfuehren(eintraege, k = jetzt(), nochmal = true) {
  // Was die Seite jetzt zeigt, und als Funktion, was beim Schreiben gilt: Bis dahin kann die Seite verlassen oder die Zeile neuer sein
  const liste = eintraege.map(e => { const hier = neuere(finden(e.tabelle, e.id), e.zeile); return { ...e, zeile: () => neuere(finden(e.tabelle, e.id), hier) } }), aus = new Array(liste.length)
  const ohne = liste.some(e => geraet.empfindlich(e.tabelle)) && !(await hatStrom(k))
  pruefen(k)
  const sofort = ohne ? liste.map((e, i) => i).filter(i => geraet.empfindlich(liste[i].tabelle)) : [], rest = liste.map((e, i) => i).filter(i => !sofort.includes(i))
  // Zuerst, was scheitern kann: Sonst läge die eine Hälfte schon im Korb
  for (const i of sofort) aus[i] = await direkt(k, liste[i])
  pruefen(k)
  try { if (rest.length) (await geraet.schreiben(rest.map(i => liste[i]))).forEach((z, j) => { aus[rest[j]] = z }) } catch (f) {
    if (!(f instanceof geraet.NichtAufDemGeraet) || !nochmal || sofort.length) throw f
    return ausfuehren(eintraege, k, false) // Der Schalter ging gerade in einem anderen Fenster aus
  }
  return aus
}

/** Wie in speicher.js; findet die Zeile auch, wenn sie nicht auf dem Gerät liegt. */
export const speichern = async (tabelle, id, daten, optionen) => (await schreiben([{ tabelle, id, inhalt: () => daten, ...optionen }]))[0]
/** Ergebnis: die gelöschte Zeile für rueckgaengig. */
export const loeschen = async (tabelle, id, optionen) => (await schreiben([{ tabelle, id, inhalt: (alt) => alt?.daten ?? null, loeschen: true, ...optionen }]))[0]
export const aendern = async (tabelle, id, felder, optionen) => (await schreiben([{ tabelle, id, inhalt: geraet.mitFeldern(felder), ...optionen }]))[0]
export const speichernAlle = (liste) => schreiben(liste.map(({ daten, felder, ...mehr }) => ({ ...mehr, inhalt: felder ? geraet.mitFeldern(felder) : () => daten })))
/** Nur, wenn es die Zeile noch nicht gibt; liegt sie weder auf dem Gerät noch in einer Seite, fragt es den Server. */
export const anlegen = async (tabelle, id, daten, optionen) => (await schreiben([{ tabelle, id, nurNeu: true, inhalt: (alt) => (alt && !alt.geloescht ? undefined : daten), ...optionen }]))[0] || finden(tabelle, id) || geraet.holen(tabelle, id)
/** zeile: was loeschen ergab. Die Version des Grabsteins trägt sie schon (sofort gesendet), oder speicher.js kennt sie. Lebt sie noch, gibt es nichts zu tun. */
export async function rueckgaengig(zeile) {
  if (!zeile.geloescht) return zeile
  const k = jetzt(), sofort = () => direkt(k, { tabelle: zeile.tabelle, id: zeile.id, inhalt: (alt) => (alt && !alt.geloescht ? undefined : zeile.daten), zeile: neuere(zeile, graeber.get(schl(k, zeile.tabelle, zeile.id))?.zeile) })
  return mitReihe(async () => {
    if (geraet.empfindlich(zeile.tabelle) && !(await hatStrom(k))) return sofort()
    try { return await geraet.rueckgaengig(zeile) } catch (f) { if (f instanceof geraet.NichtAufDemGeraet) return sofort(); throw f }
  })
}
export { uuid7 }
