// Mehr: in Gruppen alles, was nicht täglich dran ist, dazu der Stand des Abgleichs und die Einstellungen des Geräts. Zeilen gibt es nur für Seiten, die da
// sind, „Nicht übernommen“ nur, wenn es etwas gibt oder sich nicht feststellen lässt.
import { useState } from 'preact/hooks'
import { t } from '../../kern/web/sprache.js'
import { Abschnitt, Buehne, Posten, Seite, ansage, useAbgleich } from '../../kern/web/seite.jsx'
import { AbgleichBlatt, FarbenBlatt, standText, useAbgleichHinweise } from '../../kern/web/blaetter.jsx'
import { farbwahl } from '../../kern/web/farben.js'
import { anzahl } from '../../kern/web/worte.js'

const Gruppe = ({ titel, unter, children }) => <Abschnitt titel={titel} unter={unter}><ul class="posten">{children}</ul></Abschnitt>

export function Mehr({ ich }) {
  const a = useAbgleich(), h = useAbgleichHinweise(), [blatt, setBlatt] = useState(null), frage = t('mehr.frage')
  return <Seite titel={t('nav.mehr')} rechts={ich.name} stand={() => setBlatt('abgleich')}>
    <Buehne><h1 class={ansage(frage)}>{frage}</h1></Buehne>
    <div class="weiteres"><div class="spalten"><div>
      <Gruppe titel={t('mehr.coach_ziele')}>
        <Posten href="#angaben" titel={t('nav.angaben')} /></Gruppe>
      <Gruppe titel={t('mehr.verbinden')}>
        <Posten href="#haushalt" titel={t('nav.haushalt')} />
        <Posten href="#freigaben" titel={t('nav.freigaben')} /></Gruppe>
      </div><div>
      <Gruppe titel={t('mehr.app')}>
        <Posten href="#konto" titel={t('nav.konto')} />
        <Posten tun={() => setBlatt('abgleich')} titel={t('abgleich.titel')} angabe={h.zahl ? anzahl('abgleich.hinweis', h.zahl) : standText(a)} data-abgleich-zeile />
        {a.abgelehnt !== 0 && <Posten href="#nicht-uebernommen" titel={t('nav.nichtuebernommen')} angabe={a.abgelehnt ?? t('abgleich.unklar')} data-abgelehnt />}
        <Posten tun={() => setBlatt('farben')} titel={t('farben.titel')} angabe={t('farben.' + farbwahl())} data-farben />
        <Posten href="#lizenzen" titel={t('nav.lizenzen')} />
        <Posten tun={ich.abmelden} titel={t('nav.abmelden')} symbol={null} data-abmelden /></Gruppe>
      {ich.rolle === 'admin' && <Gruppe titel={t('mehr.verwaltung')} unter={t('mehr.nur_admin')}>
        <Posten href="#benutzer" titel={t('nav.benutzer')} />
        <Posten href="#sicherungen" titel={t('nav.sicherungen')} /></Gruppe>}
      </div></div></div>
    {blatt === 'abgleich' && <AbgleichBlatt h={h} zu={() => setBlatt(null)} />}
    {blatt === 'farben' && <FarbenBlatt zu={() => setBlatt(null)} />}
  </Seite>
}
