// Eigener Faden für einen schweren Auftrag, mit eigener Verbindung zur Datenbank: Rechnet er lange, bleibt die App trotzdem flüssig. auftrag.js startet ihn
// und beendet ihn beim Abbruch. Die Datei des Auftrags liefert als default eine Funktion, die denselben Kontext bekommt wie ein leichter Auftrag.
import { parentPort, workerData } from 'node:worker_threads'
import { kontext } from './auftrag.js'
import { Ausgang } from './ausgang.js'
import { pool as neuerPool } from './db.js'
import { geheim } from './geheim.js'
import { Fehler } from './hilfen.js'

const { datei, angaben, e, plaetze, anlaesse, ziele } = workerData, an = /** @type {import('node:worker_threads').MessagePort} */ (parentPort)
const log = Object.fromEntries(['info', 'warn', 'error'].map(stufe => [stufe, (a, text) => {
  // Ein Fehler geht nur mit Name, Text und Code hinüber: Fehler der Datenbank nennen sonst den Inhalt der Zeile
  const klar = (x) => (x instanceof Error ? { name: x.name, message: x.message, code: /** @type {any} */ (x).code } : x)
  an.postMessage({ log: stufe, angaben: a && typeof a === 'object' && !(a instanceof Error) ? Object.fromEntries(Object.entries(a).map(([k, w]) => [k, klar(w)])) : klar(a), text })
}]))
const pool = neuerPool({ ...e.db, max: 2 })
try {
  const k = kontext({ pool, e, geheim: geheim(e.geheimSchluessel), ausgang: new Ausgang(e, ziele, { log }), plaetze, anlaesse, log }, angaben, new AbortController().signal)
  an.postMessage({ ergebnis: await (await import(datei)).default(k) })
} catch (err) {
  an.postMessage({ fehler: err instanceof Fehler ? { status: err.status, schluessel: err.schluessel } : { text: err.message, stack: err.stack } })
} finally { await pool.end().catch(() => {}) }
