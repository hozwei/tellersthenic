// Sperren für alles, was Zeilen im Abgleich, Freigaben oder Mitgliedschaften schreibt, und das Lesen ohne Sperre aus einem Schnappschuss.
//
// - Gesperrt werden Besitzer (Person oder Haushalt), nie einzelne Zeilen. Wer schreibt, hält die Sperre bis zum Festschreiben. So werden die
//   Änderungsnummern eines Besitzers in ihrer Reihenfolge sichtbar, und kein Gerät überspringt eine.
// - Im Prozess wartet jede Anfrage zuerst in der Schlange ihrer eigenen Person, dann bei jedem Besitzer, erst danach mit einer Verbindung zur
//   Datenbank. Sonst belegte eine Person oder ein Haushalt alle Verbindungen, und niemand sonst käme dran.
// - Eine Frist für alles zusammen. Wer sie überschreitet, gibt seine Plätze frei und bekommt 503.
import { AsyncLocalStorage } from 'node:async_hooks'
import { Fehler } from './hilfen.js'

/** frist: ms für Warten und Sperren; einlass, besitzer, lesen: höchstens so viele wartende Anfragen je Schlange, darüber 429; leser: zugleich lesende je Person. */
export const SPERREN = { frist: 10_000, einlass: 10, besitzer: 100, lesen: 10, leser: 2 }

const uhr = () => performance.now()
const besetzt = () => new Fehler(503, 'abgleich.besetzt')
/** Ende der Frist einer Anfrage, die jetzt eingeht. */
export const fristAb = () => uhr() + SPERREN.frist

/** Schlangen je Schlüssel. Läuft die Frist beim Warten ab, ist der Platz sofort wieder frei. */
export class Schlange {
  /** @type {Map<string, {laufend: number, warten: {los: () => void}[]}>} */
  #je = new Map()
  /** @param {() => number} zugleich  @param {() => number} wartend */
  constructor(zugleich, wartend) { this.zugleich = zugleich; this.wartend = wartend }

  /** Wartet auf einen Platz. Ergebnis: Funktion, die ihn freigibt.
   * @returns {Promise<() => void>} */
  nimm(schluessel, bis) {
    let e = this.#je.get(schluessel)
    if (!e) this.#je.set(schluessel, e = { laufend: 0, warten: [] })
    const platz = e
    const belegen = () => {
      platz.laufend++
      let frei = false
      return () => { if (frei) return; frei = true; platz.laufend--; this.#weiter(schluessel, platz) }
    }
    if (platz.laufend < this.zugleich() && !platz.warten.length) return Promise.resolve(belegen())
    if (platz.warten.length >= this.wartend()) return Promise.reject(new Fehler(429, 'fehler.zu_viele'))
    return new Promise((ok, fehler) => {
      const w = { los: () => { clearTimeout(ende); ok(belegen()) } }
      const ende = setTimeout(() => {
        const i = platz.warten.indexOf(w)
        if (i < 0) return
        platz.warten.splice(i, 1)
        this.#weiter(schluessel, platz)
        fehler(besetzt())
      }, Math.max(0, bis - uhr()))
      platz.warten.push(w)
    })
  }

  #weiter(schluessel, e) {
    while (e.warten.length && e.laufend < this.zugleich()) e.warten.shift()?.los()
    if (!e.laufend && !e.warten.length && this.#je.get(schluessel) === e) this.#je.delete(schluessel)
  }
}

/** Verbindung aus dem Pool mit Frist. pg-pool kennt kein Abbrechen: Kommt sie zu spät, geht sie sofort zurück. */
async function verbinden(pool, bis) {
  const kommt = pool.connect()
  let ende
  const abgelaufen = new Promise(r => { ende = setTimeout(() => r(null), Math.max(0, bis - uhr())) })
  const c = await Promise.race([kommt, abgelaufen]).finally(() => clearTimeout(ende))
  if (!c) { kommt.then(k => k.release(), () => {}); throw besetzt() }
  return c
}

async function transaktion(pool, bis, beginn, fn) {
  const c = await verbinden(pool, bis)
  try {
    await c.query(beginn)
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally { c.release() }
}

/** Besitzer als Text: 'p:<person>' und 'h:<haushalt>'. */
export const person = (id) => 'p:' + id
export const haushalt = (id) => 'h:' + id
/** Personen vor Haushalten, dann nach Kennung: Alle nehmen Sperren in derselben Reihenfolge, so warten nie zwei gegenseitig. */
const reihenfolge = (a, b) => (a[0] === b[0] ? (a < b ? -1 : a > b ? 1 : 0) : a[0] === 'p' ? -1 : 1)

/** Sperre eines Besitzers bis zum Ende der Transaktion (Kennung ohne Art: Kennungen sind über Personen und Haushalte hinweg eindeutig). */
export async function besitzerSperre(c, id) {
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('abgleich:' || $1::text, 0))`, [id])
}

const einlass = new Schlange(() => 1, () => SPERREN.einlass)
const jeBesitzer = new Schlange(() => 1, () => SPERREN.besitzer)
const leser = new Schlange(() => SPERREN.leser, () => SPERREN.lesen)

class Fehlt extends Error { constructor(besitzer) { super('weitere Besitzer'); this.besitzer = besitzer } }

/** Läuft gerade fn eines mitSperren? */
const innen = new AsyncLocalStorage()
/** Nur für Tests: fn wie eine andere Anfrage ausführen, nicht als Teil der laufenden. */
export const alsAndereAnfrage = (fn) => innen.exit(fn)

/**
 * Führt fn(c, gesperrt) in einer Transaktion aus, die alle Besitzer sperrt.
 *
 * besitzer ist eine Funktion (db) → Liste. Sie läuft vor dem Sperren und danach noch einmal: Kam inzwischen einer dazu, beginnt alles mit der
 * größeren Menge von vorn (höchstens dreimal). fn liest Rechte neu; wer nicht in gesperrt steht, gilt für diese Anfrage als nicht erlaubt.
 * fn kann mehrmals laufen und darf deshalb außerhalb der Transaktion nichts verändern. Es holt nie eine zweite Verbindung und ruft nie selbst
 * mitSperren auf.
 *
 * @template T
 * @param {import('pg').Pool} pool
 * @param {{person?: string|null, besitzer: (db: any) => Promise<string[]>|string[], bis?: number}} angaben
 *   person: wer handelt, für den Einlass (leer: der Nachtlauf); bis: Ende der Frist, von einem früheren Schritt derselben Anfrage weitergereicht
 * @param {(c: import('pg').PoolClient, gesperrt: Set<string>) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function mitSperren(pool, { person: wer = null, besitzer, bis = fristAb() }, fn) {
  if (innen.getStore()?.offen) throw new Error('mitSperren in mitSperren: alle Besitzer im äußeren Aufruf nennen')
  const marke = { offen: true }
  return innen.run(marke, async () => {
    const raus = wer ? await einlass.nimm(wer, bis) : () => {}
    try {
      /** @type {Set<string>} */
      let menge = new Set()
      let mehr = 0, verklemmt = 0
      for (;;) {
        const c = await verbinden(pool, bis)
        try { menge = new Set([...menge, ...await besitzer(c)]) } finally { c.release() }
        try { return await gesperrtAusfuehren(pool, menge, bis, besitzer, fn) } catch (e) {
          if (e instanceof Fehlt) { if (++mehr > 3) throw besetzt(); menge = new Set([...menge, ...e.besitzer]) }
          else if (e.code === '40P01') { if (++verklemmt > 3) throw besetzt() }
          else throw e
        }
      }
    } finally { marke.offen = false; raus() }
  })
}

async function gesperrtAusfuehren(pool, menge, bis, besitzer, fn) {
  const liste = [...menge].sort(reihenfolge), raus = []
  try {
    for (const b of liste) raus.push(await jeBesitzer.nimm(b, bis))
    return await transaktion(pool, bis, 'BEGIN', async (c) => {
      try {
        for (const b of liste) {
          const rest = Math.ceil(bis - uhr())
          if (rest <= 0) throw besetzt()
          await c.query(`SET LOCAL lock_timeout = ${rest}`) // nie 0: Das schaltete die Frist ab
          await besitzerSperre(c, b.slice(2))
        }
        await c.query('SET LOCAL lock_timeout = 0')
      } catch (e) { throw e.code === '55P03' ? besetzt() : e }
      const fehlt = (await besitzer(c)).filter(b => !menge.has(b))
      if (fehlt.length) throw new Fehlt(fehlt)
      return fn(c, new Set(menge))
    })
  } finally { for (const r of raus.reverse()) r() }
}

/**
 * Liest ohne Sperre aus einem Schnappschuss: Alle Abfragen in fn sehen denselben Augenblick. Das genügt, weil Schreibende ihre Sperre bis zum
 * Festschreiben halten. Je Person lesen höchstens SPERREN.leser Anfragen zugleich; die Frist beginnt hier neu, denn Geschriebenes steht schon fest.
 * @template T
 * @param {import('pg').Pool} pool
 * @param {string} wer
 * @param {(c: import('pg').PoolClient) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function imSchnappschuss(pool, wer, fn) {
  const bis = fristAb(), raus = await leser.nimm(wer, bis)
  try { return await transaktion(pool, bis, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', fn) } finally { raus() }
}
