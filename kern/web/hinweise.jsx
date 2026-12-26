// Hinweise auf der Startseite: was der Server zu melden hat (zustand.hinweise, abgleich.js), wer nach einer Sicherung auf Bestätigung wartet und was dieses
// Gerät nicht losgeworden ist. Am Handy steht der wichtigste offen über dem Tag, die übrigen hinter einer Zeile in einem Blatt, am Rechner stehen alle da.
// Ohne Netz bleibt nur „Nicht übernommen“: Jede andere Antwort braucht den Server. Die Worte je Art stehen in hinweistext.js.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { Meldung } from './teile.jsx'
import { Blatt, fest, fragen, melden, useAbgleich, useEinmal, useHoch, useVomServer } from './seite.jsx'
import { Haupt, Neben, eintragBereiche, eintragenLassen, useFehler } from './bausteine.jsx'
import { Passwort, geraetName } from './konto.jsx'
import { useBereiche } from './bereiche.js'
import { abgleichen } from './abgleich.js'
import { hinweisWeglegen } from './geraet.js'
import { ansichtDa } from './doppeltipp.js'
import { anzahl } from './worte.js'
import { dein, empfaenger, gruppenText, hinweisMarke, hinweisText, resteText, ruhendeText } from './hinweistext.js'

/** Beantwortetes: Eine Antwort des Abgleichs, die vorher losging, brächte es sonst noch einmal. */
const beantwortet = new Set()

/** Beendet etwas. Gibt es das schon nicht mehr, ist es getan: So tut der zweite Tipp das Richtige, wenn beim ersten nur das Erledigen scheiterte. */
const beenden = (pfad) => api(pfad, { methode: 'DELETE' }).catch(e => { if (e.status !== 404 || !e.schluessel) throw e })
/** Erst die Sache, dann der Hinweis: Scheitert das eine oder das andere, steht er noch da. false: Die Person hat die Rückfrage abgebrochen. */
async function ausfuehren({ roh: { id, darf, angaben: a } }, tut) {
  if (tut === 'freigabe') {
    const text = t(a.zweck === 'sehen' ? 'hinweis.beenden_sieht' : 'hinweis.beenden_bekommt', { name: empfaenger(a), was: dein(a.bereich) })
    if (!(await fragen({ titel: t('hinweis.beenden_titel'), text, ja: t('hinweis.beenden_ja') }))) return false
    await beenden('/freigaben/' + a.freigabe)
  }
  if (tut === 'abmelden') await beenden('/ich/sitzungen/' + a.sitzung)
  if (tut === 'verbindung') await beenden('/ich/schluessel/' + (Array.isArray(a.schluessel) ? a.schluessel[0].id : a.schluessel))
  if (tut === 'erlauben') await eintragenLassen(a.person, true)
  // Auch wer es vorher schon auf der Seite des Haushalts erlaubt hat, bekommt mit „Nein“ ein Nein
  if (tut === 'verbieten') await eintragenLassen(a.person, false)
  if (tut === 'verwalter') await api(`/haushalte/${a.haushalt}/mitglieder/${a.person}`, { methode: 'PATCH', daten: { rolle: 'verwalter' } })
  // Wer ihn nicht erledigen darf, wird ihn los, sobald es nichts mehr zu beenden gibt. 404: Ein anderes Gerät war schneller
  if (darf) await api(`/hinweise/${id}/erledigt`, { methode: 'POST' }).catch(e => { if (e.status !== 404 || !e.schluessel) throw e })
  return true
}
/** So lehnt der Server ab, wenn die Person inzwischen nicht mehr dazugehört: Dann gibt es nichts mehr zu beantworten. */
const VORBEI = { erlauben: 'freigabe.empfaenger', verwalter: 'person.unbekannt' }
/** Was danach im Streifen steht; die übrigen Antworten sieht man daran, dass der Hinweis weg ist. */
const FERTIG = {
  freigabe: () => t('hinweis.freigabe_beendet'), verbindung: () => t('hinweis.verbindung_beendet'), erlauben: (a) => t('hinweis.erlaubt', { name: a.name }),
  verwalter: (a) => t('hinweis.verwalter_andere', { name: a.name, haushalt: a.haushalt_name })
}

/** Eine Frage oder Nachricht mit ihren Antworten daneben oder darunter. Alle sehen gleich aus, keine ist vorgeschlagen; ein Fehler steht darunter. */
function Frage({ h, antworten }) {
  const [tun, laeuft] = useEinmal(), [fehler, setFehler] = useFehler(), [welche, setWelche] = useState(null), worum = 'hinweis-' + h.id
  const tippen = (tut) => tun(async () => { setFehler(null); setWelche(tut); try { await antworten(h, tut) } catch (e) { setFehler(e) } })
  return <li tabIndex={-1} data-hinweis={h.roh?.art ?? h.gruppe}><span id={worum}>{h.was}{h.wissen && <small>{fest(h.wissen)}</small>}</span>
    <div class="paar">{h.ziel && <a class="nebenknopf" href={'#' + h.ziel} aria-describedby={worum}>{t('hinweis.antwort.ansehen')}</a>}
      {h.antworten.map(tut => <Neben key={tut} tun={() => tippen(tut)} laeuft={laeuft && welche === tut} data-antwort={tut} aria-describedby={worum}>{t('hinweis.antwort.' + (tut === 'verbindungen' ? 'ansehen' : tut))}</Neben>)}</div>
    <Meldung fehler={fehler} /></li>
}
/**
 * Nach „Gerät abmelden“ auf „Warst du das?“. Liegt das Passwort beim Anmeldedienst, kann die App es nicht ändern und erfährt auch nicht, dass die Person es dort
 * getan hat: „Fertig“ legt den Hinweis (marke) deshalb auf diesem Gerät weg, sonst käme er hier bei jedem Öffnen wieder.
 */
const AbgemeldetBlatt = ({ ich, geraet, marke, aendern, zu }) => <Blatt titel={t('hinweis.abgemeldet')} zu={zu} fuss={(schliessen) => <Haupt tun={ich.anbieter ? () => hinweisWeglegen(marke).catch(() => {}).then(schliessen) : aendern} data-abgemeldet>{t(ich.anbieter ? 'allgemein.fertig' : 'passwort.aendern')}</Haupt>}>
  <p>{t(ich.anbieter ? 'hinweis.abgemeldet_anbieter' : 'hinweis.abgemeldet_text', { anbieter: ich.anbieter })}</p>
  <p class="leise">{fest(t('hinweis.abgemeldet_was', { geraet: geraetName(geraet) }))}</p></Blatt>
/** Mehrere Verbindungen, die weiter Werte schicken: Jede lässt sich einzeln beenden. */
function VerbindungenBlatt({ liste, weg, zu }) {
  const [tun, laeuft] = useEinmal(), [stand, setStand] = useState({})
  const ende = (s, e) => { const titel = e.currentTarget.closest('dialog').querySelector('h2'); return tun(async () => { setStand({ id: s.id }); try { await beenden('/ich/schluessel/' + s.id); titel.focus(); weg(s) } catch (fehler) { setStand({ id: s.id, fehler }) } }) }
  return <Blatt titel={t('nav.verbindungen')} zu={zu} fuss={(schliessen) => <Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt>}>
    <ul class="eintraege">{liste.map(s => <li key={s.id}><span>{s.name}</span><Neben tun={(e) => ende(s, e)} laeuft={laeuft && stand.id === s.id} aria-label={t('hinweis.verbindung_beenden', { name: s.name })}>{t('hinweis.antwort.verbindung')}</Neben>{stand.id === s.id && <Meldung fehler={stand.fehler} />}</li>)}</ul></Blatt>
}

/** Hinweise für die Startseite: {zeilen, blatt}. zeilen: die Liste über dem Tag, null ohne Hinweis; blatt: was gerade darüber offen ist. */
export function useHinweise(ich) {
  const a = useAbgleich(), platz = useHoch(), { stand, an } = useBereiche(), haushalte = useVomServer('/haushalte', { immer: true, merken: true })
  const [, neu] = useState(0), [blatt, setBlatt] = useState(null), danach = useRef(null)
  const umstand = { ich, geraetName, eintragenAus: stand === 'da' && !eintragBereiche().some(an) }
  // Je Verbindung einzeln: Was in ihrem Blatt schon beendet ist, zählt hier gleich nicht mehr
  const ohneBeendete = (h) => (h.art === 'schluessel.laeuft_weiter' ? { ...h, angaben: { ...h.angaben, schluessel: (h.angaben.schluessel || []).filter(s => !beantwortet.has(s.id)) } } : h)
  const offene = a.hinweise.map(ohneBeendete).filter(h => h.angaben.schluessel?.length !== 0 && !beantwortet.has(hinweisMarke(h)))
  const alle = [...(a.ohneNetz ? [] : [...offene.map(h => hinweisText(h, umstand)).filter(Boolean), ...ruhendeText(haushalte.wert)]), ...resteText(a.abgelehnt)]
  const weitere = alle.slice(1), mehrere = blatt?.art === 'weitere', verbindungen = blatt?.art === 'verbindungen' && offene.find(h => h.id === blatt.id)?.angaben.schluessel

  // Mit dem Hinweis verschwindet der Knopf unter dem Finger: Der Fokus geht zu dem, der nachrückt, sonst zur Überschrift der Seite, nie ins Leere
  useLayoutEffect(() => {
    const nr = danach.current, wo = document.activeElement
    danach.current = null
    if (nr === null || (wo && wo !== document.body)) return
    const zeilen = [...document.querySelectorAll(document.querySelector('dialog[open]') ? 'dialog[open] [data-hinweis]' : '[data-hinweise] > li')], titel = document.querySelector('main h1')
    const ziel = zeilen[Math.min(nr, zeilen.length - 1)] ?? titel
    if (ziel === titel && titel) titel.tabIndex = -1
    ziel?.focus({ preventScroll: true })
  })
  // Das Blatt der übrigen endet mit dem letzten und wenn am Rechner alle dastehen; sonst ginge es beim nächsten Hinweis von selbst wieder auf
  const zu = () => { danach.current = 0; setBlatt(null) }
  useEffect(() => { if ((mehrere && (platz || !weitere.length)) || (blatt?.art === 'verbindungen' && !verbindungen)) zu() }, [mehrere, platz, weitere.length, !verbindungen])

  const antworten = async (h, tut) => {
    if (tut === 'verbindungen') return setBlatt({ art: 'verbindungen', id: h.id })
    const nr = mehrere ? weitere.findIndex(x => x.id === h.id) : alle.findIndex(x => x.id === h.id)
    const getan = await ausfuehren(h, tut).catch(e => { if (!e.schluessel || e.schluessel !== VORBEI[tut]) throw e; return 'vorbei' })
    if (!getan) return
    beantwortet.add(hinweisMarke(h.roh))
    // Der nächste rückt an dieselbe Stelle, oft mit denselben Antworten: Ein zweiter, ungeduldiger Tipp gilt ihm nicht
    danach.current = Math.max(0, nr); neu(n => n + 1); ansichtDa()
    if (getan === 'vorbei') melden(t('hinweis.vorbei', { name: h.roh.angaben.name })); else if (FERTIG[tut]) melden(FERTIG[tut](h.roh.angaben))
    if (tut === 'abmelden' || tut === 'war_nicht') setBlatt({ art: 'abgemeldet', geraet: h.roh.angaben.geraet, marke: hinweisMarke(h.roh) })
    abgleichen()
  }
  const zeilen = platz || alle.length < 2 ? alle : alle.slice(0, 1)
  return {
    zeilen: alle.length === 0 ? null : <ul class="eintraege" aria-label={t('hinweis.titel')} data-hinweise>{zeilen.map(h => <Frage key={h.id} h={h} antworten={antworten} />)}
      {zeilen.length < alle.length && <li tabIndex={-1}><span id="hinweis-weitere">{anzahl('hinweis.weitere', weitere.length)}<small>{gruppenText(weitere)}</small></span><div class="paar"><Neben tun={() => setBlatt({ art: 'weitere' })} aria-describedby="hinweis-weitere" data-weitere>{t('hinweis.antwort.ansehen')}</Neben></div></li>}</ul>,
    blatt: <>
      {mehrere && !platz && weitere.length > 0 && <Blatt titel={t('hinweis.weitere_titel')} zu={zu}><ul class="eintraege">{weitere.map(h => <Frage key={h.id} h={h} antworten={antworten} />)}</ul></Blatt>}
      {verbindungen && <VerbindungenBlatt liste={verbindungen} weg={(s) => { beantwortet.add(s.id); melden(t('hinweis.verbindung_beendet')); neu(n => n + 1); abgleichen() }} zu={zu} />}
      {blatt?.art === 'abgemeldet' && <AbgemeldetBlatt ich={ich} geraet={blatt.geraet} marke={blatt.marke} aendern={() => setBlatt({ art: 'passwort' })} zu={zu} />}
      {blatt?.art === 'passwort' && <Passwort ich={ich} zu={zu} fertig={zu} />}</>
  }
}
