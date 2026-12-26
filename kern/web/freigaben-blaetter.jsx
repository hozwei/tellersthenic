// Blätter zu „Was festgehalten und geteilt wird“ (freigaben.jsx): für jemanden freigeben oder Hilfe holen, eine Freigabe ansehen, ihre Dauer ändern,
// sie beenden, ältere Zugriffe, alle Einträge eines Bereichs löschen. Jedes meldet seinen Fehler selbst; was danach gilt, sagt die Seite.
import { useState } from 'preact/hooks'
import { t } from './sprache.js'
import { Abschnitt, Blatt, Posten, Wahl, Zeilenwahl, fest } from './seite.jsx'
import { Feld, Hinweis, Meldung } from './teile.jsx'
import { Haupt, Neben, Wissen, useHandeln } from './bausteine.jsx'
import { anzahl, heuteDatum, namen } from './worte.js'
import { TAG_MAX, bereichText, dauerAngabe, dauerFehlt, dauerSatz, felderNamen, folgeSatz, letzterTag, mitNotizen, nameVon, satzVon, seitWann, wann, wirdGeprueft, zugriffWort } from './teilen.js'

/** Ein Tipp auf „Erst …“ führt zu der Eingabe, die fehlt. */
const hin = (name) => () => document.querySelector(`dialog[open] input[name=${name}]`)?.focus()
/** Eine Zeile ohne Pfeil, weil dort nichts zu tippen ist; steht zwischen den Posten in derselben Liste. */
export const Ruhig = ({ titel, zusatz, angabe, klasse, ...rest }) => <li {...rest}><p class={'posten-ruhig' + (klasse ? ' ' + klasse : '')}><span>{titel}{zusatz && <small>{zusatz}</small>}</span>{angabe && <span class="angabe">{angabe}</span>}</p></li>

/** Was jemand sieht und was nicht: der Satz des Fachs, dazu die Felder, die der Server hinauslässt. umfang: {felder, mit_notizen, textfassung} */
function Sicht({ titel, id, stand, umfang }) {
  const einzeln = felderNamen(stand, id, 'sehen', umfang), notizen = mitNotizen(stand, id), nicht = bereichText(id, 'nicht')
  return <Wissen titel={titel} data-sicht zeilen={[
    [t('freigaben.dabei'), bereichText(id, 'sieht') + (notizen && umfang.mit_notizen ? ' ' + t('freigaben.dazu_notizen') : '')],
    ...(einzeln.length ? [[t('freigaben.im_einzelnen'), namen(einzeln)]] : []),
    [t('freigaben.nicht_dabei'), notizen && !umfang.mit_notizen ? t('freigaben.ohne_notizen', { nicht }) : nicht]]} />
}
/**
 * Wie lange, mit dem Ende in Worten. „Datum“ öffnet ein Feld für den letzten Tag, er zählt ganz mit. hilfe: höchstens
 * 7 Tage; f: die Freigabe, deren Dauer sich ändert, dann heißt schon das Blatt so.
 */
function Dauer({ w, setzen, hilfe, f }) {
  const werte = hilfe ? [1, 3, 7] : [7, 30], wort = (n) => [String(n), anzahl('freigaben.tage', n)], frage = t('freigaben.wie_lange')
  return <Abschnitt titel={f ? null : frage}>
    <Wahl name="dauer" legende={frage} werte={[...werte.map(wort), ...(hilfe ? [] : [['tag', t('freigaben.datum')], ['immer', t('freigaben.dauerhaft')]])]} wert={w.dauer} setzen={dauer => setzen({ dauer })} />
    {w.dauer === 'tag' && <Feld label={t('freigaben.letzter_tag')} type="date" name="tag" min={heuteDatum()} max={TAG_MAX} value={w.tag} onInput={e => setzen({ tag: e.currentTarget.value })} />}
    {!dauerFehlt(w.dauer, w.tag) && <p class="leise klein" data-ende>{fest(dauerSatz(w.dauer, w.tag, wirdGeprueft(w, f), f?.bis))}</p>}</Abschnitt>
}
const Notizen = ({ w, setzen }) => <Zeilenwahl art="checkbox" name="notizen" legende={t('freigaben.notizen')} setzen={(_, notizen) => setzen({ notizen })} werte={[{ wert: 'an', name: t('freigaben.notizen'), zusatz: t('freigaben.notizen_text'), an: w.notizen }]} />
/** Was an der Dauer fehlt: [Aufschrift des Knopfs, Feld]. */
const dauerErst = (w) => ({ dauer: [t('freigaben.erst_dauer'), 'dauer'], tag: [t('freigaben.erst_tag'), 'tag'] })[dauerFehlt(w.dauer, w.tag)] ?? []

/**
 * Für jemanden freigeben, oder mit hilfe einen Admin kurz mitsehen lassen: höchstens 7 Tage, deshalb ohne neue Anmeldung. personen: wen man noch wählen
 * kann; schon: wer es schon sieht. Nichts ist vorgewählt, bei der Hilfe nur der kürzeste Zeitraum. wahl: {empfaenger, dauer, tag, notizen}, um nach
 * einem Fehler weiterzumachen; geben(wahl) gibt frei und wirft, was hier stehen soll.
 */
export function GebenBlatt({ id, stand, personen, schon, hilfe = false, wahl, fehler: anfang, geben, zu }) {
  const [w, setW] = useState({ empfaenger: null, dauer: hilfe ? '1' : null, tag: '', notizen: false, ...wahl }), setzen = (x) => setW(alt => ({ ...alt, ...x })), a = useHandeln(anfang)
  const wer = personen.find(p => p.id === w.empfaenger), titel = t(hilfe ? 'freigaben.wer_hilft' : 'freigaben.fuer_wen'), [fehlt, wo] = !wer ? [t('freigaben.erst_person'), 'wer'] : dauerErst(w)
  return <Blatt titel={titel} zu={zu} fuss={<><Meldung fehler={a.fehler} /><Haupt fehlt={fehlt} zeigen={hin(wo)} laeuft={a.laeuft} tun={() => a.handeln(() => geben({ ...w, name: wer.name, textfassung: stand.textfassung }))} data-geben>{t('freigaben.fuer', { name: wer?.name })}</Haupt></>}>
    {hilfe && <p class="leise">{bereichText(id, 'hilfe')}</p>}
    <Zeilenwahl name="wer" legende={titel} setzen={empfaenger => setzen({ empfaenger })} werte={personen.map(p => ({ wert: p.id, name: p.name, zusatz: hilfe && t('freigaben.admin_text'), an: w.empfaenger === p.id }))} />
    {schon?.length > 0 && <p class="leise klein">{anzahl('freigaben.sieht_schon', schon.length, { namen: namen(schon) })}</p>}
    <Dauer w={w} setzen={setzen} hilfe={hilfe} />
    {mitNotizen(stand, id) && <Notizen w={w} setzen={setzen} />}
    <Sicht titel={t('freigaben.was_dann', { name: wer?.name ?? t(hilfe ? 'freigaben.der_admin' : 'freigaben.die_person') })} id={id} stand={stand} umfang={{ mit_notizen: w.notizen, textfassung: stand.textfassung }} />
  </Blatt>
}

/** Dauer einer bestehenden Freigabe, bei Bereichen mit Notizen auch der Haken dazu. Was gerade gilt, ist gewählt. aendern(wahl) wie geben. */
export function DauerBlatt({ f, stand, wahl, fehler: anfang, aendern, zu }) {
  const jetzt = { dauer: f.hilfe ? null : f.bis ? 'tag' : 'immer', tag: f.bis && !f.hilfe ? letzterTag(f.bis) : '', notizen: f.mit_notizen }
  const [w, setW] = useState({ ...jetzt, ...wahl }), setzen = (x) => setW(alt => ({ ...alt, ...x })), a = useHandeln(anfang), [fehlt, wo] = dauerErst(w)
  // Unverändert ist nichts zu senden
  const gleich = w.dauer === jetzt.dauer && w.notizen === jetzt.notizen && (w.dauer !== 'tag' || w.tag === jetzt.tag)
  return <Blatt titel={t('freigaben.wie_lange')} zu={zu} fuss={(schliessen) => <><Meldung fehler={a.fehler} /><Haupt fehlt={fehlt} zeigen={hin(wo)} laeuft={a.laeuft} tun={() => (gleich ? schliessen() : a.handeln(() => aendern(w)))} data-speichern>{t('freigaben.speichern')}</Haupt></>}>
    <Dauer w={w} setzen={setzen} hilfe={f.hilfe} f={f} />
    {mitNotizen(stand, f.bereich) && <Notizen w={w} setzen={setzen} />}</Blatt>
}

/**
 * Eine bestehende Freigabe. Ihre Dauer lässt sich nur ändern, solange sie gilt; eine ruhende braucht erst ein Ja, und was nie wieder gilt, lässt sich nur
 * beenden. an: Ich führe den Bereich; zuletzt: Zeitpunkt des letzten Zugriffs, null: noch nie, undefined: gerade nicht bekannt. beenden und erlauben
 * werfen, was hier stehen soll.
 */
export function FreigabeBlatt({ f, stand, an, zuletzt, dauer, beenden, erlauben, zu }) {
  const a = useHandeln(), sehen = f.zweck === 'sehen', name = nameVon(f), nie = f.haengt === 'nie'
  const warum = f.ruht && !nie ? t(an ? 'freigaben.ruht_text' : 'freigaben.ruht_aus', { name }) : f.haengt && t('freigaben.haengt_' + f.haengt, { name })
  return <Blatt titel={f.wirkung === 'gilt' ? satzVon(f) : t('freigaben.freigabe_fuer', { name })} zu={zu} fuss={(schliessen) => <><Meldung fehler={a.fehler} />
    <Neben tun={() => a.handeln(beenden)} laeuft={a.laeuft} data-beenden>{t('freigaben.beenden')}</Neben>
    {f.ruht && an && !nie ? <Haupt tun={() => a.handeln(erlauben)} laeuft={a.laeuft} data-erlauben>{t('freigaben.wieder_erlauben')}</Haupt> : <Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt>}</>}>
    {warum && <p>{warum}</p>}
    <ul class="posten">{sehen && an && f.wirkung === 'gilt' ? <Posten tun={dauer} titel={t('freigaben.wie_lange_zeile')} zusatz={fest(seitWann(f.ab))} angabe={fest(dauerAngabe(f))} data-dauer /> : <Ruhig titel={t('freigaben.wie_lange_zeile')} zusatz={fest(seitWann(f.ab))} angabe={fest(dauerAngabe(f))} />}
      {sehen && zuletzt !== undefined && <Ruhig titel={t('freigaben.angesehen')} angabe={zuletzt ? fest(wann(zuletzt)) : t('freigaben.noch_nie')} />}</ul>
    {f.zweck === 'eintragen' ? <p class="leise">{t('freigaben.deinen_tag')}.</p> : sehen && !nie && <Sicht titel={t(f.wirkung === 'gilt' ? 'freigaben.was_sieht' : 'freigaben.was_dann', { name })} id={f.bereich} stand={stand} umfang={f} />}</Blatt>
}

/** Rückfrage vor etwas mit Folgen, deren Ergebnis noch kommen muss: Der Fehler steht hier, und „Abbrechen“ geht immer. gefahr: Es löscht. */
export function FrageBlatt({ titel, ja, gefahr, tun, zu, children }) {
  const a = useHandeln(), Ja = gefahr ? Neben : Haupt
  return <Blatt titel={titel} zu={zu} klasse="blatt-frage" fuss={(schliessen) => <><Meldung fehler={a.fehler} /><Neben tun={schliessen} data-nein>{t('allgemein.abbrechen')}</Neben><Ja {...(gefahr ? { gefahr } : {})} laeuft={a.laeuft} tun={() => a.handeln(tun)} data-ja>{ja}</Ja></>}>{children}</Blatt>
}
export const BeendenBlatt = ({ f, traegtEin, beenden, zu }) => <FrageBlatt titel={t('freigaben.beenden_titel')} ja={t('freigaben.beenden_ja')} tun={beenden} zu={zu}><p>{folgeSatz(f, traegtEin)}</p></FrageBlatt>
/** Sie sollte sich ändern und endete inzwischen anderswo. */
export const VorbeiBlatt = ({ name, warum, zu }) => <Blatt titel={t('freigaben.freigabe_fuer', { name })} zu={zu} fuss={(schliessen) => <Haupt tun={schliessen}>{t('allgemein.fertig')}</Haupt>}><p>{warum} {t('freigaben.beenden_ruht')}</p></Blatt>
/** Endgültig: Was genau verschwindet und was bleibt, sagt das Fach. sicherungen: So viele nächtliche enthalten es noch, je Tag eine; leer: gerade nicht bekannt. */
export const LoeschenBlatt = ({ id, sicherungen, loeschen, zu }) => <FrageBlatt titel={t('freigaben.loeschen_titel')} ja={t('freigaben.loeschen_ja')} gefahr tun={loeschen} zu={zu}>
  <p>{bereichText(id, 'loeschen')}</p><p>{bereichText(id, 'bleibt')}</p><Hinweis>{fest(sicherungen ? anzahl('freigaben.loeschen_naechte', sicherungen) : t('freigaben.loeschen_sicherung'))}</Hinweis></FrageBlatt>

/** Zugriffe, die auf der Seite keinen Platz mehr haben. */
export const AeltereBlatt = ({ zugriffe, zu }) => <Blatt titel={t('freigaben.angesehen')} zu={zu}><ul class="posten" data-aeltere>{zugriffe.map((z, i) => <Ruhig key={i} titel={z.name} angabe={fest(zugriffWort(z))} />)}</ul></Blatt>
