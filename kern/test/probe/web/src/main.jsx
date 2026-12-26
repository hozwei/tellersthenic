// Probe-Oberfläche: kleinstes Fach, mit dem die Hülle des Kerns im Browser läuft. Nur für die Tests.
import { useRef, useState } from 'preact/hooks'
import { starten } from '../../../../web/start.jsx'
import { Abschnitt, Buehne, Posten, Seite, melden } from '../../../../web/seite.jsx'
import { Feld } from '../../../../web/teile.jsx'
import { t } from '../../../../web/sprache.js'
import { useZeilen } from '../../../../web/tabellen.js'
import { loeschen as zeileLoeschen, rueckgaengig, speichern, uuid7 } from '../../../../web/fluechtig.js'
import { anzahl, datumText, heuteDatum, zahlText } from '../../../../web/worte.js'
import { TABELLEN } from '../../gemeinsam/tabellen.js'
import { BEREICHE } from '../../gemeinsam/bereiche.js'
import schrift from '../schrift/Manrope-Lizenz.txt' with { type: 'text' }

const Zeichen = () => <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="#FFE4A3" /></svg>
const Landschaft = ({ h = 200 }) => <svg class="landschaft" viewBox={`0 0 390 ${h}`} preserveAspectRatio="xMaxYMax slice" aria-hidden="true"><path d={`M20 ${h - 20}Q140 ${h - 90} 220 ${h - 50}T370 ${h - 130}`} fill="none" stroke="#FFE4A3" stroke-width="3" stroke-dasharray="7 7" /></svg>

function Notizen() {
  const { zeilen, stand } = useZeilen('notizbuch'), da = stand === 'da', [titel, setTitel] = useState(''), kennung = useRef(uuid7())
  const sichern = async (ev) => {
    ev.preventDefault()
    if (!titel.trim()) return
    await speichern('notizbuch', kennung.current, { datum: heuteDatum(), titel: titel.trim(), text: null, zahl: null, fertig_am: null })
    kennung.current = uuid7(); setTitel('') // bis dahin dieselbe: Zweimal getippt ergibt eine Zeile
  }
  const loeschen = async (z) => { const weg = await zeileLoeschen('notizbuch', z.id); if (weg.geloescht) melden(t('probe.geloescht'), () => rueckgaengig(weg)) }
  return <Seite titel={t('nav.notizen')}>
    <Buehne><h1 class="ansage" data-anzahl={da ? zeilen.length : undefined}>{!da ? t('allgemein.laedt') : zeilen.length ? anzahl('probe.anzahl', zeilen.length) : t('probe.leer')}</h1></Buehne>
    <div class="weiteres">
      <form id="notiz" onSubmit={sichern} class="gruppe-eng"><Feld label={t('probe.titel')} value={titel} maxLength={120} onInput={e => setTitel(e.currentTarget.value)} required /></form>
      <ul class="posten">{zeilen.map(z => <Posten key={z.id} titel={z.daten.titel} zusatz={datumText(z.daten.datum)} symbol="zu" aria-label={t('probe.loeschen', { titel: z.daten.titel })} tun={() => loeschen(z)} data-notiz={z.id} />)}</ul>
    </div>
    <div class="daumen"><button class="hauptknopf" form="notiz">{t('probe.speichern')}</button></div>
  </Seite>
}
function Heute({ ich }) {
  const { zeilen, stand } = useZeilen('summe'), summe = zeilen.find(z => z.daten.datum === heuteDatum())
  return <Seite titel={t('nav.start')} rechts={ich.anzeigename}>
    <Buehne landschaft={{ h: 200 }}><h1 class="frage">{t('probe.frage')}</h1><p class="ansage" data-summe={stand === 'da' ? summe?.daten.anzahl ?? 0 : undefined}>{stand !== 'da' ? t('allgemein.laedt') : t('probe.summe', { n: summe?.daten.anzahl ?? 0 })}</p></Buehne>
    <div class="weiteres"><ul class="posten"><Posten href="#notizen" titel={t('nav.notizen')} /></ul></div>
  </Seite>
}
const Mehr = ({ ich }) => <Seite titel={t('nav.mehr')} rechts={ich.name}>
  <Buehne><h1 class="ansage">{ich.anzeigename}</h1></Buehne>
  <div class="weiteres"><Abschnitt titel={t('probe.kern')}><ul class="posten">
    {['konto', 'haushalt', 'lizenzen', ...(ich.rolle === 'admin' ? ['benutzer', 'verbindungen', 'sicherungen'] : [])].map(n => <Posten key={n} href={'#' + n} titel={t('nav.' + n)} />)}
    <Posten titel={t('nav.abmelden')} symbol={null} tun={ich.abmelden} data-abmelden /></ul></Abschnitt></div>
</Seite>

/** #zeitraum/<von>/<bis>: der Hook mit wechselnder Frage. data-bilder: was nacheinander gezeichnet wurde. */
const bilder = []
function Zeitraum({ teile: [, von, bis] }) {
  const { zeilen, stand } = useZeilen('tagebuch', { von, bis }), text = zeilen.map(z => z.daten.text).join(',')
  bilder.push([von, stand, text].join(' ')); globalThis.bilder = bilder
  return <Seite titel={t('nav.notizen')}><Buehne><h1 class="ansage" data-stand={stand} data-zeilen={text}>{von}</h1></Buehne></Seite>
}

// Für die Prüfungen: Haushaltstabellen hat nur dieses Fach, aber keine Seite dazu
globalThis.speichern = speichern
/** Einträge in Worten und Wert für Wert; was hier fehlt, beschreibt die App mit seiner Art. */
const WORTE = { zettel: (d) => d.titel, randnotiz: (d) => d.text, gabe: (d) => d.text, geheimnis: (d) => t('probe.stufe', { n: d.stufe }), notizbuch: (d) => d.titel }
const WERTE = { zettel: (d) => [[t('probe.kuerzel'), d.kuerzel]], gabe: (d) => [[t('probe.tag'), datumText(d.datum)]], geheimnis: (d) => [[t('probe.stufe_name'), zahlText(d.stufe)], [t('probe.tag'), datumText(d.datum)]] }
/** Für die Browserprüfung: Einträge aus Tabellen, zu denen die Probe keine Seite hat. */
globalThis.probe = { speichern, loeschen: zeileLoeschen, uuid7, heute: heuteDatum }

const WEGE = { notizen: Notizen, mehr: Mehr, zeitraum: Zeitraum }
starten({
  tabellen: TABELLEN,
  bereiche: BEREICHE,
  spaeter: [{ id: 'farben', name: 'Farben' }, { id: 'traeume', name: 'Träume', empfindlich: true }],
  motiv: { Zeichen, Landschaft },
  einheiten: ['kg', 'Notizen'],
  symbole: { notizen: <path d="M6 5h12v14H6zM9 9h6M9 13h6" /> },
  leiste: [['start', 'nav.start'], ['notizen', 'nav.notizen'], ['mehr', 'nav.mehr']],
  wege: ([name, ...rest], ich) => { const S = Object.hasOwn(WEGE, name) ? WEGE[name] : null; return S && { name, bereich: 'start', leiste: name, inhalt: <S ich={ich} teile={[name, ...rest]} />, ohneDaten: name === 'mehr' } },
  startseite: (ich) => ({ name: 'start', bereich: 'start', leiste: 'start', inhalt: <Heute ich={ich} /> }),
  eintragText: (tabelle, daten) => WORTE[tabelle]?.(daten) ?? '',
  eintragWerte: (tabelle, daten) => WERTE[tabelle]?.(daten) ?? [],
  lizenzen: { nennungen: '# Probe\n\n## Bibliotheken\n\n| Name | Lizenz |\n|---|---|\n| [Preact](https://preactjs.com) | MIT |\n', lizenz: 'MIT License\n\nText der Lizenz.', texte: [['Manrope', schrift]] }
})
