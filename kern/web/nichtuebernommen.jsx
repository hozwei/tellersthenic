// „Nicht übernommen“: was der Server abgelehnt hat, mit Inhalt, Grund und dem, was gerade geht. Es liegt nur auf diesem Gerät, und ohne eine Entscheidung
// der Person geht nichts davon verloren. Alles hier geht auch ohne Netz: Was noch einmal hinaus soll, liegt danach im Ausgangskorb.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from './sprache.js'
import { ApiFehler } from './api.js'
import { Meldung } from './teile.jsx'
import { Abschnitt, Blatt, Buehne, Posten, Seite, Zeilenwahl, fest, melden, useAbgleich, useEinmal, useGeladen } from './seite.jsx'
import { Haupt, Neben, Spalten, Titel, Wissen, fokusDanach, namen } from './bausteine.jsx'
import { AbgleichBlatt, useAbgleichHinweise } from './blaetter.jsx'
import { abgelehntInHaushalt, abgelehntNochmal, abgelehntVerwerfen, abgelehntZurueck } from './geraet.js'
import { abgelehntes } from './speicher.js'
import { useAenderung, useHaushalte } from './tabellen.js'
import { ablehnungsgrund, eintragTitel, eintragWerte, moeglich } from './eintrag.js'
import { anzahl } from './worte.js'

/** Alles Abgelehnte: {wert, laden, fehler} wie useGeladen. */
function useAbgelehntes() {
  const x = useGeladen(abgelehntes), { zuletzt } = useAbgleich()
  useEffect(() => { x.laden() }, [zuletzt]); useAenderung(x.laden)
  return x
}

/**
 * Ein Eintrag: warum er hier liegt, was darin steht, unten, was gerade geht. Der Hauptknopf rettet ihn. Kein Haushalt ist vorgewählt; gibt es nur einen
 * anderen, nennt ihn der Knopf gleich. Wurde eine Löschung abgelehnt, ist der Eintrag noch da, und Titel, Sätze und Knöpfe handeln vom Löschen.
 * zu(): Das Blatt schließt; ist der Eintrag weg, schließt es die Seite.
 */
function EintragBlatt({ x, ich, haushalte, laden, zurueckgelegt, zu }) {
  const [wohin, setWohin] = useState(null), [waehlen, setWaehlen] = useState(false), [fehler, setFehler] = useState(null), [tun, laeuft] = useEinmal()
  const { art, andere } = moeglich(x, haushalte), was = eintragTitel(x), weg = x.geloescht, titel = t('nichtuebernommen.woanders'), hier = haushalte.find(h => h.id === x.haushalt_id)
  // Geht es am alten Platz nicht mehr, ist die Wahl die Frage des Blatts, sonst öffnet sie der Knopf darüber
  const wahl = andere.length > 1 && (!art || waehlen), ziel = wahl ? andere.find(h => h.id === wohin) : !art && andere[0], erstes = () => document.querySelector('dialog[open] input[name=wohin]')?.focus()
  useLayoutEffect(() => { if (waehlen) erstes() }, [waehlen])
  /** fn ergibt null, wenn es nicht geht. Dann liegt der Eintrag weiter hier, oder ein anderes Fenster war schneller: Die Liste neu gelesen, schließt das Blatt. */
  const los = (fn, text) => tun(async () => {
    setFehler(null)
    try {
      const r = await fn()
      if (r) return text(r)
      await laden(); setFehler(new ApiFehler(409, { meldung: t('nichtuebernommen.erst_danach') }))
    } catch { setFehler(new ApiFehler(400, { meldung: t('allgemein.speichern_fehler') })) }
  })
  const legen = (h) => los(() => abgelehntInHaushalt(x.nr, h.id), () => melden(t('nichtuebernommen.gelegt', { was, haushalt: h.name }))), nochmal = () => los(() => abgelehntNochmal(x.nr), () => melden(t(weg ? 'nichtuebernommen.loeschen_unterwegs' : 'nichtuebernommen.unterwegs', { was })))
  const verwerfen = () => los(() => abgelehntVerwerfen(x.nr), (verworfen) => melden(t(weg ? 'nichtuebernommen.bleibt' : 'nichtuebernommen.verworfen', { was }), () => zurueckgelegt(verworfen)))
  return <Blatt titel={fest(weg ? was + ', ' + t('abgleich.geloescht') : was)} zu={zu} fuss={<><Meldung fehler={fehler} />
    {art && !wahl && andere.length > 0 && <Neben tun={() => (andere.length > 1 ? setWaehlen(true) : legen(andere[0]))} data-woanders>{andere.length > 1 ? titel : t('nichtuebernommen.in_legen', { haushalt: andere[0].name })}</Neben>}
    <Neben tun={verwerfen} data-verwerfen>{t(weg ? 'nichtuebernommen.nicht_loeschen' : 'nichtuebernommen.verwerfen')}</Neben>
    {wahl || ziel ? <Haupt laeuft={laeuft} fehlt={!ziel && t('nichtuebernommen.erst_haushalt')} zeigen={erstes} tun={() => legen(ziel)}>{ziel && t('nichtuebernommen.in_legen', { haushalt: ziel.name })}</Haupt>
      : art && <Haupt laeuft={laeuft} tun={nochmal}>{art === 'nochmal' ? t(weg ? 'nichtuebernommen.nochmal_loeschen' : 'nichtuebernommen.nochmal') : hier ? t('nichtuebernommen.wieder_in', { haushalt: hier.name }) : t('nichtuebernommen.wieder')}</Haupt>}</>}>
    <p>{fest(ablehnungsgrund(x, haushalte).lang + (weg ? ' ' + t('nichtuebernommen.noch_da') : ''))}</p>
    <dl class="kennzeilen">{eintragWerte(x).map(([k, wert]) => <div key={k}><dt>{k}</dt><dd>{fest(wert)}</dd></div>)}</dl>
    {wahl && <Abschnitt titel={titel}><Zeilenwahl name="wohin" legende={titel} setzen={setWohin} werte={andere.map(h => { const mit = h.mitglieder.filter(m => m.id !== ich.id).map(m => m.name); return { wert: h.id, name: h.name, an: h.id === wohin, zusatz: mit.length ? t('nichtuebernommen.mit', { namen: namen(mit) }) : t('nichtuebernommen.allein') } })} /></Abschnitt>}
  </Blatt>
}

const AbgleichAuf = ({ zu }) => <AbgleichBlatt h={useAbgleichHinweise()} zu={zu} />

function Leer() {
  const [abgleich, setAbgleich] = useState(false)
  return <><Spalten links={<Wissen titel={t('nichtuebernommen.wann')} zeilen={['kein_mitglied', 'nicht_erlaubt', 'entfernt'].map(k => [t('nichtuebernommen.wann_' + k), t(k === 'kein_mitglied' ? 'fach.wann_kein_mitglied' : `nichtuebernommen.wann_${k}_text`)])} />}
      rechts={<Abschnitt titel={t('nichtuebernommen.fehlt')}><ul class="posten"><Posten tun={() => setAbgleich(true)} titel={t('abgleich.titel')} zusatz={t('nichtuebernommen.fehlt_text')} data-abgleich-zeile /></ul></Abschnitt>} />
    {abgleich && <AbgleichAuf zu={() => setAbgleich(false)} />}</>
}

export function NichtUebernommen({ ich }) {
  const { wert, laden, fehler } = useAbgelehntes(), haushalte = useHaushalte() ?? [], [offen, setOffen] = useState(null), stelle = useRef(0), wieder = useRef(null)
  const liste = wert && [...wert].sort((a, b) => a.nr - b.nr), x = liste?.find(e => e.nr === offen)
  // Der offene Eintrag ist entschieden, hier oder in einem anderen Fenster: weiter mit dem nächsten. „Rückgängig“ führt zu dem, der wieder da ist
  useLayoutEffect(() => {
    if (!liste) return
    if (offen !== null && !x) { setOffen(null); fokusDanach('[data-abgelehnt]', stelle.current, 'main h1') }
    if (wieder.current !== null && liste.some(e => e.nr === wieder.current)) { document.querySelector(`[data-abgelehnt="${wieder.current}"]`)?.focus(); wieder.current = null }
  }, [wert])
  const zurueckgelegt = async (weg) => {
    wieder.current = weg.x.nr
    const da = await abgelehntZurueck(weg).catch(() => null)
    if (da) return
    wieder.current = null; melden(t(da === null ? 'allgemein.speichern_fehler' : 'nichtuebernommen.nicht_zurueck'))
  }
  const auf = (e, i) => { stelle.current = i; setOffen(e.nr) }
  // Eine Bühne für jeden Stand: Die Überschrift hat den Fokus, sobald die Seite aufgeht, und behält ihn, wenn die Einträge gelesen sind
  const n = liste?.length, titel = !liste ? t(fehler ? 'nichtuebernommen.unklar' : 'allgemein.laedt') : t(n ? 'nichtuebernommen.frage' : 'nichtuebernommen.leer')
  return <Seite titel={t('nav.nichtuebernommen')} zurueck="mehr">
    <Buehne><p class="frage">{n ? anzahl('nichtuebernommen.zahl', n) : t('nichtuebernommen.leer_frage')}</p><Titel>{titel}</Titel>{liste && <p class="buehne-text">{n ? anzahl('nichtuebernommen.text', n) : t('nichtuebernommen.leer_text')}</p>}</Buehne>
    {!liste ? fehler && <div class="daumen"><Haupt tun={laden}>{t('allgemein.nochmal')}</Haupt></div>
      : !n ? <Leer />
        : <><Spalten links={<Abschnitt titel={t('nichtuebernommen.deine')}><ul class="posten">{liste.map((e, i) => <Posten key={e.nr} tun={() => auf(e, i)} titel={fest(eintragTitel(e))} data-abgelehnt={e.nr}
            zusatz={fest([t('tabelle.' + e.tabelle) + (e.geloescht ? ', ' + t('abgleich.geloescht') : ''), ablehnungsgrund(e, haushalte).kurz].join(' · '))} />)}</ul></Abschnitt>}
            rechts={<><Wissen titel={t('nichtuebernommen.wissen')} zeilen={[[t('nichtuebernommen.nochmal'), t('nichtuebernommen.nochmal_text')], [t('nichtuebernommen.wieder'), t('fach.wieder_anlegen')], [t('nichtuebernommen.woanders'), t('fach.woanders')], [t('nichtuebernommen.verwerfen'), t('nichtuebernommen.verwerfen_text')], ...(liste.some(e => e.geloescht) ? [[t('nichtuebernommen.nicht_loeschen'), t('nichtuebernommen.nicht_loeschen_text')]] : [])]} />
              <p class="leise">{t('nichtuebernommen.abmelden')}</p></>} /></>}
    {x && <EintragBlatt key={x.nr} x={x} ich={ich} haushalte={haushalte} laden={laden} zurueckgelegt={zurueckgelegt} zu={() => setOffen(null)} />}
  </Seite>
}
