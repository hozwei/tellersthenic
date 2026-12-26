// Hülle der App: Konto, Anmelden, Kontowechsel, Wege. Das Fach ruft starten(angaben) auf (fach.js) und liefert seine Seiten. Ohne Netz startet
// die App mit dem zuletzt bekannten Konto und den Daten auf dem Gerät. Jede Seite zeichnet ihren Rahmen selbst (seite.jsx, Seite).
import { render } from 'preact'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, ApiFehler, sitzung } from './api.js'
import { t } from './sprache.js'
import { Feld, Hinweis, Meldung, Symbol } from './teile.jsx'
import { Bereich, Buehne, Seite, Streifen, ansage, fragen, leistenfarbe, melden, rollbereich, rollstandHolen, seiteMelden, useAbgleich, useEinmal, useVomServer, verlaufEintrag } from './seite.jsx'
import { fassungSuchen, fassungVeraltet, neueFassung, useVeraltet } from './fassung.js'
import { Verbindungen } from './verbindungen.jsx'
import { Lizenzen } from './lizenzen.jsx'
import { fach, fachSetzen } from './fach.js'
import { MARKE } from '../../marke.js'
import { Konto, Passwort } from './konto.jsx'
import { Haushalt } from './haushalt.jsx'
import { Freigaben } from './freigaben.jsx'
import { NichtUebernommen } from './nichtuebernommen.jsx'
import { Benutzer, Sicherungen } from './verwaltung.jsx'
import { CodeEingabe, Einrichten } from './zweiterfaktor.jsx'
import { entfernen, ereignisse, lageLesen, nurOffeneBehalten, oeffnen, schliessen, unuebertragen } from './speicher.js'
import { bereitmachen, istSchalter, schalterVergessen } from './geraet.js'
import { abgleichen, anhalten, starten as abgleichStarten, status, zustand } from './abgleich.js'
import { useBestand } from './tabellen.js'
import { anzahl } from './worte.js'
import { doppeltippAbfangen } from './doppeltipp.js'
import { rueckkehrHolen, rueckkehrLesen } from './rueckkehr.js'
import { meldungenErneuern, meldungenVergessen } from './push.js'
import { FARBEN, farbenAnwenden } from './farben.js'

const VOR = MARKE.kurz + '.', ICH = VOR + 'ich'
const ichMerken = (ich) => { try { if (ich) localStorage.setItem(ICH, JSON.stringify(ich)); else localStorage.removeItem(ICH) } catch {} }
const ichGemerkt = () => { try { return JSON.parse(localStorage.getItem(ICH)) } catch { return null } }
// Abmelden ohne Netz oder bei einem Fehler des Servers: die Sitzung auf dem Server gilt noch. Vorgemerkt und vor jedem
// weiteren Schritt nachgeholt, damit am geteilten Handy niemand mit dem alten Konto weiterarbeitet.
const ABMELDEN = VOR + 'abmelden'
const abmeldenVorgemerkt = () => { try { return localStorage.getItem(ABMELDEN) === '1' } catch { return false } }
/** Sitzung auf dem Server beenden (alle Abmeldewege). Erledigt nur mit einer Antwort 2xx (/abmeldung ist öffentlich und
 * antwortet nie mit 401); sonst bleibt es vorgemerkt. Ergebnis: true, wenn abgemeldet. */
async function serverAbmelden() {
  // Zuerst vormerken: Wird die App geschlossen, solange der Server nicht antwortet, holt der nächste Start die Abmeldung nach.
  try { localStorage.setItem(ABMELDEN, '1') } catch {}
  try {
    await api('/abmeldung', { methode: 'POST', frist: 8000, trotzWechsel: true })
    try { localStorage.removeItem(ABMELDEN) } catch {}
    return true
  } catch { return false }
}
/** Alles, was die App im Browser gemerkt hat (Konto, Entwürfe, Rollstände), außer einer vorgemerkten Abmeldung, der Wahl von Hell oder Dunkel
 * und dem Schalter „Auch ohne Netz auf diesem Gerät“ (er gehört zu einem Konto; nur ausdrückliches Abmelden löscht ihn). */
function gemerktesLoeschen() {
  for (const s of [() => localStorage, () => sessionStorage]) try { for (const k of Object.keys(s())) if (k.startsWith(VOR) && k !== ABMELDEN && k !== RAEUMEN && k !== FARBEN && !istSchalter(k)) s().removeItem(k) } catch {}
}
/** Konten, deren Daten von diesem Gerät noch zu löschen sind. */
const RAEUMEN = VOR + 'raeumen'
const raeumenVorgemerkt = () => { try { return JSON.parse(localStorage.getItem(RAEUMEN)) || [] } catch { return [] } }
const raeumenMerken = (liste) => { try { if (liste.length) localStorage.setItem(RAEUMEN, JSON.stringify([...new Set(liste)])); else localStorage.removeItem(RAEUMEN) } catch {} }
/** Vorgemerktes löschen, außer dem Konto, das jetzt gilt. Unterwegs kann das neue Konto schon aufgegangen sein (zwei Fenster prüfen zugleich): Seine Datenbank bleibt offen. */
async function raeumen() {
  for (const id of raeumenVorgemerkt()) {
    if (id !== ichGemerkt()?.id) try {
      if (await oeffnen(id)) { if (await nurOffeneBehalten()) await entfernen(id) } else continue
    } catch { continue } finally { schliessen(id) }
    raeumenMerken(raeumenVorgemerkt().filter(x => x !== id))
  }
}
/** Sitzung des gemerkten Kontos beendet (abgelaufen, abgemeldet, deaktiviert) oder ein anderes Konto angemeldet: seine Daten auf dem Gerät
 * löschen, außer noch nicht übertragenen Änderungen (Korb, abgelehnte Zeilen; sie gehen nach der nächsten Anmeldung hinaus). ASVS 14.3.1. */
async function vorigesLoeschen() {
  const alt = ichGemerkt()
  // Vormerken, bevor das Konto vergessen ist: Bricht die App hier ab oder ist die Datenbank gerade nicht zu öffnen, holt der nächste Start es nach
  if (alt?.id) raeumenMerken([...raeumenVorgemerkt(), alt.id])
  gemerktesLoeschen()
  await raeumen()
}
/** Immer nur eine zur Zeit: Käme die Antwort einer zweiten erst nach der neuen Anmeldung, löschte sie deren Cookie. */
let nachholend = null
const abmeldungNachholen = async () => !abmeldenVorgemerkt() || (nachholend ??= serverAbmelden().finally(() => { nachholend = null }))
/** So oft versucht es die Anmeldeseite, wenn das Netz da ist, der Server aber nicht antwortet. */
const NACHHOLEN = 30_000

/** abgelaufen: Die Person war angemeldet und hat sich hier nicht selbst abgemeldet. */
function Anmelden({ angemeldet, abgelaufen }) {
  const [name, setName] = useState('')
  const [passwort, setPasswort] = useState('')
  const [fehler, setFehler] = useState(null)
  const [laeuft, setLaeuft] = useState(false)
  const { wert: optionen } = useVomServer('/anmeldung/optionen')
  const [zweiter, setZweiter] = useState(false)
  // Steht noch eine Abmeldung aus, wird sie nachgeholt, sobald es geht, auch wenn niemand etwas tut: So sagt es die Seite. Nur im sichtbaren Fenster, damit
  // sich mehrere nicht in die Quere kommen
  const [, neuZeichnen] = useState(0)
  useEffect(() => {
    const f = () => { if (abmeldenVorgemerkt() && document.visibilityState === 'visible') abmeldungNachholen().then(() => neuZeichnen(n => n + 1)) }, uhr = setInterval(f, NACHHOLEN)
    addEventListener('online', f); document.addEventListener('visibilitychange', f)
    return () => { clearInterval(uhr); removeEventListener('online', f); document.removeEventListener('visibilitychange', f) }
  }, [])
  const grund = /^oidc\.[a-z_]+$/.exec(new URLSearchParams(location.search).get('fehler') || '')?.[0]
  async function senden(ev) {
    ev.preventDefault()
    if (laeuft) return
    setFehler(null); setLaeuft(true)
    try {
      if (!(await abmeldungNachholen())) throw new ApiFehler(0, { meldung: null })
      const r = await api('/anmeldung', { methode: 'POST', daten: { name, passwort } })
      if (r.zweiter_faktor) { setPasswort(''); setZweiter(true) } else await angemeldet(r, passwort)
    } catch (e) { setFehler(e) } finally { setLaeuft(false) }
  }
  // Eine vorgemerkte Abmeldung vor dem Anmeldedienst nachholen: nach der Rückkehr träfe sie sonst die neue Sitzung.
  async function oidc(ev) {
    if (!abmeldenVorgemerkt()) return
    ev.preventDefault(); setFehler(null)
    const ziel = ev.currentTarget.href
    if (await abmeldungNachholen()) location.href = ziel
    else setFehler(new ApiFehler(0, { meldung: null }))
  }
  if (zweiter) return <CodeEingabe angemeldet={angemeldet} zurueck={(e) => { setZweiter(false); setFehler(e) }} />
  return <Seite titel={t('app.titel')} fenster={t('anmelden.titel')} leiste={false}>
    <Buehne landschaft={{ h: 224, k: .6 }} klasse="buehne-einstieg"><h1 class="ansage">{t('anmelden.frage')}</h1></Buehne>
    <form id="anmelden" onSubmit={senden} class="weiteres anmelden">
      <Feld label={t('anmelden.name')} value={name} onInput={e => setName(e.currentTarget.value)} autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck={false} required />
      <Feld label={t('anmelden.passwort')} type="password" value={passwort} onInput={e => setPasswort(e.currentTarget.value)} autocomplete="current-password" required />
    </form>
    <div class="daumen daumen-frei daumen-formular">
      {grund && !fehler && <Hinweis art="fehler">{t('anmelden.' + grund)}</Hinweis>}
      {abgelaufen && !grund && !fehler && <Hinweis role="alert" data-abgelaufen>{t('anmelden.abgelaufen')}</Hinweis>}
      {abmeldenVorgemerkt() && !fehler && <Hinweis>{t('abgleich.abmeldung_offen')}</Hinweis>}
      <Meldung fehler={fehler} />
      <button class="hauptknopf" form="anmelden" aria-busy={laeuft || undefined}>{t('anmelden.los')}</button>
      {optionen?.oidc && <a class="stillknopf" href="/api/v1/oidc/start" onClick={oidc}>{t('anmelden.oidc', { name: optionen.oidc.name })}</a>}
    </div>
  </Seite>
}

/** Schreiben auf dem Gerät gescheitert (Speicher voll oder nicht verfügbar): sichtbar machen, bis gesehen. */
function SpeicherFehler() {
  const [fehler, setFehler] = useState(null)
  useEffect(() => {
    const f = (e) => setFehler(e.detail || true)
    ereignisse.addEventListener('fehler', f)
    return () => ereignisse.removeEventListener('fehler', f)
  }, [])
  if (!fehler) return null
  return <div class="streifen" role="alert"><span class="gefahr">{t('allgemein.speichern_fehler')}</span><button type="button" class="textknopf" onClick={() => setFehler(null)}>{t('abgleich.gesehen')}</button></div>
}

/** „Neue Fassung ist da“: neu geladen wird erst auf Wunsch, damit nichts Getipptes verschwindet. */
function FassungStreifen() {
  if (!useVeraltet()) return null
  return <div class="streifen" role="status"><span>{t('fassung.neu')}</span><button type="button" class="textknopf" data-fassung onClick={() => location.reload()}>{t('fassung.laden')}</button></div>
}

const Laedt = ({ titel, children }) => <Seite titel={titel}><p class="laden" role="status">{t('allgemein.laedt')}{children}</p></Seite>
/**
 * Eine Seite, sobald die eigenen Daten auf dem Gerät sind. Auf einem neuen Gerät (neu) stünde sonst bis zum ersten Abgleich überall, es gebe nichts. Klappt
 * er nicht, stehen statt „Lädt …“ ohne Ende ein Satz und „Nochmal“ da, bis die Daten kommen. ohneDaten: Diese Seite braucht keine (fach.js, wege).
 */
function MitDaten({ ich, neu, titel, ohneDaten, children }) {
  const da = useBestand(!neu), a = useAbgleich(), [tun, laeuft] = useEinmal(), bereich = useContext(Bereich), satz = t('allgemein.ohne_daten')
  const frisch = da && a.zuletzt !== null
  useEffect(() => { if (frisch) fach.sobaldDa(ich).catch(() => {}) }, [frisch, ich.id])
  if (da || ohneDaten) return children
  if (!a.fehler && !a.ohneNetz) return <Laedt titel={titel}><small>{t('allgemein.erstmals')}</small></Laedt>
  return <Seite titel={titel}>
    <Buehne landschaft={bereich === 'heute' ? { h: 200 } : undefined} klasse={bereich === 'heute' ? 'buehne-einstieg' : undefined}><h1 class={ansage(satz)}>{satz}</h1></Buehne>
    <div class="weiteres"><p>{t('allgemein.ohne_daten_text')}</p></div>
    <div class="daumen"><button type="button" class="hauptknopf" data-nochmal aria-busy={laeuft || a.laeuft || undefined} onClick={() => tun(abgleichen)}>{t('allgemein.nochmal')}</button></div>
  </Seite>
}

const Fussleiste = ({ aktiv }) => <nav class="fussleiste" aria-label={t('nav.haupt')}>
  {fach.leiste.map(([k, name]) => <a key={k} href={'#' + k} aria-current={k === aktiv ? 'page' : undefined}><Symbol name={k} />{t(name)}</a>)}</nav>

/** Seiten des Kerns: Name der Adresse → Inhalt; teile: was in der Adresse dahinter steht. Verwaltung nur für Admins; der Server prüft es ohnehin. */
const KERNSEITEN = {
  konto: (ich, neuLaden) => <Konto ich={ich} neuLaden={neuLaden} />,
  lizenzen: () => (fach.lizenzen ? <Lizenzen /> : null),
  haushalt: (ich, neuLaden, teile) => <Haushalt key={teile.join('/')} ich={ich} teile={teile} />,
  freigaben: (ich, neuLaden, teile) => <Freigaben key={teile.join('/')} ich={ich} teile={teile} />,
  'nicht-uebernommen': (ich) => <NichtUebernommen ich={ich} />
}
const VERWALTUNG = { benutzer: (ich) => <Benutzer ich={ich} />, verbindungen: () => <Verbindungen />, sicherungen: () => <Sicherungen /> }
/** Diese Seiten zeigen eigene Daten: Auf einem neuen Gerät warten sie auf den ersten Abgleich. */
const MIT_DATEN = ['haushalt', 'freigaben', 'nicht-uebernommen']
/** Seite zur Adresse: {name, bereich, leiste, inhalt, ohneDaten}. Unbekanntes und Verwaltung ohne Rechte führt zur Startseite des Fachs. */
function seiteZu(hash, ich, neuLaden) {
  const teile = hash.split('/'), [name, ...rest] = teile
  const eigene = fach.wege(teile, ich)
  if (eigene) return eigene
  const seite = Object.hasOwn(KERNSEITEN, name) ? KERNSEITEN[name] : ich.rolle === 'admin' && Object.hasOwn(VERWALTUNG, name) ? VERWALTUNG[name] : null
  const inhalt = seite?.(ich, neuLaden, rest)
  return inhalt ? { name, bereich: 'profil', leiste: 'mehr', inhalt, ohneDaten: !MIT_DATEN.includes(name) } : fach.startseite(ich, teile)
}

function App() {
  const [ich, setIch] = useState(undefined)
  const [bereit, setBereit] = useState(false), [neu, setNeu] = useState(false)
  const [speicherFehlt, setSpeicherFehlt] = useState(false)
  // Wie die Sitzung endete: „selbst“ oder „abgelaufen“. Selbst geht vor: Beim Abmelden kann noch eine Anfrage unterwegs sein, die dann 401 bekommt.
  const [ende, setEnde] = useState(null)
  const [hash, setHash] = useState(location.hash.slice(1) || 'start')
  // Passwort der Anmeldung nur im Speicher, bis die erste Pflichtänderung es braucht (nie abgelegt)
  const eben = useRef('')
  /** Wie oft sich in diesem Fenster jemand angemeldet hat. */
  const anmeldungen = useRef(0)
  // Neue Stunde oder neuer Kalendertag (App blieb offen): neu zeichnen; alles für „heute“ und die Tageszeit rechnet beim Zeichnen mit der aktuellen Zeit.
  const stunde = () => { const d = new Date(); return d.toDateString() + ' ' + d.getHours() }, [, setStunde] = useState(stunde)
  useEffect(() => {
    const f = () => setStunde(stunde())
    const id = setInterval(f, 30_000)
    document.addEventListener('visibilitychange', f)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', f) }
  }, [])
  // Offene Änderungen als Angabe am Dokument (für Prüfungen und Vorleseprogramme ohne Wirkung)
  useEffect(() => {
    const f = () => { document.documentElement.dataset.offen = zustand.offen; document.documentElement.dataset.abgleich = zustand.laeuft ? 'laeuft' : zustand.fehler ? 'fehler' : 'aktuell' }
    f(); status.addEventListener('status', f)
    return () => status.removeEventListener('status', f)
  }, [])
  const prueft = useRef(false)
  const abgemeldet = () => { anhalten(); schliessen(); setBereit(false); setIch(null) }
  /** Das Konto, das der Server nennt (GET /ich oder die Anmeldung selbst), gilt ab jetzt. */
  const uebernehmen = async (i) => {
    // Eine Antwort ohne Konto (abgeschnitten, fremde Seite) sagt nichts über die Sitzung: wie fehlendes Netz behandeln
    if (!i?.id) throw new ApiFehler(0, { meldung: null })
    if (ichGemerkt()?.id !== i.id) await vorigesLoeschen()
    raeumenMerken(raeumenVorgemerkt().filter(id => id !== i.id))
    ichMerken(i)
    // Hier war niemand mehr angemeldet: Wie die vorige Sitzung endete, sagt über die neue nichts, auch wenn sie in einem anderen Fenster begann
    // Anderes Konto (z. B. in einem anderen Tab angemeldet): Daten des vorigen nicht weiter nutzen
    setIch(alt => { if (!alt) setEnde(null); if (alt && alt.id !== i.id) { gemerktesLoeschen(); ichMerken(i); anhalten(); schliessen(); setBereit(false) } return i })
  }
  /** Konto prüfen. frisch: erst nach der Antwort des Servers weiter, nicht schon mit dem gemerkten Konto. */
  const laden = async ({ frisch = false } = {}) => {
    if (!(await abmeldungNachholen())) return abgemeldet()
    // Gleich mit dem zuletzt bekannten Konto beginnen, wie ohne Netz (vorlaeufig); die Antwort des Servers gilt, sobald sie da ist
    // (anderes Konto, Sitzung beendet, Rolle).
    const bekannt = ichGemerkt(), von = Date.now()
    if (!frisch && bekannt && !bekannt.passwort_aendern && !bekannt.totp_einrichten) setIch(alt => (alt === undefined ? { ...bekannt, vorlaeufig: true } : alt))
    return api('/ich', { frist: 8000, trotzWechsel: true }).then(uebernehmen).catch(async e => {
      // Ohne Netz (oder zu langsam) mit dem zuletzt bekannten Konto weiter, die Daten liegen auf dem Gerät; abgelehnt (401) heißt abmelden.
      // Nur 401 sagt etwas über die Sitzung: Fehler und Sperrseiten von Server, Proxy oder WAF (5xx, 403, 404, 429) gelten wie fehlendes Netz.
      // Steht die Seite schon länger (hängendes Netz), schiebt sie kein Hinweis mehr nach unten; den Stand zeigt die Kopfzeile.
      if (e.status !== 401 && ichGemerkt()) return setIch(alt => ({ ...ichGemerkt(), offline: true, spaet: !!alt?.vorlaeufig && Date.now() - von > 1000 }))
      if (e.status === 401) { if (ich || ichGemerkt()) setEnde(x => x ?? 'abgelaufen'); await vorigesLoeschen() }
      abgemeldet()
    })
  }
  useEffect(() => { raeumen().then(() => laden()); const f = () => { wechsel.current = { neu: verlaufEintrag(), rollen: !history.state?.ohneScroll }; setHash(location.hash.slice(1) || 'start') }; addEventListener('hashchange', f); f(); return () => removeEventListener('hashchange', f) }, []) // Hash nach dem Start abgleichen: ein Wechsel während des Ladens geht sonst verloren
  // Nach dem Wechsel: neue Seite beginnt oben und meldet ihre Überschrift, Zurück und Vor landen wieder an derselben Stelle
  const wechsel = useRef({ neu: true, rollen: true })
  const erste = useRef(true)
  useLayoutEffect(() => {
    if (!wechsel.current.neu) rollstandHolen()
    else if (wechsel.current.rollen) rollbereich()?.scrollTo(0, 0)
    leistenfarbe()
    if (erste.current) { erste.current = false; return }
    if (wechsel.current.rollen) seiteMelden()
  }, [hash])
  // Gleich beim Zeichnen, nicht erst danach (useEffect): Nennt der Server sofort ein anderes Konto, ginge sonst die eben gelöschte Datenbank des
  // gemerkten noch einmal auf, und die Seiten läsen aus ihr.
  useLayoutEffect(() => {
    if (!ich || ich.passwort_aendern || ich.totp_einrichten) return
    let aktiv = true
    setSpeicherFehlt(false)
    oeffnen(ich.id).then(async offen => {
      if (!aktiv || !offen) return
      await bereitmachen()
      const unvollstaendig = !!(await lageLesen()).stroeme.find(x => x.strom === 'ich:' + ich.id)?.unvollstaendig
      if (!aktiv) return
      setNeu(unvollstaendig); setBereit(true)
      abgleichStarten()
      meldungenErneuern(ich.id)
      // Daten auf dem Gerät vor dem Aufräumen des Browsers schützen (offene Änderungen ohne Netz)
      navigator.storage?.persisted?.().then(ja => ja || navigator.storage.persist()).catch(() => {})
    }).catch(() => { if (aktiv) { setSpeicherFehlt(true); setBereit(true) } })
    return () => { aktiv = false }
  }, [ich?.id, ich?.passwort_aendern, ich?.totp_einrichten])
  useEffect(() => {
    const wieder = () => laden().catch(() => {})
    // Sitzung beendet: gleich prüfen, egal welche Anfrage es zuerst merkt; mehrere zugleich ergeben eine Prüfung
    const weg = () => { if (ich && !prueft.current) { prueft.current = true; wieder().finally(() => { prueft.current = false }) } }
    sitzung.addEventListener('weg', weg)
    // Nach einem Start bei gestörtem Server (5xx) meldet der Browser kein „online“: Der erste geglückte Abgleich zeigt, dass er wieder da ist.
    const f = () => { if (zustand.abgemeldet) weg(); else if (ich?.offline && zustand.zuletzt && !zustand.laeuft && !zustand.fehler) wieder() }
    status.addEventListener('status', f)
    // Kommt das Netz zurück, das Konto neu prüfen (Rolle, Sitzung).
    const online = () => { if (ich?.offline) wieder() }
    addEventListener('online', online)
    // In einem anderen Tab abgemeldet oder ein anderes Konto angemeldet: hier ebenso
    // (storage-Ereignis; nach dem Einfrieren im Hintergrund oder aus dem Verlauf zusätzlich beim Sichtbarwerden).
    const tab = (e) => { if (ich !== undefined && (e.type !== 'storage' || e.key === ICH) && ichGemerkt()?.id !== ich?.id) laden() }
    addEventListener('storage', tab); addEventListener('pageshow', tab); document.addEventListener('visibilitychange', tab)
    // Ein anderes Fenster hat die Daten dieses Kontos gelöscht (dort abgemeldet): Konto neu prüfen, sonst ginge hier nichts mehr zu sichern.
    const zu = () => { anhalten(); setBereit(false); setIch(undefined); laden({ frisch: true }) }
    ereignisse.addEventListener('geschlossen', zu)
    return () => { sitzung.removeEventListener('weg', weg); status.removeEventListener('status', f); removeEventListener('online', online); removeEventListener('storage', tab); removeEventListener('pageshow', tab); document.removeEventListener('visibilitychange', tab); ereignisse.removeEventListener('geschlossen', zu) }
  }, [ich])
  // Der Anmeldedienst hat abgelehnt, und die Stelle, an die er zurückführen sollte, gilt nicht mehr: Der Grund steht trotzdem da
  useEffect(() => { const r = ich && bereit && rueckkehrHolen(ich.id, null); if (r) melden(t('anmelden.' + r.grund)) }, [ich?.id, bereit])
  const abmelden = async () => {
    // Auf den Pflichtseiten ist die Datenbank noch nicht geöffnet; ohne sie fehlte die Rückfrage zu offenen Änderungen.
    // Lässt sich das nicht feststellen, gilt es als offen.
    const offen = await oeffnen(ich.id).then(unuebertragen).catch(() => null)
    if (offen !== 0 && !(await fragen({ titel: t('abgleich.abmelden_titel'), text: offen === null ? t('abgleich.abmelden_unklar') : anzahl('abgleich.abmelden_frage', offen), ja: t('nav.abmelden'), gefahr: true }))) return
    setEnde('selbst')
    const vorher = anmeldungen.current
    await serverAbmelden()
    // Dauerte die Antwort, stand die Anmeldeseite schon da (ein Abgleich bekam 401), und jemand hat sich neu angemeldet: Was jetzt folgt, träfe das neue Konto
    if (anmeldungen.current !== vorher) return
    anhalten()
    // Bis der Server geantwortet hat, kann noch eine Eingabe dazugekommen sein, hier oder in einem anderen Fenster: Von ihr weiß die Person nichts
    const jetzt = await oeffnen(ich.id).then(unuebertragen).catch(() => null)
    if (jetzt > (offen ?? 0) && !(await fragen({ titel: t('abgleich.abmelden_titel'), text: anzahl('abgleich.abmelden_frage', jetzt), ja: t('nav.abmelden'), gefahr: true }))) {
      await vorigesLoeschen() // wie bei einer abgelaufenen Sitzung: Der Korb bleibt und geht nach der nächsten Anmeldung hinaus
      setBereit(false); setIch(null)
      return
    }
    await entfernen(ich.id)
    schalterVergessen(ich.id)
    await meldungenVergessen(ich.id)
    gemerktesLoeschen()
    setBereit(false)
    setIch(null)
  }
  if (ich === undefined) return <p class="laden" role="status">{t('allgemein.laedt')}</p>
  if (!ich) return <Bereich.Provider value="heute"><Anmelden abgelaufen={ende === 'abgelaufen'} angemeldet={(konto, passwort) => { anmeldungen.current++; eben.current = passwort || ''; history.replaceState(null, '', '/'); setHash('start'); return uebernehmen(konto) }} /></Bereich.Provider>
  if (ich.passwort_aendern || ich.totp_einrichten) return <Bereich.Provider value="profil">
    {ich.passwort_aendern ? <Passwort ich={ich} alt={eben.current} fertig={() => { eben.current = ''; laden() }} pflicht abmelden={abmelden} /> : <Einrichten ich={ich} pflicht fertig={laden} abmelden={abmelden} />}<div class="streifen-stapel"><Streifen /></div></Bereich.Provider>
  const { name, bereich, leiste, inhalt, ohneDaten = false } = seiteZu(hash, { ...ich, abmelden }, laden)
  return <Bereich.Provider value={bereich}>
    {!bereit ? <Laedt titel={t('nav.' + leiste)} />
      : speicherFehlt ? <Seite titel={t('nav.' + leiste)}><div class="weiteres"><Hinweis art="fehler">{t('allgemein.speicher_fehlt')}</Hinweis></div></Seite>
        : <MitDaten ich={ich} neu={neu} titel={t('nav.' + leiste)} ohneDaten={ohneDaten}>{inhalt}</MitDaten>}
    <div class="streifen-stapel"><Streifen /><SpeicherFehler />
      {bereit && !speicherFehlt && fach.Streifen.map((S, i) => <S key={i} name={name} />)}
      {bereit && !speicherFehlt && <FassungStreifen />}</div>
    <Fussleiste aktiv={leiste} />
  </Bereich.Provider>
}

/** Startet die App mit den Angaben des Fachs (fach.js). Einmal, vom Einstieg der App. */
export function starten(angaben) {
  fachSetzen(angaben)
  // Womit zuletzt bedient wurde: nach einem Tipp zeigt der Fokus keinen Ring um Knöpfe (stil.css, data-zeiger), mit der Tastatur schon
  addEventListener('pointerdown', () => { document.documentElement.dataset.zeiger = '' }, true)
  addEventListener('keydown', () => { delete document.documentElement.dataset.zeiger }, true)
  doppeltippAbfangen()
  // Safari zeigt den gedrückten Zustand (:active) nur auf Seiten, die auf Berührungen hören
  addEventListener('touchstart', () => {}, { passive: true })

  if ('serviceWorker' in navigator) {
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
    // Der Start zeigt die abgelegte Fassung (sw.js). Liegt gleich danach eine neue auf dem Gerät und hat noch niemand etwas angetippt,
    // lädt die Seite einmal neu; sonst bietet sie es an, und der nächste Start zeigt sie ohnehin.
    const start = !!navigator.serviceWorker.controller
    let bedient = false
    for (const n of ['pointerdown', 'keydown']) addEventListener(n, () => { bedient = true }, { capture: true, once: true })
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fassungSuchen() })
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (!start || !(await neueFassung())) return
      if (!bedient && performance.now() < 20000) location.reload()
      else fassungVeraltet()
    })
  }

  rueckkehrLesen(ichGemerkt()?.id)
  farbenAnwenden()
  addEventListener('storage', e => { if (e.key === FARBEN || e.key === null) { farbenAnwenden(); leistenfarbe() } })
  render(<App />, document.getElementById('app'))
}
