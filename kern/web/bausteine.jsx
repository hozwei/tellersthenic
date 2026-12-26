// Was Haushalt, Freigaben, Konto und erster Start gemeinsam haben: Titel und Knöpfe, zwei Spalten, Stichwort mit Satz, was ein Haushalt teilt, wer für mich
// eintragen darf, was nur mit Netz geht. Die Sätze stehen hier einmal, damit sie überall gleich lauten; was vom Fach handelt, steht unter „fach.…“ (fach.js).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, ApiFehler, ohneServer } from './api.js'
import { t } from './sprache.js'
import { fach } from './fach.js'
import { Abschnitt, Zeilenwahl, ansage, hinrollen, melden, useAbgleich, useEinmal, useVomServer } from './seite.jsx'
import { Hinweis, Meldung } from './teile.jsx'
import { useBereiche } from './bereiche.js'
import { abgleichen } from './abgleich.js'

export { namen } from './worte.js'

export const Titel = ({ children }) => <h1 class={ansage(children)}>{children}</h1>
/**
 * Der eine Hauptknopf. Fehlt noch etwas, sagt er mit „Erst …“, was (fehlt), und ein Tipp führt mit zeigen() dorthin: Er ist nie stumm gesperrt.
 * laeuft: Die Aktion ist unterwegs. Weitere Angaben gehen an den Knopf (form, type, data-…).
 */
export const Haupt = ({ fehlt, tun, zeigen, laeuft, children, ...rest }) => <button type="button" class="hauptknopf" aria-disabled={!!fehlt || undefined} aria-busy={laeuft || undefined} onClick={(e) => { if (!fehlt) return tun?.(e); e.preventDefault(); zeigen?.() }} {...rest}>{fehlt || children}</button>
/** Handlung mit Folge, umrandet über dem Hauptknopf; gefahr: Sie nimmt etwas weg. */
export const Neben = ({ tun, gefahr, laeuft, children, ...rest }) => <button type="button" class={'nebenknopf' + (gefahr ? ' gefahr' : '')} aria-busy={laeuft || undefined} onClick={tun} {...rest}>{children}</button>
/** Harmloser Ausweg, unterstrichen unter dem Hauptknopf. */
export const Still = ({ tun, children, ...rest }) => <button type="button" class="stillknopf" onClick={tun} {...rest}>{children}</button>
/**
 * Die Aktion eines Blatts oder Abschnitts: {fehler, setFehler, laeuft, handeln(fn)}. Sie läuft einmal je Tipp, und was fn wirft, steht danach in fehler,
 * dort, wo man gerade hinsieht. Ist das Blatt inzwischen zu, sagt es der Streifen: Sonst sähe es aus, als hätte es geklappt.
 */
export function useHandeln(anfang = null) {
  const [fehler, setFehler] = useFehler(anfang), [tun, laeuft] = useEinmal(), da = useDa()
  return { fehler, setFehler, laeuft, handeln: (fn) => tun(async () => { setFehler(null); try { await fn() } catch (f) { if (da.current) setFehler(f); else fehlerMelden(f) } }) }
}
/** Ein Fehler im Streifen, wenn nichts mehr offen ist, wo er stehen könnte. */
export const fehlerMelden = (f) => melden(f.status === 0 ? t('allgemein.offline') : f.message)
/** Zwei Spalten am Rechner, am Handy untereinander. */
export const Spalten = ({ links, rechts }) => <div class="weiteres"><div class="spalten"><div>{links}</div><div>{rechts}</div></div></div>
/** Stichwort und Satz untereinander: [[was, satz]]. */
export const Wissen = ({ titel, unter, zeilen, ...rest }) => <Abschnitt titel={titel} unter={unter} {...rest}><dl class="kennzeilen">{zeilen.map(([was, satz]) => <div key={was} class="kenn-lang"><dt>{was}</dt><dd>{satz}</dd></div>)}</dl></Abschnitt>
/** Führt zu einer offenen Frage: Der Abschnitt mit dieser id rollt ins Bild, sein erstes Feld bekommt den Fokus. */
export function zurFrage(id) {
  const e = document.getElementById(id), feld = e?.querySelector('input, select, textarea, button, a[href]')
  if (!e) return
  hinrollen(e, 0, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'); feld?.focus({ preventScroll: true })
}
/**
 * Eine Zeile ist weg, und mit ihr der Knopf, der den Fokus hatte: Er geht auf die Zeile (wahl), die jetzt an ihrer Stelle steht, ohne eine auf die Überschrift
 * (sonst). Er stünde sonst im Leeren, und die Tastatur begänne wieder oben.
 */
export function fokusDanach(wahl, stelle, sonst) {
  const da = document.querySelectorAll(wahl), e = da[Math.min(stelle, da.length - 1)] ?? document.querySelector(sonst)
  if (!da.length && e) e.tabIndex = -1
  e?.focus()
}
export const jaNein = () => [['ja', t('allgemein.ja')], ['nein', t('allgemein.nein')]]

/** Warum etwas vom Server nicht dasteht: Ohne Verbindung hilft das Netz, ein gestörter Server nicht. */
export const ungeladen = (fehler) => t(fehler.status === 0 ? 'wissen.siehst_mit_netz' : 'wissen.unklar')
/** was: „Einladen und Ändern“. Ansehen geht ohne Netz, ändern bei Haushalt und Freigaben nicht. */
export const NurMitNetz = ({ was }) => <Hinweis art="netz">{t('wissen.nur_mit_netz', { was })}</Hinweis>
/** Was Admins sehen und können. ich.anbieter: Das Konto hat sein Passwort bei einem Anmeldedienst; dann vermerkt der Server nur neue Geräte. wo: wo es danach steht. */
export const adminSatz = (ich, wo) => t(ich.anbieter ? 'wissen.admins_anbieter' : 'wissen.admins', { anbieter: ich.anbieter, wo })
/** Was ein Haushalt teilt. betreiber: dazu der Satz, dass der Betreiber alles lesen kann; er steht einmal je Weg. */
export const Geteilt = ({ betreiber }) => <Wissen titel={t('wissen.geteilt_titel')} zeilen={[
  [t('wissen.geteilt'), t('fach.geteilt')], [t('wissen.nur_du'), t('fach.nur_du') + (betreiber ? ' ' + t('wissen.betreiber') : '')]]} />

// ---- Ändern beim Server: Gelungen ist, was der Stand danach zeigt ----
/** Ist der Baustein noch da? Wer ein Blatt schließt, solange etwas unterwegs ist, erfährt einen Fehler über den Streifen. */
export function useDa() { const da = useRef(true); useEffect(() => { da.current = true; return () => { da.current = false } }, []); return da }
/** Ein Fehler steht bis zum nächsten Versuch da. Einer ohne Verbindung verschwindet, sobald wieder ein Abgleich geglückt ist: Dann stimmt er nicht mehr. */
export function useFehler(anfang = null) {
  const [fehler, setFehler] = useState(anfang), { zuletzt } = useAbgleich(), stand = useRef(zuletzt)
  // Nicht schon beim Öffnen: Mit anfang ist der Fehler jünger als der letzte Abgleich
  useEffect(() => { if (stand.current !== zuletzt) { stand.current = zuletzt; setFehler(f => (f?.status === 0 ? null : f)) } }, [zuletzt])
  return [fehler, setFehler]
}
const keineAntwort = () => new ApiFehler(504, { meldung: t('fehler.keine_antwort') })
/**
 * Ändert etwas (fn) und holt danach den Stand von jetzt: {ergebnis, stand, fehler}, stand null, wenn er nicht kam. Zeigt er das Gewünschte, ging nur die
 * Antwort verloren, und es ist gelungen. Zeigt er es nicht, ist die Verbindung da, und der Fehler sagt nicht das Gegenteil.
 */
export async function mitStand(fn, laden, zeigt) {
  let ergebnis = true, fehler = null
  try { ergebnis = (await fn()) ?? true } catch (e) { fehler = e }
  const stand = await laden()
  if (fehler && stand) fehler = zeigt(stand) ? null : fehler.status === 0 ? keineAntwort() : fehler
  return { ergebnis, stand, fehler }
}
/**
 * Wahlen, die mit dem Tipp gelten, je Schlüssel eine: {wahl: {[schluessel]: wert}, setzen(schluessel, wert), fehler, fertig()}. Was gewählt ist, steht da,
 * bis ein Stand kommt, der die Änderung kennen muss; dann gilt er. Gleich weg ist sie nur, wenn sie sicher nicht gilt: abgelehnt oder nicht hinausgegangen
 * (Fehler mit davor). Nacheinander, und was ein späterer Tipp auf dasselbe überholt, geht nicht mehr hinaus: Am Ende gilt der letzte. fertig(): der zuletzt
 * gelungene Wert oder null, wenn alles durch ist. stand: der zuletzt geladene; schicken(schluessel, wert); laden(): der Stand von jetzt oder null;
 * zeigt(stand, schluessel, wert).
 */
export function useSofort(stand, { schicken, laden, zeigt }) {
  const [wahl, setWahl] = useState({}), [fehler, setFehler] = useFehler(), kette = useRef(Promise.resolve()), nr = useRef({}), gesendet = useRef(new Map()), gilt = useRef(null), da = useDa()
  const weg = (k) => { gesendet.current.delete(k); setWahl(({ [k]: _, ...rest }) => rest) }
  // stumm: Es kam keine Antwort. Der Satz dazu verschwindet mit der nächsten Verbindung; ging die Änderung verloren, sagt es dann ein anderer
  useLayoutEffect(() => {
    for (const [k, { wert, stumm }] of [...gesendet.current]) { if (zeigt(stand, k, wert)) gilt.current = wert; else if (stumm) setFehler(keineAntwort()); weg(k) }
  }, [stand])
  const setzen = (k, wert) => {
    const n = nr.current[k] = (nr.current[k] ?? 0) + 1, letzter = () => n === nr.current[k]
    gesendet.current.delete(k); setFehler(null); setWahl(w => ({ ...w, [k]: wert }))
    kette.current = kette.current.then(async () => {
      if (!letzter()) return
      const r = await mitStand(() => schicken(k, wert), () => { if (letzter()) gesendet.current.set(k, { wert }); return laden() }, (s) => zeigt(s, k, wert))
      if (r.stand ? zeigt(r.stand, k, wert) : !r.fehler) gilt.current = wert
      if (!letzter() || !r.fehler) return
      if (!r.stand) { if (ohneServer(r.fehler) && !r.fehler.davor) gesendet.current.set(k, { wert, stumm: r.fehler.status === 0 }); else weg(k) }
      if (da.current) setFehler(r.fehler); else fehlerMelden(r.fehler)
    })
  }
  return { wahl, setzen, fehler, fertig: async () => { await kette.current; return gilt.current } }
}

/** Bereiche, in denen jemand für andere eintragen kann. */
export const eintragBereiche = () => Object.entries(fach.bereiche).filter(([, b]) => b.zwecke?.eintragen).map(([id]) => id)
/**
 * Erlaubt einer Person, für mich einzutragen, oder beendet es, in allen Bereichen, in denen das geht. Wirft den Fehler des Servers, mit davor, solange noch
 * nichts hinausging.
 */
export async function eintragenLassen(id, ja) {
  const jetzt = await api('/freigaben').catch(e => { throw Object.assign(e, { davor: true }) }), meine = jetzt.freigaben.filter(f => f.zweck === 'eintragen' && f.empfaenger === id)
  if (ja) for (const bereich of eintragBereiche()) { if (!meine.some(f => f.bereich === bereich && !f.ruht)) await api('/freigaben', { methode: 'PUT', daten: { bereich, zweck: 'eintragen', empfaenger: id, textfassung: jetzt.textfassung } }) }
  else for (const f of meine) await api('/freigaben/' + f.id, { methode: 'DELETE' })
}
/**
 * Wer für mich eintragen darf: {stand, personen: [{id, name, an}], setzen(id, ja), fehler, aus}. Die Erlaubnis gilt je Person in allen Bereichen, in denen
 * das geht; jeder Tipp gilt sofort. frei: die Antwort von GET /freigaben (useVomServer). aus: Ich führe keinen dieser Bereiche.
 * stand: da | laedt | unbekannt (kam nicht, ohne Verbindung) | gestoert (der Server antwortet nicht richtig); beides sieht nie aus wie „niemand“.
 */
export function useEintragen(frei) {
  const { stand, an } = useBereiche(), bereiche = eintragBereiche(), meine = (w, id) => w.freigaben.filter(f => f.zweck === 'eintragen' && f.empfaenger === id)
  const darf = (w, id) => bereiche.length > 0 && bereiche.every(b => meine(w, id).some(f => f.bereich === b && !f.ruht))
  const { wahl, setzen, fehler } = useSofort(frei.wert, {
    // Der Abgleich holt die Hinweise neu: Wer hier entscheidet, soll auf der Startseite nicht noch einmal gefragt werden
    schicken: (id, ja) => eintragenLassen(id, ja).then(() => { abgleichen() }), laden: frei.laden, zeigt: (w, id, ja) => (ja ? darf(w, id) : !meine(w, id).length) })
  return {
    stand: frei.wert ? (stand === 'da' ? 'da' : 'laedt') : !frei.fehler ? 'laedt' : frei.fehler.status === 0 ? 'unbekannt' : 'gestoert', fehler, setzen, aus: stand === 'da' && !bereiche.some(an),
    personen: frei.wert ? frei.wert.waehlbar.filter(p => p.ueber === 'haushalt').map(p => ({ ...p, an: wahl[p.id] ?? darf(frei.wert, p.id) })) : []
  }
}
/**
 * Abschnitt dazu. e: useEintragen oder dieselbe Form aus eigenem Zustand (beim Beitreten gibt es noch keine Freigabe). gesperrt: nur ansehen, ohne Netz.
 * Ohne wählbare Person steht nichts da.
 */
export function Eintragen({ e, gesperrt }) {
  const titel = t('eintragen_lassen.titel')
  if (e.stand !== 'da') return <Abschnitt titel={titel} data-eintragen-lassen><p class="leise" role="status">{t({ laedt: 'allgemein.laedt', gestoert: 'wissen.unklar' }[e.stand] ?? 'wissen.siehst_mit_netz')}</p></Abschnitt>
  if (e.aus) return <Abschnitt titel={titel} data-eintragen-lassen><p>{t('fach.eintragen_aus')} <a href={'#freigaben/' + eintragBereiche()[0]}>{t('allgemein.aendern')}</a></p></Abschnitt>
  if (!e.personen.length) return null
  return <Abschnitt titel={titel} unter={t('fach.eintragen_wozu')} data-eintragen-lassen>
    {gesperrt ? <ul class="posten">{e.personen.map(p => <li key={p.id}><p class="posten-ruhig">{p.name}<span class="angabe">{t(p.an ? 'eintragen_lassen.darf' : 'eintragen_lassen.darf_nicht')}</span></p></li>)}</ul>
      : <Zeilenwahl art="checkbox" name="eintragen" legende={titel} werte={e.personen.map(p => ({ wert: p.id, name: p.name, an: p.an }))} setzen={e.setzen} />}
    <Meldung fehler={e.fehler} /></Abschnitt>
}
/** GET /freigaben, wie Haushalt und Freigaben sie brauchen: beim Öffnen frisch, dazwischen und ohne Netz die letzte Antwort mit ihrer Uhrzeit. */
export const useFreigaben = () => useVomServer('/freigaben', { immer: true, merken: true })
