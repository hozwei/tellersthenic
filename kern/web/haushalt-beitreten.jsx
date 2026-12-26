// #haushalt/beitreten: erst der Code, dann mit Namen und Mitgliedern des Haushalts die Entscheidungen dazu, nichts vorgewählt. Der Code steht nur im
// Arbeitsspeicher, nie in Adresse oder Ablage. Haken und Antworten gelten für genau diesen Code: Mit einem anderen beginnt der zweite Schritt von vorn.
// Der zweite Schritt ist ein eigener Eintrag im Verlauf mit derselben Adresse: Jedes Zurück führt zum ersten, mit allem, was schon dasteht.
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { Meldung, Symbol } from './teile.jsx'
import { Abschnitt, Buehne, Etappen, Seite, Wahl, melden, useEinmal } from './seite.jsx'
import { Eintragen, Geteilt, Haupt, NurMitNetz, Titel, jaNein, namen, useDa, useEintragen, useFehler, zurFrage } from './bausteine.jsx'
import { korbLeeren, useAngelegt, useLage, useTat } from './haushalt-stand.js'
import { bisheriger, codeFehlt, codeKern, inWorten, mitSatz, offeneFragen } from './haushalt-regeln.js'
import { Verlust, wer } from './haushalt-blaetter.jsx'
import { anzahl } from './worte.js'

/** Fehler, die beide Schritte kennen, genauer als der Server sie nennt. */
const saetze = (mehr) => ({ 'einladung.ungueltig': t('haushalt.code_ungueltig'), 'fehler.zu_viele': t('haushalt.code_versuche'), 'haushalt.voll': t('haushalt.code_voll'), 'haushalt.zu_viele': t('haushalt.zu_viele'), ...mehr })
const NICHTS = { eintragen: [], mitnehmen: null, behalten: null }

export function Beitreten({ ich }) {
  const lage = useLage(), [code, setCode] = useState(''), [einladung, setEinladung] = useState(null), [schritt, setSchritt] = useState(1), [antworten, setAntworten] = useState(NICHTS), kennt = useRef(false), fertig = useRef(false), da = useDa()
  kennt.current = !!einladung
  useEffect(() => {
    const sehen = () => {
      if (location.hash !== '#haushalt/beitreten') return // unterwegs zu einer anderen Seite: Auch das meldet der Browser hier
      const zwei = history.state?.schritt === 2
      if (fertig.current && !zwei) return location.replace('#start')
      // Neu geladen oder von einer anderen Seite zurück: Was zum zweiten Schritt gehört, ist weg, und sein Eintrag im Verlauf führt zum ersten
      if (zwei && !kennt.current) return history.back()
      setSchritt(zwei ? 2 : 1)
    }
    sehen(); addEventListener('popstate', sehen)
    return () => removeEventListener('popstate', sehen)
  }, [])
  /** Der Server kennt den Code: weiter zu den Fragen, mit den Antworten von vorhin nur, wenn es derselbe ist. Wer inzwischen woanders ist, bleibt dort. */
  const weiter = (e) => {
    if (!da.current) return
    if (!einladung || codeKern(einladung.code) !== codeKern(e.code)) setAntworten(NICHTS)
    if (history.state?.schritt !== 2) history.pushState({ ...history.state, nr: history.state?.nr + '-2', schritt: 2 }, '')
    setEinladung(e); setSchritt(2)
  }
  /** Beigetreten: „Zurück“ führt danach nicht noch einmal ins Formular. Wer inzwischen woanders ist, bleibt dort. */
  const dabei = () => { if (!da.current) return; if (history.state?.schritt === 2) { fertig.current = true; history.back() } else location.replace('#start') }
  return schritt === 1 ? <CodeEingeben lage={lage} code={code} setCode={setCode} weiter={weiter} />
    : <Entscheiden ich={ich} lage={lage} einladung={einladung} setEinladung={setEinladung} antworten={antworten} setzen={(a) => setAntworten(x => ({ ...x, ...a }))} zurueck={() => history.back()} dabei={dabei} />
}

/** formular: Am Rechner stehen Feld und Knopf zusammen rechts, wie bei der Anmeldung. zurueck: führt von Schritt 2 zu 1, die Adresse ist dieselbe. */
const Rahmen = ({ nr, zurueck, frage, text, daumen, formular, children }) => <Seite titel={t('haushalt.beitreten')} fenster={frage} zurueck="haushalt" rechts={t('haushalt.schritt', { nr })}
  kopf={zurueck && <><a class="tippfeld" href="#haushalt/beitreten" aria-label={t('allgemein.zurueck')} onClick={(e) => { e.preventDefault(); zurueck() }}><Symbol name="zurueck" /></a><span>{t('haushalt.beitreten')}</span></>}>
  <Buehne><Etappen n={2} jetzt={nr} name={i => t(i === 1 ? 'haushalt.schritt_code' : 'haushalt.schritt_entscheiden')} /><Titel>{frage}</Titel><p class="buehne-text">{text}</p></Buehne>
  <div class="weiteres">{children}</div>
  <div class={'daumen' + (formular ? ' daumen-formular' : '')}>{daumen}</div>
</Seite>

function CodeEingeben({ lage, code, setCode, weiter }) {
  const [nurEiner, laeuft] = useEinmal(), [fehler, setFehler] = useFehler(), [fuer, setFuer] = useState(''), jetzt = useRef(code)
  jetzt.current = code
  const senden = (ev) => {
    ev.preventDefault()
    if (lage.ohneNetz) return // ohne Knopf schickt die Eingabetaste das Formular trotzdem ab
    nurEiner(async () => {
      setFehler(null)
      const zeigen = (e) => { setFuer(code); setFehler(e) }
      try {
        const r = await api('/haushalte/einladung/pruefen', { methode: 'POST', daten: { code } })
        if (r.dabei) return zeigen({ status: 409, message: t('haushalt.code_dabei') })
        // Schritt 2 fragt nach dem bisherigen Haushalt: Dafür muss der jetzige Stand da sein, der vom Gerät genügt nicht
        await lage.holen()
        // Inzwischen weitergetippt: Die Antwort gilt einem anderen Code
        if (jetzt.current === code) weiter({ code, ...r })
      } catch (e) { zeigen(e) }
    })
  }
  return <Rahmen formular nr={1} frage={t('haushalt.code_frage')} text={t('haushalt.code_text')}
    daumen={lage.ohneNetz ? <NurMitNetz was={t('haushalt.nur_netz.beitreten')} /> : <>{fuer === code && <Meldung fehler={mitSatz(fehler, saetze())} />}
      <Haupt type="submit" form="haushalt-code" laeuft={laeuft} fehlt={codeFehlt(code)} zeigen={() => zurFrage('code')}>{t('haushalt.weiter')}</Haupt></>}>
    <form id="haushalt-code" onSubmit={senden}><label class="feld" id="code"><span>{t('haushalt.code')}</span>
      <input name="code" value={code} onInput={e => setCode(e.currentTarget.value)} maxLength={14} autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck={false} /><small>{t('haushalt.code_hinweis')}</small></label></form>
  </Rahmen>
}

/**
 * Erst was geteilt wird, dann die Fragen. Haken sind freiwillig, jede andere Frage braucht eine Antwort. Nach dem Mitnehmen fragt die Seite nur, wenn es
 * etwas gibt, nach dem bisherigen Haushalt nur, wenn ich dort allein bin; sonst bleibe ich Mitglied.
 */
function Entscheiden({ ich, lage, einladung, setEinladung, antworten, setzen, zurueck, dabei }) {
  const tat = useTat(lage), { name, mitglieder, haushalt: ziel, code } = einladung, { aus } = useEintragen({ wert: null }), bisher = bisheriger(lage.liste.filter(h => h.id !== ziel), ich.id), a = useAngelegt(bisher?.id, ich.id)
  const waehlbar = mitglieder.filter(m => m.waehlbar), [neueLeute, setNeueLeute] = useState(false), { mitnehmen: mit, behalten } = antworten, haken = antworten.eintragen.filter(id => waehlbar.some(m => m.id === id)), was = a.stand === 'da' ? inWorten(a.zahlen) : null
  const fragen = { mitnehmen: !!bisher && a.kopie, behalten: !!bisher?.allein }, offen = offeneFragen(fragen, antworten)
  const fehlt = offen.length > 1 ? t('haushalt.erst_fragen') : offen[0] === 'mitnehmen' ? t('fach.mitnehmen_erst') : offen[0] && t('haushalt.erst_haushalt')
  const los = async () => {
    setNeueLeute(false)
    const ja = await tat.tun(async () => {
      await korbLeeren(fragen.mitnehmen && mit === 'ja' ? bisher.id : null)
      try { return await api('/haushalte/beitreten', { methode: 'POST', daten: { code, eintragen: aus ? [] : haken, mitnehmen: fragen.mitnehmen && mit === 'ja', bisherigen_behalten: !fragen.behalten || behalten === 'ja' } }) } catch (e) {
        // Jemand mit Haken gehört nicht mehr dazu oder hat kein aktives Konto mehr: neu holen, wer dort ist
        if (e.schluessel === 'freigabe.empfaenger') { setEinladung({ code, ...await api('/haushalte/einladung/pruefen', { methode: 'POST', daten: { code } }) }); setNeueLeute(true) }
        throw e
      }
    }, (liste) => liste.some(h => h.id === ziel))
    if (!ja) return
    melden(t('haushalt.beigetreten', { name })); dabei()
  }
  const fehler = mitSatz(tat.fehler, saetze({ 'haushalt.kein_platz': t('fach.kein_platz_beitritt', { name }), ...(neueLeute && { 'freigabe.empfaenger': t('haushalt.leute_neu') }) }))
  const links = <><Geteilt betreiber /><Eintragen e={{ stand: 'da', aus, fehler: null, personen: waehlbar.map(m => ({ ...m, an: haken.includes(m.id) })), setzen: (id, ja) => setzen({ eintragen: ja ? [...haken, id] : haken.filter(x => x !== id) }) }} /></>
  const rechts = <>{fragen.mitnehmen && <Abschnitt id="mitnehmen" titel={t('fach.mitnehmen_frage')} unter={was ? t('fach.mitnehmen_beitritt', { was: namen(was), name }) : t('fach.mitnehmen_beitritt_offen', { name })}>
      <Wahl name="mitnehmen" legende={t('fach.mitnehmen_frage')} werte={jaNein()} wert={mit} setzen={(w) => setzen({ mitnehmen: w })} /></Abschnitt>}
    {fragen.behalten ? <Abschnitt id="behalten" titel={t('haushalt.behalten_frage')} unter={t('fach.behalten', { name: bisher.name })}>
      <Wahl name="behalten" legende={t('haushalt.behalten_frage')} werte={jaNein()} wert={behalten} setzen={(w) => setzen({ behalten: w })} />
      {behalten === 'ja' && <p>{t('fach.neues_trotzdem', { name })}</p>}</Abschnitt>
      : bisher && <Abschnitt titel={t('haushalt.bisheriger')}><p>{t('haushalt.bleibst', { name: bisher.name })} {t('fach.neues_trotzdem', { name })}</p></Abschnitt>}</>
  return <Rahmen nr={2} zurueck={zurueck} frage={t('haushalt.beitreten_frage', { name })} text={anzahl('haushalt.dort', mitglieder.length, { namen: wer(mitglieder) })}
    daumen={lage.ohneNetz ? <NurMitNetz was={t('haushalt.nur_netz.beitreten')} /> : <><Meldung fehler={fehler} />
      {fragen.behalten && behalten === 'nein' && <Verlust a={a} mit={mit !== 'nein'} />}
      <Haupt tun={los} laeuft={tat.laeuft} fehlt={fehlt} zeigen={() => zurFrage(offen[0])}>{t('haushalt.beitreten')}</Haupt></>}>
    <div class="spalten"><div>{links}</div>{bisher && <div>{rechts}</div>}</div>
  </Rahmen>
}
