// Welche Bereiche die angemeldete Person führt: ihre Einstellung (bereich_einstellung) oder, ohne eine, die Vorgabe ab Werk. Dazu, was der Server von
// einem Bereich noch nicht hat, weil es auf diesem Gerät wartet.
import { useEffect, useState } from 'preact/hooks'
import { imBereich } from '../gemeinsam/bereiche.js'
import { fach } from './fach.js'
import { speichern, uuid7 } from './fluechtig.js'
import { abgelehntVerwerfen } from './geraet.js'
import { abgelehntes, alle, holen, korb } from './speicher.js'
import { useZeilen } from './tabellen.js'
import { heuteDatum } from './worte.js'

/** {stand, an(bereich), zeile(bereich)}; vor dem ersten Lesen sagt stand „laedt“, dann gilt noch keine Antwort. */
export function useBereiche() {
  const { zeilen, stand } = useZeilen('bereich_einstellung'), zeile = (id) => zeilen.find(z => z.daten.bereich === id)
  return { stand, zeile, an: (id) => zeile(id)?.daten.an ?? !!fach.bereiche[id]?.abWerk }
}

/** Zeilen dieser Tabellen im Ausgangskorb. Wirft, wenn sich die Ablage nicht lesen lässt. */
const wartende = async (tabellen) => (await Promise.all((await korb()).filter(k => tabellen.includes(k.tabelle)).map(k => holen(k.tabelle, k.id)))).filter(Boolean)
/** Bereiche, von denen der Server noch nicht weiß, wie sie auf diesem Gerät eingestellt sind: Für andere gilt solange die alte Einstellung. */
export const umgestellt = async () => new Set((await wartende(['bereich_einstellung'])).map(z => z.daten.bereich))
/** Dasselbe für eine Seite: (Bereich) → ja oder nein, null, solange es nicht gelesen ist. Jede Änderung und jede Antwort des Servers bringt neue Zeilen. */
export function useUmgestellt() {
  const { zeilen } = useZeilen('bereich_einstellung'), [x, setX] = useState({ zeilen: null, da: null })
  useEffect(() => { let gilt = true; umgestellt().then(da => gilt && setX({ zeilen, da }), () => {}); return () => { gilt = false } }, [zeilen])
  return (id) => (x.zeilen === zeilen ? x.da.has(id) : null)
}

const gehoertZu = (bereich) => ({ tabelle, daten }) => !!daten && imBereich(fach.bereiche[bereich], tabelle, daten)
/** Eigene Einträge eines Bereichs, die noch im Ausgangskorb liegen: Nach dem Löschen beim Server kämen sie dort wieder an. */
export const nochHier = async (bereich) => (await wartende(Object.keys(fach.bereiche[bereich].tabellen))).filter(gehoertZu(bereich))
/** Nach dem Löschen eines Bereichs: Auch was der Server nie angenommen hat („Nicht übernommen“), liegt danach nicht mehr auf diesem Gerät. */
export const abgelehntesVerwerfen = async (bereich) => { for (const x of (await abgelehntes()).filter(gehoertZu(bereich))) await abgelehntVerwerfen(x.nr) }

let kette = Promise.resolve()
/**
 * Einen Bereich ab jetzt festhalten oder nicht mehr, auch ohne Netz. Je Bereich gibt es eine Zeile: Eine vorhandene ändert sich, und zwei schnelle Tipps
 * laufen nacheinander, sonst legte jeder eine an, und der letzte soll gelten. Was schon gilt, schreibt nichts; seit: Tag, an dem er wieder anging. Legt
 * ein anderes Gerät zugleich eine an, macht der Server eine daraus. Schaltet jemand aus, lässt er alle Freigaben des Bereichs ruhen, sobald die Zeile
 * bei ihm ist.
 */
export function fuehren(bereich, ja) {
  const lauf = kette.then(async () => {
    const da = (await alle('bereich_einstellung')).find(z => z.daten.bereich === bereich)
    if ((da?.daten.an ?? !!fach.bereiche[bereich]?.abWerk) !== ja) await speichern('bereich_einstellung', da?.id ?? uuid7(), { bereich, an: ja, seit: ja ? heuteDatum() : null })
  })
  kette = lauf.catch(() => {})
  return lauf
}
