// Angaben zur Person: Geburtsjahr, Größe, Geschlecht für die Formel und, solange das Geburtsjahr es offenlässt, „Bist du schon 18?“. Der erste Start fragt
// danach, unter „Mehr“ lassen sie sich ändern. Alle sind freiwillig; was fehlt, trägt ein Plus.
import { useLayoutEffect, useState } from 'preact/hooks'
import { t } from '../../kern/web/sprache.js'
import { Blatt, Buehne, Posten, Seite, Stellwert, Zeilenwahl, fest, melden, useEinmal, zahlAus } from '../../kern/web/seite.jsx'
import { Haupt, Spalten, Still, Titel, Wissen } from '../../kern/web/bausteine.jsx'
import { Hinweis } from '../../kern/web/teile.jsx'
import { useZeilen } from '../../kern/web/tabellen.js'
import { heuteDatum, zahlText } from '../../kern/web/worte.js'
import { volljaehrigOffen } from '../../gemeinsam/alter.js'
import { angabeSetzen } from './profil.js'

/** Das eigene Profil: {stand, profil}; profil fehlt, bis es gelesen ist. */
export function useProfil(ich) { const { zeilen, stand } = useZeilen('profil'); return { stand, profil: stand === 'da' ? zeilen.find(z => z.id === ich.id) : undefined } }
/** Führt zum ersten Feld des offenen Blatts. */
const hinein = () => document.querySelector('dialog[open] input')?.focus()

/**
 * Ein Blatt je Angabe: „Speichern“ übernimmt, „Keine Angabe“ nimmt eine vorhandene heraus. fehlt: Text des Knopfs, solange nichts Gültiges dasteht.
 * Lässt sich nicht speichern, bleibt es mit der Eingabe offen und sagt es.
 */
function AngabeBlatt({ titel, fehlt, wert, da, sichern, zu, children }) {
  const [tun, laeuft] = useEinmal(), [fehler, setFehler] = useState(false)
  const setzen = (w, schliessen) => tun(async () => { setFehler(false); try { await sichern(w) } catch { return setFehler(true) } schliessen() })
  return <Blatt titel={titel} zu={zu} fuss={(schliessen) => <>{fehler && <Hinweis art="fehler">{t('allgemein.speichern_fehler')}</Hinweis>}
    <Haupt fehlt={fehlt} zeigen={hinein} laeuft={laeuft} tun={() => setzen(wert, schliessen)} data-sichern>{t('allgemein.speichern')}</Haupt>
    {da && <Still tun={() => setzen(null, schliessen)} data-keine>{t('angaben.keine')}</Still>}</>}>{children}</Blatt>
}
/** Eine Zahl. Der Cursor steht gleich im Feld, und die Zahlentastatur ist da; beim Zeichnen, denn später öffnet Safari sie nicht mehr. */
function ZahlBlatt({ id, vorher, min, max, einheit, start, platzhalter, ...rest }) {
  const [text, setText] = useState(zahlText(vorher)), n = zahlAus(text), titel = t('angaben.' + id)
  useLayoutEffect(hinein, [])
  // Solange man noch tippt, fehlt nur etwas; erst eine fertige Zahl kann falsch sein
  const fehlt = n === null || String(n).length < String(min).length ? t('angaben.' + id + '_erst') : n < min || n > max ? t('angaben.grenze', { min, max }) : null
  return <AngabeBlatt titel={titel} fehlt={fehlt} wert={n} da={vorher !== null} {...rest}>
    <Stellwert name={id} label={titel} wert={text} setzen={setText} min={min} max={max} einheit={einheit} start={start} platzhalter={platzhalter} /><p class="leise">{t('angaben.' + id + '_text')}</p></AngabeBlatt>
}
/** Eine von zwei Antworten; ohne vorhandene Angabe ist keine gewählt. werte: [[Wert, Name]] */
function WahlBlatt({ id, vorher, werte, ...rest }) {
  const [wert, setWert] = useState(vorher), titel = t('angaben.' + id)
  return <AngabeBlatt titel={titel} fehlt={wert === null && t('angaben.' + id + '_erst')} wert={wert} da={vorher !== null} {...rest}>
    <p class="leise">{t('angaben.' + id + '_text')}</p><Zeilenwahl name={id} legende={titel} werte={werte.map(([w, name], i) => ({ wert: String(i), name, an: w === wert }))} setzen={i => setWert(werte[i][0])} /></AngabeBlatt>
}

/** Die Angaben in der Reihenfolge der Seite, Schlüssel wie die Spalten in profil. jahr: das laufende. worte: ein Wert, wie er in der Zeile steht. */
const angaben = (jahr) => {
  const wahl = (werte) => ({ Art: WahlBlatt, werte, worte: (w) => werte.find(([x]) => x === w)[1] })
  return {
    geburtsjahr: { Art: ZahlBlatt, min: 1900, max: jahr, start: jahr - 35, platzhalter: '0000', worte: String },
    volljaehrig: { ...wahl([[true, t('allgemein.ja')], [false, t('allgemein.nein')]]), kurz: true },
    groesse_cm: { Art: ZahlBlatt, min: 50, max: 250, start: 170, einheit: 'cm', worte: (n) => fest(t('angaben.cm', { n })) },
    geschlecht: { ...wahl([['w', t('angaben.geschlecht_w')], ['m', t('angaben.geschlecht_m')]]), kurz: true }
  }
}
/** Die Zeilen und das offene Blatt: {zeilen, blatt}. Jede Änderung gilt gleich, mit „Rückgängig“. */
export function useAngaben(ich) {
  const { profil } = useProfil(ich), [auf, setAuf] = useState(null), jahr = Number(heuteDatum().slice(0, 4)), alle = angaben(jahr), d = profil?.daten
  if (!d) return { zeilen: <p class="leise" role="status">{t('allgemein.laedt')}</p>, blatt: null }
  const sichern = async (wert) => {
    const { worte, kurz } = alle[auf], was = t('angaben.' + auf + (kurz ? '_kurz' : '')), zurueck = await angabeSetzen(ich.id, auf, wert)
    if (zurueck) melden(wert === null ? t('angaben.geleert', { was }) : t('angaben.gesetzt', { was, wert: worte(wert) }), zurueck)
  }
  const { Art, worte: _, kurz: __, ...rest } = alle[auf] || {}
  return {
    zeilen: <ul class="posten">{Object.entries(alle).filter(([id]) => id !== 'volljaehrig' || volljaehrigOffen(d.geburtsjahr, jahr)).map(([id, a]) => { const da = d[id] !== null && d[id] !== undefined
      return <Posten key={id} titel={t('angaben.' + id)} zusatz={t('angaben.' + id + '_zusatz')} angabe={da ? a.worte(d[id]) : null} symbol={da ? 'weiter' : 'plus'} tun={() => setAuf(id)} data-angabe={id} /> })}</ul>,
    blatt: Art && <Art key={auf} id={auf} {...rest} vorher={d[auf] ?? null} sichern={sichern} zu={() => setAuf(null)} />
  }
}
/** betreiber: der Satz dazu; im ersten Start steht er schon auf der ersten Seite, dafür hier, wo man die Angaben später ändert. */
export const Wofuer = ({ betreiber }) => <Wissen titel={t('angaben.wofuer')} unter={t('angaben.wofuer_unter')} zeilen={[[t('angaben.ohne'), t('angaben.ohne_text')],
  [t('angaben.wer'), t('angaben.wer_text') + (betreiber ? ' ' + t('wissen.betreiber') : '')], ...(betreiber ? [] : [[t('angaben.aendern'), t('angaben.aendern_text')]])]} />

export function Angaben({ ich }) {
  const { zeilen, blatt } = useAngaben(ich)
  return <Seite titel={t('nav.angaben')} zurueck="mehr"><Buehne><Titel>{t('angaben.frage')}</Titel><p class="buehne-text">{t('angaben.freiwillig')}</p></Buehne>
    <Spalten links={zeilen} rechts={<Wofuer betreiber />} />{blatt}</Seite>
}
