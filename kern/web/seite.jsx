// Rahmen jeder Seite und die wiederkehrenden Bausteine der Oberfläche: Kopfzeile, Bühne, Route, Etappen, Wahl, Posten, Blatt von unten,
// Rückfrage, Streifen über der Fußleiste, Rollstand je Verlaufseintrag. Was die Bühne zeichnet, übergibt das Fach (fach.js, motiv).
import { createContext, render } from 'preact'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from './sprache.js'
import { Symbol } from './teile.jsx'
import { api } from './api.js'
import { verbindung } from './speicher.js'
import { status, zustand } from './abgleich.js'
import { zahlTippen } from './worte.js'
import { fach } from './fach.js'
import { MARKE } from '../../marke.js'

/** Eine Zeichnung des Fachs (fach.js, motiv); fehlt sie, bleibt die Stelle leer. */
function Motiv({ art, ...rest }) { const M = fach.motiv[art]; return M ? <M {...rest} /> : null }

const MONATE = Array.from({ length: 12 }, (_, m) => new Date(2026, m, 1).toLocaleDateString('de-DE', { month: 'long' })).join('|'), TAG_MONAT = new RegExp(`(\\d\\.) (?=(?:${MONATE})(?![a-zäöü]))`, 'g')
/** Zahl und Einheit (Einheiten: fach.js), Tag und Monatsname bleiben beisammen, der Punkt steht am Zeilenende. */
let muster = null, musterFuer = null
export function fest(s) {
  if (musterFuer !== fach.einheiten) { musterFuer = fach.einheiten; muster = fach.einheiten.length ? new RegExp(`(\\d) (?=(${fach.einheiten.map(e => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-zäöü]))`, 'g') : null }
  return (muster ? String(s).replace(muster, '$1\u00a0') : String(s)).replace(TAG_MONAT, '$1\u00a0').replace(/ · /g, '\u00a0· ')
}
/** Klasse eines Titels in der Bühne nach seiner Länge (höchstens drei Zeilen). */
export const ansage = (text) => 'ansage' + (String(text).length > 40 ? ' ansage-sehr-lang' : String(text).length > 21 ? ' ansage-lang' : '')

// ---- Verlauf: Rollstand je Eintrag, damit „Zurück“ wieder an derselben Stelle landet ----
const ROLLEN = MARKE.kurz + '.rollen'
let rollen = {}, eintrag = null, warten = 0
try { rollen = JSON.parse(sessionStorage.getItem(ROLLEN)) || {} } catch {}
// Zwei Spalten: am Rechner und am großen Handy im Querformat (dieselbe Grenze wie in stil.css)
const BREIT = '(min-width: 900px), (min-width: 800px) and (max-height: 480px)'
function useMedium(frage) {
  const [passt, setPasst] = useState(() => matchMedia(frage).matches)
  useEffect(() => { const m = matchMedia(frage), f = () => setPasst(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [frage])
  return passt
}
/** Zwei Spalten? Wechselt mit dem Fenster. */
export const useBreit = () => useMedium(BREIT)
/** Zwei Spalten und genug Höhe für Zusätzliches in der linken (nicht am quer gehaltenen Handy). */
export const useHoch = () => useMedium('(min-width: 900px) and (min-height: 481px)')
/** Was scrollt: am Handy die Seite, bei zwei Spalten die rechte (das Dokument selbst nie). */
export const rollbereich = () => {
  const s = document.querySelector('main.seite')
  return (matchMedia(BREIT).matches && s?.querySelector(':scope > .weiteres')) || s || document.scrollingElement
}
/** Eine Stelle im Element (y ab seiner Oberkante) zeigen: Es scrollt, was das Element wirklich umschließt (Seite, Spalte am Rechner, Blatt). */
export function hinrollen(el, y, behavior) {
  let s = el.parentElement
  while (s && !(/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight + 1)) s = s.parentElement
  s?.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop + y - 12), behavior })
}
const hashJetzt = () => location.hash.slice(1) || 'start'
let hashVorher = hashJetzt()
/** Einmal beim Start und bei jedem Seitenwechsel: Eintrag im Verlauf kennzeichnen. Ergebnis: true, wenn er neu ist (kein Zurück oder Vor). */
export function verlaufEintrag() {
  const neu = !history.state?.nr
  if (neu) history.replaceState({ ...history.state, nr: Date.now() + '-' + Math.round(performance.now()), von: eintrag === null ? null : hashVorher }, '')
  eintrag = history.state.nr
  hashVorher = hashJetzt()
  return neu
}
/** Rollstand des Eintrags wiederherstellen, sobald die Seite hoch genug ist (Listen kommen erst nach dem Laden); eine Berührung bricht ab. */
export function rollstandHolen() {
  const ziel = rollen[eintrag] || 0, nr = ++warten, bis = performance.now() + 10_000
  if (!ziel) return
  const ab = () => { warten++ }
  for (const e of ['pointerdown', 'wheel', 'keydown']) addEventListener(e, ab, { once: true, passive: true })
  const schritt = () => {
    if (nr !== warten || performance.now() > bis) return
    const r = rollbereich()
    if (r && r.scrollHeight - r.clientHeight >= ziel - 2) { r.scrollTop = ziel; return }
    requestAnimationFrame(schritt)
  }
  schritt()
}
let merken = 0
addEventListener('scroll', (e) => {
  if (e.target !== rollbereich()) return
  const wert = Math.round(e.target.scrollTop), nr = eintrag
  rollen[nr] = wert
  clearTimeout(merken)
  merken = setTimeout(() => { try { sessionStorage.setItem(ROLLEN, JSON.stringify(Object.fromEntries(Object.entries(rollen).slice(-40)))) } catch {} }, 300)
}, { capture: true, passive: true })
/** Der Pfeil im Kopf führt zur übergeordneten Seite; kam man von dort, geht er im Verlauf zurück (gleiche Stelle, kein neuer Eintrag). */
export function zurueckGehen(ev, ziel) {
  if (history.state?.von !== ziel) return
  ev.preventDefault(); history.back()
}

// ---- Kopfzeile und Seite ----
/** Stand des Abgleichs (abgleich.js, zustand), dazu ohneNetz. */
export function useAbgleich() {
  const lesen = () => ({ ...zustand, ohneNetz: navigator.onLine === false || zustand.fehler === 'offline' })
  const [z, setZ] = useState(lesen)
  useEffect(() => {
    const f = () => setZ(alt => { const neu = lesen(); return Object.keys(neu).every(k => neu[k] === alt[k]) ? alt : neu })
    status.addEventListener('status', f); addEventListener('online', f); addEventListener('offline', f)
    f() // was zwischen dem Zeichnen und hier gemeldet wurde
    return () => { status.removeEventListener('status', f); removeEventListener('online', f); removeEventListener('offline', f) }
  }, [])
  return z
}
/**
 * Etwas, das eine Seite nachlädt: {wert, zeit, fehler, laden(), setzen(fn)}; zeit: wann der Wert kam. Es gilt nur die jüngste Anfrage: Eine langsame von vorher brächte sonst zurück, was
 * inzwischen erledigt ist. Scheitert das Laden, bleibt der bisherige Wert stehen, ohne einen ist er null („nicht geladen“ ist nie „leer“). laden() ergibt, was es brachte, sonst null.
 */
export function useGeladen(holen, anfang = null) {
  const [x, setX] = useState(() => ({ wert: anfang?.wert ?? null, zeit: anfang?.zeit ?? null, fehler: null })), nr = useRef(0)
  const laden = async () => { const n = ++nr.current, neu = await holen().then(wert => ({ wert, zeit: Date.now(), fehler: null }), fehler => ({ fehler })); if (n === nr.current) setX(alt => ({ ...alt, ...neu })); return neu.wert ?? null }
  return { ...x, laden, setzen: (fn) => { nr.current++; setX(alt => ({ ...alt, wert: fn(alt.wert) })) } }
}
/** Letzte Antworten je Adresse, nur im Arbeitsspeicher und nur für das Konto, dessen Daten offen sind (speicher.js, verbindung). */
const gemerkt = new Map(), gemerktFuer = (pfad) => { const m = gemerkt.get(pfad); return m?.v === verbindung() ? m : null }
/**
 * Dasselbe vom Server. Was noch fehlt, holt die Seite von selbst, sobald das Netz zurück oder ein Abgleich geglückt ist; immer: auch, was schon da ist.
 * merken: Die nächste Seite, die dasselbe braucht, beginnt mit der letzten Antwort; ohne Netz steht da, was zuletzt galt.
 */
export function useVomServer(pfad, { immer = false, merken = false } = {}) {
  const x = useGeladen(() => api(pfad), merken ? gemerktFuer(pfad) : null), { zuletzt, ohneNetz } = useAbgleich()
  useEffect(() => { if (merken && x.wert !== null) gemerkt.set(pfad, { v: verbindung(), wert: x.wert, zeit: x.zeit }) }, [x.wert, x.zeit])
  useEffect(() => { if (immer || x.wert === null) x.laden() }, [zuletzt, ohneNetz])
  return x
}
/** Stand des Abgleichs im Kopf: nur, wenn etwas zu wissen ist (ohne Netz, gestört); Einzelheiten stehen unter „Mehr“. */
const standWort = (z) => (z.ohneNetz ? t('abgleich.ohne_netz') : z.fehler ? t('abgleich.fehler') : '')
/** tun: was ein Tipp auf das Zeichen auf dieser Seite öffnet; sonst führt er zu „Mehr“, und ohne Fußleiste (Anmeldung, Pflichtseiten) zu nichts. */
function Stand({ tun, leiste }) {
  const z = useAbgleich(), text = standWort(z)
  if (!text || (z.laeuft && !z.ohneNetz)) return null
  const e = { class: 'stand tippfeld', 'aria-label': text + (z.offen ? ', ' + t('abgleich.offen', { n: z.offen }) : ''), title: text }, bild = <Symbol name={z.ohneNetz ? 'netz' : 'achtung'} />
  return tun ? <button type="button" onClick={tun} {...e}>{bild}</button> : leiste ? <a href="#mehr" {...e}>{bild}</a> : <span role="img" {...e}>{bild}</span>
}
/** Dasselbe für Vorlesehilfen. Der Rahmen steht immer da: Sie melden nur, was in einen vorhandenen Bereich kommt. Ein neuer Versuch meldet nichts, erst sein Ergebnis. */
const StandMeldung = () => <span class="nur-vorleser" role="status">{standWort(useAbgleich())}</span>
/** Farbe der Statusleiste des Handys wie die Kopfzeile. */
export function leistenfarbe(name = '--held1') {
  const farbe = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (farbe) document.querySelector('meta[name=theme-color]')?.setAttribute('content', farbe)
}

/**
 * Eine neue Seite ist da: Die Überschrift nimmt den Fokus, Vorlesehilfen sagen sie an, und die Tastatur beginnt darunter. Ein Feld mit autoFocus geht
 * vor, und die Seite rollt dorthin: In niedrigen Fenstern und mit großer Schrift läge es sonst unter dem Rand oder hinter dem Hauptknopf.
 */
export function seiteMelden() {
  const s = document.querySelector('main.seite'), feld = s?.querySelector('[autofocus]'), titel = s?.querySelector('h1')
  if (feld) return feld.focus()
  if (titel) { titel.tabIndex = -1; titel.focus({ preventScroll: true }) }
}
/** Die erste Seite nach dem Öffnen der App meldet sich nicht selbst: Sie liest die Vorlesehilfe ohnehin von oben vor. */
let schonEine = false

/** Farbwelt der Seite (data-bereich, Namen aus dem Stil der App): die App gibt sie zur Adresse vor, eine Seite darf abweichen. */
export const Bereich = createContext('heute')
/**
 * Eine Seite: Kopfzeile und darunter der Bereich, der scrollt. titel: Name der Seite (Kopf und Fenster); zurueck: Hash der übergeordneten
 * Seite (dann steht der Pfeil statt des Zeichens der App); kopf: eigener Inhalt links; rechts: Angabe rechts; leiste: Fußleiste zeigen;
 * stand: was das Zeichen des Abgleichs öffnet, statt zu „Mehr“ zu führen.
 */
export function Seite({ titel, bereich, zurueck, kopf, rechts, leiste = true, stand, klasse, fenster, children }) {
  const vorgabe = useContext(Bereich), inhalt = useRef(null)
  const farbwelt = bereich || vorgabe
  useLayoutEffect(() => { document.documentElement.dataset.bereich = farbwelt; leistenfarbe() }, [farbwelt])
  useLayoutEffect(() => {
    document.title = (fenster || titel) + ' · ' + t('app.titel')
    const d = document.documentElement.dataset
    if (leiste) delete d.leiste; else d.leiste = 'aus'
  }, [titel, fenster, leiste])
  // Auch ohne neue Adresse: von der Anmeldung über die Pflichtseiten bis zur Startseite und zurück. „Lädt …“ hat keine Überschrift und zählt nicht.
  useLayoutEffect(() => { if (!inhalt.current.querySelector('h1')) return; if (schonEine) seiteMelden(); schonEine = true }, [])
  return <>
    <header class="kopfzeile">
      {kopf || (zurueck === undefined ? <><Motiv art="Zeichen" /><span>{titel}</span></>
        : <><a class="tippfeld" href={'#' + zurueck} aria-label={t('allgemein.zurueck')} onClick={e => zurueckGehen(e, zurueck)}><Symbol name="zurueck" /></a><span>{titel}</span></>)}
      <span class="kopf-rechts"><Stand tun={stand} leiste={leiste} />{typeof rechts === 'string' ? <span class="leise">{rechts}</span> : rechts}</span><StandMeldung />
    </header>
    <main class={'seite' + (klasse ? ' ' + klasse : '')} id="inhalt" ref={inhalt}>{children}</main>
  </>
}

/**
 * Die farbige Fläche der Seite: eine Frage oder eine Antwort. landschaft: Maße des großen Bilds (Startseite und Anmeldung), sonst der Rand zur Seite
 * und am Rechner das Panorama des Bereichs; weg: Stand auf dem Weg darin.
 */
export function Buehne({ landschaft, weg, klasse, children, ...rest }) {
  const bereich = useContext(Bereich), breit = useBreit()
  return <section class={'buehne' + (landschaft ? ' buehne-landschaft' : '') + (klasse ? ' ' + klasse : '')} {...rest}>
    {landschaft && <Motiv art="Landschaft" {...landschaft} />}{children}{!landschaft && <>{breit && !klasse?.includes('buehne-uhr') && <Motiv art="Panorama" bereich={bereich} weg={weg} />}<Motiv art="Rand" /></>}</section>
}

// ---- Zeichen und Reihenfolgen ----
/** Fortschritt einer Folge als Punkte auf der gestrichelten Linie; jetzt = 1 … n, fertig: Liste erledigter Nummern (sonst alle davor). */
export function Etappen({ n, jetzt, fertig, name = (i) => t('etappen.nr', { nr: i }) }) {
  if (n < 2) return null
  const ist = (i) => (fertig ? fertig.includes(i) : i < jetzt)
  return <ol class="etappen" aria-label={t('etappen.titel')}>{Array.from({ length: n }, (_, k) => k + 1).map(i => <li key={i} class={ist(i) && i !== jetzt ? 'fertig' : undefined} aria-current={i === jetzt ? 'step' : undefined}>
    <span class="nur-vorleser">{name(i)}{ist(i) ? ', ' + t('etappen.erledigt') : ''}</span>{ist(i) && i !== jetzt && <Symbol name="haken" />}</li>)}</ol>
}
/** Ein Halt der Route: marke (Zahl oder Symbol) oder punkt; stand 'fertig' oder 'jetzt'. */
export function Halt({ marke, punkt, stand, klein, zeile, titel, ebene: Ebene = 'h2', children, ...rest }) {
  return <li class={'halt' + (klein ? ' halt-klein' : '')} {...rest}>
    <span class={'halt-marke' + (punkt ? ' halt-punkt' : '') + (stand ? ' halt-' + stand : '')}>{stand === 'fertig' && !marke ? <Symbol name="haken" /> : marke}</span>
    <div class={zeile ? 'halt-zeile' : undefined}>{titel && <Ebene>{titel}</Ebene>}{children}</div></li>
}

// ---- Wahl ----
/** Eine von wenigen Möglichkeiten: 'umschalter' (zwei bis vier Wörter) oder 'schnellwahl' (gleich breite Felder). werte [[wert, Inhalt]]. */
export function Wahl({ name, legende, werte, wert, setzen, klasse = 'umschalter', gesperrt }) {
  return <fieldset class={klasse} disabled={gesperrt}><legend class="nur-vorleser">{legende}</legend>
    {werte.map(([w, inhalt]) => <label key={w}><input type="radio" name={name} value={w} checked={w === wert} onChange={() => setzen(w)} onClick={() => { if (w === wert) setzen(w) }} /><span>{inhalt}</span></label>)}</fieldset>
}
/** Mehrere Zeilen zum Ankreuzen: werte [{wert, name, zusatz, an}]; art 'radio' oder 'checkbox'. setzen(wert, an). */
export function Zeilenwahl({ art = 'radio', name, legende, werte, setzen }) {
  return <fieldset class="zeilenwahl"><legend class="nur-vorleser">{legende}</legend>
    {werte.map(w => <label key={w.wert}><input type={art} name={name} value={w.wert} checked={w.an} onChange={e => setzen(w.wert, e.currentTarget.checked)} {...(w.daten || {})} />
      <span>{w.name}{w.zusatz && <small>{w.zusatz}</small>}</span><i class={'zw-marke' + (art === 'checkbox' ? ' zw-checkbox' : '')}><Symbol name="haken" /></i></label>)}</fieldset>
}

/** Eine Zeile, die weiterführt (href) oder etwas öffnet (tun); innerhalb von <ul class="posten">. symbol null: ohne Zeichen am Ende. */
export function Posten({ href, tun, titel, zusatz, angabe, symbol = 'weiter', vorn, klasse, children, ...rest }) {
  const innen = <>{vorn}{zusatz || children ? <span>{titel}{zusatz && <small>{zusatz}</small>}{children}</span> : titel}
    {angabe !== undefined && angabe !== null && <span class="angabe">{angabe}</span>}{symbol && <Symbol name={symbol} klasse="symbol-weiter" />}</>
  return <li>{href ? <a href={href} class={klasse} {...rest}>{innen}</a> : <button type="button" class={klasse} onClick={tun} {...rest}>{innen}</button>}</li>
}
/** Abschnitt mit Überschrift, darunter eine Zeile Erklärung. */
export function Abschnitt({ titel, unter, klasse, children, ...rest }) {
  return <section class={'gruppe-eng' + (klasse ? ' ' + klasse : '')} {...rest}>{unter ? <div><h2 class="kapitel">{titel}</h2><p class="leise klein">{unter}</p></div> : titel && <h2 class="kapitel">{titel}</h2>}{children}</section>
}

/** Text einer Zahleneingabe („12,5“) als Zahl; leer oder unlesbar: null. */
export const zahlAus = (text) => { const s = String(text ?? '').trim().replace(',', '.'); return s === '' || !Number.isFinite(Number(s)) ? null : Number(s) }
const rund = (x) => Math.round(x * 100) / 100
/** Nächster Wert auf dem Raster der Schrittweite (12 kg mit Schritt 2,5 → 12,5 → 15). */
const naechster = (n, s, plus) => rund(plus ? Math.floor(n / s + 1e-6) * s + s : Math.ceil(n / s - 1e-6) * s - s)
/**
 * Ein großer Wert zum Tippen, darunter − und +. wert ist der Text im Feld; schritt: Weite oder (Zahl) → Weite. start: Wert des ersten
 * Tipps auf ein leeres Feld (Vorgabe: ein Schritt).
 */
export function Stellwert({ name, label, einheit, wert, setzen, schritt = 1, min = 0, max = 9999, dezimal = false, start, fertig, platzhalter = '0' }) {
  const text = String(wert ?? '')
  const tipp = (plus) => {
    const n = zahlAus(text), s = typeof schritt === 'function' ? schritt(n ?? 0, plus) : schritt
    setzen(String(n === null ? Math.min(max, Math.max(min, start ?? s)) : Math.min(max, Math.max(min, naechster(n, s, plus)))).replace('.', ','))
  }
  return <div class="stellwert"><label><input name={name} inputMode={dezimal ? 'decimal' : 'numeric'} enterKeyHint="done" autoComplete="off" value={text} size={Math.max(1, (text || platzhalter).length)} placeholder={platzhalter} aria-label={label}
    onFocus={e => e.currentTarget.select()} onInput={e => { const f = e.currentTarget, neu = zahlTippen(f.value, dezimal).slice(0, 6); if (f.value !== neu) f.value = neu; setzen(neu) }}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); fertig?.() } }} /><span>{einheit}</span></label>
    <div class="steller"><button type="button" aria-label={t('stellwert.weniger', { was: label })} onClick={() => tipp(false)}><Symbol name="minus" /></button>
      <button type="button" aria-label={t('stellwert.mehr', { was: label })} onClick={() => tipp(true)}><Symbol name="plus" /></button></div></div>
}

// ---- Blatt von unten und Rückfrage ----
let blattNr = 0
/** Bereich mit eigenem Rollstand (Blatt, breite Tabelle): Kann darin nichts den Fokus nehmen, nimmt er ihn selbst, sonst käme die Tastatur nicht an den Rest. */
export function Rollend({ klasse, children }) {
  const r = useRef(null)
  useLayoutEffect(() => {
    const e = r.current, pruefen = () => {
      const zuGross = e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1
      if (zuGross && !e.querySelector('a[href], button, input, select, textarea, summary')) e.tabIndex = 0; else e.removeAttribute('tabindex')
    }
    const w = new ResizeObserver(pruefen)
    w.observe(e); if (e.firstElementChild) w.observe(e.firstElementChild)
    return () => w.disconnect()
  }, [])
  return <div class={klasse} ref={r}>{children}</div>
}
/** Felder, deren Text erst ein Knopf sichert (data-selbst: Das Feld übernimmt ihn selbst, wie jede Eingabe aus teile.jsx). */
const UNGESICHERT = ':is(input, textarea):not([data-selbst], [type=checkbox], [type=radio], [type=search])'
/**
 * Ein Blatt, eine Aufgabe. zu() wird gerufen, wenn es geschlossen ist; Inhalt und Fuß dürfen Funktionen sein: (schliessen) => …
 * Ein Tipp daneben schließt es, solange kein getippter Text verloren ginge. bleibt: Nur der Knopf im Fuß schließt es (was nur einmal zu sehen ist).
 */
export function Blatt({ titel, zu, children, fuss, klasse, bleibt = false }) {
  const d = useRef(null), weg = useRef(false), daneben = useRef(false), getippt = useRef(false)
  const [id] = useState(() => 'blatt-' + ++blattNr)
  useLayoutEffect(() => {
    const x = d.current
    weg.current = false
    if (!x.open) x.showModal()
    return () => { weg.current = true; if (x.open) x.close() }
  }, [])
  const schliessen = () => d.current?.close()
  // Zurück im Verlauf: Das Blatt gehört zur Seite, die gerade geht.
  useEffect(() => { addEventListener('hashchange', schliessen); return () => removeEventListener('hashchange', schliessen) }, [])
  const teil = (x) => (typeof x === 'function' ? x(schliessen) : x)
  const tippen = (e) => { if (e.target.matches(UNGESICHERT)) getippt.current = true }
  // Ein Tipp daneben ist es nur, wenn auch das Drücken dort war: Wer Text im Feld markiert und außerhalb loslässt, löst denselben Klick aus.
  const druecken = (e) => { daneben.current = e.target === e.currentTarget }
  const klicken = (e) => { if (e.target === e.currentTarget && daneben.current && !getippt.current && !bleibt) schliessen() }
  return <dialog ref={d} class={'blatt' + (klasse ? ' ' + klasse : '')} aria-labelledby={id} closedby={bleibt ? 'none' : undefined} onClose={() => { if (!weg.current) zu?.() }} onCancel={e => { if (bleibt) e.preventDefault() }}
    onInput={tippen} onPointerDown={druecken} onClick={klicken}>
    <div class="blatt-kopf"><h2 id={id} tabIndex={-1} autofocus>{titel}</h2>{!bleibt && <button type="button" class="tippfeld" aria-label={t('allgemein.schliessen')} onClick={schliessen}><Symbol name="zu" /></button>}</div>
    <Rollend klasse="blatt-inhalt">{teil(children)}</Rollend>
    {fuss && <div class="blatt-fuss">{teil(fuss)}</div>}
  </dialog>
}
/** Eine Aufgabe als Pflichtseite (Bühne, Inhalt, Hauptknopf) oder als Blatt über der Seite. */
export function Schritt({ pflicht, titel, fuss, zu, abmelden, bleibt, children }) {
  if (!pflicht) return <Blatt titel={titel} zu={zu} fuss={fuss} bleibt={bleibt}>{children}</Blatt>
  return <Seite titel={t('app.titel')} fenster={titel} leiste={false}>
    <Buehne><h1 class={ansage(titel)}>{titel}</h1></Buehne>
    <div class="weiteres">{children}</div>
    <div class="daumen daumen-frei daumen-formular">{fuss}{abmelden && <button type="button" class="stillknopf" onClick={abmelden}>{t('nav.abmelden')}</button>}</div>
  </Seite>
}

/**
 * Rückfrage in Worten statt „OK/Abbrechen“ des Browsers. Ergebnis: true, bei weitere [{wert, text}] der Wert, sonst false.
 * gefahr: der Knopf löscht etwas.
 */
export function fragen({ titel, text, ja, nein = t('allgemein.abbrechen'), gefahr = false, weitere = [] }) {
  return new Promise(fertig => {
    const el = document.body.appendChild(document.createElement('div'))
    let wert = false
    const ende = () => { render(null, el); el.remove(); fertig(wert) }
    render(<Blatt titel={titel} zu={ende} klasse="blatt-frage" fuss={(schliessen) => <>
      {weitere.map(w => <button key={w.wert} type="button" class="nebenknopf" onClick={() => { wert = w.wert; schliessen() }}>{w.text}</button>)}
      <button type="button" class="nebenknopf" data-nein onClick={schliessen}>{nein}</button>
      <button type="button" class={gefahr ? 'nebenknopf gefahr' : 'hauptknopf'} data-ja onClick={() => { wert = true; schliessen() }}>{ja}</button></>}>
      {text && <p>{text}</p>}</Blatt>, el)
  })
}

// ---- Streifen über der Fußleiste ----
const streifen = new EventTarget()
/** Kurze Meldung für acht Sekunden, mit „Rückgängig“, wenn zurueck angegeben ist. */
export function melden(text, zurueck = null, knopf = t('allgemein.rueckgaengig')) { streifen.dispatchEvent(new CustomEvent('neu', { detail: { text, zurueck, knopf } })) }
export function Streifen() {
  const [m, setM] = useState(null)
  useEffect(() => {
    let uhr
    const f = (e) => { setM(e.detail); clearTimeout(uhr); uhr = setTimeout(() => setM(null), 8000) }
    streifen.addEventListener('neu', f)
    return () => { clearTimeout(uhr); streifen.removeEventListener('neu', f) }
  }, [])
  // Der Rahmen steht immer da: Vorlesehilfen melden nur, was in einen vorhandenen Bereich kommt.
  return <div role="status">{m && <div class="streifen"><span>{m.text}</span>{m.zurueck && <button type="button" class="textknopf" onClick={async () => { setM(null); await m.zurueck() }}>{m.knopf}</button>}</div>}</div>
}

/** Einmal je Tipp: Solange eine Aktion läuft, tut ein zweiter Tipp nichts. Ergebnis [tun(fn), laeuft]. */
export function useEinmal() {
  const an = useRef(false)
  const [laeuft, setLaeuft] = useState(false)
  const tun = async (fn) => {
    if (an.current) return
    an.current = true; setLaeuft(true)
    try { return await fn() } finally { an.current = false; setLaeuft(false) }
  }
  return [tun, laeuft]
}
