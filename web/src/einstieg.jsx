// Der erste Start (#start/1 bis #start/3): je Bildschirm eine Frage, der Standort rückt mit jeder Antwort auf dem Weg weiter. Alles gilt sofort, außer dem
// Code geht alles ohne Netz. „Einrichtung überspringen“ und jede Antwort auf der letzten Seite beenden ihn für alle Geräte.
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from '../../kern/web/sprache.js'
import { Abschnitt, Buehne, Seite, Zeilenwahl, useAbgleich, useBreit, useEinmal } from '../../kern/web/seite.jsx'
import { Geteilt, Haupt, Still, Titel, Wissen, zurFrage } from '../../kern/web/bausteine.jsx'
import { fuehren, useBereiche } from '../../kern/web/bereiche.js'
import { BEREICHE, SPAETER } from '../../gemeinsam/bereiche.js'
import { useAngaben, useProfil, Wofuer } from './angaben.jsx'
import { startFertig } from './profil.js'
import { schrittAus } from './tag.js'
import { Heute } from './heute.jsx'

/** Drei Wegpunkte; der eigene Standort steht auf dem der Seite, die Wegstrecke davor ist gegangen. */
const WEG = [.2, .5, .8], halte = (nr) => WEG.flatMap((bei, i) => (i + 1 === nr ? [] : [{ bei, war: i + 1 < nr }]))
const gehen = (wohin) => { location.hash = wohin }

/**
 * Haften die Knöpfe unten? Nur, solange sie höchstens ein Drittel der Seite verdecken: In niedrigen Fenstern und mit großer Schrift bliebe zwischen ihnen und
 * der Kopfzeile kaum eine Zeile, dann stehen sie am Ende.
 */
function useHaftet(knoepfe) {
  const [haftet, setHaftet] = useState(true)
  useLayoutEffect(() => {
    const e = knoepfe.current, s = e.closest('.seite'), messen = () => setHaftet(e.offsetHeight <= s.clientHeight / 3), w = new ResizeObserver(messen)
    messen(); w.observe(e); w.observe(s)
    return () => w.disconnect()
  }, [])
  return haftet
}
/** beenden.tun(wohin): setzt start_fertig und geht weiter. Scheitert das Schreiben, bleibt die Seite stehen, und der Streifen unter den Knöpfen sagt es (start.jsx, SpeicherFehler). */
function Rahmen({ nr, vorab, frage, knopf, beenden, blatt, children }) {
  const breit = useBreit(), unten = useRef(null), haftet = useHaftet(unten)
  return <Seite titel={t('app.titel')} fenster={frage} zurueck={nr > 1 ? 'start/' + (nr - 1) : undefined} leiste={false} rechts={t('einstieg.schritt', { nr })}>
    <Buehne landschaft={{ h: 224, k: .6, anteil: WEG[nr - 1], halte: halte(nr) }} klasse="buehne-einstieg"><p class="frage">{vorab}</p><Titel>{frage}</Titel></Buehne>
    <div class="weiteres">{children}</div>
    <div class={'daumen daumen-frei' + (haftet || breit ? '' : ' daumen-formular')} ref={unten}>{knopf}<Still tun={() => beenden.tun('start')} data-ueberspringen>{t('einstieg.ueberspringen')}</Still></div>
    {blatt}
  </Seite>
}

/** Nur Bereiche, die sich schon einschalten lassen. Gibt es besonders private, stehen sie für sich, mit dem Satz, wo ihre Daten liegen. */
function Festhalten({ ich, beenden }) {
  const { stand, an } = useBereiche(), [offen, setOffen] = useState({}), nr = useRef(0), frage = t('einstieg.festhalten')
  const setzen = async (id, ja) => { const n = ++nr.current; setOffen(o => ({ ...o, [id]: ja })); await fuehren(id, ja).catch(() => {}); if (n === nr.current) setOffen({}) }
  const wahl = (legende, ids) => (stand === 'da' ? <Zeilenwahl art="checkbox" name="bereich" legende={legende} setzen={setzen} werte={ids.map(id => ({ wert: id, name: BEREICHE[id].name, zusatz: t('bereich.' + id), an: offen[id] ?? an(id) }))} />
    : <p class="leise" role="status">{t('allgemein.laedt')}</p>)
  const ids = Object.keys(BEREICHE), privat = ids.filter(id => BEREICHE[id].empfindlich), uebrige = ids.filter(id => !privat.includes(id))
  const wissen = <Wissen titel={t('einstieg.wissen')} zeilen={[[t('einstieg.wer'), t('einstieg.wer_text') + ' ' + t('wissen.betreiber')], ...(SPAETER.length ? [[t('einstieg.dazu'), t('einstieg.dazu_text')]] : []), [t('einstieg.aendern'), t('einstieg.aendern_text')]]} />
  return <Rahmen nr={1} vorab={t('einstieg.willkommen', { name: ich.anzeigename })} frage={frage} beenden={beenden} knopf={<Haupt tun={() => gehen('start/2')}>{t('einstieg.weiter')}</Haupt>}>
    {privat.length ? <div class="spalten"><div><Abschnitt titel={t('einstieg.essen_koerper')}>{wahl(t('einstieg.essen_koerper'), uebrige)}</Abschnitt></div>
      <div><Abschnitt titel={t('einstieg.privat')} unter={t('wissen.privat')}>{wahl(t('einstieg.privat'), privat)}</Abschnitt>{wissen}</div></div>
      : <>{wahl(frage, uebrige)}{wissen}</>}
  </Rahmen>
}
function MitAngaben({ ich, beenden }) {
  const { zeilen, blatt } = useAngaben(ich)
  return <Rahmen nr={2} vorab={t('einstieg.angaben')} frage={t('angaben.frage')} beenden={beenden} knopf={<Haupt tun={() => gehen('start/3')}>{t('einstieg.weiter')}</Haupt>} blatt={blatt}>{zeilen}<Wofuer /></Rahmen>
}
/** Der Code hat seine eigene Seite, dort steht auch, was bei einem falschen passiert. */
function Zusammen({ beenden }) {
  const [antwort, setAntwort] = useState(null), frage = t('einstieg.zusammen'), code = antwort === 'code'
  return <Rahmen nr={3} vorab={t('einstieg.schluss')} frage={frage} beenden={beenden} knopf={<Haupt fehlt={!antwort && t('einstieg.erst')} zeigen={() => zurFrage('zusammen')} laeuft={beenden.laeuft} tun={() => beenden.tun(code ? 'haushalt/beitreten' : 'start')}>{t(code ? 'einstieg.zum_code' : 'allgemein.fertig')}</Haupt>}>
    <Abschnitt id="zusammen"><Zeilenwahl name="zusammen" legende={frage} setzen={setAntwort} werte={['code', 'spaeter', 'allein'].map(w => ({ wert: w, name: t('einstieg.' + w), zusatz: t(`einstieg.${w}_zusatz`), an: w === antwort }))} /></Abschnitt>
    <Geteilt />
  </Rahmen>
}
const SCHRITTE = [Festhalten, MitAngaben, Zusammen]

/**
 * Die Startseite: der erste Start, solange ihn niemand beendet hat, sonst „Heute“. Er erscheint erst, wenn das Profil da ist und dieses Öffnen den Stand
 * des Servers kennt (oder ihn nicht bekommt): Sonst blitzte er auf einem Gerät auf, das vom Ende auf einem anderen noch nichts weiß.
 */
export function Start({ ich, teile: [teil] }) {
  const { stand, profil } = useProfil(ich), a = useAbgleich(), [tun, laeuft] = useEinmal(), geht = useRef(false)
  const offen = !!profil && (!profil.daten.anzeige?.start_fertig || geht.current), nr = schrittAus(teil), Schritt = SCHRITTE[nr - 1]
  if (stand !== 'da' || (offen && a.zuletzt === null && !a.fehler && !a.ohneNetz)) return <Seite titel={t('nav.start')}><p class="laden" role="status">{t('allgemein.laedt')}</p></Seite>
  if (!offen) return <Heute ich={ich} teil={teil} />
  // Führt der Weg von hier auf eine andere Seite, bleibt diese bis dahin stehen: Sonst blitzte „Heute“ dazwischen auf
  const beenden = (wohin) => tun(async () => { geht.current = wohin !== 'start'; try { await startFertig(ich.id) } catch { geht.current = false; return } gehen(wohin) })
  return <Schritt key={nr} ich={ich} beenden={{ tun: beenden, laeuft }} />
}
