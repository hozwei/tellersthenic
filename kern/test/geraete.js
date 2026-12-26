// Testhilfe für die App in Node: Browser-Umgebung zum Nachbau von IndexedDB (idb.js), mehrere Geräte nacheinander und eine Uhr zum Stellen.
import { fachSetzen } from '../web/fach.js'
import { MARKE } from '../../marke.js'
import { idbNachbau, ohneSprachen } from './idb.js'
import { TABELLEN } from './probe/gemeinsam/tabellen.js'
import { BEREICHE } from './probe/gemeinsam/bereiche.js'

ohneSprachen()
let merker = new Map()
globalThis.localStorage = { getItem: (k) => merker.get(k) ?? null, setItem: (k, w) => { merker.set(k, String(w)) }, removeItem: (k) => { merker.delete(k) } }
globalThis.document ??= Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: {} })
const fenster = new EventTarget()
globalThis.addEventListener ??= fenster.addEventListener.bind(fenster)
export const fensterEreignis = (art) => fenster.dispatchEvent(new Event(art))
globalThis.BroadcastChannel = undefined // hielte den Prozess offen; ein Test darf vor dem ersten beobachten() einen Nachbau setzen
fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE })

export const s = await import('../web/speicher.js'), g = await import('../web/geraet.js'), a = await import('../web/abgleich.js'), f = await import('../web/fluechtig.js'), t = await import('../web/tabellen.js')

/** Ein Gerät einer Person: eigene Datenbank, eigener localStorage. wechseln() macht es zum laufenden. */
export function geraet(person) {
  const x = { person, idb: idbNachbau(), merker: new Map(),
    async wechseln() { a.anhalten(); s.schliessen(); globalThis.indexedDB = x.idb; merker = x.merker; await s.oeffnen(person); await g.bereitmachen(); return x },
    ablage: (n) => [...x.idb.lager.get(MARKE.technisch + '-' + person).get(n).zeilen.values()],
    meta: (k) => x.ablage('meta').find(m => m.k === k)?.w,
    strom: (art = 'ich') => x.ablage('stroeme').find(y => y.strom.startsWith(art + ':')),
    /** Alles, was wirklich auf dem Gerät steht, als Text. */
    alles: () => JSON.stringify([['zeilen', 'korb', 'stroeme', 'abgelehnt', 'meta'].map(x.ablage), [...x.merker]]) }
  return x
}
const echt = Date.now
export const uhr = { stellen: (versatz) => { Date.now = () => echt() + versatz }, zurueck: () => { Date.now = echt } }
export const TAG_MS = 86400_000
export const tag = (n = 0) => new Date(Date.now() + n * TAG_MS).toLocaleDateString('sv')
export const ruhe = (ms = 20) => new Promise(r => setTimeout(r, ms))
