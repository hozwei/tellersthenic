// Der Tag einer anderen Person (#person/<id>/start/<tag>): dieselbe Seite wie „Heute“, nur zum Ansehen, ohne Plus und ohne Hinweise. Geladen wird nur mit
// Netz und nie auf das Gerät. Der Streifen „Tag von …“ steht auf jeder Seite mit dem Vorsatz und in jedem Zustand (kern/web/fach.js, Streifen).
import { useEffect, useRef } from 'preact/hooks'
import { api, ApiFehler } from '../../kern/web/api.js'
import { t } from '../../kern/web/sprache.js'
import { Meldung } from '../../kern/web/teile.jsx'
import { Abschnitt, Seite, fest, useAbgleich, useGeladen, useVomServer } from '../../kern/web/seite.jsx'
import { NurMitNetz } from '../../kern/web/bausteine.jsx'
import { useHaushalte } from '../../kern/web/tabellen.js'
import { amTagWort, heuteDatum, tagLang } from '../../kern/web/worte.js'
import { standSatz } from '../../kern/web/teilen.js'
import { BEREICHE } from '../../gemeinsam/bereiche.js'
import { Tagesbuehne, Werte } from './heute.jsx'
import { tagAus } from './tag.js'

/** Name eines Mitglieds, wie ihn das Gerät auch ohne Netz kennt. */
const useMitglied = (person) => useHaushalte()?.flatMap(h => h.mitglieder || []).find(m => m.id === person)?.name

/** Bereiche, die mir die Person laut GET /personen gerade zeigt und die diese Fassung kennt: [{id, bis}]. */
const freiVon = (personen, person) => (personen.find(x => x.id === person)?.bereiche || []).filter(b => Object.hasOwn(BEREICHE, b.id))
/**
 * Ihre Zeilen an diesem Tag: {tag, frei: [Bereich]}. Gelesen wird auch, solange ein Bereich noch keine Zeilen hat: Nur so stimmt, dass nichts eingetragen
 * ist, und nur so steht der Besuch bei ihr. Endet die Freigabe kurz davor, ist nichts frei.
 */
async function tagLesen(person, tag, bereiche) {
  try {
    const { nicht_frei } = await api('/personen/zeilen/lesen', { methode: 'POST', daten: { person, bereiche, von: tag, bis: tag } })
    return { tag, frei: bereiche.filter(b => !nicht_frei.includes(b)) }
  } catch (e) { if (e instanceof ApiFehler && e.schluessel === 'person.unbekannt') return { tag, frei: [] }; throw e }
}

/**
 * Was frei ist, fragt die Seite mit jedem Abgleich neu und wenn eine Frist endet: Hört jemand auf zu teilen, steht hier gleich nichts mehr. Die Zeilen selbst
 * zu laden zählt bei der Person als Besuch: einmal je Tag, den man öffnet, und wenn man zurückkommt, sonst nur, wenn etwas dazukam.
 */
export function PersonHeute({ person, teile: [teil] }) {
  const heute = heuteDatum(), tag = tagAus(teil, heute), { ohneNetz } = useAbgleich(), mitglied = useMitglied(person), laeuft = useRef(null)
  const p = useVomServer('/personen', { immer: true }), jetzt = p.wert && freiVon(p.wert, person), ids = jetzt?.map(b => b.id), name = p.wert?.find(x => x.id === person)?.name ?? mitglied
  const x = useGeladen(() => tagLesen(person, tag, ids)), da = x.wert?.tag === tag ? x.wert : null
  const laden = async () => { if (!ids?.length) return; laeuft.current = tag; await x.laden(); if (laeuft.current === tag) laeuft.current = null }
  useEffect(() => {
    if (!ids || laeuft.current === tag) return
    // Was nicht mehr frei ist, vergisst die Seite: Kommt es wieder, lädt sie es neu
    if (da?.frei.some(id => !ids.includes(id))) x.setzen(w => ({ ...w, frei: w.frei.filter(id => ids.includes(id)) }))
    if (x.fehler || ids.some(id => !da?.frei.includes(id))) laden()
  }, [tag, p.zeit])
  useEffect(() => { const f = () => { if (document.visibilityState === 'visible') { p.laden(); laden() } }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [tag, ids?.join()])
  // Ob die Frist um ist, sagt der Server: Die Uhr des Geräts kann falsch gehen
  const ende = Math.min(...(jetzt || []).map(b => Date.parse(b.bis ?? '')).filter(Number.isFinite))
  useEffect(() => { if (ende === Infinity) return; const u = setTimeout(p.laden, Math.min(Math.max(0, ende - Date.now()) + 1000, 2 ** 31 - 1)); return () => clearTimeout(u) }, [ende])
  const frei = ids && !ids.length ? [] : da && da.frei.filter(id => ids.includes(id)), nichts = frei?.length === 0, fehler = p.fehler || x.fehler, offline = ohneNetz || fehler?.status === 0
  return <Seite titel={t('nav.start')} zurueck="haushalt" rechts={fest(tagLang(tag))}>
    <Tagesbuehne titel={nichts ? (name ? t('heute.person_nichts', { name }) : t('heute.jemand_nichts')) : !name ? t('heute.jemand') : tag === heute ? t('heute.frage_person', { name }) : t('heute.frage_person_tag', { name, tag: amTagWort(tag) })} />
    <div class="weiteres" data-person={frei ? 'da' : undefined}>
      {fehler && !offline && <Meldung fehler={fehler} />}
      {nichts ? <p>{name ? t('heute.person_entscheidet', { name }) : t('heute.jemand_entscheidet')}</p>
        : frei ? <><Abschnitt titel={t('heute.person_frei', { name })} unter={(offline || fehler) && standSatz(Math.min(p.zeit, x.zeit))}><Werte werte={frei.map(id => ({ id, symbol: id, name: t('heute.person_leer', { bereich: BEREICHE[id].name, tag: amTagWort(tag) }) }))} /></Abschnitt>
          <p class="leise">{t('heute.person_nur_ansehen', { name })}</p></>
          : offline ? <NurMitNetz was={t('heute.person_netz')} /> : !fehler && <p class="leise" role="status">{t('allgemein.laedt')}</p>}
    </div>
  </Seite>
}

/** Wer keinen Haushalt mit mir teilt und mich nur um Hilfe bittet, steht nur in der Antwort des Servers. */
function NameVomServer({ person }) { const name = useVomServer('/personen', { merken: true }).wert?.find(p => p.id === person)?.name; return <>{name ? t('heute.tag_von', { name }) : t('heute.jemand')}</> }
/** name: Name der Seite (main.jsx); mit Vorsatz beginnt er mit person/<id>/, dahinter steht dieselbe Seite für einen selbst. */
export function PersonStreifen({ name }) {
  const [vorn, person, ...rest] = name.split('/'), mitglied = useMitglied(person)
  if (vorn !== 'person') return null
  return <div class="streifen" data-person-streifen><span>{mitglied ? t('heute.tag_von', { name: mitglied }) : <NameVomServer person={person} />}</span><button type="button" class="textknopf" onClick={() => { location.hash = rest.join('/') }}>{t('heute.mein_tag')}</button></div>
}
