// Haushalt: #haushalt (der eine, bei mehreren die Übersicht), #haushalt/<id> (einer von mehreren) und #haushalt/beitreten (haushalt-beitreten.jsx).
// Namen und Rollen kennt das Gerät, sie stehen sofort da; seit wann jemand dabei ist, wer wartet, Codes, Antrag und Freigaben kommen vom Server nach.
// Ohne Netz lässt sich alles ansehen und nichts ändern. Was jemand darf, entscheidet der Server; die Seite lässt nur weg, was sicher nicht geht.
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { fach } from './fach.js'
import { Meldung } from './teile.jsx'
import { Abschnitt, Buehne, Halt, Posten, Seite, Zeilenwahl, fest, melden, seiteMelden, useVomServer } from './seite.jsx'
import { Eintragen, Geteilt, Haupt, Neben, NurMitNetz, Spalten, Titel, Wissen, namen, useEintragen, useFreigaben, ungeladen, zurFrage } from './bausteine.jsx'
import { amTag, anzahl, gross, heuteDatum, tagMonat, tagNah, tagVon, uhrText } from './worte.js'
import { bereichText, nameVon, teilung } from './teilen.js'
import { useLage, useTat } from './haushalt-stand.js'
import { HOECHSTENS, alle, andere, langerName, meinAntrag, mitSatz, seiteFuer, verwalter, verwalterSatz } from './haushalt-regeln.js'
import { AntragBlatt, AustretenBlatt, CodeBlatt, EntfernenBlatt, NameBlatt, NochDabeiBlatt, PersonBlatt, VorgabeBlatt, WenBlatt, bestaetigen, mitWem, wer, werWartet } from './haushalt-blaetter.jsx'
import { Beitreten } from './haushalt-beitreten.jsx'

const BLAETTER = { code: CodeBlatt, name: NameBlatt, person: PersonBlatt, entfernen: EntfernenBlatt, wen: WenBlatt, nochdabei: NochDabeiBlatt, vorgabe: VorgabeBlatt, antrag: AntragBlatt, austreten: AustretenBlatt }

export const Haushalt = ({ ich, teile: [teil] }) => (teil === 'beitreten' ? <Beitreten ich={ich} /> : <Haushalte ich={ich} id={teil} />)

function Haushalte({ ich, id }) {
  const lage = useLage(), [blatt, setBlatt] = useState(null), offen = useRef(false), { liste } = lage
  // Ist weg, was das Blatt öffnete (die Person entfernt, der Antrag gestellt), geht der Fokus auf die Überschrift statt ins Leere
  useEffect(() => { if (offen.current && !blatt && (document.activeElement ?? document.body) === document.body) seiteMelden(); offen.current = !!blatt }, [blatt])
  if (!liste?.length) return <Seite titel={t('nav.haushalt')} zurueck="mehr">{lage.fehler ? <div class="weiteres"><Meldung fehler={lage.fehler} /></div> : <p class="laden" role="status">{t('allgemein.laedt')}</p>}</Seite>
  const mehrere = liste.length > 1, h = mehrere ? liste.find(x => x.id === id) : liste[0]
  const auf = (art, mehr = {}) => setBlatt({ art, ...mehr }), S = h ? { wartet: Wartet, bestaetigen: Bestaetigen, allein: Allein, verwalter: Einer, mitglied: Einer }[seiteFuer(h, ich.id)] : Uebersicht
  // Das Blatt steht neben der Seite, nicht in ihr: Es bleibt offen, wenn der Abgleich inzwischen eine andere Seite zeigt
  return <><S key={h?.id} h={h} ich={ich} lage={lage} auf={auf} einzeln={!mehrere} />{blatt && <Offen blatt={blatt} ich={ich} lage={lage} setBlatt={setBlatt} />}</>
}
/** Das offene Blatt mit dem letzten bekannten Stand: Verschwindet Haushalt oder Person durch den Abgleich, bleibt es stehen, und der Server sagt, was gilt. */
function Offen({ blatt, ich, lage, setBlatt }) {
  const B = BLAETTER[blatt.art], h = useRef(blatt.h), p = useRef(blatt.p)
  if (p.current?.id !== blatt.p?.id) p.current = blatt.p
  const jetzt = blatt.h && lage.liste?.find(x => x.id === blatt.h.id); if (jetzt) h.current = jetzt
  const person = blatt.p && alle(h.current).find(m => m.id === blatt.p.id); if (person) p.current = person
  // Nur dieses Blatt: Ist inzwischen ein anderes offen, schließt eine späte Antwort es nicht
  return <B key={blatt.art + (blatt.p?.id ?? '')} {...blatt} h={h.current} p={p.current} ich={ich} lage={lage} zu={() => setBlatt(b => (b === blatt ? null : b))} auf={(art, wen) => setBlatt({ art, h: h.current, p: wen })} />
}

// ---- Abschnitte ----
const rahmen = (h, einzeln) => (einzeln ? { titel: t('nav.haushalt'), zurueck: 'mehr' } : { titel: h.name, fenster: h.name, zurueck: 'haushalt' })
const rolleWort = (r) => t('haushalt.rolle.' + r)
const Ruhig = ({ name, zusatz, angabe }) => <p class="posten-ruhig"><span>{name}{zusatz && <small>{zusatz}</small>}</span><span class="angabe">{angabe}</span></p>
const Wartend = () => <span class="warnung">{t('haushalt.wartet')}</span>

/** Ich zuerst, dann die anderen, dann wer noch wartet. auf: Wer verwaltet, öffnet damit das Blatt einer Person; ohne stehen die Zeilen nur da. */
function Mitglieder({ h, ich, auf }) {
  const ichDort = h.mitglieder?.find(m => m.id === ich.id)
  const zeilen = [...andere(h, ich.id).map(m => [m, m.seit && fest(t('haushalt.dabei_seit', { tag: tagNah(tagVon(m.seit)) })), 'person']), ...(h.ruhende ?? []).map(m => [m, <Wartend />, 'nochdabei'])]
  return <Abschnitt titel={t('haushalt.mitglieder')} data-mitglieder><ul class="posten">
    <li><Ruhig name={ichDort?.name ?? ich.anzeigename} zusatz={t('haushalt.bist_du')} angabe={rolleWort(h.rolle)} /></li>
    {zeilen.map(([m, zusatz, art]) => (auf ? <Posten key={m.id} titel={m.name} zusatz={zusatz} angabe={rolleWort(m.rolle)} tun={() => auf(art, { h, p: m })} data-mitglied={m.id} />
      : <li key={m.id} data-mitglied={m.id}><Ruhig name={m.name} zusatz={zusatz} angabe={rolleWort(m.rolle)} /></li>))}</ul></Abschnitt>
}

/** Offene Codes, ohne den Code selbst. Gibt es keine, steht nichts da; kam die Liste nicht, sagt der Abschnitt es. */
function OffeneCodes({ h }) {
  const c = useVomServer(`/haushalte/${h.id}/einladungen`, { immer: true, merken: true }), [welcher, setWelcher] = useState(null), tat = useTat({ neuLaden: c.laden })
  const ziehen = async (id, ev) => {
    const abschnitt = ev.currentTarget.closest('section'), ohne = (l) => l.filter(x => x.id !== id); setWelcher(id)
    const r = await tat.tun(() => api(`/haushalte/${h.id}/einladungen/${id}`, { methode: 'DELETE' }).catch(e => { if (e.schluessel !== 'fehler.unbekannt') throw e }), (l) => ohne(l).length === l.length)
    if (!r) return
    // Er ist weg, auch wenn die neue Liste nicht kam
    if (!r.stand) c.setzen(ohne)
    melden(t('haushalt.code_weg'))
    // Die Zeile ist weg: zum nächsten Code, sonst auf die Überschrift
    setTimeout(() => { const k = abschnitt.isConnected && abschnitt.querySelector('button'); if (k) k.focus({ preventScroll: true }); else seiteMelden() })
  }
  // Abgelehnt, weil ich nicht mehr verwalte: Das sagt gleich auch die Seite. Eine Sperrseite davor (403 ohne Kennung) sagt darüber nichts
  if (!c.wert) return c.fehler && c.fehler.schluessel !== 'haushalt.keine_rechte' ? <Abschnitt titel={t('haushalt.codes')} data-codes><p class="leise">{ungeladen(c.fehler)}</p></Abschnitt> : null
  if (!c.wert.length) return null
  // Zwei von einem Tag unterscheidet erst die Uhrzeit
  const vom = ({ erstellt_am: zeit }) => { const tag = tagVon(zeit); return (tag === heuteDatum() ? t('haushalt.code_heute') : fest(t('haushalt.code_vom', { tag: tagMonat(tag) }))) + (c.wert.filter(x => tagVon(x.erstellt_am) === tag).length > 1 ? ', ' + uhrText(zeit) : '') }
  return <Abschnitt titel={t('haushalt.codes')} unter={t('haushalt.codes_unter')} data-codes>
    <ul class="eintraege">{c.wert.map(x => <li key={x.id}><span id={'code-' + x.id}>{vom(x)}<small>{fest(t('haushalt.code_bis', { tag: tagNah(tagVon(x.laeuft_ab)) }))}</small></span>
      <Neben tun={(ev) => ziehen(x.id, ev)} laeuft={tat.laeuft && welcher === x.id} aria-describedby={'code-' + x.id}>{t('haushalt.zurueckziehen')}</Neben></li>)}</ul>
    <Meldung fehler={tat.fehler} /></Abschnitt>
}

/** Wer etwas von mir sieht, in einem Satz; frei: Antwort von GET /freigaben. */
function werSieht({ wert, fehler }) {
  if (!wert) return fehler ? ungeladen(fehler) : null
  // Dieselbe Rechnung wie auf den Seiten der Freigaben: Wer gerade nicht erreichbar ist, sieht nichts
  const geteilt = [...new Set(wert.freigaben.map(f => f.bereich))].map(id => teilung(wert, id)).filter(b => b.sehende.length), leute = [...new Map(geteilt.flatMap(b => b.sehende).map(f => [f.empfaenger, nameVon(f)])).values()]
  if (!geteilt.length) return t('haushalt.sehen_niemand')
  return geteilt.length === 1 && Object.hasOwn(fach.bereiche, geteilt[0].id) ? anzahl('haushalt.sehen', leute.length, { was: gross(bereichText(geteilt[0].id, 'was')), namen: namen(leute) }) : anzahl('haushalt.sehen_etwas', leute.length, { namen: namen(leute) })
}
/** „Tag von … ansehen“ gibt es für jede Person, die mir etwas freigegeben hat, auch für jemanden, dem ich als Admin helfe. */
function Freigegeben({ personen, frei }) {
  return <Abschnitt titel={t('haushalt.freigaben')} unter={t('haushalt.freigaben_unter')} data-freigaben>
    {!personen.wert && personen.fehler && <p class="leise">{t(personen.fehler.status === 0 ? 'haushalt.tage_unbekannt' : 'haushalt.tage_unklar')}</p>}
    <ul class="posten">{personen.wert?.map(p => <Posten key={p.id} href={`#person/${p.id}/start`} titel={t('haushalt.tag_ansehen', { name: p.name })} zusatz={t('haushalt.freigegeben', { was: namen(p.bereiche.map(b => b.name)) })} />)}
      <Posten href="#freigaben" titel={t('haushalt.freigeben')} zusatz={werSieht(frei)} data-freigeben /></ul></Abschnitt>
}
const Dieser = ({ children }) => <Abschnitt titel={t('haushalt.dieser')}><ul class="posten">{children}</ul></Abschnitt>
const NameZeile = ({ h, auf }) => <Posten tun={() => auf('name', { h })} titel={t('haushalt.name')} {...(langerName(h.name) ? { zusatz: h.name } : { angabe: h.name })} data-name />
const AustretenZeile = ({ h, auf }) => <Posten tun={() => auf('austreten', { h })} klasse="gefahr" titel={t('haushalt.austreten')} data-austreten />
const Weitere = ({ lage, auf, unter }) => <Abschnitt titel={t('haushalt.noch_einer')} unter={unter}><ul class="posten">
  <Posten href="#haushalt/beitreten" titel={t('haushalt.beitreten_code')} />
  {lage.liste.length < HOECHSTENS && <Posten tun={() => auf('name')} titel={t('haushalt.anlegen')} data-anlegen />}</ul></Abschnitt>

/** Der Hauptknopf „Jemanden einladen“ mit seinem Fehler; ohne Netz der Satz dazu. */
function Einladen({ h, lage, auf }) {
  const tat = useTat(lage), los = async () => { const r = await tat.tun(() => api(`/haushalte/${h.id}/einladungen`, { methode: 'POST' })); if (r) auf('code', { h, code: r.ergebnis }) }
  if (lage.ohneNetz) return <div class="daumen"><NurMitNetz was={t('haushalt.nur_netz.einladen')} /></div>
  return <div class="daumen"><Meldung fehler={mitSatz(tat.fehler, { 'fehler.zu_viele': t('haushalt.codes_zu_viele') })} /><Haupt tun={los} laeuft={tat.laeuft} data-einladen>{t('haushalt.einladen')}</Haupt></div>
}

// ---- Seiten ----
function Allein({ h, ich, lage, auf, einzeln }) {
  const { ohneNetz } = lage, personen = useVomServer('/personen', { immer: true, merken: true }), frei = useFreigaben()
  return <Seite {...rahmen(h, einzeln)}>
    {einzeln ? <Buehne><Titel>{t('haushalt.frage')}</Titel><p class="buehne-text">{t('fach.dann_teilt')}</p></Buehne>
      : <Buehne><p class="frage">{t('haushalt.noch_allein')}</p><Titel>{h.name}</Titel><p class="buehne-text">{t('fach.wenn_teilt')}</p></Buehne>}
    <Spalten links={<><Meldung fehler={lage.fehler} />
      {!ohneNetz && <Abschnitt titel={t('haushalt.deiner')} unter={lage.stand && t('haushalt.bisher_allein')}><ul class="posten">
        {einzeln && <Posten href="#haushalt/beitreten" titel={t('haushalt.beitreten_code')} zusatz={t('haushalt.beitreten_wann')} />}
        <NameZeile h={h} auf={auf} />{!einzeln && <AustretenZeile h={h} auf={auf} />}</ul></Abschnitt>}
      <Abschnitt titel={t('haushalt.so_einladen')}><ol class="route">
        <Halt marke="1" titel={t('haushalt.weg_code')} ebene="h3"><p>{t('haushalt.weg_code_text')}</p></Halt>
        <Halt marke="2" titel={t('haushalt.weg_eingeben')} ebene="h3"><p>{t('haushalt.weg_eingeben_text')}</p></Halt>
        <Halt marke="3" titel={t('haushalt.weg_zuzweit')} ebene="h3"><p>{t('haushalt.weg_zuzweit_text')}</p></Halt></ol></Abschnitt>
      {!ohneNetz && <OffeneCodes h={h} />}</>}
    rechts={<>{!ohneNetz && einzeln && personen.wert?.length > 0 && <Freigegeben personen={personen} frei={frei} />}<Geteilt betreiber /></>} />
    <Einladen h={h} lage={lage} auf={auf} />
  </Seite>
}

/** Ein Haushalt mit anderen. Eintragen und Ansehen gelten je Person, nicht je Haushalt: Bei mehreren stehen sie nur in der Übersicht. */
function Einer({ h, ich, lage, auf, einzeln }) {
  const { ohneNetz } = lage, darf = h.rolle === 'verwalter', leute = andere(h, ich.id), antrag = meinAntrag(h, ich.id), v = verwalter(h, ich.id)
  return <Seite {...rahmen(h, einzeln)}>
    <Buehne>{leute.length > 0 && <p class="frage">{t('haushalt.teilst_mit', { name: h.name })}</p>}<Titel>{leute.length ? wer(leute) : h.name}</Titel><p class="leise buehne-fuss">{t('fach.teilt_kurz')}</p></Buehne>
    <Spalten links={<><Meldung fehler={lage.fehler} />
      {antrag && <Abschnitt titel={t('haushalt.antrag_titel')} data-antrag><ol class="route">
        <Halt stand="fertig" titel={t('haushalt.antrag_gestellt')} ebene="h3"><p>{fest(gross(amTag(tagVon(antrag.am))))}</p></Halt>
        <Halt marke="2" stand="jetzt" titel={t('haushalt.antrag_warten')} ebene="h3"><p>{fest(verwalterSatz('haushalt.antrag_bis', v, { tag: tagNah(tagVon(antrag.bis)) }))}</p></Halt>
        <Halt marke="3" titel={t('haushalt.antrag_wirst')} ebene="h3"><p>{verwalterSatz('haushalt.antrag_wenn', v)}</p></Halt></ol></Abschnitt>}
      <Mitglieder h={h} ich={ich} auf={darf && !ohneNetz ? auf : null} />
      {einzeln && <FuerMich ohneNetz={ohneNetz} />}
      {darf && !ohneNetz && <OffeneCodes h={h} />}</>}
    rechts={ohneNetz ? <Geteilt /> : <>{einzeln && <Ansehen />}
      <Dieser>{darf && <NameZeile h={h} auf={auf} />}{!darf && !antrag && <Posten tun={() => auf('antrag', { h })} titel={t('haushalt.verwalter_werden')} zusatz={verwalterSatz('haushalt.verwalter_wann', v)} data-antrag-stellen />}<AustretenZeile h={h} auf={auf} /></Dieser>
      {einzeln && <Weitere lage={lage} auf={auf} unter={t('haushalt.noch_einer_wozu')} />}</>} />
    {darf ? <Einladen h={h} lage={lage} auf={auf} /> : ohneNetz && <div class="daumen"><NurMitNetz was={t('haushalt.nur_netz.aendern')} /></div>}
  </Seite>
}
const FuerMich = ({ ohneNetz }) => <Eintragen e={useEintragen(useFreigaben())} gesperrt={ohneNetz} />
const Ansehen = () => <Freigegeben personen={useVomServer('/personen', { immer: true, merken: true })} frei={useFreigaben()} />

function Uebersicht({ ich, lage, auf }) {
  const { liste, ohneNetz } = lage, vorgabe = liste.find(h => h.vorgabe && !h.ruht), aktive = liste.filter(h => !h.ruht)
  const zusatz = (h) => { const mit = mitWem(h, ich), wartet = werWartet(h); return h.ruht ? <Wartend /> : <>{mit}{mit && wartet && '\u00a0· '}{wartet && <span class="warnung">{wartet}</span>}</> }
  return <Seite titel={t('nav.haushalt')} zurueck="mehr">
    <Buehne>{vorgabe ? <><p class="frage">{t('fach.neues_in')}</p><Titel>{vorgabe.name}</Titel></> : <Titel>{t('haushalt.wartet')}</Titel>}
      {!ohneNetz && aktive.length > (vorgabe ? 1 : 0) && <button type="button" class="textknopf" onClick={() => auf('vorgabe')} data-vorgabe>{t('haushalt.anderen_waehlen')}</button>}</Buehne>
    <Spalten links={<><Meldung fehler={lage.fehler} /><Abschnitt titel={t('haushalt.deine')}><ul class="posten">
      {liste.map(h => <Posten key={h.id} href={'#haushalt/' + h.id} titel={h.name} zusatz={zusatz(h)} angabe={h.ruht ? null : rolleWort(h.rolle)} data-haushalt={h.id} />)}</ul></Abschnitt>
      <FuerMich ohneNetz={ohneNetz} /></>}
    rechts={ohneNetz ? <Geteilt /> : <><Ansehen /><Weitere lage={lage} auf={auf} unter={t('haushalt.hoechstens')} /></>} />
    {ohneNetz && <div class="daumen"><NurMitNetz was={t('haushalt.nur_netz.aendern')} /></div>}
  </Seite>
}

/** Nach einer Sicherung wartet meine Mitgliedschaft. Wer dort verwaltet, weiß das Gerät nicht. */
const Wartet = ({ h, lage, auf, einzeln }) => <Seite {...rahmen(h, einzeln)}>
  <Buehne><p class="frage">{t('haushalt.wartet_wo', { name: h.name })}</p><Titel>{t('haushalt.wartet')}</Titel><p class="buehne-text">{t('haushalt.wartet_text')}</p></Buehne>
  <Spalten links={<><Meldung fehler={lage.fehler} /><Abschnitt titel={t('haushalt.wie_weiter')}><ol class="route">
    <Halt stand="fertig" titel={t('haushalt.wieder_da')} ebene="h3"><p>{t('haushalt.wieder_da_text')}</p></Halt>
    <Halt marke="2" stand="jetzt" titel={t('haushalt.wirst_bestaetigt')} ebene="h3"><p>{t('haushalt.wirst_bestaetigt_text')}</p></Halt>
    <Halt marke="3" titel={t('haushalt.teilt_wieder')} ebene="h3"><p>{t('haushalt.teilt_wieder_text')}</p></Halt></ol></Abschnitt></>}
  rechts={<><Wissen titel={t('haushalt.bis_dahin')} zeilen={[[t('fach.gemeinsames'), t('fach.gemeinsames_wartet')], [t('haushalt.eigener_tag'), t('haushalt.eigener_tag_text')]]} />
    {!lage.ohneNetz && <Dieser><AustretenZeile h={h} auf={auf} /></Dieser>}</>} />
  {lage.ohneNetz && <div class="daumen"><NurMitNetz was={t('haushalt.nur_netz.aendern')} /></div>}
</Seite>

/** Nach einer Sicherung warten alle anderen auf mich. Austreten fehlt hier: Solange sie warten, kann niemand übernehmen. */
function Bestaetigen({ h, ich, lage, auf, einzeln }) {
  const [gewaehlt, setGewaehlt] = useState([]), tat = useTat(lage), { ohneNetz } = lage, wen = h.ruhende.filter(m => gewaehlt.includes(m.id)), frage = t('haushalt.wer_noch', { name: h.name })
  return <Seite {...rahmen(h, einzeln)}>
    <Buehne><Titel>{frage}</Titel><p class="buehne-text">{t('haushalt.wer_noch_text')}</p></Buehne>
    {!ohneNetz && <div class="eingabe" id="wer"><Zeilenwahl art="checkbox" name="bestaetigen" legende={frage} werte={h.ruhende.map(m => ({ wert: m.id, name: m.name, an: gewaehlt.includes(m.id) }))}
      setzen={(id, ja) => setGewaehlt(l => (ja ? [...l, id] : l.filter(x => x !== id)))} /><p class="leise klein">{t('haushalt.wer_noch_rest')}</p></div>}
    <div class="daumen">{ohneNetz ? <NurMitNetz was={t('haushalt.nur_netz.bestaetigen')} /> : <><Meldung fehler={tat.fehler} />
      <Haupt tun={() => bestaetigen(tat, h, wen)} laeuft={tat.laeuft} fehlt={!wen.length && t('haushalt.erst_person')} zeigen={() => zurFrage('wer')}>{wen.length > 0 && t('haushalt.bestaetigen', { namen: wer(wen) })}</Haupt></>}</div>
    <Spalten links={<><Meldung fehler={lage.fehler} />{ohneNetz && <Mitglieder h={h} ich={ich} />}
      <Wissen titel={t('haushalt.bis_bestaetigt')} zeilen={[[t('haushalt.die_anderen'), t('fach.andere_warten')], [t('haushalt.fuer_dich'), t('haushalt.fuer_dich_text')]]} /></>}
    rechts={!ohneNetz && <Dieser><NameZeile h={h} auf={auf} /><Posten tun={() => (h.ruhende.length === 1 ? auf('entfernen', { h, p: h.ruhende[0] }) : auf('wen', { h }))} klasse="gefahr" titel={t('haushalt.jemanden_entfernen')} data-entfernen /></Dieser>} />
  </Seite>
}
