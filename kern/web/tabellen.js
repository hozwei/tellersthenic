// Tabellen im Arbeitsspeicher (je Fenster): Jede Tabelle wird einmal aus IndexedDB gelesen und danach mit den Zeilen aus dem
// Ereignis 'geaendert' nachgeführt; bei jeder Änderung die ganze Tabelle zu lesen, dauerte nach einigen Jahren spürbar.
// Die Listen sind geteilt: Niemand ändert sie oder ihre Zeilen (sortieren nur auf einer Kopie). Schreibt ein anderes Fenster
// desselben Kontos, meldet es die Tabellen über den Kanal; sie werden dann neu gelesen, in einem verdeckten Fenster erst beim
// Zurückkommen.
// Was nicht auf dem Gerät liegt (ältere Tage, Empfindliches ohne Schalter, andere Personen), holt fluechtig.js; useZeilen setzt beides zusammen.
import { useEffect, useState } from 'preact/hooks'
import { MARKE } from '../../marke.js'
import { datumPlus } from '../gemeinsam/zeit.js'
import { ANFANG, ENDE, abrufen, abrufeAuffrischen, abrufeNachfuehren, abrufGilt, abrufStand } from './fluechtig.js'
import { fach } from './fach.js'
import { alle, ereignisse, lageLesen, offenFuer, tagSpalte, verbindung } from './speicher.js'

/** Unter diesem Namen steht der Stand der Ströme und Haushalte wie eine Tabelle mit einer Zeile. */
const LAGE = '$lage'
const quelle = (tabelle) => (tabelle === LAGE ? lageLesen().then(l => [{ id: LAGE, ...l }]) : alle(tabelle, { mitGeloeschten: true }))

/** tabelle → {v: Verbindung, zeilen: Liste oder null, lauf: laufendes Lesen, nachtrag: Änderungen währenddessen, alt: neu lesen, hoerer} */
const stand = new Map()

function eintrag(tabelle) {
  let s = stand.get(tabelle)
  if (!s) stand.set(tabelle, s = { v: verbindung(), zeilen: null, lauf: null, nachtrag: [], alt: false, hoerer: new Set() })
  // Anderes Konto, abgemeldet oder geleert: Der alte Inhalt gehört nicht mehr hierher.
  if (s.v !== verbindung()) Object.assign(s, { v: verbindung(), zeilen: null, lauf: null, alt: false })
  return s
}

/** Änderungen {id, weg, …} in eine nach id sortierte Liste übernehmen (die letzte Fassung je id gilt; weg: liegt nicht mehr hier); Ergebnis ist eine neue Liste. */
export function nachfuehren(liste, aenderungen) {
  if (!aenderungen.length) return liste
  const je = new Map(aenderungen.map(z => [z.id, z]))
  const neu = [...je.values()].filter(z => !z.weg).sort((a, b) => (a.id < b.id ? -1 : 1))
  const aus = []
  let i = 0
  for (const z of liste) {
    while (i < neu.length && neu[i].id < z.id) aus.push(neu[i++])
    if (!je.has(z.id)) aus.push(z)
  }
  while (i < neu.length) aus.push(neu[i++])
  return aus
}

/** Derselbe Inhalt: gleiche Zeilen in gleicher Fassung (rev zählt eigene Änderungen, version und fremd die des Servers). */
const gleich = (a, b) => a.length === b.length && a.every((x, i) => { const y = b[i]; return x.id === y.id && x.rev === y.rev && x.version === y.version && x.fremd === y.fremd && x.aenderung_nr === y.aenderung_nr && x.geloescht === y.geloescht && x.geaendert_geraet === y.geaendert_geraet && (x.id !== LAGE || JSON.stringify(x) === JSON.stringify(y)) })

const ersetzen = (s, zeilen) => { if (!s.zeilen || !gleich(s.zeilen, zeilen)) s.zeilen = zeilen }
const melden = (s) => { for (const h of [...s.hoerer]) h(s.zeilen) }
function setzen(s, zeilen) { ersetzen(s, zeilen); melden(s) }

/** War eine Tabelle nicht lesbar (der Browser verliert die Verbindung mitten im Lesen), kommt der nächste Versuch nach 200 ms, nach 1 s, dann alle 5 s. */
const NOCHMAL_MS = [200, 1000, 5000]
let versuche = 0, uhr = null
const nochmal = () => { uhr ??= setTimeout(() => { uhr = null; auffrischen() }, NOCHMAL_MS[Math.min(versuche++, NOCHMAL_MS.length - 1)]) }

function lesen(tabelle, s) {
  if (s.lauf) return
  const v = s.v
  s.alt = false
  s.nachtrag = []
  const lauf = s.lauf = quelle(tabelle).catch(() => null).then(z => {
    if (s.lauf !== lauf) return
    if (v !== verbindung()) return auffrischen()
    s.lauf = null
    // Nicht lesbar heißt nicht leer: Die bisherige Liste bleibt stehen, ohne eine steht weiter „Lädt …“ da.
    if (!z) { s.alt = true; nochmal(); return }
    versuche = 0
    // Was seit dem Beginn des Lesens geschrieben wurde, kann im Ergebnis fehlen: in derselben Reihenfolge nachtragen.
    setzen(s, nachfuehren(z, s.nachtrag))
    if (s.alt) auffrischen()
  })
}

/** Liest, was gerade gezeigt wird und fehlt, überholt ist oder noch aus einer anderen Datenbank stammt (nur im sichtbaren Fenster). */
function auffrischen() {
  if (document.visibilityState === 'hidden') return
  for (const tabelle of stand.keys()) { const s = eintrag(tabelle); if (s.hoerer.size && (s.alt || !s.zeilen)) lesen(tabelle, s) }
}

/** Diese Tabellen (ohne Angabe: alle) können überholt sein: gezeigte neu lesen, die übrigen vergessen. */
function veraltet(tabellen) {
  for (const tabelle of tabellen || [...stand.keys()]) {
    const s = stand.get(tabelle)
    if (s?.hoerer.size) s.alt = true
    else stand.delete(tabelle)
  }
  auffrischen()
}

let kanal = null
let gestartet = false
function starten() {
  if (gestartet) return
  gestartet = true
  ereignisse.addEventListener('geaendert', (e) => {
    const zeilen = e.detail?.zeilen
    // Erst alles nachführen, dann melden: Verlässt eine bestätigte Zeile das Gerät, zeigt die Seite nie dazwischen ihre alte Fassung
    const danach = abrufeNachfuehren(zeilen || [])
    const je = new Map()
    for (const z of zeilen || []) if (!z.sofort) { if (!je.has(z.tabelle)) je.set(z.tabelle, []); je.get(z.tabelle).push(z) }
    const { stroeme, lage } = e.detail || {}
    const sofort = (zeilen || []).filter(z => z.sofort).map(z => z.tabelle)
    kanal?.postMessage({ benutzer: offenFuer(), tabellen: zeilen ? [...new Set([...je.keys(), ...sofort, ...(stroeme ? [LAGE] : [])])] : null })
    if (!zeilen) { danach(); return veraltet() }
    // Zeilen und Ströme gelten zusammen: Sonst hieße es beim Tageswechsel oder mit ausgeschaltetem Schalter einen Moment lang „da“, und Zeilen fehlten
    if (lage) je.set(LAGE, [{ id: LAGE, ...lage }])
    const neu = []
    for (const [tabelle, liste] of je) {
      const s = stand.get(tabelle)
      if (!s || s.v !== verbindung()) continue
      if (s.lauf) s.nachtrag.push(...liste)
      if (s.zeilen) { ersetzen(s, nachfuehren(s.zeilen, liste)); neu.push(s) }
    }
    neu.forEach(melden); danach()
    if (stroeme && !lage) return veraltet([LAGE])
    auffrischen()
  })
  if (typeof BroadcastChannel === 'function') {
    kanal = new BroadcastChannel(MARKE.kurz + '-zeilen')
    kanal.onmessage = ({ data }) => { if (data?.benutzer && data.benutzer === offenFuer()) {
      ereignisse.dispatchEvent(new Event('anderswo')) // für Seiten, die mehr zeigen als Tabellen: was offen oder abgelehnt ist
      if (document.visibilityState !== 'visible') return veraltet(data.tabellen)
      // Zeigt eine Seite auch ältere Tage, erst sie: Die Zeile hat das Gerät vielleicht gerade verlassen, und der Abruf kennt noch ihre alte Fassung
      const laeufe = abrufeAuffrischen({ nur: data.tabellen }), v = verbindung()
      for (const [tabelle, lauf] of laeufe) lauf.then(() => { if (v === verbindung()) veraltet([tabelle]) })
      veraltet((data.tabellen || [...stand.keys()]).filter(x => !laeufe.has(x)))
    }
    }
  }
  // Ein Fenster mit einer älteren Fassung der App (Update bei offener Seite) meldet nichts über den Kanal: beim Zurückkommen neu
  // lesen. Der Wechsel in einen Rahmen der Seite zählt nicht. Ist der Inhalt gleich, zeichnet sich nichts neu.
  let verlassen = false
  addEventListener('blur', () => { verlassen = document.activeElement?.tagName !== 'IFRAME' })
  addEventListener('focus', () => { if (verlassen) { verlassen = false; veraltet() } })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { verlassen = false; veraltet(); abrufeAuffrischen() } })
  addEventListener('online', () => abrufeAuffrischen({ fehlendes: true }))
  addEventListener('pageshow', (e) => { if (e.persisted) veraltet() })
}

/**
 * hoerer(zeilen) bekommt, was von der Tabelle auf dem Gerät liegt, und jede Änderung; gelöschte Zeilen im Korb sind dabei (geloescht).
 * Ergebnis: abbestellen.
 */
export function abonnieren(tabelle, hoerer) {
  starten()
  const s = eintrag(tabelle)
  s.hoerer.add(hoerer)
  if (s.zeilen && !s.alt) hoerer(s.zeilen)
  else lesen(tabelle, s)
  return () => { s.hoerer.delete(hoerer) }
}
const gelesen = (tabelle) => { const s = eintrag(tabelle); return s.zeilen }

const RANG = ['da', 'laedt', 'nur_mit_netz', 'fehler']
const schlechter = (a, b) => (RANG.indexOf(a) > RANG.indexOf(b) ? a : b)
/** Frage einer Seite: {person, von, bis, alle}. Eine Tabelle mit Fenster und eine andere Person brauchen einen Zeitraum oder alle. */
function frageLesen(tabelle, { person = null, von = null, bis = null, alle: ganz = false } = {}) {
  const d = fach.tabellen[tabelle]
  if (!d) throw new Error(`Tabelle „${tabelle}“ gibt es nicht`)
  const fremd = person && person !== offenFuer() ? person : null
  if (!von && !bis && !ganz && tagSpalte(tabelle) && (d.fenster || fremd || d.strom === 'empfindlich')) throw new Error(`„${tabelle}“: Zeitraum fehlt (von, bis oder alle)`)
  const mitTag = tagSpalte(tabelle) && (von || bis)
  return { d, tabelle, fremd, von: mitTag ? von || ANFANG : null, bis: mitTag ? bis || ENDE : null }
}
/** Was gerade bekannt ist: {zeilen, stand, nicht_frei} und die Abrufe, die es dafür braucht. */
function zusammen({ d, tabelle, fremd, von, bis }) {
  const spalte = tagSpalte(tabelle), abrufe = []
  let stand = 'da', hier = []
  if (fremd) abrufe.push({ person: fremd, tabelle, von, bis })
  else {
    const lage = gelesen(LAGE)?.[0], strom = d.strom + ':' + offenFuer()
    if (!lage) return { abrufe, zeilen: [], stand: 'laedt', nicht_frei: [] }
    if (d.strom === 'empfindlich' && !lage.stroeme.some(x => x.strom === strom)) abrufe.push({ tabelle, von, bis })
    else {
      if (d.strom === 'h' && !lage.haushalte) stand = 'laedt'
      // Ein ruhender Haushalt liefert nichts; die Seite sagt „Wartet auf Bestätigung“. Was vor dem Fenster liegt, ist gerade nicht zu haben
      if (d.strom === 'h' && (lage.haushalte || []).some(h => h.ruht && (von || ANFANG) < (lage.stroeme.find(x => x.strom === 'h:' + h.id)?.geladen_ab?.[tabelle] ?? ''))) stand = schlechter(stand, 'nur_mit_netz')
      for (const [haushalt, name] of d.strom === 'h' ? (lage.haushalte || []).filter(h => !h.ruht).map(h => [h.id, 'h:' + h.id]) : [[null, strom]]) {
        const x = lage.stroeme.find(x => x.strom === name), ab = x?.geladen_ab?.[tabelle]
        if (!x || x.unvollstaendig) stand = schlechter(stand, 'laedt')
        if (ab && (von || ANFANG) < ab) { const davor = datumPlus(ab, -1); abrufe.push({ tabelle, haushalt, von: von || ANFANG, bis: bis && bis < davor ? bis : davor }) }
      }
      const da = gelesen(tabelle)
      if (da) hier = da; else stand = schlechter(stand, 'laedt')
    }
  }
  // Was auf dem Gerät liegt, überdeckt immer, was vom Server kommt: Vor dem Fenster liegt es nur im Korb. Gelöschtes und Verschobenes fällt damit weg.
  const je = new Map()
  let nicht_frei = []
  for (const f of abrufe) { const e = abrufStand(f); stand = schlechter(stand, e.stand); if (e.nicht_frei.length) nicht_frei = e.nicht_frei; for (const [id, z] of e.zeilen) je.set(id, z) }
  for (const z of hier) { const tag = spalte && z.daten?.[spalte]; if (z.geloescht || (von && tag && (tag < von || tag > bis))) je.delete(z.id); else je.set(z.id, z) }
  const zeilen = abrufe.length ? [...je.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) : [...je.values()]
  return { abrufe, zeilen, stand, nicht_frei }
}

/** hoerer({zeilen, stand, nicht_frei}) wie useZeilen, bei jeder Änderung. Ergebnis: abbestellen. */
export function beobachten(tabelle, frage, hoerer) {
  starten()
  const f = frageLesen(tabelle, frage), laufend = new Map()
  let zuletzt = null, ende = false, rechnet = false
  const neu = () => {
    if (ende || rechnet) return
    rechnet = true
    let r
    try {
      r = zusammen(f)
      const soll = new Map(r.abrufe.map(x => [JSON.stringify(x), x]))
      let dazu = false
      for (const [k, x] of soll) if (!laufend.has(k) || !abrufGilt(x)) { laufend.get(k)?.(); laufend.set(k, abrufen(x, neu, zuletzt?.zeilen)); dazu = true }
      if (dazu) r = zusammen(f)
      for (const [k, weg] of [...laufend]) if (!soll.has(k)) { weg(); laufend.delete(k) }
    } finally { rechnet = false }
    if (zuletzt && zuletzt.stand === r.stand && zuletzt.zeilen.length === r.zeilen.length && r.zeilen.every((z, i) => z === zuletzt.zeilen[i]) && zuletzt.nicht_frei.join() === r.nicht_frei.join()) return
    zuletzt = { zeilen: r.zeilen, stand: r.stand, nicht_frei: r.nicht_frei }
    hoerer(zuletzt)
  }
  const wege = f.fremd ? [] : [abonnieren(LAGE, neu), abonnieren(tabelle, neu)]
  neu()
  return () => { ende = true; for (const weg of [...wege, ...laufend.values()]) weg() }
}

/** Liegen die eigenen Daten vollständig auf dem Gerät? Auf einem neuen erst nach dem ersten geglückten Abgleich. bisher: gilt, bis es gelesen ist. */
export function useBestand(bisher) {
  const [da, setDa] = useState(bisher)
  useEffect(() => abonnieren(LAGE, ([lage]) => { const strom = lage.stroeme.find(x => x.strom === 'ich:' + offenFuer()); setDa(!!strom && !strom.unvollstaendig) }), [])
  return da
}

/** Liegt Empfindliches auch auf diesem Gerät (Schalter im Konto)? null, solange es nicht gelesen ist. */
export function useEmpfindlichHier() {
  const lesen = (lage) => (lage ? lage.stroeme.some(x => x.strom === 'empfindlich:' + offenFuer()) : null), [da, setDa] = useState(() => lesen(gelesen(LAGE)?.[0]))
  useEffect(() => abonnieren(LAGE, ([lage]) => setDa(lesen(lage))), [])
  return da
}

/**
 * Für Seiten, die mehr zeigen als Tabellen (was offen oder abgelehnt ist): ruft laden bei jeder Änderung auf dem Gerät, auch aus einem anderen Fenster, und
 * beim Zurückkommen: Ein Fenster mit einer älteren Fassung der App meldet nichts.
 */
export function useAenderung(laden) {
  useEffect(() => { const orte = [[ereignisse, 'geaendert'], [ereignisse, 'anderswo'], [globalThis, 'focus']]; for (const [o, n] of orte) o.addEventListener(n, laden); return () => { for (const [o, n] of orte) o.removeEventListener(n, laden) } }, [])
}

/** Eigene Haushalte, wie der letzte Abgleich sie nannte, auch ohne Netz: [{id, name, ruht, rolle, vorgabe, mitglieder: [{id, name, rolle, darf_ich_eintragen}]}]; null, solange das Gerät sie nicht kennt. */
export function useHaushalte() {
  const [h, setH] = useState(() => gelesen(LAGE)?.[0]?.haushalte ?? null)
  useEffect(() => abonnieren(LAGE, ([lage]) => setH(lage.haushalte ?? null)), [])
  return h
}

/**
 * Zeilen einer Tabelle nach id, ohne gelöschte, aktualisiert bei jeder Änderung: {zeilen, stand, nicht_frei}. frage: {person, von, bis, alle}; ohne
 * person die eigenen (bei einer Haushaltstabelle die aller eigenen Haushalte). Zeilen ohne Tag gehören zu jedem Zeitraum.
 * stand: da | laedt | nur_mit_netz | fehler, der schlechteste der Teile: „Nicht geladen“ sieht nie aus wie „leer“. nicht_frei: Bereiche, die eine
 * andere Person nicht freigegeben hat. Eine Seite nennt den Zeitraum, den ihre Rechnung braucht, nicht nur den sichtbaren.
 */
export function useZeilen(tabelle, frage = {}) {
  const schluessel = JSON.stringify([tabelle, frage.person, frage.von, frage.bis, frage.alle])
  const [z, setZ] = useState(() => ({ schluessel, w: zusammen(frageLesen(tabelle, frage)) }))
  useEffect(() => beobachten(tabelle, frage, (w) => setZ({ schluessel, w })), [schluessel])
  const { zeilen, stand, nicht_frei } = z.schluessel === schluessel ? z.w : zusammen(frageLesen(tabelle, frage))
  return { zeilen, stand, nicht_frei }
}
