// Heute: der Tag auf einen Blick, darüber, was zu entscheiden ist. Je geführtem Bereich eine Kachel; was nicht eingetragen ist, ist ein Strich mit Plus.
import { t } from '../../kern/web/sprache.js'
import { Symbol } from '../../kern/web/teile.jsx'
import { Abschnitt, Buehne, Seite, fest, useBreit } from '../../kern/web/seite.jsx'
import { Titel } from '../../kern/web/bausteine.jsx'
import { amTagWort, heuteDatum, tagLang } from '../../kern/web/worte.js'
import { useBereiche } from '../../kern/web/bereiche.js'
import { useHinweise } from '../../kern/web/hinweise.jsx'
import { BEREICHE } from '../../gemeinsam/bereiche.js'
import { grussZeit, tagAus } from './tag.js'

/** Kennwerte in zwei Spalten: Zeichen, Wert, Name. Ohne Wert ein Strich, das Plus führt zum Eintragen; ohne href lässt sich hier nichts eintragen. */
export const Werte = ({ werte }) => <ul class="werte">{werte.map(w => <li key={w.id}><a href={w.href} data-kachel={w.id}><Symbol name={w.symbol} />
  <span><b>{w.wert ?? <><span aria-hidden="true">–</span>{w.href && <span class="nur-vorleser">{t('heute.nichts_eingetragen')}</span>}</>}</b><small>{w.name}</small></span>
  {w.href && <Symbol name={w.wert === undefined ? 'plus' : 'weiter'} klasse="symbol-weiter" />}</a></li>)}</ul>
/** Bühne des Tages, für einen selbst und für andere gleich. */
export function Tagesbuehne({ gruss, titel }) {
  const breit = useBreit()
  return <Buehne landschaft={breit ? { b: 547, h: 330, k: 1, anteil: 0 } : { h: 200, anteil: 0 }} klasse="buehne-einstieg">{gruss && <p class="frage">{gruss}</p>}<Titel>{titel}</Titel></Buehne>
}

export function Heute({ ich, teil }) {
  const heute = heuteDatum(), tag = tagAus(teil, heute), { stand, an } = useBereiche(), { zeilen, blatt } = useHinweise(ich)
  const gefuehrt = Object.keys(BEREICHE).filter(an)
  return <Seite titel={t('nav.start')} rechts={fest(tagLang(tag))}>
    <Tagesbuehne gruss={tag === heute && t('heute.gruss_' + grussZeit(new Date().getHours()), { name: ich.anzeigename })} titel={t('heute.frage', { tag: amTagWort(tag) })} />
    <div class="weiteres">
      {zeilen}
      {stand !== 'da' ? <p class="leise" role="status">{t('allgemein.laedt')}</p>
        : gefuehrt.length ? <Abschnitt titel={t('heute.bereiche')}><Werte werte={gefuehrt.map(id => ({ id, symbol: id, name: BEREICHE[id].name, href: '#eintragen' + (tag === heute ? '' : '/' + tag) }))} /></Abschnitt>
          : <p>{t('heute.keine_bereiche')}</p>}
    </div>
    {blatt}
  </Seite>
}
