// „Was festgehalten und geteilt wird“ (#freigaben, #freigaben/<bereich>, #freigaben/server): je Bereich, ob man ihn führt, wer ihn sieht, wer für einen
// eintragen darf, wer ihn auswertet und wer geschaut hat. Alles entsteht aus den Bereichen des Fachs und ihren Zwecken. Führen geht auch ohne Netz,
// Freigaben ändern nur mit: Ein alter Eintrag vom Gerät könnte sonst eine widerrufene wieder einschalten. Wer etwas sieht, weiß nur der Server; ohne
// seine Antwort steht nie „In der App nur du“ da.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, ApiFehler, ohneServer } from './api.js'
import { t } from './sprache.js'
import { fach } from './fach.js'
import { abgleichen, zustand } from './abgleich.js'
import { Abschnitt, Buehne, Posten, Seite, Zeilenwahl, fest, hinrollen, melden, useAbgleich, useBreit, useEinmal, useGeladen, useVomServer } from './seite.jsx'
import { Meldung } from './teile.jsx'
import { Eintragen, Haupt, Neben, NurMitNetz, Spalten, Titel, adminSatz, fehlerMelden, mitStand, namen, useEintragen, useFreigaben, useHandeln } from './bausteine.jsx'
import { abgelehntesVerwerfen, fuehren, nochHier, umgestellt, useBereiche, useUmgestellt } from './bereiche.js'
import { useEmpfindlichHier, useHaushalte } from './tabellen.js'
import { anzahl } from './worte.js'
import { anfrage, ausStand, beendenFragt, bereichText, dauerWort, endeSatz, erfuellt, hindernisse, nameVon, satzVon, sollSatz, standSatz, teilung, uebersicht, wann, werSieht, wirkungWort, zeileSieht, zugriffWort } from './teilen.js'
import { AeltereBlatt, BeendenBlatt, DauerBlatt, FrageBlatt, FreigabeBlatt, GebenBlatt, LoeschenBlatt, Ruhig, VorbeiBlatt } from './freigaben-blaetter.jsx'
import { privates } from './konto.jsx'
import { Bestaetigen } from './frisch.jsx'
import { rueckkehrHolen } from './rueckkehr.js'

/** Die Überschrift eines Abschnitts bekommt den Fokus: wohin er geht, wenn verschwindet, worauf er stand. */
const fokusAuf = (e) => { if (e) { e.tabIndex = -1; e.focus({ preventScroll: true }) } }
const aufUeberschrift = (id) => fokusAuf(id ? document.getElementById(id)?.querySelector('h2') : document.querySelector('main h1'))

/**
 * Freigaben, wie der Server sie nennt (useFreigaben). lage: da | laedt | netz (nicht zu bekommen, ohne Verbindung) | fehler; netz: Ändern geht; alt: Was
 * dasteht, ist der zuletzt bekannte Stand.
 */
function useStand() {
  const frei = useFreigaben(), { ohneNetz } = useAbgleich(), netz = !ohneNetz && frei.fehler?.status !== 0
  return { ...frei, netz, lage: frei.wert ? 'da' : !netz ? 'netz' : frei.fehler ? 'fehler' : 'laedt', alt: !!frei.wert && (!netz || !!frei.fehler) }
}
/** Antwort der Bühne, solange die Freigaben nicht da sind. */
const OHNE_STAND = { laedt: 'allgemein.laedt', netz: 'freigaben.nur_netz', fehler: 'freigaben.unklar' }
/** Dasselbe in einem Abschnitt, der sie braucht. Klappt „Nochmal“, verschwindet der Knopf, und der Fokus geht auf die Überschrift darüber. */
function Fehlt({ s }) {
  const [tun, laeuft] = useEinmal(), darueber = useRef(null)
  useEffect(() => () => fokusAuf(darueber.current), [])
  return s.lage === 'fehler' ? <><Meldung fehler={s.fehler} /><Neben tun={(e) => { darueber.current = e.currentTarget.closest('section')?.querySelector('h2') ?? document.querySelector('main h1'); tun(s.laden) }} laeuft={laeuft} data-nochmal>{t('allgemein.nochmal')}</Neben></>
    : <p class="leise" role="status">{t(s.lage === 'netz' ? 'wissen.siehst_mit_netz' : 'allgemein.laedt')}</p>
}
const Betreiber = () => <p class="leise klein">{t('wissen.betreiber')} <a href="#freigaben/server">{t('freigaben.warum')}</a></p>
const Spaeter = ({ liste }) => liste.map(b => <Ruhig key={b.id} titel={b.name} angabe={t('freigaben.spaeter')} klasse="leise" data-spaeter={b.id} />)

// ---- Übersicht ----
/** Wer zuletzt geschaut hat; erst ab zwei Bereichen, sonst steht es einen Tipp weiter. */
function Zuletzt() {
  const { wert } = useVomServer('/zugriffe', { immer: true }), z = wert?.zugriffe.find(x => Object.hasOwn(fach.bereiche, x.bereich))
  return z ? <ul class="posten"><Posten href={'#freigaben/' + z.bereich} titel={t('freigaben.angesehen')} zusatz={fest(t('freigaben.zuletzt_bei', { name: z.name, bereich: fach.bereiche[z.bereich].name, wann: wann(z.zuletzt) }))} /></ul> : null
}
/** zumServer: öffnet beim Abschnitt über den Betreiber, bis jemand selbst rollt oder tippt. */
function Uebersicht({ ich, zumServer }) {
  const s = useStand(), b = useBereiche(), nochNicht = useUmgestellt(), hier = useEmpfindlichHier(), selbst = useRef(false)
  const alle = Object.entries(fach.bereiche).map(([id, x]) => ({ id, name: x.name, empfindlich: !!x.empfindlich, teil: s.wert && teilung(s.wert, id) })), da = s.lage === 'da' && uebersicht(alle.map(x => ({ ...x.teil, name: x.name })))
  useEffect(() => {
    if (!zumServer) return
    const f = () => { selbst.current = true }, ereignisse = ['pointerdown', 'wheel', 'keydown']
    for (const e of ereignisse) addEventListener(e, f, { passive: true })
    return () => { for (const e of ereignisse) removeEventListener(e, f) }
  }, [])
  // Kommen die Freigaben erst danach, verschieben sie den Abschnitt noch einmal
  useEffect(() => { const e = document.getElementById('server'); if (zumServer && !selbst.current && e) { hinrollen(e, 0, 'auto'); aufUeberschrift('server') } }, [s.lage, b.stand])
  const gruppe = (empfindlich) => <ul class="posten">
    {alle.filter(x => x.empfindlich === empfindlich).map(x => {
      const bereit = b.stand === 'da', an = bereit && b.an(x.id), wer = bereit && !an ? ausStand(x.teil, nochNicht(x.id), s.netz).noch : x.teil && (an || x.teil.gilt) && zeileSieht(x.teil)
      return <Posten key={x.id} href={'#freigaben/' + x.id} titel={x.name} zusatz={wer && (x.teil?.fragt ? <span class="warnung">{fest(wer)}</span> : fest(wer))} angabe={b.stand === 'da' ? t(an ? 'abgleich.an' : 'abgleich.aus') : null} data-bereich={x.id} />
    })}<Spaeter liste={fach.spaeter.filter(x => !!x.empfindlich === empfindlich)} /></ul>
  return <Seite titel={t('nav.freigaben')} zurueck="mehr">
    <Buehne><p class="frage">{t('freigaben.wer_alles')}</p><Titel>{fest(da ? da.antwort : t(OHNE_STAND[s.lage]))}</Titel>
      <p class="buehne-text">{fest(da ? (s.alt ? standSatz(s.zeit) + '. ' : '') + da.text : s.lage === 'laedt' ? t('freigaben.neue_aus') : t('freigaben.trotzdem'))}</p></Buehne>
    <Spalten links={<>
      {s.lage === 'fehler' && <div class="gruppe-eng"><Fehlt s={s} /></div>}
      <Abschnitt titel={t('fach.bereiche_titel')}>{gruppe(false)}</Abschnitt></>} rechts={<>
      {[...alle, ...fach.spaeter].some(x => x.empfindlich) && <Abschnitt titel={t('freigaben.privat')} unter={privates().length > 0 && t(hier ? 'wissen.privat_hier' : 'wissen.privat')}>{gruppe(true)}</Abschnitt>}
      {alle.length > 1 && <Zuletzt />}
      <Abschnitt titel={t('freigaben.server')} id="server"><p class="leise">{t('wissen.betreiber')} {t('freigaben.server_text')}</p><p class="leise">{adminSatz(ich, t('nav.konto'))} <a href="#konto">{t('freigaben.ansehen')}</a></p></Abschnitt></>} />
  </Seite>
}

// ---- Ein Bereich ----
/** Zugriffe auf einen Bereich: {liste, letzter(person), lage, fehler, laden}. Ohne Netz und ohne Antwort steht nie „Noch niemand“ da. Gesucht wird nach der Kennung: Der Name in der Liste ist der von damals, und zwei können gleich heißen. */
function useZugriffe(id, netz) {
  const x = useVomServer('/zugriffe', { immer: true }), liste = x.wert?.zugriffe.filter(z => z.bereich === id), da = netz && !!liste
  return { liste, letzter: (person) => (da ? liste.find(z => z.betrachter === person)?.zuletzt ?? null : undefined), lage: da ? 'da' : !netz || x.fehler?.status === 0 ? 'netz' : x.fehler ? 'fehler' : 'laedt', fehler: x.fehler, laden: x.laden }
}
/** Wie viele eigene Einträge der Bereich hat: {eintraege, seit, sicherungen}. Kennt der Server die Frage nicht oder ist er nicht da, bleibt es null, und niemand bietet das Löschen an. */
function useZahl(id, netz) {
  const x = useGeladen(() => api('/bereiche/daten/zaehlen', { methode: 'POST', daten: { bereich: id } })), { zuletzt } = useAbgleich()
  useEffect(() => { if (netz && x.wert === null) x.laden() }, [netz, zuletzt])
  return x
}

function BereichSeite({ ich, id }) {
  const b = fach.bereiche[id], s = useStand(), { stand, an: istAn } = useBereiche(), haushalte = useHaushalte(), hier = useEmpfindlichHier(), zugriffe = useZugriffe(id, s.netz), zahl = useZahl(id, s.netz)
  const [blatt, setBlatt] = useState(null), [wieder, setWieder] = useState([]), wahl = useHandeln(), breit = useBreit(), [, neuZeichnen] = useState(0)
  const was = bereichText(id, 'was'), bereit = stand === 'da', an = bereit && istAn(id), teil = s.wert && teilung(s.wert, id), fragt = an && !!teil?.fragt, zu = () => setBlatt(null), aus = ausStand(teil, useUmgestellt()(id), s.netz)
  /** Nach jeder Änderung: neu laden und abgleichen, damit auch die übrigen Seiten neu laden. Auf einer von ihnen steht vielleicht gerade der Streifen, aus dem sie kam. */
  const neuLaden = () => { const geladen = s.laden(); abgleichen(); return geladen }
  const eintragen = useEintragen({ ...s, laden: neuLaden })
  /** Das Blatt, das jetzt offen ist, auch für etwas, das schon länger unterwegs ist; undefined: Die Seite ist nicht mehr da. */
  const geradeOffen = useRef(null)
  geradeOffen.current = blatt
  useEffect(() => () => { geradeOffen.current = undefined }, [])

  // Verschwindet, worauf der Fokus stand, geht er auf die Überschrift, zu der es gehörte (null: die der Seite), sobald kein Blatt mehr offen ist
  const fokus = useRef(undefined), danach = (abschnitt) => { fokus.current = abschnitt }
  useLayoutEffect(() => {
    if (fokus.current === undefined || document.querySelector('dialog[open]')) return
    if (document.activeElement && document.activeElement !== document.body) return
    aufUeberschrift(fokus.current); fokus.current = undefined
  })

  // ---- Was die Seite tut ----
  /** Schließt das Blatt, aus dem eine Aktion kam, wenn sie fertig ist; ein anderes, das inzwischen offen ist, bleibt. */
  const fertig = () => setBlatt(da => (da === blatt ? null : da))
  /**
   * Schickt eine Änderung. Kam keine brauchbare Antwort, entscheidet der Stand danach: Zeigt er das Gewünschte, ist es gelungen, sonst sagt der Fehler, dass der
   * Server nicht geantwortet hat (bausteine.jsx, mitStand). Eine Ablehnung gilt. zeigt(stand); Ergebnis: die Antwort oder was zeigt im Stand fand.
   */
  const schicken = async (fn, zeigt, laden = neuLaden) => {
    try { return await fn() } catch (x) {
      if (!ohneServer(x)) { laden(); throw x }
      const { stand: jetzt, fehler } = await mitStand(() => { throw x }, laden, zeigt)
      if (fehler) throw fehler
      return zeigt(jetzt)
    }
  }
  const weg = (...liste) => (w) => !liste.some(f => w.freigaben.some(y => y.id === f.id))
  /** Was jemand jetzt freigibt oder wieder erlaubt, gilt erst, wenn der Server weiß, dass der Bereich an ist: Solange er es nicht weiß, geht nichts hinaus. */
  const erstAbgleichen = async () => {
    const wartet = () => umgestellt().then(l => l.has(id), () => false)
    if (!(await wartet())) return
    await abgleichen()
    if (await wartet()) throw new ApiFehler(zustand.fehler === 'offline' ? 0 : 409, { meldung: t('freigaben.erst_abgleich', { name: b.name }) })
  }
  const schalten = (ja) => fuehren(id, ja).then(async () => {
    wahl.setFehler(null)
    // Vergessen ist ein Haken schnell: Der Streifen schaltet wieder ein. Zurück ist damit nur das Festhalten, zu den Freigaben fragt dann die Seite
    melden(bereichText(id, ja ? 'an' : 'aus'), ja ? null : () => { danach(null); return schalten(true) }, t('freigaben.einschalten'))
    await abgleichen()
    // Über den Streifen von einer anderen Seite aus: Dort fragt niemand, was wieder gelten soll
    const dort = () => location.hash === '#freigaben/' + id
    if (ja && !dort() && await api('/freigaben').then(w => teilung(w, id).fragt, () => false) && !dort()) melden(t('freigaben.an_ruhen', { an: bereichText(id, 'an') }), () => { location.hash = 'freigaben/' + id }, t('freigaben.ansehen'))
  }, () => neuZeichnen(n => n + 1)) // Der Haken springt zurück; warum nichts gespeichert ist, sagt der Streifen der App
  /** Die Freigabe ist beim Server weg, auch wenn sie es schon vorher war. */
  const loeschen = async (f) => { try { await api('/freigaben/' + f.id, { methode: 'DELETE' }) } catch (x) { if (x.schluessel !== 'fehler.unbekannt') throw x } }
  /**
   * Gibt frei oder ändert (auftrag: teilen.js, anfrage). Verlangt der Server eine frische Anmeldung, kommt erst die; frisch: Sie ist gerade geschehen.
   * Wer das Blatt inzwischen geschlossen hat, will es nicht mehr, außer es war keines offen (ohneBlatt). Endete die Freigabe inzwischen anderswo, sagt es
   * ein eigenes Blatt: Ihres geht mit ihr zu.
   */
  const geben = async (auftrag, { frisch = false, ohneBlatt = false } = {}) => {
    let f
    try { f = await schicken(async () => { await erstAbgleichen(); return api('/freigaben', { methode: 'PUT', daten: anfrage(auftrag) }) }, (w) => erfuellt(w, auftrag)) } catch (x) {
      const da = ohneBlatt || geradeOffen.current === blatt
      if (x.schluessel === 'freigabe.beendet' && da) { danach('sehen'); return setBlatt({ art: 'vorbei', name: auftrag.name, warum: x.message }) }
      if (frisch || x.schluessel !== 'anmeldung.nicht_frisch') throw x
      return setBlatt(davor => (davor === blatt || ohneBlatt ? { art: 'frisch', auftrag } : davor))
    }
    // War es die letzte Person, die noch zu wählen war, verschwindet die Zeile, aus der das Blatt kam
    fertig(); danach('sehen'); neuLaden()
    // Ging der Bereich inzwischen an einem anderen Gerät aus, ruht sie mit den übrigen
    if (auftrag.aendert) melden(t('freigaben.geaendert')); else melden(t(f.ruht ? 'freigaben.ruht_noch' : 'freigaben.sieht_jetzt', { name: auftrag.name, was }), () => beenden({ ...f, empfaenger_name: auftrag.name, zurueck: true }).catch(fehlerMelden))
  }
  const zurueckholen = (f) => { danach('sehen'); return schicken(() => api(`/freigaben/${f.id}/zurueckholen`, { methode: 'POST' }), (w) => !weg(f)(w)).then(neuLaden, fehlerMelden) }
  const beenden = async (f) => {
    await schicken(() => loeschen(f), weg(f))
    danach(an && !f.zurueck ? 'sehen' : null); s.setzen(w => w && { ...w, freigaben: w.freigaben.filter(y => y.id !== f.id) }); neuLaden(); fertig()
    melden(endeSatz(f), f.zurueck || beendenFragt(f) ? null : () => zurueckholen(f))
  }
  const beendenWollen = (f) => (beendenFragt(f) ? setBlatt({ art: 'beenden', id: f.id }) : beenden(f))
  /** Ruhende wieder gelten lassen. */
  const erlauben = async (ids) => {
    const n = await schicken(async () => { await erstAbgleichen(); return (await api('/freigaben/bestaetigen', { methode: 'POST', daten: { ids } })).bestaetigt }, (w) => w.freigaben.filter(f => ids.includes(f.id) && !f.ruht).length)
    await neuLaden()
    if (!n) throw new ApiFehler(409, { meldung: t('freigaben.nicht_alle') })
    danach(null); setWieder([]); fertig(); melden(n < ids.length ? t('freigaben.nicht_alle') : anzahl('freigaben.wieder_erlaubt', n))
  }
  const alleBeenden = async () => {
    const { alle } = teil
    await schicken(async () => { for (const f of alle) await loeschen(f) }, weg(...alle)); await neuLaden()
    danach(null); setWieder([]); fertig(); melden(t('freigaben.alles_beendet'))
  }
  const datenLoeschen = async () => {
    // Was noch auf dem Gerät wartet, käme sonst nach dem Löschen an und stünde wieder da
    await abgleichen()
    const wartet = await nochHier(id).catch(() => { throw new ApiFehler(500, { meldung: t('freigaben.loeschen_unklar') }) })
    if (wartet.length) throw new ApiFehler(zustand.fehler === 'offline' ? 0 : 409, { meldung: anzahl('freigaben.loeschen_wartet', wartet.length) })
    await schicken(() => api('/bereiche/daten/loeschen', { methode: 'POST', daten: { bereich: id } }), (z) => z.eintraege === 0, zahl.laden)
    await abgelehntesVerwerfen(id).catch(() => {}) // Beim Server ist alles gelöscht; was hier nicht zu lesen ist, steht weiter unter „Nicht übernommen“
    danach(null); zahl.setzen(() => ({ eintraege: 0, seit: null })); fertig(); melden(t('freigaben.geloescht', { name: b.name })); abgleichen()
  }

  // Zurück vom Anmeldedienst: Es geht weiter, wo es aufhörte. Kam die Person ohne ihn zurück, steht ihre Auswahl wieder da, und sie entscheidet neu
  const kontoSicher = !ich.vorlaeufig && !ich.offline
  useEffect(() => {
    const r = s.wert && bereit && kontoSicher && rueckkehrHolen(ich.id, 'freigaben/' + id)
    if (!r) return
    const { auftrag } = r.wahl, offen = { ...(auftrag.aendert ? { art: 'dauer', id: auftrag.aendert } : { art: 'geben', hilfe: auftrag.hilfe }), wahl: auftrag }
    if (r.grund) setBlatt({ art: 'frisch', auftrag, grund: r.grund })
    else if (r.vomDienst) geben(auftrag, { ohneBlatt: true }).catch(x => setBlatt({ ...offen, fehler: x }))
    else setBlatt(offen)
  }, [!!s.wert, bereit, kontoSicher])

  // ---- Was sie zeigt ----
  const schon = new Set((teil?.sehen || []).map(f => f.empfaenger)), waehlbar = s.wert?.waehlbar || [], frei = (ueber) => waehlbar.filter(p => p.ueber === ueber && !schon.has(p.id))
  const niemand = !waehlbar.some(p => p.ueber === 'haushalt'), wartet = niemand && !!haushalte?.some(h => h.ruht), allein = niemand && !wartet && !teil?.haushalt
  const buehne = !bereit ? [null, t('allgemein.laedt')]
    : !an ? [null, bereichText(id, 'aus'), aus.noch ? aus.noch + ' ' + t('freigaben.aus_unklar') : t(teil ? 'freigaben.aus_text' : 'freigaben.aus_unklar')]
      : fragt ? [teil.sicherung ? t('freigaben.sicherung') : bereichText(id, 'an'), t('freigaben.welche'), t('freigaben.welche_text')]
        : [bereichText(id, 'frage'), teil ? werSieht(teil.sehende) : t(OHNE_STAND[s.lage])]
  /** Weiß der Server schon, dass der Bereich aus ist, ruht jede, auch wenn seine letzte Antwort älter ist. */
  const jetzt = (f) => (an || aus.offen ? f : { ...f, ruht: true, wirkung: 'ruht' })
  const wieLange = (f) => fest(f.zweck === 'eintragen' ? t('freigaben.deinen_tag') : dauerWort(f))
  /** Eine Freigabe als Zeile: Mit Netz öffnet sie ihr Blatt, ohne ist sie nur zu lesen. */
  const zeile = (f, titel = f.zweck === 'sehen' && an ? nameVon(f) : satzVon(f)) => {
    const x = { titel, zusatz: wieLange(f), angabe: wirkungWort(jetzt(f)), 'data-freigabe': f.id }
    return s.netz ? <Posten key={f.id} {...x} tun={() => setBlatt({ art: 'freigabe', id: f.id })} /> : <Ruhig key={f.id} {...x} />
  }
  const gewaehlt = wieder.filter(x => teil?.wieder.some(f => f.id === x)), vorbei = teil?.alle.filter(f => f.ruht && !teil.wieder.includes(f)) ?? []
  /** Was einem Ja noch im Weg steht, als Satz; darin führt „Haushalt“ dorthin, wo es sich klärt. */
  const hindernis = ([grund, wer]) => { const l = anzahl('freigaben.erst_' + grund, wer.length, { namen: namen(wer), haushalt: '\n' }).split('\n'); return <p key={grund} class="leise klein">{l.length > 1 ? [l[0], <a href="#haushalt">{t('nav.haushalt')}</a>, l[1]] : l[0]}</p> }

  const festhalten = t('freigaben.festhalten', { was })
  const frage = fragt && <Abschnitt titel={t('freigaben.deine')} data-wieder>
    {!s.netz && <NurMitNetz was={t('freigaben.bestaetigen_was')} />}
    {s.netz ? <Zeilenwahl art="checkbox" name="wieder" legende={t('freigaben.welche')} setzen={(x, ja) => setWieder(alt => (ja ? [...alt, x] : alt.filter(y => y !== x)))}
      werte={teil.wieder.map(f => ({ wert: f.id, name: satzVon(f), zusatz: wieLange(f), an: gewaehlt.includes(f.id) }))} />
      : <ul class="posten">{teil.wieder.map(f => zeile(f, satzVon(f)))}</ul>}
    {vorbei.length > 0 && <ul class="posten">{vorbei.map(f => zeile(f, satzVon(f)))}</ul>}
    {hindernisse(teil.wieder).map(hindernis)}</Abschnitt>
  const sehen = () => {
    const zeilen = [...(teil?.sehen || []).map(f => zeile(f)), ...(!s.netz || !teil ? [] : [
      wartet ? <Posten key="wartet" href="#haushalt" titel={t('freigaben.haushalt_wartet')} zusatz={t('freigaben.haushalt_wartet_text')} /> : allein && <Posten key="einladen" href="#haushalt" titel={t('freigaben.einladen')} zusatz={t('freigaben.einladen_text')} data-einladen />,
      frei('haushalt').length > 0 && <Posten key="geben" tun={() => setBlatt({ art: 'geben' })} titel={t('freigaben.fuer_jemanden')} zusatz={t('freigaben.aus_haushalt')} symbol="plus" data-fuer-jemanden />,
      frei('admin').length > 0 && <Posten key="hilfe" tun={() => setBlatt({ art: 'geben', hilfe: true })} titel={t('freigaben.hilfe')} zusatz={t('freigaben.hilfe_text')} symbol="plus" data-hilfe />].filter(Boolean))]
    return <Abschnitt titel={t('freigaben.wer_sieht')} unter={s.alt && standSatz(s.zeit)} id="sehen">
      {teil && !s.netz && <NurMitNetz was={t('freigaben.aendern_was')} />}
      {!teil ? <Fehlt s={s} /> : zeilen.length ? <ul class="posten">{zeilen}</ul> : <p>{t('freigaben.nur_du')}.</p>}
      <Betreiber /></Abschnitt>
  }
  const andereZwecke = Object.keys(b.zwecke).filter(z => !['sehen', 'eintragen', 'coach'].includes(z)), andere = (teil?.alle || []).filter(f => !['sehen', 'eintragen'].includes(f.zweck))
  const auswerten = () => (b.zwecke.coach || andereZwecke.length > 0) && <Abschnitt titel={t('freigaben.auswerten')}><ul class="posten">
    {andere.map(f => zeile(f, nameVon(f)))}
    <Spaeter liste={[...(b.zwecke.coach && !andere.some(f => f.zweck === 'coach') ? [{ id: 'coach', name: t('fach.zweck_coach') }] : []), ...(andereZwecke.length && !andere.some(f => f.zweck !== 'coach') ? [{ id: 'andere', name: t('freigaben.andere_apps') }] : [])]} /></ul></Abschnitt>
  const ruhende = () => (!teil || teil.alle.length > 0) && <Abschnitt titel={t(aus.offen ? 'freigaben.deine' : 'freigaben.ruhen')} unter={!aus.offen && t('freigaben.ruhen_text', { name: b.name })} id="ruhen" data-ruhen>{teil ? <>{!s.netz && <NurMitNetz was={t('freigaben.beenden_ja')} />}<ul class="posten">{teil.alle.map(f => zeile(f))}</ul></> : <Fehlt s={s} />}</Abschnitt>

  const f = teil?.alle.find(x => x.id === blatt?.id), gemeint = blatt?.auftrag
  // Anderswo beendet, während ihr Blatt offen war: Es geht zu
  const verwaist = !!blatt?.id && !!teil && !f
  useEffect(() => { if (verwaist) { danach(an ? 'sehen' : null); zu() } }, [verwaist])
  return <Seite titel={b.name} zurueck="freigaben">
    <Buehne>{buehne[0] && <p class="frage">{buehne[0]}</p>}<Titel>{fest(buehne[1])}</Titel>{buehne[2] && <p class="buehne-text">{buehne[2]}</p>}</Buehne>
    {/* In niedrigen Fenstern und mit großer Schrift verdeckten zwei haftende Knöpfe die Auswahl darüber; bei zwei Spalten stehen sie links für sich */}
    {fragt && s.netz && <div class={breit ? 'daumen' : 'daumen daumen-formular'}><Meldung fehler={wahl.fehler} /><Neben tun={() => setBlatt({ art: 'alles' })} data-alles-beenden>{t('freigaben.alles_beenden')}</Neben>
      <Haupt fehlt={!gewaehlt.length && t('freigaben.erst_auswaehlen')} zeigen={() => document.querySelector('input[name=wieder]')?.focus()} laeuft={wahl.laeuft} tun={() => wahl.handeln(() => erlauben(gewaehlt))} data-wieder-erlauben>{t('freigaben.wieder_erlauben')}</Haupt></div>}
    <Spalten links={<>
      {frage}
      <Abschnitt titel={festhalten} data-festhalten>{bereit ? <Zeilenwahl art="checkbox" name="fuehren" legende={festhalten} setzen={(_, ja) => schalten(ja)} werte={[{ wert: 'an', name: t('freigaben.festhalten_ja'), an,
        zusatz: s.netz ? t('freigaben.festhalten_text', { start: t(fach.leiste[0][1]) }) : t(an ? 'freigaben.festhalten_netz' : 'freigaben.festhalten_netz_aus') }]} /> : <p class="leise">{t('allgemein.laedt')}</p>}
        {b.empfindlich && <p class="leise klein">{t(hier ? 'wissen.privat_hier' : 'wissen.privat')}</p>}</Abschnitt>
      {!bereit ? null : !an ? ruhende() : !fragt && <>{b.zwecke.sehen && sehen()}{b.zwecke.eintragen && <Eintragen e={eintragen} gesperrt={!s.netz} />}</>}</>} rechts={<>
      {an && !fragt && auswerten()}
      <Abschnitt titel={t('freigaben.angesehen')} unter={zugriffe.lage === 'da' && zugriffe.liste.length > 0 && t('freigaben.ein_jahr')} data-zugriffe>
        {zugriffe.lage !== 'da' ? <Fehlt s={zugriffe} /> : !zugriffe.liste.length ? <p>{t('freigaben.noch_niemand')}</p>
          : <ul class="posten">{zugriffe.liste.slice(0, 3).map((z, i) => <Ruhig key={i} titel={z.name} angabe={fest(zugriffWort(z))} />)}
            {zugriffe.liste.length > 3 && <Posten tun={() => setBlatt({ art: 'aeltere' })} titel={t('freigaben.aeltere')} angabe={zugriffe.liste.length - 3} data-mehr-zugriffe />}</ul>}</Abschnitt>
      {s.netz && zahl.wert?.eintraege > 0 && <ul class="posten"><Posten tun={() => setBlatt({ art: 'loeschen' })} klasse="gefahr" titel={t('freigaben.loeschen', { name: b.name })} data-loeschen /></ul>}</>} />
    {blatt?.art === 'geben' && s.wert && <GebenBlatt key={blatt.hilfe ? 'hilfe' : 'geben'} id={id} stand={s.wert} hilfe={blatt.hilfe} personen={frei(blatt.hilfe ? 'admin' : 'haushalt')} schon={blatt.hilfe ? [] : teil.sehende.map(nameVon)} wahl={blatt.wahl} fehler={blatt.fehler} zu={zu}
      geben={(w) => geben({ ...w, bereich: id, hilfe: !!blatt.hilfe })} />}
    {blatt?.art === 'freigabe' && f && <FreigabeBlatt f={jetzt(f)} stand={s.wert} an={an} zuletzt={zugriffe.letzter(f.empfaenger)} zu={zu} dauer={() => setBlatt({ art: 'dauer', id: f.id })} beenden={() => beendenWollen(f)} erlauben={() => erlauben([f.id])} />}
    {blatt?.art === 'dauer' && f && <DauerBlatt f={f} stand={s.wert} wahl={blatt.wahl} fehler={blatt.fehler} zu={zu}
      aendern={(w) => geben({ ...w, bereich: id, empfaenger: f.empfaenger, name: nameVon(f), hilfe: f.hilfe, felder: f.felder, textfassung: f.textfassung, aendert: f.id, bisher: f.bis })} />}
    {blatt?.art === 'beenden' && f && <BeendenBlatt f={f} traegtEin={teil.alle.some(x => x.zweck === 'eintragen' && x.empfaenger === f.empfaenger && x.wirkung === 'gilt')} beenden={() => beenden(f)} zu={zu} />}
    {blatt?.art === 'alles' && <FrageBlatt titel={t('freigaben.alles_beenden_titel')} ja={t('freigaben.beenden_ja')} tun={alleBeenden} zu={zu}><p>{t('freigaben.alles_beenden_text')}</p></FrageBlatt>}
    {blatt?.art === 'aeltere' && <AeltereBlatt zugriffe={(zugriffe.liste || []).slice(3)} zu={zu} />}
    {blatt?.art === 'vorbei' && <VorbeiBlatt name={blatt.name} warum={blatt.warum} zu={zu} />}
    {blatt?.art === 'loeschen' && <LoeschenBlatt id={id} sicherungen={zahl.wert?.sicherungen} loeschen={datenLoeschen} zu={zu} />}
    {gemeint && <Bestaetigen ich={ich} satz={sollSatz(gemeint) + ' ' + t(ich.anbieter ? 'freigaben.lange_anbieter' : 'freigaben.lange_passwort')} hinweis={t('freigaben.auffallen')} knopf={t(gemeint.aendert ? 'freigaben.speichern' : 'freigaben.fuer', { name: gemeint.name })}
      handeln={() => geben(gemeint, { frisch: true })} adresse={'freigaben/' + id} wahl={{ auftrag: gemeint }} grund={blatt.grund} zu={zu} />}
  </Seite>
}

export const Freigaben = ({ ich, teile: [name] }) => (name && Object.hasOwn(fach.bereiche, name) ? <BereichSeite key={name} ich={ich} id={name} /> : <Uebersicht ich={ich} zumServer={name === 'server'} />)
