// Blätter zu diesem Gerät, die jede App unter „Mehr“ braucht: Hell oder dunkel, Stand des Abgleichs mit überstimmten und wartenden Einträgen.
import { useEffect, useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { abgleichen, konflikteGesehen } from './abgleich.js'
import { wartendesNochmal } from './geraet.js'
import { ereignisse, holen } from './speicher.js'
import { Meldung } from './teile.jsx'
import { Blatt, Zeilenwahl, fest, leistenfarbe, useAbgleich, useEinmal, useGeladen, useVomServer } from './seite.jsx'
import { FARBWAHL, farbenAnwenden, farbwahl, farbwahlSetzen } from './farben.js'
import { eintragZeile } from './eintrag.js'
import { anzahl, zeitText } from './worte.js'

/** Hell, dunkel oder wie das Gerät: gilt sofort, auch für das offene Blatt. */
export function FarbenBlatt({ zu }) {
  const [wahl, setWahl] = useState(farbwahl)
  const setzen = (w) => { farbwahlSetzen(w); farbenAnwenden(); leistenfarbe(); setWahl(w) }
  return <Blatt titel={t('farben.titel')} zu={zu}>
    <Zeilenwahl name="farben" legende={t('farben.titel')} setzen={setzen} werte={FARBWAHL.map(w => ({ wert: w, name: t('farben.' + w), an: w === wahl, zusatz: w === 'geraet' ? t('farben.text') : null }))} />
    <p class="leise klein">{t('farben.nur_geraet')}</p>
  </Blatt>
}

const zeile = (x) => fest(eintragZeile(x))

/** Eine Liste neben der Zahl, die der Abgleich nennt (soll): Lässt sie sich nicht laden, zählt sie trotzdem. fehlt: so viele Einträge sind gerade nicht zu zeigen. */
const teil = ({ wert, fehler }, soll) => { const liste = wert || [], zahl = wert && !fehler ? liste.length : Math.max(soll, liste.length); return { liste, zahl, fehlt: fehler ? zahl - liste.length : 0 } }
/** Überstimmte Fassungen (vom Server) und Einträge, die unterwegs aufgehalten werden (auf dem Gerät): {konflikte, haengen, zahl, gesehen()}. */
export function useAbgleichHinweise() {
  const { zuletzt, ausgelassen, konflikte: soll } = useAbgleich(), k = useVomServer('/ich/konflikte', { immer: true })
  const h = useGeladen(() => Promise.all(ausgelassen.map(x => holen(x.tabelle, x.id).then(z => z && { ...z, grund: x.grund }))).then(l => l.filter(Boolean)))
  useEffect(() => { h.laden(); ereignisse.addEventListener('geaendert', h.laden); return () => ereignisse.removeEventListener('geaendert', h.laden) }, [zuletzt, ausgelassen])
  const konflikte = teil(k, soll), haengen = teil(h, ausgelassen.length)
  const gesehen = async () => {
    const ids = konflikte.liste.map(x => x.id)
    await api('/ich/konflikte/gesehen', { methode: 'POST', daten: { ids } })
    k.setzen(l => l.filter(x => !ids.includes(x.id))); konflikteGesehen(ids.length)
    k.laden() // Der Server zeigt höchstens hundert auf einmal
  }
  return { konflikte, haengen, zahl: konflikte.zahl + haengen.zahl, gesehen }
}
/** Stand des Abgleichs in zwei, drei Worten. */
export function standText(a) {
  if (a.ohneNetz) return a.offen ? t('abgleich.ohne_netz') + ' · ' + t('abgleich.offen', { n: a.offen }) : t('abgleich.ohne_netz')
  if (a.fehler && !a.laeuft) return t('abgleich.fehler')
  return a.laeuft || a.offen > a.ausgelassen.length ? t('abgleich.laeuft') : t('abgleich.aktuell')
}
/** Warum etwas liegen bleibt (geraet.js, sendbares); ohne Grund nimmt es der Server nicht an. */
const GRUENDE = [undefined, 'bezug', 'ruht', 'halt']
const Fehlt = ({ x }) => x.fehlt > 0 && <p class="warnung">{anzahl('abgleich.nicht_geladen', x.fehlt)}</p>
/** h: Ergebnis von useAbgleichHinweise. */
export function AbgleichBlatt({ h, zu }) {
  // „Gesehen“ hat eine eigene Sperre: Ein Abgleich kann bei langsamem Netz eine Minute laufen
  const a = useAbgleich(), [tun, laeuft] = useEinmal(), [abhaken, hakt] = useEinmal(), [fehler, setFehler] = useState(null), [erledigt, setErledigt] = useState(false)
  const da = (x) => x.liste.length + x.fehlt > 0
  // Wer selbst abgleicht, will auch, dass Aufgehaltenes es noch einmal versucht
  const jetzt = () => tun(async () => { await wartendesNochmal().catch(() => {}); await abgleichen() })
  // Der Knopf verschwindet mit der Liste: Der Fokus geht auf die Überschrift des Blatts statt ins Leere
  const gesehen = (e) => { const titel = e.currentTarget.closest('dialog').querySelector('h2'); return abhaken(async () => { setFehler(null); setErledigt(false); try { await h.gesehen(); titel.focus(); setErledigt(true) } catch (f) { setFehler(f) } }) }
  return <Blatt titel={t('abgleich.titel')} zu={zu} fuss={<button type="button" class="hauptknopf" data-abgleichen aria-busy={laeuft || a.laeuft || undefined} onClick={jetzt}>{t('abgleich.jetzt')}</button>}>
    <dl class="kennzeilen">
      <div><dt>{t('abgleich.stand')}</dt><dd><span role="status">{standText(a)}</span></dd></div>
      {a.zuletzt && <div><dt>{t('abgleich.zuletzt')}</dt><dd>{zeitText(a.zuletzt)}</dd></div>}
      <div><dt>{t('abgleich.ungesendet')}</dt><dd>{a.offen === null ? t('abgleich.unklar') : a.offen || t('abgleich.nichts')}</dd></div>
    </dl>
    <p class="leise klein">{t('abgleich.text')}</p><p class="nur-vorleser" role="status">{erledigt && t('abgleich.erledigt')}</p>
    {da(h.haengen) && <div class="gruppe-eng" data-haengen><h3>{t('abgleich.haengt_titel')}</h3>
      {GRUENDE.map(g => [g, h.haengen.liste.filter(x => x.grund === g)]).filter(([, l]) => l.length).map(([g, l]) => <div key={g} class="gruppe-eng"><p class="leise klein">{t('abgleich.haengt_' + (g ?? 'text'))}</p>
        <ul class="eintraege">{l.map(x => <li key={x.tabelle + x.id}><span>{zeile(x)}</span></li>)}</ul></div>)}<Fehlt x={h.haengen} /></div>}
    {da(h.konflikte) && <div class="gruppe-eng" data-konflikte><h3>{t('abgleich.konflikte_titel')}</h3><p class="leise klein">{t('abgleich.konflikte_text')}</p>
      <ul class="eintraege">{h.konflikte.liste.map(k => <li key={k.id}><span>{zeile({ tabelle: k.tabelle, daten: k.unterlegen, geloescht: k.unterlegen_geloescht })}<small>{zeitText(k.erstellt_am)}, {t(k.gewinner === 'server' ? 'abgleich.unterlag_geraet' : 'abgleich.unterlag_server')}</small></span></li>)}</ul>
      <Fehlt x={h.konflikte} /><Meldung fehler={fehler} />
      {h.konflikte.liste.length > 0 && <button type="button" class="nebenknopf" data-gesehen aria-busy={hakt || undefined} onClick={gesehen}>{t('abgleich.gesehen')}</button>}</div>}
  </Blatt>
}
