// Abgleich mit dem Server: schickt den Ausgangskorb an POST /api/v1/abgleich und übernimmt die Antwort.
// Läuft beim Start, wenn das Netz zurückkommt, kurz nach jeder Änderung und regelmäßig im Hintergrund. Je Konto läuft in allen
// Tabs höchstens einer zur Zeit (Web Locks), damit kein Tab eine ältere Antwort über eine neuere schreibt.
import { api } from './api.js'
import { abgelehntes, ereignisse, korb, offenFuer } from './speicher.js'
import { anfrageHolen, antwortUebernehmen, halte, halteVergessen, hinweiseHier, teilAbgewiesen, teilGestoert, teilHalbieren, vergessen } from './geraet.js'
import { MARKE } from '../../marke.js'

/** So viele Anfragen höchstens je Lauf; mehr heißt, dass etwas im Kreis geht. Das erste Laden braucht je 1.000 Zeilen eine. */
const RUNDEN = 1000
let laeuft = null
let danach = null
let zeitgeber = null
const ANFANG = { laeuft: false, offen: 0, abgelehnt: 0, fehler: null, zuletzt: null, konflikte: 0, hinweise: [], ausgelassen: [], abgemeldet: false }
/**
 * Stand für das geöffnete Konto; zuletzt: letzter vollständiger Abgleich seit dem Öffnen. ausgelassen: Einträge {tabelle, id, grund} (geraet.js,
 * sendbares), die jetzt nicht hinausgehen; sie warten auf dem Gerät und halten die übrigen nicht auf. abgelehnt: Einträge unter „Nicht übernommen“.
 * offen und abgelehnt sind null, wenn sich die Ablage nicht lesen ließ: Das ist nicht „nichts“.
 */
export const zustand = { ...ANFANG }
export const status = new EventTarget()
/** Gleicher Inhalt: dieselbe Liste, sonst zeichnete jeder Abgleich die Kopfzeile neu. */
const wieBisher = (k, neu) => ({ [k]: JSON.stringify(neu) === JSON.stringify(zustand[k]) ? zustand[k] : neu })
const melden = (z) => { Object.assign(zustand, z); status.dispatchEvent(new Event('status')) }
/** Die Person hat so viele überstimmte Fassungen gesehen; der nächste Abgleich zählt neu. */
export const konflikteGesehen = (n) => melden({ konflikte: Math.max(0, zustand.konflikte - n) })

/** Ein Abgleich je Konto zur Zeit, auch über Tabs hinweg (ohne Web Locks nur je Tab). */
const sperre = (benutzer, fn) => (navigator.locks?.request ? navigator.locks.request(MARKE.kurz + '-abgleich-' + benutzer, fn) : fn())

/** Führt fn aus, sobald kein Abgleich dieses Kontos läuft, auch in keinem anderen Fenster; der nächste wartet solange. */
export const nachAbgleich = (fn) => (navigator.locks?.request ? sperre(offenFuer(), fn) : Promise.resolve(laeuft).then(fn))

/**
 * Solange das Blatt mit dieser Kennung offen ist, hält es etwas an (geraet.js, empfindlichAnhalten). Dafür hält es eine Sperre, und die endet mit seinem Fenster,
 * auch wenn der Browser es beendet. Ohne Web Locks kennt jedes Fenster nur seine eigenen Blätter. Ergebnis: beenden().
 */
const HALT = MARKE.kurz + '-halt-', eigene = new Set()
export async function haltBeginnen(kennung) {
  let ende; const offen = new Promise(ok => { ende = ok })
  eigene.add(kennung)
  if (navigator.locks?.request) await new Promise((ok, nein) => { navigator.locks.request(HALT + kennung, () => { ok(); return offen }).catch(nein) })
  return () => { eigene.delete(kennung); ende() }
}
/** Gibt frei, was ein Blatt anhielt, das es nicht mehr gibt. Erst lesen, dann die Sperren ansehen: Jedes Blatt hat seine, bevor es etwas anhält. */
async function verwaistesFreigeben() {
  const da = (await halte()).filter(k => !eigene.has(k))
  if (!da.length) return
  const offen = (await navigator.locks?.query?.())?.held.map(l => l.name) || [], tot = da.filter(k => !offen.includes(HALT + k))
  if (tot.length) await halteVergessen(tot)
}

const senden = (benutzer, daten) => api('/abgleich', { methode: 'POST', frist: 60000, daten: { benutzer_id: benutzer, ...daten } })
class Gewechselt extends Error {}

/** Ein Lauf: Runden, bis der Korb leer ist (bis auf Wartendes) und jeder Strom vollständig. */
async function einmal(benutzer) {
  const lauf = { voll: null }
  // Inzwischen abgemeldet oder anderes Konto geöffnet: Nichts davon gehört in diese Datenbank. Immer unmittelbar vor dem nächsten Zugriff prüfen.
  const meins = () => { if (offenFuer() !== benutzer) throw new Gewechselt() }
  // Liegt es wirklich am Inhalt? Dieselbe Anfrage ohne Einträge muss gelingen; sonst ist der Weg gesperrt oder der Server gestört, und kein Eintrag kann
  // etwas dafür: später noch einmal, unterwegs bleibt. Einmal je Lauf genügt zum Verkleinern; bevor ein einzelner Eintrag wartet, immer noch einmal.
  let geprueft = false
  const ohneEintraege = async ({ daten: { stroeme, fenster_ab }, teil }) => { if (geprueft && teil.eintraege.length > 1) return; await senden(benutzer, { stroeme, fenster_ab, aenderungen: [] }); geprueft = true; meins() }
  meins(); await verwaistesFreigeben()
  for (let runde = 0; runde < RUNDEN; runde++) {
    meins()
    const a = await anfrageHolen(lauf, { ohneNetz: navigator.onLine === false })
    meins()
    if (a.ausgelassen) melden(wieBisher('ausgelassen', a.ausgelassen))
    let antwort
    try { antwort = await senden(benutzer, a.daten) } catch (e) {
      // Kein Netz, 408, 429, 502 bis 504: später noch einmal, unterwegs bleibt. Ebenso ohne Einträge und bei 401 und 409.
      if (!a.teil || ![400, 403, 413, 500].includes(e.status)) throw e
      meins()
      if (e.status === 500) {
        if (!(await teilGestoert(a.teil))) throw e
        meins(); await ohneEintraege(a); await teilHalbieren(a.teil)
        continue
      }
      // Der ganze Teil ist abgewiesen (Schutzregel eines Proxys, Text sieht wie ein Angriff aus)
      await ohneEintraege(a)
      await teilAbgewiesen(a.teil, { zuGross: e.status === 413 })
      continue
    }
    meins()
    const weiter = await antwortUebernehmen(lauf, a, antwort), hinweise = await hinweiseHier(antwort.hinweise || [])
    if (offenFuer() === benutzer) melden({ konflikte: antwort.konflikte, ...wieBisher('hinweise', hinweise) })
    if (!weiter) return
  }
  throw new Error('Der Abgleich hört nicht auf')
}

/** Was nur auf dem Gerät liegt. */
const zaehlen = async () => { const [offen, abgelehnt] = await Promise.all([korb(), abgelehntes()].map(x => x.then(l => l.length, () => (offenFuer() ? null : 0)))); return { offen, abgelehnt } }

/** Abgleich jetzt. Läuft schon einer, folgt ihm genau ein weiterer: er schickt, was währenddessen geändert wurde. */
export function abgleichen() {
  if (laeuft) return (danach ??= laeuft.then(() => { danach = null; return abgleichen() }))
  const benutzer = offenFuer()
  if (!benutzer) return Promise.resolve() // keine Datenbank offen (abgemeldet, auch in einem anderen Tab): nicht „Abgeglichen“ melden
  // Inzwischen abgemeldet oder ein anderes Konto geöffnet: Das Ergebnis sagt über das jetzige nichts.
  const meins = () => offenFuer() === benutzer
  melden({ laeuft: true })
  laeuft = (async () => {
    try {
      await sperre(benutzer, () => einmal(benutzer))
      if (meins()) melden({ fehler: null, zuletzt: new Date(), abgemeldet: false })
    } catch (e) {
      // 401: Sitzung beendet; 409: die Sitzung gehört inzwischen einem anderen Konto (anderer Tab). Die App prüft das Konto neu.
      if (meins()) melden({ fehler: e.status === 0 ? 'offline' : e.message, abgemeldet: e.status === 401 || e.schluessel === 'abgleich.anderes_konto' })
    }
    const stand = await zaehlen()
    laeuft = null
    melden({ laeuft: false, ...stand, abgemeldet: false })
  })()
  return laeuft
}

/** Startet die Auslöser: Netz zurück, Änderung (nach 1,5 s), sichtbare Seite, alle 2 Minuten. */
let gestartet = false
export function starten() {
  if (gestartet) {
    if (!zeitgeber) zeitgeber = setInterval(() => { if (navigator.onLine !== false) abgleichen() }, 120_000)
    return abgleichen()
  }
  gestartet = true
  let warte = null
  ereignisse.addEventListener('geaendert', (e) => {
    zaehlen().then(melden)
    if (!e.detail?.lokal) return
    clearTimeout(warte)
    warte = setTimeout(() => abgleichen(), 1500)
  })
  ereignisse.addEventListener('anderswo', () => { zaehlen().then(melden) })
  addEventListener('online', () => abgleichen())
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') abgleichen() })
  clearInterval(zeitgeber)
  zeitgeber = setInterval(() => { if (navigator.onLine !== false) abgleichen() }, 120_000)
  return abgleichen()
}

/** Beim Abmelden und beim Wechsel des Kontos. Der Stand beginnt von vorn: Sonst gälte das nächste Konto schon als abgeglichen, bevor seine Daten da sind. */
export function anhalten() { vergessen(); clearInterval(zeitgeber); zeitgeber = null; melden({ ...ANFANG, laeuft: !!laeuft }) }
