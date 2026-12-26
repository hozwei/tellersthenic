// „Auch ohne Netz auf diesem Gerät“ ausschalten, wenn noch etwas nur hier liegt (konto.jsx): was der Knopf im Blatt gerade tut, und das Ausschalten selbst.
// Ohne Bausteine, damit Tests die Datei laden können.
import { abgleichen, haltBeginnen, nachAbgleich, zustand } from './abgleich.js'
import { empfindlichAnhalten, empfindlichAusschalten, empfindlichLage, empfindlichLoslassen, merkmal } from './geraet.js'
import { offenFuer, uuid7 } from './speicher.js'

/** Teilt, was nur hier liegt (geraet.js, empfindlichOffenes), nach den Merkmalen dessen, was die Person verwerfen will. */
const teilen = (liste, weg) => Object.groupBy(liste, x => (weg.includes(merkmal(x)) ? 'fort' : 'bleibt'))
/**
 * Ergebnis {tut, klemmt}: „entscheiden“, solange Abgelehntes bleiben soll (klemmt: der erste solche Eintrag), „netz“, wenn etwas zu übertragen und kein
 * Netz da ist, sonst was ein Tipp tut: „uebertragen“, „verwerfen“ oder, wenn nichts mehr offen ist, „aus“.
 */
export function ausschaltKnopf(liste, weg, ohneNetz) {
  const { bleibt = [] } = teilen(liste, weg), klemmt = bleibt.find(x => x.nr)
  return { klemmt, tut: klemmt ? 'entscheiden' : bleibt.length ? (ohneNetz ? 'netz' : 'uebertragen') : liste.length ? 'verwerfen' : 'aus' }
}
/** Hat der Server diesen Eintrag bestätigt (dort: geraet.js, empfindlichLage)? spaeter: auch in einer späteren Fassung. Von Abgelehntem weiß es niemand. */
export const angekommen = (x, dort, spaeter = false) => !x.nr && dort.some(y => y.tabelle === x.tabelle && y.id === x.id && (y.rev === x.rev || (spaeter && y.rev > x.rev)))

/** So lange wartet das Verwerfen auf den Server; es geht auch ohne ihn. */
export const GEDULD = { ms: 10_000 }
const hoechstens = (lauf) => { let uhr; return Promise.race([lauf, new Promise(ok => { uhr = setTimeout(ok, GEDULD.ms) })]).finally(() => clearTimeout(uhr)) }

/**
 * Ein offenes Blatt: waehlen(liste, weg) hält an, was verworfen werden soll; ausschalten(liste, weg) überträgt das Übrige, verwirft das Gewählte und schaltet
 * aus; schliessen() lässt alles, wie es war. Verworfen wird erst zusammen mit dem Ausschalten: Scheitert das Übertragen, kommt etwas dazu oder schließt die
 * Person das Blatt inzwischen, ist nichts verloren.
 */
export function ausschaltVorhaben() {
  const person = offenFuer(), kennung = uuid7()
  let halt = null, zu = false, kette = Promise.resolve(), beenden = null
  // Ein anderes Konto: Sein Schalter ist nicht gemeint
  const gilt = () => !zu && offenFuer() === person
  const nacheinander = (fn) => { const lauf = kette.then(fn); kette = lauf.catch(() => {}); return lauf }
  /** Danach nimmt kein Abgleich das Gewählte mehr mit. Einer, der schon läuft, hat es vielleicht dabei: Seine Antwort sagt, ob der Server es hat. */
  const anhalten = async (weg, alles) => {
    await nacheinander(async () => { if (gilt()) { beenden ??= await haltBeginnen(kennung); halt = await empfindlichAnhalten(weg, { bisher: halt, kennung, alles }) } })
    if (weg.length && gilt()) await hoechstens(nachAbgleich(() => {}))
  }
  return {
    waehlen: (liste, weg) => anhalten(teilen(liste, weg).fort || []),
    schliessen: () => { zu = true; return nacheinander(async () => { const h = halt; halt = null; try { if (h) await empfindlichLoslassen(h) } finally { beenden?.() } }) },
    /**
     * Ergebnis {aus, fehler, rest, gesendet, frueher, ungewiss}: fehler des Abgleichs; rest: was sich nicht übertragen ließ; gesendet: Gewähltes, das der Server
     * inzwischen hat; frueher: Gewähltes, von dem er eine Fassung vor der letzten Änderung hat, was in liste noch nicht stand. ungewiss: Gewähltes liegt vielleicht schon dort, und in liste stand das noch nicht. Dann bleibt eingeschaltet, bis die Person es weiß.
     */
    async ausschalten(liste, weg) {
      const { fort = [], bleibt } = teilen(liste, weg), nein = { aus: false, fehler: null, rest: 0, gesendet: [], frueher: [], ungewiss: false }, gewaehlt = new Set(fort.map(merkmal))
      const offeneFragen = async () => (await empfindlichLage()).liste.filter(x => x.vielleicht && gewaehlt.has(merkmal(x)))
      await anhalten(fort, true)
      // Was schon einmal ohne Antwort hinausging, danach fragt der nächste Abgleich den Server; ohne Netz bleibt es offen
      if (gilt() && (bleibt || (navigator.onLine !== false && (await offeneFragen()).length))) { const lauf = abgleichen(); await (bleibt ? lauf : hoechstens(lauf)); if (bleibt && zustand.fehler) return { ...nein, fehler: zustand.fehler } }
      if (!gilt()) return nein
      const bekannt = new Set(fort.filter(x => x.vielleicht).map(merkmal))
      if ((await offeneFragen()).some(x => !bekannt.has(merkmal(x)))) return { ...nein, ungewiss: true }
      const { liste: jetzt, dort } = await empfindlichLage(), vorher = fort.map(x => ({ x, y: jetzt.find(y => !x.nr && merkmal(y) === merkmal(x)), d: dort.find(d => d.tabelle === x.tabelle && d.id === x.id && d.rev < x.rev) })).filter(({ x, y, d }) => y && d && y.version !== x.version)
      const rest = await empfindlichAusschalten({ verwerfen: fort })
      // War die frühere Fassung das Löschen, ist der Eintrag dort jetzt weg
      return { ...nein, aus: !rest, rest, gesendet: [...fort.filter(x => angekommen(x, dort)), ...vorher.filter(({ d }) => d.geloescht).map(({ x }) => ({ ...x, geloescht: true }))], frueher: vorher.filter(({ d }) => !d.geloescht).map(({ x }) => x) }
    }
  }
}
