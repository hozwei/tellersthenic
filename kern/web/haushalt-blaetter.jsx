// Haushalt, die Blätter: Code, Name, ein Mitglied, entfernen, noch dabei?, wohin Neues kommt, Antrag, austreten. Jedes bleibt offen, bis die Person es schließt
// oder die Aktion gelungen ist; ein Fehler steht über dem Knopf. h und p sind der letzte bekannte Stand, auch wenn der Abgleich inzwischen etwas anderes sagt.
import { useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { Feld, Hinweis, Meldung } from './teile.jsx'
import { Abschnitt, Blatt, Halt, Posten, Wahl, Zeilenwahl, fest, melden, useVomServer } from './seite.jsx'
import { Haupt, Neben, Still, fehlerMelden, jaNein, mitStand, namen, useSofort, zurFrage } from './bausteine.jsx'
import { uuid7 } from './speicher.js'
import { anzahl, tagNah, tagVon } from './worte.js'
import { korbLeeren, useAngelegt, useTat } from './haushalt-stand.js'
import { alle, andere, danachEigener, inWorten, kurz, mitSatz, nachfolgeNoetig, ohneAnderen, verwalter, verwalterSatz, zielDerKopie } from './haushalt-regeln.js'

const namenVon = (personen) => personen.map(p => p.name)
/** Kurze Aufzählung von Personen: „Ben, Mia, Tom und 5 weitere“. */
export const wer = (personen) => namen(kurz(namenVon(personen)))
const pfad = (h, rest = '') => `/haushalte/${h.id}${rest}`
const mitgliedVon = (liste, h, p) => liste.find(x => x.id === h.id)?.mitglieder?.find(m => m.id === p.id)
const weg = (h, p) => (liste) => { const x = liste.find(y => y.id === h.id); return !!x && !x.ruht && !alle(x).some(m => m.id === p.id) }

/** Neuer Code: nur einmal zu sehen, deshalb schließt nur „Fertig“. Er steht nur im Arbeitsspeicher. */
export function CodeBlatt({ h, code, zu }) {
  const { wert: anmeldung } = useVomServer('/anmeldung/optionen', { merken: true }), [stand, setStand] = useState(null)
  const kopieren = async () => { try { await navigator.clipboard.writeText(code.code); setStand('ok') } catch { setStand('fehler') } }
  return <Blatt bleibt titel={t('haushalt.code_titel', { name: h.name })} zu={zu} fuss={(schliessen) => <>
    {stand && <Hinweis key={stand} art={stand}>{t(stand === 'ok' ? 'haushalt.kopiert' : 'haushalt.kopieren_nicht')}</Hinweis>}
    <Haupt tun={kopieren} data-kopieren>{t('haushalt.kopieren')}</Haupt><Still tun={schliessen}>{t('allgemein.fertig')}</Still></>}>
    <code class="codetext" data-code>{code.code}</code>
    <p>{fest(t('haushalt.code_einmal', { tag: tagNah(tagVon(code.laeuft_ab)) }))}</p>
    <Abschnitt titel={t('haushalt.so_weiter')}><ol class="route">
      <Halt klein marke="1" titel={t('haushalt.weitergeben')} ebene="h3"><p>{t('haushalt.weitergeben_text')}</p></Halt>
      <Halt klein marke="2" titel={t('haushalt.eingeben')} ebene="h3"><p>{t('haushalt.eingeben_text')}{anmeldung && ' ' + (anmeldung.oidc ? t('haushalt.konto_anbieter', { name: anmeldung.oidc.name }) : t('haushalt.konto_admin'))}</p></Halt></ol></Abschnitt>
  </Blatt>
}

/**
 * Haushalt anlegen oder, mit h, umbenennen. Es zählt der Name beim Öffnen: Ist er im Feld unverändert, geht nichts hinaus, auch wenn ihn inzwischen jemand
 * geändert hat; sonst sagt das Blatt, wie der Haushalt jetzt heißt. Die Kennung eines neuen vergibt das Blatt einmal: Kam ein Versuch an und nur seine
 * Antwort nicht, meint der nächste denselben Haushalt, auch unter einem anderen Namen.
 */
export function NameBlatt({ h, lage, zu }) {
  const [anfang] = useState(() => ({ id: h?.id ?? uuid7(), name: h?.name ?? '' })), [name, setName] = useState(anfang.name), tat = useTat(lage), sauber = name.trim(), vorgabe = lage.liste.find(x => x.vorgabe)
  const umbenennen = () => api(pfad(anfang), { methode: 'PATCH', daten: { name: sauber } })
  const anlegen = async () => { const r = await api('/haushalte', { methode: 'POST', daten: { id: anfang.id, name: sauber } }); if (r.name !== sauber) await umbenennen() }
  const sichern = async (ev) => {
    ev.preventDefault()
    if (h && sauber === anfang.name) return zu()
    if (await tat.tun(h ? umbenennen : anlegen, (liste) => liste.some(x => x.id === anfang.id && x.name === sauber))) { zu(); if (!h) melden(t('haushalt.angelegt', { name: sauber })) }
  }
  return <Blatt titel={t(h ? 'haushalt.name_euer' : 'haushalt.name_frage')} zu={zu} fuss={<>{h && ![anfang.name, sauber].includes(h.name) && <Hinweis data-heisst>{t('haushalt.heisst_jetzt', { name: h.name })}</Hinweis>}<Meldung fehler={tat.fehler} />
    <Haupt type="submit" form="haushalt-name" laeuft={tat.laeuft} fehlt={!sauber && t('haushalt.erst_name')} zeigen={() => zurFrage('haushalt-name')}>{t(h ? 'haushalt.speichern' : 'haushalt.anlegen_los')}</Haupt></>}>
    <form id="haushalt-name" onSubmit={sichern} class="gruppe-eng"><Feld label={t('haushalt.name')} name="name" value={name} maxLength={60} autocomplete="off" onInput={e => setName(e.currentTarget.value)} /></form>
    {!h && <p class="leise">{t('haushalt.anlegen_text')}{vorgabe && ' ' + t('fach.neues_weiter', { name: vorgabe.name })}</p>}</Blatt>
}

/** Ein bestätigtes Mitglied: Die Rolle gilt mit dem Tipp. */
export function PersonBlatt({ h, p, lage, zu, auf }) {
  const s = useSofort(lage.stand, { schicken: (_, rolle) => api(pfad(h, '/mitglieder/' + p.id), { methode: 'PATCH', daten: { rolle } }), laden: lage.neuLaden, zeigt: (liste, _, rolle) => mitgliedVon(liste, h, p)?.rolle === rolle }), jetzt = s.wahl.rolle ?? p.rolle
  return <Blatt titel={p.name} zu={zu} fuss={(schliessen) => <><Meldung fehler={s.fehler} /><Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt></>}>
    <div class="gruppe-eng"><p>{t('haushalt.rolle_frage', { name: p.name })}</p>
      <Zeilenwahl name="rolle" legende={t('haushalt.rolle_von', { name: p.name })} setzen={(rolle) => s.setzen('rolle', rolle)} werte={['mitglied', 'verwalter'].map(r => ({ wert: r, name: t('haushalt.rolle.' + r), zusatz: t(r === 'mitglied' ? 'fach.rolle_mitglied' : 'haushalt.rolle_verwalter_text'), an: jetzt === r }))} />
      <ul class="posten"><Posten tun={() => auf('entfernen', p)} klasse="gefahr" titel={t('haushalt.entfernen', { name: p.name })} data-entfernen /></ul></div>
  </Blatt>
}

/** Rückgängig geht das nicht, die Person müsste neu beitreten: deshalb eine Rückfrage. */
export function EntfernenBlatt({ h, p, ich, lage, zu }) {
  const [auch, setAuch] = useState(false), tat = useTat(lage), a = useAngelegt(h.id, p.id, { alles: true }), was = a.stand === 'da' ? inWorten(a.zahlen) : null, name = p.name
  const los = async () => { if (await tat.tun(() => api(pfad(h, '/mitglieder/' + p.id), { methode: 'DELETE', daten: { angelegtes_loeschen: auch && was?.length !== 0 } }), weg(h, p))) { zu(); melden(anzahl('haushalt.entfernt', 1, { namen: name })) } }
  return <Blatt titel={t('haushalt.entfernen_frage', { name })} zu={zu} klasse="blatt-frage" fuss={(schliessen) => <><Meldung fehler={tat.fehler} />
    <Neben tun={schliessen} data-nein>{t('allgemein.abbrechen')}</Neben><Neben gefahr tun={los} laeuft={tat.laeuft} data-ja>{t('haushalt.entfernen', { name })}</Neben></>}>
    <p>{t('fach.entfernen_sieht', { name })}{ohneAnderen(lage.liste, h, ich.id, [p]).length > 0 && ' ' + t('haushalt.freigaben_enden_euch', { name })}</p>
    <p>{t(a.kopie ? 'fach.entfernen_kopie' : 'haushalt.hinweis_nur', { name })}</p>
    {was?.length !== 0 && <Zeilenwahl art="checkbox" name="loeschen" legende={t('haushalt.loeschen_legende', { name })} setzen={(_, an) => setAuch(an)}
      werte={[{ wert: 'ja', name: t('haushalt.loeschen_haken', { name }), zusatz: was ? t('haushalt.loeschen_zahl', { was: namen(was) }) : t('haushalt.loeschen_ohne'), an: auch }]} />}
  </Blatt>
}
/** Wen von denen, die auf Bestätigung warten? */
export const WenBlatt = ({ h, zu, auf }) => <Blatt titel={t('haushalt.entfernen_wen_frage')} zu={zu}>
  <ul class="posten">{(h.ruhende ?? []).map(p => <Posten key={p.id} titel={p.name} zusatz={t('haushalt.wartet')} tun={() => auf('entfernen', p)} data-mitglied={p.id} />)}</ul></Blatt>

/** Wer nach einer Sicherung noch wartet: bestätigen oder entfernen. Das X lässt es, wie es ist. */
export function NochDabeiBlatt({ h, p, lage, zu, auf }) {
  const tat = useTat(lage), name = p.name
  const los = async () => { if (await bestaetigen(tat, h, [p])) zu() }
  return <Blatt titel={t('haushalt.noch_dabei_frage', { name })} zu={zu} fuss={<><Meldung fehler={tat.fehler} /><Neben gefahr tun={() => auf('entfernen', p)}>{t('haushalt.entfernen', { name })}</Neben>
    <Haupt tun={los} laeuft={tat.laeuft}>{t('haushalt.bestaetigen', { namen: name })}</Haupt></>}><p>{t('fach.noch_dabei', { name })}</p></Blatt>
}
/** Wartende Mitglieder bestätigen, hier und auf der Seite „Wer gehört noch dazu?“. Wer inzwischen gegangen ist, ist nicht bestätigt: Der Streifen sagt beides. */
export async function bestaetigen(tat, h, personen) {
  const r = await tat.tun(() => api(pfad(h, '/bestaetigen'), { methode: 'POST', daten: { personen: personen.map(p => p.id) } }), (liste) => { const x = liste.find(y => y.id === h.id); return !!x && !personen.some(p => x.ruhende?.some(m => m.id === p.id)) })
  if (!r) return false
  // Ging die Antwort verloren, sagt es die Liste
  const da = (p) => (r.ergebnis.dabei ? r.ergebnis.dabei.includes(p.id) : !!mitgliedVon(r.stand, h, p)), satz = (schluessel, l) => l.length > 0 && anzahl(schluessel, l.length, { namen: wer(l) })
  melden([satz('haushalt.bestaetigt', personen.filter(da)), satz('haushalt.entfernt', personen.filter(p => !da(p)))].filter(Boolean).join('. '))
  return true
}

/** Wohin Neues kommt: gilt mit dem Tipp. Was daraus wurde, sagt der Streifen, wenn das Blatt zu ist: Darüber sähe man ihn nicht. */
export function VorgabeBlatt({ ich, lage, zu }) {
  const vorgabe = (liste) => liste.find(h => h.vorgabe)?.id, schicken = (_, id) => api(`/haushalte/${id}/vorgabe`, { methode: 'PUT' }), zeigt = (liste, _, id) => vorgabe(liste) === id
  const [vorher] = useState(() => vorgabe(lage.liste)), s = useSofort(lage.stand, { schicken, laden: lage.neuLaden, zeigt }), offen = lage.liste.filter(h => !h.ruht), jetzt = s.wahl.vorgabe ?? vorgabe(lage.liste)
  const zurueck = async () => { const { fehler } = await mitStand(() => schicken(null, vorher), lage.neuLaden, (liste) => zeigt(liste, null, vorher)); if (fehler) fehlerMelden(fehler) }
  const schluss = async () => {
    zu()
    const id = await s.fertig(), neu = offen.find(h => h.id === id)
    if (neu && id !== vorher) melden(t('fach.neues_jetzt', { name: neu.name }), vorher && zurueck)
  }
  return <Blatt titel={t('fach.neues_frage')} zu={schluss} fuss={(schliessen) => <><Meldung fehler={s.fehler} /><Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt></>}>
    <Zeilenwahl name="vorgabe" legende={t('fach.neues_frage')} setzen={(id) => s.setzen('vorgabe', id)} werte={offen.map(h => ({ wert: h.id, name: h.name, zusatz: dort(h, ich), an: jetzt === h.id }))} />
    <p class="leise">{t('fach.neues_auch')}</p></Blatt>
}
/** „Mia wartet auf Bestätigung“; false, wenn niemand wartet. */
export const werWartet = (h) => h.ruhende?.length > 0 && anzahl('haushalt.wartet_name', h.ruhende.length, { namen: wer(h.ruhende) })
/** „Mit Ben und Mia“ oder „Nur du“; false, wenn dort außer mir nur jemand wartet. */
export const mitWem = (h, ich) => { const a = andere(h, ich.id); return a.length ? t('haushalt.mit', { namen: wer(a) }) : !h.ruhende?.length && t('haushalt.nur_du') }
/** Beides als ein Satz: „Mit Ben · Mia wartet auf Bestätigung“. */
const dort = (h, ich) => fest([mitWem(h, ich), werWartet(h)].filter(Boolean).join(' · '))

export function AntragBlatt({ h, ich, lage, zu }) {
  const tat = useTat(lage), v = verwalter(h, ich.id), s = (k, werte) => verwalterSatz(k, v, werte)
  const los = async () => { if (await tat.tun(() => api(pfad(h, '/antrag'), { methode: 'POST' }), (liste) => liste.find(x => x.id === h.id)?.antrag?.person === ich.id)) zu() }
  return <Blatt titel={t('haushalt.antrag_frage')} zu={zu} fuss={<><Meldung fehler={mitSatz(tat.fehler, { 'haushalt.verwalter_da': s('haushalt.antrag_nicht') })} /><Haupt tun={los} laeuft={tat.laeuft}>{t('haushalt.antrag_stellen')}</Haupt></>}>
    <p>{s('haushalt.antrag_text')}</p>
    <ol class="route">
      <Halt klein marke="1" titel={t('haushalt.antrag_du')} ebene="h3"><p>{s('haushalt.antrag_hinweis')}</p></Halt>
      <Halt klein marke="2" titel={t('haushalt.antrag_warten')} ebene="h3"><p>{s('haushalt.antrag_frist')}</p></Halt>
      <Halt klein marke="3" titel={t('haushalt.antrag_wirst')} ebene="h3"><p>{s('haushalt.antrag_bleibt')}</p></Halt></ol>
  </Blatt>
}

/** Was mit dem Haushalt verschwindet, wenn dort niemand bleibt. a: aus useAngelegt; mit: Kommt mit, was ich angelegt habe? */
export function Verlust({ a, mit }) {
  if (a.kopie && !mit) {
    const teile = a.stand === 'da' ? [...inWorten(a.zahlen), ...(a.rest ? [t('fach.liste')] : [])] : null, eins = teile?.length === 1 && !a.rest && a.zahlen.some(([, n]) => n === 1)
    return <Hinweis art="fehler" data-verlust>{teile ? t(eins ? 'haushalt.verloren_1' : 'haushalt.verloren_n', { was: namen(teile) }) : t('fach.verloren')}</Hinweis>
  }
  return a.rest ? <Hinweis data-verlust>{t('fach.liste_bleibt')}</Hinweis> : null
}
/**
 * Austreten. Verwaltet sonst niemand, suche ich hier aus, wer es tut: Rolle und Austritt gelten beim Server zusammen. Wer auf Bestätigung wartet, bekommt
 * keine Kopien. Wer allein ist, löst den Haushalt auf; mitnehmen geht dann nur, wenn es schon einen anderen eigenen gibt. Gehen die anderen, solange das
 * Blatt offen ist, kann es sein, dass Austreten nichts mehr änderte oder niemand mehr übernehmen kann: Dann sagt es das und schließt nur noch.
 */
export function AustretenBlatt({ h, ich, lage, zu }) {
  const [folgt, setFolgt] = useState(null), [mit, setMit] = useState(null), [auchNoetig, setAuchNoetig] = useState(false), tat = useTat(lage), a = useAngelegt(h.id, ich.id)
  const mitglieder = andere(h, ich.id), bleiben = alle(h).filter(m => m.id !== ich.id), allein = !h.ruht && !bleiben.length, ziel = zielDerKopie(lage.liste, h, ich.id)
  const nachfolge = mitglieder.length > 0 && (nachfolgeNoetig(h, ich.id) || auchNoetig), person = mitglieder.find(m => m.id === folgt), fragen = !h.ruht && a.kopie && (!allein || !!ziel)
  const gehtNicht = h.ruht || mitglieder.length ? null : !allein ? h.rolle === 'verwalter' && 'haushalt.austreten_wartende' : lage.liste.every(x => x.id === h.id) && 'haushalt.austreten_einziger'
  const enden = ohneAnderen(lage.liste, h, ich.id), fehlt = nachfolge && !person ? ['nachfolge', t('haushalt.erst_person')] : fragen && !mit ? ['rezepte', t('fach.mitnehmen_erst')] : null, was = a.stand === 'da' ? inWorten(a.zahlen) : null
  const los = async () => {
    const ja = await tat.tun(async () => {
      await korbLeeren(fragen && mit === 'ja' ? h.id : null)
      try { return await api(pfad(h, '/austreten'), { methode: 'POST', daten: { mitnehmen: fragen && mit === 'ja', ...(nachfolge && { nachfolge: person.id }) } }) } catch (e) { if (e.schluessel === 'haushalt.letzter_verwalter') setAuchNoetig(true); throw e }
    }, (liste) => !liste.some(x => x.id === h.id))
    if (!ja) return
    zu(); melden(t('haushalt.ausgetreten', { name: h.name }))
    if (location.hash === '#haushalt/' + h.id) location.replace('#haushalt')
  }
  const saetze = {
    'haushalt.kein_platz': t('fach.kein_platz_austritt', { name: ziel?.name ?? t('haushalt.neuer', { name: ich.anzeigename }) }),
    ...(nachfolge && person && { 'haushalt.letzter_verwalter': t('haushalt.nachfolge_nicht', { name: person.name }) }), 'person.unbekannt': t(mitglieder.length ? 'haushalt.nachfolge_weg' : 'haushalt.nachfolge_niemand')
  }
  if (gehtNicht) return <Blatt titel={t('haushalt.austreten_frage', { name: h.name })} zu={zu} fuss={(schliessen) => <Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt>}><p role="alert" data-geht-nicht>{t(gehtNicht)}</p></Blatt>
  return <Blatt titel={t('haushalt.austreten_frage', { name: h.name })} zu={zu} fuss={<><Meldung fehler={mitSatz(tat.fehler, saetze)} />
    {allein && (!fragen || mit) && <Verlust a={a} mit={mit === 'ja'} />}
    <Haupt tun={los} laeuft={tat.laeuft} fehlt={fehlt?.[1]} zeigen={() => zurFrage(fehlt[0])}>{t('haushalt.austreten')}</Haupt></>}>
    <p>{[h.ruht ? t('fach.austreten_wartet') : allein ? t('fach.austreten_allein', { name: h.name }) : t('fach.austreten_bleibt', { namen: wer(bleiben) }),
      enden.length > 0 && (enden.length === bleiben.length ? t('haushalt.freigaben_enden_alle') : t('haushalt.freigaben_enden', { namen: wer(enden) })),
      danachEigener(lage.liste, h, ich.id, fragen && mit === 'ja') && t('haushalt.wieder_eigener')].filter(Boolean).join(' ')}</p>
    {nachfolge && <Abschnitt id="nachfolge" titel={t('haushalt.nachfolge_frage', { name: h.name })} unter={t('haushalt.nachfolge_unter')}>
      <Zeilenwahl name="nachfolge" legende={t('haushalt.nachfolge_frage', { name: h.name })} setzen={setFolgt} werte={mitglieder.map(m => ({ wert: m.id, name: m.name, an: folgt === m.id }))} /></Abschnitt>}
    {fragen && <Abschnitt id="rezepte" titel={t('fach.mitnehmen_frage')} unter={was ? t('fach.mitnehmen_austritt', { was: namen(was) }) : t('fach.mitnehmen_austritt_offen')}>
      <Wahl name="mitnehmen" legende={t('fach.mitnehmen_frage')} werte={jaNein()} wert={mit} setzen={setMit} /></Abschnitt>}
  </Blatt>
}
