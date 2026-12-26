// Konto: Anmeldung, was besonders Privates auf dieses Gerät darf, wer an die Daten kommt, angemeldete Geräte und was am Konto zuletzt geschah. Die
// Pflichtseiten nach der ersten Anmeldung nutzen dieselben Schritte. Ohne Netz gehen nur der Haken und das eigene Abmelden.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, ApiFehler } from './api.js'
import { t } from './sprache.js'
import { fach } from './fach.js'
import { Feld, Hinweis, Meldung } from './teile.jsx'
import { Abschnitt, Blatt, Buehne, Posten, Schritt, Seite, Zeilenwahl, fest, melden, useAbgleich, useEinmal, useGeladen, useVomServer } from './seite.jsx'
import { Haupt, Neben, NurMitNetz, Spalten, Still, Titel, Wissen, adminSatz, fehlerMelden, fokusDanach } from './bausteine.jsx'
import { KontoFaktor } from './zweiterfaktor.jsx'
import { abgleichen } from './abgleich.js'
import { angekommen, ausschaltKnopf, ausschaltVorhaben } from './ausschalten.js'
import { empfindlichAusschalten, empfindlichEinschalten, empfindlichLage, merkmal } from './geraet.js'
import { verbindung } from './speicher.js'
import { useAenderung, useEmpfindlichHier } from './tabellen.js'
import { ablehnungsgrund, eintragZeile } from './eintrag.js'
import { anzahl, neulich, umText } from './worte.js'

/** Eigenes Passwort. alt: das eben eingegebene Einmalpasswort (nur im Speicher), dann fragt die Pflichtseite nicht noch einmal danach. */
export function Passwort({ ich, fertig, pflicht, alt: vorher = '', zu, abmelden }) {
  const [alt, setAlt] = useState(vorher)
  // Lehnt der Server das eingegebene ab, muss es doch auf die Seite; bei einem Fehler am neuen bleiben die Felder, wo sie sind
  const [mitAlt, setMitAlt] = useState(!vorher)
  const [neu, setNeu] = useState('')
  const [wdh, setWdh] = useState('')
  const [fehler, setFehler] = useState(null)
  const [laeuft, setLaeuft] = useState(false)
  async function senden(ev) {
    ev.preventDefault()
    if (laeuft) return
    setFehler(null)
    if (neu !== wdh) return setFehler(new ApiFehler(400, { meldung: t('passwort.ungleich') }))
    setLaeuft(true)
    try {
      await api('/ich/passwort', { methode: 'POST', daten: { alt, neu } })
      if (!pflicht) melden(t('passwort.gespeichert'))
      fertig()
    } catch (e) { setFehler(e); if (e.schluessel === 'passwort.alt_falsch') setMitAlt(true) } finally { setLaeuft(false) }
  }
  return <Schritt pflicht={pflicht} titel={t(pflicht ? 'passwort.titel' : 'passwort.aendern')} zu={zu} abmelden={abmelden}
    fuss={<><Meldung fehler={fehler} /><button class="hauptknopf" form="passwort" aria-busy={laeuft || undefined}>{t('passwort.speichern')}</button></>}>
    <form id="passwort" onSubmit={senden} class="gruppe-eng">
      <p class="leise">{t('passwort.hinweis')}</p>
      <input type="text" autocomplete="username" value={ich.name} hidden readOnly />
      {mitAlt && <Feld label={t('passwort.alt')} type="password" value={alt} onInput={e => setAlt(e.currentTarget.value)} autocomplete="current-password" required />}
      <Feld label={t('passwort.neu')} type="password" value={neu} onInput={e => setNeu(e.currentTarget.value)} autocomplete="new-password" minLength={10} required />
      <Feld label={t('passwort.wiederholen')} type="password" value={wdh} onInput={e => setWdh(e.currentTarget.value)} autocomplete="new-password" required />
    </form>
  </Schritt>
}

/** Kurzer Name eines Geräts aus dem User-Agent (nur zur Anzeige). */
export function geraetName(ua) {
  if (!ua) return t('sitzungen.unbekannt')
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return [browser, system].filter(Boolean).join(' · ') || ua.slice(0, 40)
}
const Laedt = () => <p class="leise" role="status">{t('allgemein.laedt')}</p>

/**
 * Angemeldete Geräte: ansehen und einzeln abmelden, ab zwei anderen auch alle zusammen. Ein abgemeldetes verschwindet gleich; die Liste vom Server kommt nach.
 * allein: Zähler; steigt er, hat der Server gerade alle anderen abgemeldet.
 */
function Sitzungen({ ich, ohneNetz, allein }) {
  const { wert: liste, laden, setzen, fehler: ladefehler } = useVomServer('/ich/sitzungen', { immer: true }), [fehler, setFehler] = useState(null), [welche, setWelche] = useState(null), [tun] = useEinmal(), danach = useRef(null)
  const nurDieses = (l) => l && l.filter(s => s.aktuell)
  useEffect(() => { if (allein) { setzen(nurDieses); laden() } }, [allein])
  useLayoutEffect(() => { if (danach.current !== null) { fokusDanach('[data-sitzungen] .eintraege button', danach.current, '[data-sitzungen] h2'); danach.current = null } }, [liste])
  const beenden = (id, pfad, methode, stelle) => tun(async () => {
    setFehler(null); setWelche(id)
    // 404: Ein anderes Gerät war schneller, die Sitzung ist zu Ende
    try { await api('/ich/sitzungen/' + pfad, { methode }) } catch (e) { if (e.schluessel !== 'sitzung.unbekannt') return setFehler(e) } finally { setWelche(null) }
    danach.current = stelle; setzen(id === 'alle' ? nurDieses : l => l && l.filter(s => s.id !== id)); laden()
  })
  const wie = (s) => (s.art === 'oidc' && ich.anbieter ? t('sitzungen.ueber', { anbieter: ich.anbieter }) : t('sitzungen.art.' + s.art))
  const sortiert = [...(liste || [])].sort((a, b) => Number(b.aktuell) - Number(a.aktuell)), andere = sortiert.filter(s => !s.aktuell)
  return <Abschnitt titel={t('sitzungen.titel')} unter={t('sitzungen.hinweis')} data-sitzungen>
    {ohneNetz ? <NurMitNetz was={t('sitzungen.nur_mit_netz')} /> : <>
      {!liste && !ladefehler && <Laedt />}
      {liste && <ul class="eintraege">{sortiert.map(s => { const name = geraetName(s.geraet); return <li key={s.id}>
        <span>{fest(name)}<small>{fest((s.aktuell ? t('sitzungen.dieses') : t('sitzungen.zuletzt', { zeit: neulich(s.zuletzt_am) })) + ' · ' + wie(s))}</small></span>
        {!s.aktuell && <Neben tun={() => beenden(s.id, s.id, 'DELETE', andere.indexOf(s))} laeuft={welche === s.id} aria-label={t('sitzungen.beenden') + ', ' + name}>{t('sitzungen.beenden')}</Neben>}</li> })}</ul>}
      <Meldung fehler={fehler || ladefehler} />
      {andere.length > 1 && <Neben tun={() => beenden('alle', 'andere-beenden', 'POST', 0)} laeuft={welche === 'alle'}>{t('sitzungen.andere')}</Neben>}</>}
  </Abschnitt>
}

/** So steht im Server, was jemand mit einem Befehl im Container getan hat, statt eines Namens. */
const AM_SERVER = 'Befehl im Container'
const Ereignis = ({ e }) => { const k = 'konto.ereignis.' + e.art, was = t(k); return <li><p class="posten-ruhig">
  <span>{was === k ? t('konto.ereignis.sonst') : was}{e.von && <small>{e.von === AM_SERVER ? t('konto.am_server') : t('konto.von', { name: e.von })}</small>}</span><span class="angabe">{fest(neulich(e.am))}</span></p></li> }
/** Was am Konto geschah, das Neueste zuerst; die älteren stehen in einem Blatt. */
const NEUESTE = 5
function Zuletzt({ ohneNetz }) {
  const { wert, fehler } = useVomServer('/zugriffe', { immer: true }), [offen, setOffen] = useState(false), alle = wert?.ereignisse || []
  return <Abschnitt titel={t('konto.zuletzt')} unter={t('konto.zuletzt_text')} data-zuletzt>
    {ohneNetz ? <NurMitNetz was={t('konto.ansehen')} /> : !wert ? (fehler ? <Meldung fehler={fehler} /> : <Laedt />) : !alle.length ? <p>{t('konto.zuletzt_leer')}</p>
      : <><ul class="posten">{alle.slice(0, NEUESTE).map((e, i) => <Ereignis key={i} e={e} />)}
        {alle.length > NEUESTE && <Posten tun={() => setOffen(true)} titel={t('konto.aeltere')} angabe={alle.length - NEUESTE} data-aeltere />}</ul><Meldung fehler={fehler} /></>}
    {offen && <Blatt titel={t('konto.zuletzt')} zu={() => setOffen(false)}><ul class="posten">{alle.map((e, i) => <Ereignis key={i} e={e} />)}</ul></Blatt>}
  </Abschnitt>
}

/** Namen dessen, was besonders privat ist: empfindliche Bereiche und empfindliche Tabellen, die zu keinem gehören. Leer: Die App hat nichts davon, und keine Seite verweist auf den Haken. */
export function privates() {
  const bereiche = Object.values(fach.bereiche).filter(b => b.empfindlich), darin = new Set(bereiche.flatMap(b => Object.keys(b.tabellen)))
  return [...bereiche.map(b => b.name), ...Object.entries(fach.tabellen).filter(([n, d]) => d.strom === 'empfindlich' && !darin.has(n)).map(([n]) => t('tabelle.' + n))]
}
/** Ein Fehler des Speichers auf dem Gerät hat keinen Satz für die Person. */
const vomGeraet = () => new ApiFehler(400, { meldung: t('allgemein.speichern_fehler') })
/** Der Eintrag selbst liegt schon auf dem Server, offen ist nur, was die Person daran geändert oder gelöscht hat. */
const gab = (x) => (x.version ?? null) !== null
/** Was der Server schon hat, obwohl die Person es verwerfen wollte; mehrere nur als Zahl. */
const dortSatz = (liste) => (liste.length > 1 ? t('ausschalten.schon_dort_n', { n: liste.length }) : t(liste[0].geloescht ? 'ausschalten.schon_geloescht' : 'ausschalten.schon_dort', { was: fest(eintragZeile({ ...liste[0], geloescht: false })) }))
/** Von diesen hat der Server eine Fassung vor der letzten Änderung. Der Name steht für den Eintrag, nicht für seine Werte dort. */
const frueherSatz = (liste) => anzahl('ausschalten.frueher', liste.length, { was: t('tabelle.' + liste[0].tabelle) })
/**
 * Beim Ausschalten liegt noch etwas nur auf diesem Gerät. Was verworfen wird, bleibt bis zum Hauptknopf in der Liste und lässt sich zurückholen; das X
 * lässt alles, wie es ist. Die Liste lebt, auch mit anderen Fenstern: Überträgt der Abgleich inzwischen etwas, verschwindet es. Was mit Gewähltem ist, das schon
 * unterwegs war, sagt das Blatt nur, wenn der Server es bestätigt hat; ohne Antwort steht da, dass es vielleicht schon dort liegt.
 */
function AusschaltenBlatt({ zu }) {
  const { ohneNetz, laeuft: gleichtAb } = useAbgleich(), { wert, laden, fehler: lesefehler } = useGeladen(empfindlichLage), [weg, setWeg] = useState([]), [fehler, setFehler] = useState(null), [tun, laeuft] = useEinmal(), [vorhaben] = useState(ausschaltVorhaben), gesehen = useRef(new Map()), fertig = useRef(false)
  useAenderung(laden); useEffect(() => { laden(); return () => { vorhaben.schliessen().catch(() => {}) } }, [])
  // Nach jedem Abgleich, auch nach einem gescheiterten: Was mit ihm hinausging, ist danach vielleicht beim Server
  useEffect(() => { if (!gleichtAb) laden() }, [gleichtAb])
  const { liste, dort } = wert || { liste: [], dort: [] }, { tut, klemmt } = ausschaltKnopf(liste, weg, ohneNetz)
  for (const x of liste) gesehen.current.set(merkmal(x), x)
  const waehlen = (x) => {
    if (laeuft) return
    const m = merkmal(x), neu = weg.includes(m) ? weg.filter(y => y !== m) : [...weg, m]
    setWeg(neu); setFehler(null); vorhaben.waehlen(liste, neu).then(laden, () => setFehler(vomGeraet()))
  }
  const fehlend = [...gesehen.current].filter(([m]) => !liste.some(y => merkmal(y) === m)).map(([, x]) => x)
  const bestaetigt = laeuft || fertig.current ? [] : fehlend.filter(x => weg.includes(merkmal(x)) && angekommen(x, dort))
  const los = (schliessen) => tun(async () => {
    setFehler(null)
    try {
      const r = await vorhaben.ausschalten(liste, weg)
      if (r.gesendet.length || r.frueher.length) melden([r.gesendet.length > 0 && dortSatz(r.gesendet), r.frueher.length > 0 && frueherSatz(r.frueher)].filter(Boolean).join(' '))
      if (r.aus) { fertig.current = true; return schliessen() }
      if (r.fehler) setFehler(new ApiFehler(r.fehler === 'offline' ? 0 : 500, { meldung: r.fehler })); else if (r.rest || r.ungewiss) setFehler(new ApiFehler(409, { meldung: t(r.rest ? 'ausschalten.nicht_alles' : 'ausschalten.ungewiss') }))
    } catch { setFehler(vomGeraet()) }
    laden()
  })
  // „Auch was hier noch offen war“ nur, wenn der Server alles davon bestätigt hat: Es kann auch in einem anderen Fenster verworfen sein
  const satz = !liste.length ? t(fehlend.length && fehlend.every(x => angekommen(x, dort, true)) ? 'ausschalten.alles_da' : 'ausschalten.nichts_offen') : liste.some(x => x.vielleicht) ? t('ausschalten.vielleicht') : anzahl(liste.some(gab) ? 'ausschalten.aenderung' : 'ausschalten.noch_nicht', liste.length)
  const stand = (x, fort) => [fort ? t(x.geloescht ? 'ausschalten.bleibt_dort' : gab(x) ? 'ausschalten.aenderung_verworfen' : 'ausschalten.wird_verworfen') : x.nr ? ablehnungsgrund(x, []).kurz : umText(x.geaendert_geraet), x.vielleicht && t(x.geloescht ? 'ausschalten.vielleicht_geloescht' : 'ausschalten.vielleicht_dort')].filter(Boolean).join(' · ')
  return <Blatt titel={t('ausschalten.titel')} zu={zu} fuss={(schliessen) => <><Meldung fehler={fehler || (lesefehler && vomGeraet())} />
    {wert && <Haupt data-ausschalten laeuft={laeuft} tun={() => los(schliessen)} fehlt={tut === 'entscheiden' ? t('ausschalten.erst', { was: t('tabelle.' + klemmt.tabelle) }) : tut === 'netz' && t('ausschalten.erst_netz')}
      zeigen={() => document.querySelector('dialog[open] [data-klemmt] a')?.focus()}>{t('ausschalten.' + tut)}</Haupt>}
    <Still tun={schliessen}>{t('ausschalten.lassen')}</Still></>}>
    {!wert ? <Laedt /> : <><p>{t('ausschalten.text') + ' ' + satz}</p>
      {liste.length > 0 && <ul class="eintraege">{liste.map(x => { const m = merkmal(x), fort = weg.includes(m), was = fest(eintragZeile(x)), knopf = t(fort ? 'ausschalten.behalten' : 'nichtuebernommen.verwerfen'); return <li key={m} data-klemmt={klemmt === x || undefined}>
        <span>{was}<small>{fest(stand(x, fort))}</small></span>
        <div class="paar">{!!x.nr && !fort && <a class="nebenknopf" href="#nicht-uebernommen" aria-label={t('konto.ansehen') + ', ' + was}>{t('konto.ansehen')}</a>}
          <Neben tun={() => waehlen(x)} aria-label={knopf + ', ' + was}>{knopf}</Neben></div></li> })}</ul>}
      {bestaetigt.length > 0 && <Hinweis>{dortSatz(bestaetigt)}</Hinweis>}</>}
  </Blatt>
}
/** „Rückgängig“ am Haken von einer anderen Seite aus, und es liegt noch etwas nur hier: Das Konto öffnet sich mit dem Blatt dazu, solange dasselbe Konto offen ist. */
let gleichFragen = null
/** Der Haken „Auch ohne Netz auf diesem Gerät“. Er gilt sofort; liegt beim Ausschalten noch etwas nur hier, fragt das Blatt. */
function BesondersPrivat({ namen }) {
  const hier = useEmpfindlichHier(), [blatt, setBlatt] = useState(() => { const v = gleichFragen; gleichFragen = null; return v === verbindung() }), [fehler, setFehler] = useState(null), [tun, laeuft] = useEinmal(), da = useRef(true), titel = t('konto.privat')
  useEffect(() => { da.current = true; return () => { da.current = false } }, [])
  // Auch in einem anderen Fenster ausgeschaltet: Dann ist hier nichts mehr zu fragen
  useEffect(() => { if (hier === false) setBlatt(false) }, [hier])
  const setzen = (an) => tun(async () => {
    setFehler(null)
    try {
      if (!an) { if (await empfindlichAusschalten()) { if (da.current) setBlatt(true); else { gleichFragen = verbindung(); location.hash = 'konto' } } return }
      await empfindlichEinschalten(); abgleichen(); melden(t('konto.privat_kommt'), () => setzen(false))
    } catch { if (da.current) setFehler(vomGeraet()); else fehlerMelden(vomGeraet()) }
  })
  return <Abschnitt titel={titel} unter={namen.join(', ')} data-privat>
    {hier === null ? <Laedt /> : <Zeilenwahl art="checkbox" name="ohne-netz" legende={titel} setzen={(_, an) => setzen(an)} werte={[{ wert: 'an', name: t('konto.ohne_netz'), zusatz: t('konto.ohne_haken'), an: hier, daten: { 'aria-busy': laeuft || undefined } }]} />}
    <Meldung fehler={fehler} />
    <p>{t('konto.mit_haken')}</p><p>{t('fach.auch_ohne_haken')}</p>
    {blatt && <AusschaltenBlatt zu={() => setBlatt(false)} />}
  </Abschnitt>
}

export function Konto({ ich, neuLaden }) {
  const [blatt, setBlatt] = useState(null), { ohneNetz } = useAbgleich(), namen = privates()
  // Ein neues Passwort oder ein neuer zweiter Faktor meldet alle anderen Geräte ab
  const [allein, setAllein] = useState(0), andereWeg = () => setAllein(n => n + 1)
  return <Seite titel={t('nav.konto')} zurueck="mehr">
    <Buehne><p class="frage">{t('konto.angemeldet')}</p><Titel>{ich.anzeigename}</Titel><p class="leise buehne-fuss">{fest(ich.name + ' · ' + t('konto.rolle.' + ich.rolle))}</p></Buehne>
    <Spalten links={<>
      <Abschnitt titel={t('konto.anmeldung')}>{ich.lokal ? <KontoFaktor ich={ich} neuLaden={neuLaden} andereWeg={andereWeg}><Posten titel={t('passwort.aendern')} tun={() => setBlatt('passwort')} /></KontoFaktor>
        : <p>{t('konto.anmeldung_dienst', { anbieter: ich.anbieter || t('konto.anmeldedienst') })}</p>}</Abschnitt>
      {namen.length > 0 && <BesondersPrivat namen={namen} />}
      <Wissen titel={t('konto.wer')} zeilen={[[t('konto.wer_admins'), adminSatz(ich, t('konto.zuletzt'))], [t('konto.wer_server'), t('wissen.betreiber')]]} /></>}
      rechts={<><Sitzungen ich={ich} ohneNetz={ohneNetz} allein={allein} /><Zuletzt ohneNetz={ohneNetz} />
        <ul class="posten"><Posten titel={t('nav.abmelden')} symbol={null} tun={ich.abmelden} data-abmelden /></ul></>} />
    {blatt === 'passwort' && <Passwort ich={ich} zu={() => setBlatt(null)} fertig={() => { setBlatt(null); andereWeg(); neuLaden() }} />}
  </Seite>
}
