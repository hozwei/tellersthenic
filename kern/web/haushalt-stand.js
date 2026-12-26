// Haushalt, der Stand dazu: die eigenen Haushalte vom Server oder vom Gerät, eine Änderung beim Server, was vor einem Wechsel noch hinaus muss, und was
// jemand angelegt hat.
import { api, ApiFehler } from './api.js'
import { t } from './sprache.js'
import { abgleichen } from './abgleich.js'
import { fach } from './fach.js'
import { korb } from './speicher.js'
import { useHaushalte, useZeilen } from './tabellen.js'
import { heuteDatum } from './worte.js'
import { useAbgleich, useEinmal, useVomServer } from './seite.jsx'
import { fehlerMelden, mitStand, useDa, useFehler } from './bausteine.jsx'
import { mitSatz } from './haushalt-regeln.js'

/**
 * {liste, stand, ohneNetz, fehler, holen(), neuLaden()}. stand: die Liste vom Server oder null; liste: sie, sonst die vom Gerät. Die weiß nicht, wer wartet,
 * seit wann jemand dabei ist und ob ein Antrag läuft. holen: die Liste von jetzt, sonst der Fehler. neuLaden: nach jeder Änderung; ergibt sie oder null und
 * stößt den Abgleich an, damit das Gerät es auch weiß.
 */
export function useLage() {
  const s = useVomServer('/haushalte', { immer: true, merken: true }), geraet = useHaushalte(), { ohneNetz } = useAbgleich()
  // Zuerst setzen: Eine Antwort, die schon vorher unterwegs war, kennt die Änderung noch nicht und zählt nicht mehr
  const holen = async () => { s.setzen(l => l); const l = await api('/haushalte', { frist: 8000 }); s.setzen(() => l); return l }
  const neuLaden = async () => { const l = await holen().catch(() => null); abgleichen(); return l }
  return { liste: s.wert ?? geraet, stand: s.wert, ohneNetz, fehler: ohneNetz ? null : s.fehler, holen, neuLaden }
}

/**
 * Eine Änderung beim Server, einmal je Tipp: {tun(fn, schon), laeuft, fehler}. Danach steht da, was der Server jetzt sagt; schon(stand) erkennt daran, dass
 * sie gewirkt hat, auch wenn die Antwort verloren ging. Ergebnis: {ergebnis, stand} (bausteine.jsx, mitStand), gescheitert null.
 */
export function useTat({ neuLaden }) {
  const [nurEiner, laeuft] = useEinmal(), [fehler, setFehler] = useFehler(), da = useDa()
  const tun = (fn, schon = () => false) => nurEiner(async () => {
    setFehler(null)
    const r = await mitStand(fn, neuLaden, schon)
    if (!r.fehler) return r
    const e = mitSatz(r.fehler, { 'haushalt.kein_mitglied': t('haushalt.kein_mitglied') }); if (da.current) setFehler(e); else fehlerMelden(e)
    return null
  })
  return { tun, laeuft, fehler }
}

/**
 * Bevor jemand einen Haushalt wechselt: Was noch im Korb liegt, soll vorher ankommen. kopieAus: Aus diesem Haushalt soll etwas mitkommen. Der Server kopiert
 * nur, was er schon hat; liegt davon noch etwas hier, wirft es, und der Wechsel geht nicht hinaus.
 */
export async function korbLeeren(kopieAus = null) {
  if ((await korb().catch(() => null))?.length !== 0) await abgleichen()
  if (!kopieAus) return
  const rest = await korb().catch(() => { throw new ApiFehler(409, { meldung: t('allgemein.speicher_fehlt') }) })
  if (rest.some(x => x.strom === 'h:' + kopieAus && fach.tabellen[x.tabelle]?.mitnehmen)) throw new ApiFehler(409, { meldung: t('haushalt.erst_uebertragen') })
}

/**
 * Was eine Person in einem Haushalt angelegt hat: {stand, zahlen: [[tabelle, n]], kopie, rest}. zahlen: Tabellen, aus denen beim Wechsel eine Kopie mitkommt
 * (mitnehmen), mit alles: jede. kopie: Kommt etwas mit? rest: Steht dort etwas, das nie mitkommt? stand: da | laedt | unbekannt; dann sagt die Seite keine Zahl,
 * und kopie und rest gelten als ja.
 */
export function useAngelegt(haushalt, person, { alles = false } = {}) {
  const zahlen = [], heute = heuteDatum(); let stand = 'da', kopie = false, rest = false
  // Die Tabellen des Fachs ändern sich nie: Die Reihenfolge der Hooks bleibt gleich
  for (const [tabelle, d] of Object.entries(fach.tabellen).filter(([, d]) => d.strom === 'h')) {
    const zaehlt = alles || !!d.mitnehmen, z = useZeilen(tabelle, zaehlt ? { alle: true } : { von: heute, bis: heute }), hier = z.zeilen.filter(x => x.haushalt_id === haushalt), eigene = hier.filter(x => x.erstellt_von === person).length
    if (zaehlt) { zahlen.push([tabelle, eigene]); if (z.stand !== 'da') stand = stand === 'unbekannt' || z.stand !== 'laedt' ? 'unbekannt' : 'laedt' }
    if (d.mitnehmen) kopie ||= eigene > 0 || z.stand !== 'da'; else rest ||= hier.length > 0 || z.stand !== 'da'
  }
  return { stand, zahlen, kopie, rest }
}
