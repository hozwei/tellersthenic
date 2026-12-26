// Mechanik des Offline-Abgleichs. Sie kennt keine Tabelle: Was es gibt und welche Regeln gelten, steht in den Beschreibungen des Fachs
// (beschreibung.js). Schreiben und Lesen sind getrennt:
//
// - korbSchreiben führt den Ausgangskorb eines Geräts unter den Sperren aller betroffenen Besitzer aus (sperren.js), je Eintrag mit einem
//   Sicherungspunkt. Ein abgelehnter Eintrag betrifft nur sich selbst. Bei gleichzeitiger Änderung gewinnt die spätere Gerätezeit, je nach Tabelle für die
//   Zeile oder für jede Spalte einzeln; was dabei verliert, kommt in abgleich_konflikt. Dieselbe Anfrage noch einmal ändert nichts.
// - ergebnisseLesen und stroemeLesen lesen danach ohne Sperre aus einem Schnappschuss, was das Gerät davon und von anderen erfährt.
//
// Daten liegen in Strömen: ich:<person>, empfindlich:<person>, h:<haushalt>. Jeder hat seinen eigenen Stand, eine Änderungsnummer.
import { createHash } from 'node:crypto'
import { beschreibungenLesen } from './beschreibung.js'
import { listenfassung } from '../gemeinsam/bereiche.js'
import { KERNTABELLEN, mitKern } from '../gemeinsam/tabellen.js'
import { Fehler } from './hilfen.js'
import { bereichTabelle, bereicheLesen, darf, erlaubtVon } from './rechte.js'
import { haushalt as hBesitzer, person as pBesitzer } from './sperren.js'

const MB = 1024 * 1024
/**
 * Grenzen, die für alle Tabellen gelten; Zeilen und Byte je Besitzer stehen in der Beschreibung jeder Tabelle (grenze). Ist eine erreicht, legt der
 * Abgleich dort nichts Neues an und lässt vorhandene Zeilen nicht weiter wachsen; ändern, kürzen und löschen gehen weiter.
 * konflikte: Fassungen je Person; seite, seiteByte: Zeilen und Inhalt je Antwort; ansicht: Byte der Konflikte je Anzeige; eintrag: Byte einer Zeile; tiefe: Ebenen in JSON;
 * vorausMs: so weit darf eine Geräteuhr vorgehen; anfragen, anfragenByte: gemerkte Anfragen je Person; fassungen, verlaufByte: Verlauf je Zeile und je Haushalt.
 */
export const GRENZEN = { konflikte: 1000, seite: 1000, seiteByte: 4 * MB, ansicht: 1 * MB, eintrag: 64 * 1024, tiefe: 12, vorausMs: 5 * 60_000, anfragen: 10_000, anfragenByte: 20 * MB, fassungen: 20, verlaufByte: 40 * MB }

/** Kanonische Form eines Werts für den Vergleich (Zahlen aus numeric, Zeiten, JSON mit sortierten Schlüsseln). */
function kanon(typ, v) {
  if (v === null || v === undefined) return null
  if (typ === 'zahl' || typ === 'int') return Number(v)
  if (typ === 'zeit') return new Date(v).getTime()
  if (typ === 'datum') return String(v).slice(0, 10)
  if (typ === 'json') return JSON.stringify(sortiert(v))
  return v
}
function sortiert(v) {
  if (Array.isArray(v)) return v.map(sortiert)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortiert(v[k])]))
  return v
}

/**
 * Enthält ein Wert irgendwo das Zeichen NUL (auch in Schlüsseln von Objekten)? PostgreSQL speichert es weder in Text (22021)
 * noch in JSON (22P05); ohne diese Prüfung bräche ein solcher Eintrag den ganzen Abgleich ab. Iterativ.
 */
function mitNul(w) {
  const stapel = [w]
  while (stapel.length) {
    const x = stapel.pop()
    if (typeof x === 'string') { if (x.includes('\0')) return true; continue }
    if (!x || typeof x !== 'object') continue
    for (const [k, y] of Object.entries(x)) { if (k.includes('\0')) return true; stapel.push(y) }
  }
  return false
}

/** Tiefe eines JSON-Werts (iterativ, ohne Rekursion). */
function tiefe(w) {
  let max = 0
  const stapel = [[w, 1]]
  while (stapel.length) {
    const [x, t] = stapel.pop()
    if (!x || typeof x !== 'object') continue
    if (t > max) max = t
    if (t > 13) return t
    for (const y of Object.values(x)) stapel.push([y, t + 1])
  }
  return max
}

/** Halbe Ersatzzeichen (etwa ein beim Kürzen zerschnittenes Emoji) werden zu U+FFFD: jsonb nimmt sie nicht an (22P02), Textspalten speichern sie ohnehin so. */
const wohlgeformt = (w) => (typeof w === 'string' ? w.toWellFormed() : Array.isArray(w) ? w.map(wohlgeformt)
  : w && typeof w === 'object' ? Object.fromEntries(Object.entries(w).map(([k, v]) => [k.toWellFormed(), wohlgeformt(v)])) : w)

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

/** Wert für die Datenbank; leer ist immer NULL, auch in JSON-Spalten. */
const dbWert = (typ, v) => (v === undefined || v === null ? null : typ === 'json' ? JSON.stringify(v) : v)

/** Nur dieser Eintrag wird nicht übernommen; der Rest des Korbs geht weiter. */
export class Abgelehnt extends Error { constructor(schluessel) { super(schluessel); this.schluessel = schluessel } }

/** Gerätezeit als Date; null, wenn sie fehlt, vor 1970 liegt (PostgreSQL liest ein Jahr 0 aus JSON nicht) oder kein Zeitpunkt ist (Schaltsekunde 23:59:60 besteht das Schema, Date kennt sie nicht). */
const geraetezeit = (s) => { const d = s ? new Date(s) : null; return d && d.getTime() >= 0 ? d : null }

/** Name eines Stroms. */
export const stromVon = (art, besitzer) => art + ':' + besitzer
const STROM = /^(ich|empfindlich|h):([0-9a-f-]{36})$/

/** Verstoß gegen Regeln der Datenbank (CHECK, Fremdschlüssel, NOT NULL), Datenfehler (SQLSTATE-Klasse 22, etwa NUL in Text oder JSON) oder zu tief verschachtelt: gilt wie ein Schemafehler. */
const regelfehler = (err) => err instanceof RangeError || /^22/.test(String(err.code ?? '')) || ['23514', '23503', '23502', '54001'].includes(err.code)

/** Der angegebene Eintrag muss zuerst geschrieben werden: Er gibt vielleicht den Schlüssel frei, den dieser braucht. */
class Zuerst extends Error { constructor(kennung) { super('zuerst'); this.kennung = kennung } }

const kennungVon = (e) => e.tabelle + ':' + e.id
/** Prüfsumme eines gesendeten Eintrags: Eine Wiederholung zählt nur, wenn sie genau dasselbe schickt. */
const pruefsumme = (e) => createHash('sha256').update(JSON.stringify(sortiert([e.haushalt_id ?? null, e.version_basis ?? null, !!e.geloescht, e.geaendert_geraet ?? null, e.daten ?? null]))).digest('base64url').slice(0, 24)
/** Ist die Gerätezeit a später als b? Ohne Zeit nie; bei Gleichstand gilt der Server. */
const spaeter = (a, b) => !!a && (!b || a > b)
const spaetere = (a, b) => (spaeter(a, b) ? a : b)
const leer = (v) => v === null || v === undefined || (typeof v === 'object' && !Object.keys(v).length)

/** Schreiben ohne neue Version und ohne neue Nummer (Auslöser abgleich_setzen). Ergebnis: die Zeile aus RETURNING. */
async function stillAendern(c, sql, werte) {
  await c.query(`SELECT set_config('abgleich.schreiben', 'still', true)`)
  const r = await c.query(sql, werte)
  await c.query(`SELECT set_config('abgleich.schreiben', '', true)`)
  return r.rows[0]
}

/** Konten, die gesperrt oder gerade gelöscht werden, schreiben nichts mehr, auch wenn ihre Anfrage schon unterwegs war. */
export async function aktivPruefen(c, person) {
  if (!(await c.query('SELECT 1 FROM benutzer WHERE id = $1 AND aktiv AND loeschen_seit IS NULL', [person])).rowCount) throw new Fehler(401, 'fehler.nicht_angemeldet')
}

/** Mitgliedschaften einer Person: Kennung des Haushalts → {rolle, ruht}. */
export async function mitgliedschaften(c, person) {
  return new Map((await c.query('SELECT haushalt_id, rolle, ruht FROM haushalt_mitglied WHERE benutzer_id = $1', [person])).rows.map(z => [z.haushalt_id, { rolle: z.rolle, ruht: z.ruht }]))
}

/** @typedef {import('./beschreibung.js').Tabelle} Tabelle */
/**
 * Ergebnis eines Eintrags nach dem Schreiben: Von der Zeile stehen nur Kennung und Version da, ihren Inhalt liest ergebnisseLesen im Schnappschuss.
 * @typedef {{tabelle: string, id: string, haushalt_id: string|null, status: 'ok'|'konflikt'|'abgelehnt'|'unbekannt', gewinner?: 'geraet'|'server', fehler?: string, zeile: {id: string, version: number}|null}} Ergebnis
 */

export class Abgleich {
  constructor(tabellen, bereiche = {}, ohneBereich = []) {
    this.bereiche = bereicheLesen(bereiche)
    /** @type {Map<string, Tabelle>} in der Reihenfolge, in der geschrieben wird */
    this.tabellen = beschreibungenLesen(mitKern(tabellen, { bereich_einstellung: bereichTabelle(this.bereiche) }))
    this.namen = [...this.tabellen.keys()]
    this.#bereichePruefen(ohneBereich)
    /** Fassung der Bereichsliste: So weit reicht der Text, den die App beim Freigeben zeigen kann. */
    this.fassung = listenfassung(this.bereiche)
    /** Bereich, für den jemand „für mich eintragen“ erlaubt, je spiegelnder Tabelle. */
    this.eintragen = new Map()
    for (const d of this.tabellen.values()) if (d.spiegelt) {
      const ziel = d.spiegelt.ziel, b = Object.entries(this.bereiche).find(([, x]) => Object.hasOwn(x.tabellen, ziel) && Object.hasOwn(x.zwecke, 'eintragen'))
      if (!b) throw new Error(`Tabelle „${d.name}“: Das Ziel „${ziel}“ gehört zu keinem Bereich mit dem Zweck eintragen`)
      this.eintragen.set(d.name, b[0])
    }
    /** Alle Bereiche, in denen jemand „für mich eintragen“ erlauben kann, auch wenn noch keine Tabelle dorthin spiegelt: Die Erlaubnis gilt in jedem davon. */
    this.eintragBereiche = Object.keys(this.bereiche).filter(b => Object.hasOwn(this.bereiche[b].zwecke, 'eintragen'))
  }

  /**
   * Jede Spalte einer Person gehört zu einem Bereich oder steht ausdrücklich in ohneBereich („tabelle“ oder „tabelle.spalte“): Ein neues Feld, an das
   * niemand gedacht hat, fällt so beim Start auf und nicht erst, wenn es irgendwo auftaucht oder fehlt.
   */
  #bereichePruefen(ohneBereich) {
    const zugeordnet = new Set(ohneBereich)
    for (const [b, { tabellen: liste }] of Object.entries(this.bereiche)) for (const [t, { felder, wo }] of Object.entries(liste)) {
      const d = this.tabellen.get(t)
      if (!d) throw new Error(`Bereich „${b}“: Tabelle „${t}“ gibt es nicht`)
      if (d.besitz !== 'person') throw new Error(`Bereich „${b}“: „${t}“ gehört einem Haushalt`)
      for (const f of [...Object.keys(felder), ...Object.keys(wo)]) if (!Object.hasOwn(d.spalten, f) && !Object.hasOwn(d.lesen, f)) throw new Error(`Bereich „${b}“: Spalte „${t}.${f}“ gibt es nicht`)
      for (const f of Object.keys(felder)) zugeordnet.add(`${t}.${f}`)
    }
    for (const d of this.tabellen.values()) if (d.besitz === 'person' && !Object.hasOwn(KERNTABELLEN, d.name) && !zugeordnet.has(d.name))
      for (const f of [...Object.keys(d.spalten), ...Object.keys(d.lesen)]) if (!zugeordnet.has(`${d.name}.${f}`)) throw new Error(`Spalte „${d.name}.${f}“ gehört zu keinem Bereich und steht nicht in ohneBereich`)
  }

  /** Tabellen eines Stroms (ich, empfindlich, h). */
  imStrom(art) { return [...this.tabellen.values()].filter(d => d.strom === art) }

  // ---------- Ausgabe ----------

  /** Inhalt einer Zeile der Datenbank in der Form der App, ohne Spalten, die nur der Server kennt. */
  #inhalt(d, z) {
    return Object.fromEntries([...Object.entries(d.spalten).map(([k, [typ]]) => [k, typ]), ...Object.entries(d.lesen)].map(([k, typ]) => {
      const v = z[k]
      return [k, v === null || v === undefined ? null : typ === 'zahl' ? Number(v) : typ === 'zeit' ? new Date(v).toISOString() : v]
    }))
  }

  /** Zeile der Datenbank → Form für die App. Gelöschte gehen ohne Inhalt hinaus. */
  ausgabe(tabelle, z) {
    const d = this.tabellen.get(tabelle)
    return {
      tabelle, id: z.id, haushalt_id: z.haushalt_id ?? null, version: Number(z.version), aenderung_nr: Number(z.aenderung_nr), geloescht: !!z.geloescht_am,
      geaendert_geraet: z.geaendert_geraet ? z.geaendert_geraet.toISOString() : null, herkunft: z.herkunft,
      ...(d.besitz === 'haushalt' ? { erstellt_von: z.erstellt_von, geaendert_von: z.geaendert_von } : {}),
      daten: z.geloescht_am ? null : this.#inhalt(d, z)
    }
  }

  /** Inhalt einer Zeile für die eine Stelle, die entscheidet, was hinausgeht (auch der gelöschten: Ob sie zu einem Bereich gehört, sagt nur er). */
  inhalt(tabelle, z) { return this.#inhalt(this.tabellen.get(tabelle), z) }

  /** Zeile, wie die Regeln des Fachs sie als alt bekommen: der ganze Inhalt, auch der gelöschten. */
  #alt(d, z) {
    return z ? { ...this.#inhalt(d, z), geloescht: !!z.geloescht_am, ...(d.besitz === 'haushalt' ? { erstellt_von: z.erstellt_von, geaendert_von: z.geaendert_von } : {}) } : null
  }

  // ---------- Wen betrifft ein Korb? ----------

  /**
   * Besitzer, die für diesen Korb gesperrt werden: die Person selbst, ihre Haushalte, soweit genannt oder gespeichert, und die Personen, für die sie
   * einträgt und eintragen darf. Alles andere wird nicht gesperrt und beim Schreiben einzeln abgelehnt. Läuft vor und nach dem Sperren.
   */
  async besitzerBestimmen(db, person, aenderungen) {
    const menge = new Set([pBesitzer(person)]), meine = await mitgliedschaften(db, person), ziele = new Map()
    for (const [t, liste] of Map.groupBy(aenderungen, e => e.tabelle)) {
      const d = this.tabellen.get(t), s = d.spiegelt
      if (d.besitz === 'person' && !s) continue
      const { rows } = await db.query(`SELECT id, ${d.besitzer} AS besitzer${s ? `, ${s.person} AS ziel` : ''} FROM ${t} WHERE id = ANY($1)`, [liste.map(e => e.id)])
      const da = new Map(rows.map(z => [z.id, z]))
      for (const e of liste) {
        const z = da.get(e.id)
        if (!s) { const h = z ? z.besitzer : e.haushalt_id; if (meine.has(h)) menge.add(hBesitzer(h)); continue }
        const an = z ? (z.besitzer === person ? z.ziel : null) : e.daten?.[s.person]
        if (typeof an === 'string' && UUID.test(an)) { const b = this.eintragen.get(t); if (!ziele.has(b)) ziele.set(b, new Set()); ziele.get(b).add(an) }
      }
    }
    for (const [bereich, an] of ziele) for (const p of await erlaubtVon(db, this.bereiche, { geber: [...an], bereich, zweck: 'eintragen', empfaenger: person })) menge.add(pBesitzer(p))
    return [...menge]
  }

  // ---------- Schreiben ----------

  /** Zahlen auf die Stellen ihrer Spalte runden, bevor verglichen wird: Sonst wäre derselbe Eintrag beim zweiten Senden ungleich dem gespeicherten. */
  #runden(d, daten) {
    for (const [n, [typ, , stellen]] of Object.entries(d.spalten)) if (typ === 'zahl' && stellen !== null && typeof daten[n] === 'number') daten[n] = Number(daten[n].toFixed(stellen))
  }

  /** Gesendeter Inhalt, geprüft gegen das Schema. Zeiten in Listen und Spalten, die zu weit voraus sind, gelten als jetzt. */
  #gesendet(d, daten, k) {
    if (daten === undefined || daten === null) throw new Abgelehnt('abgleich.schema')
    // Spalten, die die App nur liest, darf sie mitsenden; sie werden nicht geschrieben.
    // Halbe Ersatzzeichen zuerst ersetzen: Danach können zwei Listeneinträge gleich sein, die es vorher nicht waren
    const roh = wohlgeformt(Object.fromEntries(Object.entries(daten).filter(([n]) => !Object.hasOwn(d.lesen, n))))
    if (!k.req.compileValidationSchema(d.schema)(roh) || mitNul(roh)) throw new Abgelehnt('abgleich.schema')
    if (Buffer.byteLength(JSON.stringify(roh)) > GRENZEN.eintrag) throw new Abgelehnt('abgleich.schema')
    // Zu tief verschachteltes JSON lässt den Vergleich und PostgreSQL scheitern
    if (Object.keys(d.spalten).some(n => d.spalten[n][0] === 'json' && tiefe(roh[n]) > GRENZEN.tiefe)) throw new Abgelehnt('abgleich.schema')
    for (const [n, feld] of Object.entries(d.vereinigen)) if (feld !== null && roh[n]) {
      // Ohne Schlüssel und Zeit ließe sich später nicht entscheiden, welches Element gilt
      const da = new Set()
      roh[n] = roh[n].map(x => {
        const am = geraetezeit(x?.am)
        if (typeof x?.[feld] !== 'string' || !am || da.has(x[feld])) throw new Abgelehnt('abgleich.schema')
        da.add(x[feld])
        return { ...x, am: this.#gekappt(am, k).toISOString() }
      })
    }
    // Zeiten zu Spalten, die es nicht (mehr) gibt, fallen weg
    if (d.einzeln && roh[d.einzeln]) roh[d.einzeln] = Object.fromEntries(Object.entries(roh[d.einzeln]).filter(([n]) => n !== d.einzeln && Object.hasOwn(d.spalten, n)).map(([n, am]) => {
      const zeit = geraetezeit(am)
      if (!zeit) throw new Abgelehnt('abgleich.schema')
      return [n, this.#gekappt(zeit, k).toISOString()]
    }))
    return roh
  }

  /** Eine Uhr, die zu weit vorgeht, gewönne sonst jeden Konflikt: Solche Zeiten gelten als jetzt. */
  #gekappt(zeit, k) { return zeit && zeit.getTime() > k.jetzt.getTime() + GRENZEN.vorausMs ? k.jetzt : zeit }

  /**
   * Bezüge einer Fassung. fest: Das Ziel muss es geben (auch gelöscht) und demselben Besitzer gehören. weich: Ändert er sich und gehört das Ziel einem
   * Haushalt, in dem die Person keine Mitgliedschaft hat, wird er leer; ein unbekanntes Ziel und ein unveränderter Bezug bleiben stehen.
   * vorhanden: Zeilen, gegen die er unverändert sein kann.
   */
  async #bezuege(c, d, daten, vorhanden, besitzer, mitglied) {
    for (const [spalte, { ziel, art }] of Object.entries(d.bezug)) {
      const id = daten[spalte]
      if (id === null || id === undefined || (art === 'weich' && vorhanden.some(z => z?.[spalte] === id))) continue
      const Z = this.tabellen.get(ziel), { rows: [z] } = await c.query(`SELECT ${Z.besitzer} AS besitzer FROM ${ziel} WHERE id = $1`, [id])
      if (art === 'weich') { if (z && Z.besitz === 'haushalt' && !mitglied.has(z.besitzer)) daten[spalte] = null; continue }
      if (!z) throw new Abgelehnt('abgleich.bezug_fehlt')
      if (z.besitzer !== besitzer) throw new Abgelehnt('abgleich.fremd')
    }
  }

  /** Regeln des Fachs für eine Fassung (zieht Felder in daten nach). Ergebnis true: Der Eintrag wird übergangen, die Fassung des Servers bleibt. */
  async #pruefen(d, daten, alt, k, vereinigt = null) {
    const r = d.pruefen ? await d.pruefen(daten, this.#alt(d, alt), vereinigt ? { ...k.regeln, vereinigt } : k.regeln) : null
    if (r?.ablehnen) throw new Abgelehnt(r.ablehnen)
    if (daten) this.#runden(d, daten)
    return !!r?.uebergehen
  }

  /** Fassung, die aus dem Gesendeten auf der Zeile alt entsteht: fehlende Felder ergänzt, geprüft, Bezüge geklärt. A: Zeile der gesendeten Kennung. */
  async #fassung(c, d, roh, alt, A, besitzer, k) {
    // Was die App nicht kennt, bleibt, wie es in der gesendeten Zeile steht, auch wenn der Eintrag über den Schlüssel auf eine andere übergeht
    // Eine Verbindung schiebt keine Zeile auf eine andere: Eine der beiden verlöre, was sie nicht sieht
    if (k.durch && A && alt && alt.id !== A.id && !alt.geloescht_am) throw new Abgelehnt('abgleich.schluessel')
    // Eine Verbindung bekommt bei einer Zeile, die sie nur über den Schlüssel trifft, deren verdeckte Felder statt der Vorgaben
    const daten = structuredClone(k.durch && !A && alt && !alt.geloescht_am ? k.durch.ergaenzen(d, roh, this.#inhalt(d, alt)) : roh), quelle = A ?? alt
    for (const [n, leer] of Object.entries(d.optional)) if (!Object.hasOwn(daten, n)) daten[n] = (quelle ? this.#inhalt(d, quelle)[n] : null) ?? structuredClone(leer)
    if (await this.#pruefen(d, daten, alt, k)) return null
    await this.#bezuege(c, d, daten, [A, alt], besitzer, k.mitglied)
    if (k.durch) {
      if ((alt && !k.durch.frei(d, this.#inhalt(d, alt))) || !k.durch.frei(d, daten)) throw new Abgelehnt('abgleich.fremd')
      if ((!alt || (d.tag && kanon('datum', alt[d.tag]) !== kanon('datum', daten[d.tag]))) && k.durch.zuAlt(d, daten)) throw new Abgelehnt('abgleich.entfernt')
    }
    return daten
  }

  #schluesselwert(d, x) { return JSON.stringify(d.schluessel.map(s => kanon(d.spalten[s][0], x[s]))) }

  /** Andere Zeile mit demselben Schlüssel, wenn die Fassung neu in dessen Geltung kommt. A: Zeile der gesendeten Kennung. */
  async #schluesselSuchen(c, d, daten, A, id, besitzer) {
    const wo = Object.entries(d.schluesselWo ?? {})
    const inGeltung = (wert) => wo.every(([s, w]) => ((wert(s) ?? null) === null) === (w === 'leer'))
    if (!inGeltung(s => (Object.hasOwn(d.spalten, s) ? daten[s] : A?.[s]))) return null
    if (A && !A.geloescht_am && this.#schluesselwert(d, A) === this.#schluesselwert(d, daten) && inGeltung(s => A[s])) return null
    const filter = d.schluesselWo ? ' AND geloescht_am IS NULL' + wo.map(([s, w]) => ` AND ${s} IS ${w === 'leer' ? '' : 'NOT '}NULL`).join('') : ''
    return (await c.query(`SELECT * FROM ${d.name} WHERE ${d.besitzer} = $1 AND id <> $2${d.schluessel.map((s, i) => ` AND ${s} IS NOT DISTINCT FROM $${i + 3}`).join('')}${filter}`,
      [besitzer, id, ...d.schluessel.map(s => dbWert(d.spalten[s][0], daten[s]))])).rows[0] ?? null
  }

  /** Unterlegene Fassung aufheben, für die Person, von der sie stammt. Kennt sie niemand mehr oder ist sie nicht mehr im Haushalt, entfällt sie. */
  async #konfliktMerken(c, d, z, person, gewinner, daten, geloescht, geraet) {
    if (!person) return
    if (d.besitz === 'haushalt' && !(await c.query('SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [z.haushalt_id, person])).rowCount) return
    await c.query(`INSERT INTO abgleich_konflikt (benutzer_id, strom, tabelle, zeile_id, gewinner, unterlegen, unterlegen_geloescht, unterlegen_geraet)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [person, stromVon(d.strom, z[d.besitzer]), d.name, z.id, gewinner, JSON.stringify(daten), geloescht, geraet])
    // Bei einer Haushaltszeile ist die Person nicht gesperrt, von der die Fassung stammt: dann nur in diesem Strom begrenzen
    await this.konflikteBegrenzen(c, person, d.besitz === 'haushalt' ? stromVon('h', z.haushalt_id) : null)
  }

  /** einzeln: je Spalte mit Zeit der Wert der späteren, bei Gleichstand der des Servers; dazu die Zeiten selbst. */
  #jeSpalte(d, server, geraet) {
    const a = server[d.einzeln] || {}, b = geraet[d.einzeln] || {}, zeiten = { ...a }, werte = {}
    for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const juenger = spaeter(b[n], a[n])
      if (juenger) zeiten[n] = b[n]
      if (Object.hasOwn(d.spalten, n) && !Object.hasOwn(d.vereinigen, n)) werte[n] = (juenger ? geraet : server)[n]
    }
    return { ...werte, [d.einzeln]: zeiten }
  }

  /**
   * Listen aus vereinigen bei gleichzeitiger Änderung: alles aus beiden Fassungen, bei Objekten je Schlüssel das Element mit dem späteren am, bei
   * Gleichstand das des Servers; mit einzeln ebenso jede Spalte für sich. sieger: welche Fassung die übrigen Felder stellt. Ergebnis null: Es gibt nichts
   * zu vereinigen, oder das Ergebnis passt nicht zu Schema oder Regeln. Dann gilt die Fassung des Siegers unverändert, sonst läge auf dem Server eine
   * Zeile, die kein Gerät mehr ändern kann.
   * vomServer, vomGeraet: Kam etwas dazu, was die andere Seite nicht hatte? verlorenS, verlorenG: Verlor die Fassung etwas? gleich: Es ist die des Servers.
   */
  async #vereinigen(d, z, daten, sieger, k) {
    if (!daten || z.geloescht_am || !(d.einzeln || Object.keys(d.vereinigen).length)) return null
    const server = this.#inhalt(d, z), lage = { vomServer: false, vomGeraet: false, verlorenS: false, verlorenG: false }, listen = {}
    for (const [n, feld] of Object.entries(d.vereinigen)) {
      const a = server[n] || [], b = daten[n] || []
      if (feld === null) {
        const alle = [...new Set([...a, ...b])].sort()
        if (alle.length > new Set(b).size) lage.vomServer = true
        if (alle.length > new Set(a).size) lage.vomGeraet = true
        // Was der unterlegenen Fassung fehlte, hat sie vielleicht herausgenommen
        if (d.einzeln && alle.length > new Set(sieger === 'server' ? b : a).size) lage[sieger === 'server' ? 'verlorenG' : 'verlorenS'] = true
        listen[n] = alle
        continue
      }
      const jeB = new Map(b.map(x => [x[feld], x])), ohneAm = ({ am, ...x }) => kanon('json', { ...x, weg: !!x.weg })
      listen[n] = a.map(x => {
        const y = jeB.get(x[feld])
        if (!y) { lage.vomServer = true; return x }
        jeB.delete(x[feld])
        const juenger = Date.parse(y.am) > Date.parse(x.am)
        if (ohneAm(x) === ohneAm(y)) return juenger ? y : x
        if (juenger) { lage.verlorenS = lage.vomGeraet = true; return y }
        lage.verlorenG = lage.vomServer = true
        return x
      })
      if (jeB.size) { lage.vomGeraet = true; listen[n].push(...b.filter(y => jeB.has(y[feld]))) }
    }
    if (sieger === 'server' && !lage.vomGeraet && !d.einzeln) return null
    if (!Object.entries(listen).every(([n, l]) => k.req.compileValidationSchema(d.spalten[n][1])(l))) return null
    const basis = sieger === 'server' ? server : daten
    const neu = structuredClone({ ...Object.fromEntries(Object.keys(d.spalten).map(n => [n, basis[n]])), ...listen, ...(d.einzeln ? this.#jeSpalte(d, server, daten) : {}) })
    try { if (await this.#pruefen(d, neu, z, k, { server, geraet: daten })) return null } catch (err) { if (err instanceof Abgelehnt) return null; throw err }
    // Der Schlüssel ist schon gesucht: Zöge pruefen ihn jetzt nach, stieße die Zeile vielleicht an eine andere
    if (d.schluessel.length && this.#schluesselwert(d, neu) !== this.#schluesselwert(d, basis)) return null
    // Zog pruefen beim Vereinigen etwas nach, was das Gerät nicht geschickt hat, muss es das ebenso erfahren wie ein Element vom Server
    const anders = (f) => Object.keys(d.spalten).filter(n => !Object.hasOwn(listen, n) && kanon(d.spalten[n][0], neu[n]) !== kanon(d.spalten[n][0], f[n]))
    if (sieger === 'geraet' && anders(daten).length) lage.vomServer = true
    if (d.einzeln) {
      // Was leer war und keine Zeit trägt, hat niemand eingegeben
      const verloren = (f) => anders(f).some(n => n !== d.einzeln && (f[d.einzeln]?.[n] || !leer(f[n])))
      lage.verlorenS ||= verloren(server); lage.verlorenG ||= verloren(daten)
    }
    return { neu, ...lage, gleich: !lage.vomGeraet && !anders(server).length }
  }

  /** Menge einer Tabelle je Besitzer (Zeilen und Byte, gelöschte zählen mit), einmal gelesen und mit jedem Eintrag fortgeschrieben. */
  async #menge(c, d, besitzer, k) {
    const schluessel = d.name + ':' + besitzer
    if (!k.mengen.has(schluessel)) {
      const { rows: [m] } = await c.query(`SELECT count(*)::int AS zeilen, coalesce(sum(groesse), 0)::bigint AS byte FROM ${d.name} WHERE ${d.besitzer} = $1`, [besitzer])
      k.mengen.set(schluessel, { zeilen: m.zeilen, byte: Number(m.byte) })
    }
    const m = k.mengen.get(schluessel), dazu = k.buchungen.filter(b => b.schluessel === schluessel)
    return { schluessel, zeilen: m.zeilen + dazu.reduce((n, b) => n + b.zeilen, 0), byte: m.byte + dazu.reduce((n, b) => n + b.byte, 0) }
  }

  /**
   * Eine Zeile anlegen (alt null) oder ändern, mit Grenze und Verlauf. daten null: der Inhalt bleibt; dazu: weitere Spalten des Servers.
   */
  async #zeileSchreiben(c, d, { id, besitzer, alt, daten, loeschen, zeit, herkunft, dazu = {} }, k) {
    const menge = await this.#menge(c, d, besitzer, k)
    if (!alt && menge.zeilen >= d.grenze.zeilen) throw new Abgelehnt('abgleich.grenze')
    const zusatz = daten && d.zusatz ? d.zusatz(this.#alt(d, alt), daten, k.regeln) : {}
    for (const n of Object.keys(zusatz)) if (!Object.hasOwn(d.lesen, n)) throw new Error(`zusatz von „${d.name}“ setzt „${n}“, das nicht in lesen steht`)
    const satz = { ...(daten ? Object.fromEntries(Object.entries(d.spalten).map(([n, [typ]]) => [n, dbWert(typ, daten[n])])) : {}), ...Object.fromEntries(Object.entries(zusatz).map(([n, v]) => [n, dbWert(d.lesen[n], v)])), ...dazu,
      geaendert_geraet: zeit, herkunft, geloescht_am: loeschen ? alt?.geloescht_am ?? k.jetzt : null, ...(d.besitz === 'haushalt' ? { geaendert_von: k.person } : {}) }
    if (!alt) Object.assign(satz, { id, [d.besitzer]: besitzer }, d.besitz === 'haushalt' ? { erstellt_von: k.person } : {})
    const namen = Object.keys(satz), werte = Object.values(satz)
    const { rows: [z] } = alt
      ? await c.query(`UPDATE ${d.name} SET ${namen.map((n, i) => `${n} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [alt.id, ...werte])
      : await c.query(`INSERT INTO ${d.name} (${namen.join(', ')}) VALUES (${namen.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING *`, werte)
    const byte = z.groesse - (alt?.groesse ?? 0)
    if (byte > 0 && menge.byte + byte > d.grenze.byte) throw new Abgelehnt('abgleich.grenze')
    k.buchungen.push({ schluessel: menge.schluessel, zeilen: alt ? 0 : 1, byte })
    k.geschrieben.push({ d, besitzer, alt: alt ?? null, neu: z })
    if (d.verlauf && !z.geloescht_am) await this.verlaufMerken(c, d, z)
    return z
  }

  /** Fassung im Verlauf aufheben: die letzten GRENZEN.fassungen je Zeile, den ganzen Haushalt begrenzt verlaufBegrenzen. */
  async verlaufMerken(c, d, z) {
    await c.query('INSERT INTO verlauf (tabelle, zeile_id, version, haushalt_id, von, daten) VALUES ($1, $2, $3, $4, $5, $6)', [d.name, z.id, z.version, z.haushalt_id, z.geaendert_von, JSON.stringify(this.#inhalt(d, z))])
    await c.query(`DELETE FROM verlauf WHERE tabelle = $1 AND zeile_id = $2 AND version NOT IN (SELECT version FROM verlauf WHERE tabelle = $1 AND zeile_id = $2 ORDER BY version DESC LIMIT $3)`, [d.name, z.id, GRENZEN.fassungen])
  }
  /** Verlauf eines Haushalts begrenzen, einmal je Korb: Die Abfrage liest alle seine Fassungen. */
  async verlaufBegrenzen(c, haushalt) {
    await c.query(`DELETE FROM verlauf v USING (SELECT tabelle, zeile_id, version, sum(groesse) OVER (ORDER BY version DESC) AS bis_hier FROM verlauf WHERE haushalt_id = $1) x
      WHERE x.bis_hier > $2 AND (v.tabelle, v.zeile_id, v.version) = (x.tabelle, x.zeile_id, x.version)`, [haushalt, GRENZEN.verlaufByte])
  }

  /**
   * Ein Eintrag des Ausgangskorbs. A ist die Zeile der gesendeten Kennung, alt die, auf die der Eintrag am Ende wirkt: über den Schlüssel kann es eine
   * andere sein. Ergebnis ohne Inhalt der Zeile, oder Abgelehnt, oder Zuerst.
   */
  async #eintragSchreiben(c, e, k) {
    const d = this.tabellen.get(e.tabelle), hh = d.besitz === 'haushalt', loeschen = !!e.geloescht
    const zeit = this.#gekappt(geraetezeit(e.geaendert_geraet), k)
    // Zeile suchen: Gibt es sie, zählt ihr gespeicherter Besitzer
    const A = (await c.query(`SELECT * FROM ${d.name} WHERE id = $1`, [e.id])).rows[0] ?? null
    if (hh ? A && A.haushalt_id !== e.haushalt_id : e.haushalt_id !== undefined && e.haushalt_id !== null) throw new Abgelehnt('abgleich.fremd')
    // Sichtbar? Wer nicht gesperrt ist, gilt als nicht erlaubt, auch wenn die Mitgliedschaft inzwischen entstand
    const besitzer = hh ? e.haushalt_id : k.person
    if (hh) {
      const m = k.mitglied.get(besitzer)
      if (m?.ruht) throw new Abgelehnt('haushalt.ruht')
      if (!m || !k.gesperrt.has(hBesitzer(besitzer))) throw new Abgelehnt('haushalt.kein_mitglied')
      k.regeln.rolle = m.rolle
    } else if (A ? A.benutzer_id !== k.person : d.festeId && e.id !== k.person) throw new Abgelehnt('abgleich.fremd')
    if (!A) {
      // Löschen, was es hier nicht gibt (ohne Netz angelegt und wieder gelöscht), ist erledigt
      if (loeschen) return { status: 'ok', zeile: null }
      // Das Gerät kannte die Zeile: Sie wurde gelöscht und ist aufgeräumt. Neu angelegt käme Gelöschtes zurück
      if (e.version_basis !== undefined && e.version_basis !== null) throw new Abgelehnt('abgleich.entfernt')
    }
    if (d.nurLesen) throw new Abgelehnt('abgleich.schema')

    // Verbindung: Die gespeicherte Zeile muss in einem freigegebenen Bereich liegen, und was sie nicht sieht, behält seinen Wert
    if (k.durch && A && !k.durch.frei(d, this.#inhalt(d, A))) throw new Abgelehnt('abgleich.fremd')
    let gesendet = e.daten
    if (k.durch && !loeschen && gesendet) {
      // Aus einer gelöschten Zeile kommt Verdecktes nicht zurück
      gesendet = k.durch.ergaenzen(d, gesendet, A && !A.geloescht_am ? this.#inhalt(d, A) : null)
      if (!k.durch.frei(d, gesendet)) throw new Abgelehnt('abgleich.fremd')
    }
    let roh = loeschen ? null : this.#gesendet(d, gesendet, k)
    if (d.spiegelt && roh) {
      // Für wen die Zeile ist, steht nach dem Anlegen fest. Gibt es das Konto nicht mehr, zählt die gesendete Angabe nicht
      const s = d.spiegelt.person
      if (A ? A[s] !== null && roh[s] !== A[s] : roh[s] === null) throw new Abgelehnt('abgleich.schema')
      if (A && A[s] === null) roh = { ...roh, [s]: null }
      // Ohne Erlaubnis ist die Zielperson nicht gesperrt. Vor dem Schreiben prüfen: Der Verweis auf ein Konto, das es nicht gibt, scheiterte sonst
      // anders als der auf ein fremdes, und die Antwort verriete, welche es gibt
      if (!A && !await this.#darfEintragen(c, d, roh[s], k)) throw new Abgelehnt('haushalt.nicht_erlaubt')
    }
    // Übergangen: Die Fassung des Servers bleibt. Kannte das Gerät sie nicht, darf es seine seither geänderte nicht für ihre Nachfolgerin halten
    const uebergangen = (z) => (z && Number(z.version) !== (e.version_basis ?? null) ? { status: 'konflikt', gewinner: 'server', zeile: z } : { status: 'ok', zeile: z })
    let daten = null
    if (roh) { daten = await this.#fassung(c, d, roh, A, A, besitzer, k); if (!daten) return uebergangen(A) }
    else if (await this.#pruefen(d, null, A, k)) return uebergangen(A)

    let alt = A, basis = e.version_basis ?? null, ueberSchluessel = false, ausA = false, entschieden = false
    if (daten && d.schluessel.length) for (let runde = 0, gesucht = daten; ; runde++) {
      const B = await this.#schluesselSuchen(c, d, gesucht, A, e.id, besitzer)
      if (B && k.offen.has(d.name + ':' + B.id)) throw new Zuerst(d.name + ':' + B.id)
      if (!B && alt === A) break
      if (B && A && !entschieden && Number(A.version) !== basis) {
        // Die gesendete Zeile hat inzwischen jemand geändert: zuerst dort entscheiden, wer gewinnt
        if (!spaeter(zeit, A.geaendert_geraet)) {
          await this.#konfliktMerken(c, d, A, k.person, 'server', daten, false, zeit)
          return { status: 'konflikt', gewinner: 'server', zeile: A }
        }
        await this.#konfliktMerken(c, d, A, this.#vonWem(d, A), 'geraet', this.#inhalt(d, A), !!A.geloescht_am, A.geaendert_geraet)
        entschieden = true
        const v = await this.#vereinigen(d, A, daten, 'geraet', k)
        if (v) {
          if (v.verlorenG) await this.#konfliktMerken(c, d, A, k.person, 'server', daten, false, zeit)
          roh = v.neu
          ausA = v.vomServer
        }
      }
      alt = B ?? A
      ueberSchluessel = !!B
      basis = B ? null : entschieden && A ? Number(A.version) : e.version_basis ?? null
      daten = await this.#fassung(c, d, roh, alt, A, besitzer, k)
      if (!daten) return uebergangen(A ?? alt)
      // Zog pruefen den Schlüssel nach, kann er eine andere Zeile treffen: mit ihm noch einmal suchen
      if (this.#schluesselwert(d, daten) === this.#schluesselwert(d, gesucht)) break
      if (runde >= 2) throw new Abgelehnt('abgleich.schluessel')
      gesucht = daten
    }

    if (d.darf) {
      if (!d.darf(this.#alt(d, alt), daten, k.regeln)) throw new Abgelehnt('haushalt.keine_rechte')
      if (ueberSchluessel && A && !A.geloescht_am && !d.darf(this.#alt(d, A), null, k.regeln)) throw new Abgelehnt('haushalt.keine_rechte')
    }
    /** Ging der Eintrag auf eine andere Zeile über, wird die gesendete zum Grabstein und behält ihren Inhalt. */
    const uebergegangen = async () => { if (ueberSchluessel && A && !A.geloescht_am) await this.#zeileSchreiben(c, d, { id: A.id, besitzer, alt: A, daten: null, loeschen: true, zeit, herkunft: k.herkunft }, k) }
    // Kam aus der gesendeten Zeile etwas vom Server dazu, heißt der Gewinner Server, was auch immer an der anderen geschah: Sonst hielte die App die
    // Zeile für ihre eigene Fassung, und ein noch offenes Formular überschriebe die Ergänzung still
    const antwort = (r) => (ausA ? { status: 'konflikt', gewinner: 'server', zeile: r.zeile } : r)
    const schreiben = async (inhalt, wann) => {
      const z = await this.#zeileSchreiben(c, d, { id: e.id, besitzer, alt, daten: inhalt, loeschen, zeit: wann, herkunft: k.herkunft }, k)
      return d.spiegelt ? this.#spiegeln(c, d, alt, z, k) : z
    }

    if (alt && !!alt.geloescht_am === loeschen && (!daten || Object.entries(d.spalten).every(([n, [typ]]) => kanon(typ, alt[n]) === kanon(typ, daten[n])))) {
      await uebergegangen()
      return antwort({ status: 'ok', zeile: alt })
    }
    // Neu, auf der bekannten Fassung, oder ein gelöschter Tag wird neu benutzt (Schlüssel oder feste Kennung, das Gerät kannte die Zeile nicht): kein Konflikt
    const wiederbelebt = alt?.geloescht_am && basis === null && !loeschen && (ueberSchluessel || d.festeId)
    if (!alt || Number(alt.version) === basis || wiederbelebt) {
      const z = await schreiben(daten, wiederbelebt ? spaetere(zeit, alt.geaendert_geraet) : zeit)
      await uebergegangen()
      return antwort({ status: 'ok', zeile: z })
    }
    /** Mit einzeln steht oft alles aus der unterlegenen Fassung in der neuen: Dann gibt es nichts aufzuheben. */
    const ohneVerlust = (v, seite) => !!d.einzeln && !!v && !v[seite]
    // Gleichzeitige Änderung: Die spätere Gerätezeit gewinnt, die andere Fassung bleibt erhalten. In einen Grabstein und in eine Löschung wird nichts
    // vereinigt: Dort käme sonst zurück, was die Person mit der Zeile gelöscht hat
    if (spaeter(zeit, alt.geaendert_geraet)) {
      const v = await this.#vereinigen(d, alt, daten, 'geraet', k)
      if (!ohneVerlust(v, 'verlorenS')) await this.#konfliktMerken(c, d, alt, this.#vonWem(d, alt), 'geraet', this.#inhalt(d, alt), !!alt.geloescht_am, alt.geaendert_geraet)
      if (v?.verlorenG) await this.#konfliktMerken(c, d, alt, k.person, 'server', daten, false, zeit)
      const z = await schreiben(v?.neu ?? daten, zeit)
      await uebergegangen()
      return antwort({ status: 'konflikt', gewinner: v?.vomServer ? 'server' : 'geraet', zeile: z })
    }
    // Was nur das Gerät hatte, kommt in die Zeile des Servers, mit neuer Version, damit alle Geräte es bekommen. Seine Gerätezeit bleibt
    const v = await this.#vereinigen(d, alt, daten, 'server', k)
    if (!ohneVerlust(v, 'verlorenG')) await this.#konfliktMerken(c, d, alt, k.person, 'server', daten ?? this.#inhalt(d, alt), loeschen, zeit)
    let z = alt
    if (v && !v.gleich) {
      if (v.verlorenS) await this.#konfliktMerken(c, d, alt, this.#vonWem(d, alt), 'geraet', this.#inhalt(d, alt), false, alt.geaendert_geraet)
      z = await schreiben(v.neu, alt.geaendert_geraet)
    }
    await uebergegangen()
    return { status: 'konflikt', gewinner: 'server', zeile: z }
  }

  /** Von wem die gespeicherte Fassung stammt. */
  #vonWem(d, z) { return d.besitz === 'haushalt' ? z.geaendert_von : z.benutzer_id }

  /**
   * Für eine andere Person eintragen: Die Zeile z der eintragenden Person (vorher alt) legt bei der Zielperson eine Zeile an und führt sie nach, solange
   * die Erlaubnis gilt und die Zielperson ihre Zeile nicht selbst geändert oder gelöscht hat. Danach gehört sie ihr (stand uebernommen).
   */
  async #spiegeln(c, d, alt, z, k) {
    const s = d.spiegelt, an = z[s.person], Z = this.tabellen.get(s.ziel)
    if (an === null) return z // Das Konto gibt es nicht mehr: nur die eigene Zeile
    const erlaubt = await this.#darfEintragen(c, d, an, k)
    const ziel = alt?.ziel_id ? (await c.query(`SELECT * FROM ${Z.name} WHERE id = $1 AND benutzer_id = $2`, [alt.ziel_id, an])).rows[0] ?? null : null
    const unberuehrt = ziel && ziel.version === alt.ziel_version
    const merken = (n, stand) => stillAendern(c, `UPDATE ${d.name} SET ziel_id = $2, ziel_version = $3, stand = $4 WHERE id = $1 RETURNING *`, [z.id, n.id, n.version, stand])
    if (z.geloescht_am) {
      if (!erlaubt || !unberuehrt || ziel.geloescht_am) return z
      return merken(await this.#zielSchreiben(c, Z, an, ziel, null, z.geaendert_geraet, k), z.stand)
    }
    if (!erlaubt) throw new Abgelehnt('haushalt.nicht_erlaubt')
    const felder = Object.fromEntries(s.felder.map(n => [n, this.#inhalt(d, z)[n]]))
    if (!alt || (unberuehrt && (!ziel.geloescht_am || alt.geloescht_am))) return merken(await this.#zielSchreiben(c, Z, an, ziel, felder, z.geaendert_geraet, k), 'gespiegelt')
    return z.stand === 'uebernommen' ? z : stillAendern(c, `UPDATE ${d.name} SET stand = 'uebernommen' WHERE id = $1 RETURNING *`, [z.id])
  }

  /** Lässt die Person an gerade für sich eintragen? Wer nicht gesperrt ist, gilt als nicht erlaubt. */
  async #darfEintragen(c, d, an, k) {
    return k.gesperrt.has(pBesitzer(an)) && darf(c, this.bereiche, { geber: an, bereich: this.eintragen.get(d.name), zweck: 'eintragen', empfaenger: k.person })
  }

  /** Zeile bei der Zielperson anlegen (ziel null), ändern oder löschen (felder null). Die Kennung vergibt der Server. Regeln und Grenze der Tabelle gelten mit. */
  async #zielSchreiben(c, Z, an, ziel, felder, zeit, k) {
    const kz = { ...k, regeln: { ...k.regeln, person: an, rolle: null, herkunft: 'person:' + k.person } }
    try {
      let daten = null
      if (felder) {
        const vorher = ziel ? this.#inhalt(Z, ziel) : {}
        daten = Object.fromEntries(Object.keys(Z.spalten).map(n => [n, Object.hasOwn(felder, n) ? felder[n] : vorher[n] ?? structuredClone(Z.optional[n] ?? null)]))
        if (!k.req.compileValidationSchema(Z.schema)(daten)) throw new Abgelehnt('abgleich.schema')
      }
      if (await this.#pruefen(Z, daten, ziel, kz)) throw new Abgelehnt('abgleich.schema')
      if (daten) await this.#bezuege(c, Z, daten, [ziel], an, await mitgliedschaften(c, an))
      const { rows: [{ id }] } = ziel ? { rows: [ziel] } : await c.query('SELECT uuidv7() AS id')
      return await this.#zeileSchreiben(c, Z, { id, besitzer: an, alt: ziel, daten, loeschen: !felder, zeit, herkunft: 'person:' + k.person, dazu: ziel ? {} : { angelegt_von: k.person } }, kz)
    } catch (err) { throw err instanceof Abgelehnt || regelfehler(err) ? new Abgelehnt('haushalt.nicht_erlaubt') : err }
  }

  /**
   * Schreibt einen Korb von Änderungen einer Person. Transaktion und Sperren hält der Aufrufer (mitSperren mit besitzerBestimmen). Erst die Tabellen des
   * Haushalts, dann die der Person, je Eintrag ein Sicherungspunkt. Danach die Folgen des Fachs je Tabelle und Besitzer (danach).
   * @param {import('pg').PoolClient} c
   * @param {any} req nur für compileValidationSchema
   * @param {string} person
   * @param {any[]} aenderungen nachsehen: Die Person hat den Eintrag aufgegeben, das Gerät will nur wissen, ob er aus dieser Anfrage schon ausgeführt ist.
   *   Er bringt keinen Inhalt mit und wird nie geschrieben, auch nicht, wenn die erste Sendung verspätet doch noch ankommt
   * @param {{gesperrt: Set<string>, herkunft?: string, anfrage?: string|null, durch?: any}} angaben herkunft: app oder verbindung:<id>; anfrage: Kennung dieses
   *   Korbteils; durch: was eine Verbindung schreiben darf (rechte.js, schreibgrenze)
   * @returns {Promise<Ergebnis[]>}
   */
  async korbSchreiben(c, req, person, aenderungen, { gesperrt, herkunft = 'app', anfrage = null, durch = null }) {
    await aktivPruefen(c, person)
    const { rows: [{ jetzt }] } = await c.query('SELECT now() AS jetzt')
    const mitglied = await mitgliedschaften(c, person)
    // Was aus einer Anfrage schon wurde, die noch einmal kommt, weil ihre Antwort verloren ging
    const gemerkt = anfrage ? (await c.query('SELECT eintraege FROM abgleich_anfrage WHERE benutzer_id = $1 AND anfrage = $2', [person, anfrage])).rows[0]?.eintraege ?? {} : {}
    const neuGemerkt = {}
    const reihe = aenderungen.map((e, i) => ({ e, i })).sort((a, b) => this.namen.indexOf(a.e.tabelle) - this.namen.indexOf(b.e.tabelle) || a.i - b.i)
    /** @type {Ergebnis[]} */
    const ergebnisse = new Array(aenderungen.length)
    const offen = new Map(), mengen = new Map(), geschrieben = []
    const kopf = (e) => ({ tabelle: e.tabelle, id: e.id, haushalt_id: e.haushalt_id ?? null })
    for (const x of reihe) {
      // Vor der Prüfsumme: Zu tief Verschachteltes ließe schon sie scheitern, auch in Feldern, die der Server sonst übergeht
      if (tiefe(x.e.daten) > GRENZEN.tiefe + 1) { ergebnisse[x.i] = { ...kopf(x.e), status: 'abgelehnt', fehler: 'abgleich.schema', zeile: null }; continue }
      const m = Object.hasOwn(gemerkt, kennungVon(x.e)) ? gemerkt[kennungVon(x.e)] : null
      if (m && (x.e.nachsehen || m.s === 'unbekannt' || m.p === pruefsumme(x.e))) ergebnisse[x.i] = { ...kopf(x.e), status: m.s, ...(m.g ? { gewinner: m.g } : {}), zeile: m.i ? { id: m.i, version: m.v } : null }
      else if (x.e.nachsehen) { ergebnisse[x.i] = { ...kopf(x.e), status: 'unbekannt', zeile: null }; neuGemerkt[kennungVon(x.e)] = { s: 'unbekannt' } }
      else offen.set(kennungVon(x.e), x)
    }
    const einer = async ({ e, i }) => {
      offen.delete(kennungVon(e))
      for (let versuch = 0; ; ) {
        const k = { req, person, herkunft, jetzt, durch, mitglied, gesperrt, offen, mengen, buchungen: [], geschrieben: [], regeln: { person, herkunft, jetzt, rolle: null } }
        await c.query('SAVEPOINT eintrag')
        try {
          const r = await this.#eintragSchreiben(c, e, k)
          await c.query('RELEASE SAVEPOINT eintrag')
          for (const b of k.buchungen) { const m = mengen.get(b.schluessel); m.zeilen += b.zeilen; m.byte += b.byte }
          geschrieben.push(...k.geschrieben)
          // gewinner: welche Fassung im Konflikt gilt; die App erkennt ihren Sieg sonst nur an der Gerätezeit, die bei gleicher Millisekunde auf
          // beiden Seiten gleich ist
          ergebnisse[i] = { ...kopf(e), status: r.status, ...(r.gewinner ? { gewinner: r.gewinner } : {}), zeile: r.zeile ? { id: r.zeile.id, version: Number(r.zeile.version) } : null }
          if (r.zeile) neuGemerkt[kennungVon(e)] = { p: pruefsumme(e), s: r.status, ...(r.gewinner ? { g: r.gewinner } : {}), i: r.zeile.id, v: Number(r.zeile.version) }
          return
        } catch (err) {
          await c.query('ROLLBACK TO SAVEPOINT eintrag')
          await c.query('RELEASE SAVEPOINT eintrag')
          if (err instanceof Zuerst) { await einer(offen.get(err.kennung)); continue }
          // Ein belegter Schlüssel: einmal ganz von vorn, dann steht die andere Zeile da und wird gefunden
          if (err.code === '23505' && !versuch++) continue
          // Was gegen Regeln der Datenbank verstößt, betrifft nur den Eintrag; alles andere bricht ab
          const fehler = err instanceof Abgelehnt ? err.schluessel : regelfehler(err) ? 'abgleich.schema'
            : err.code === '23505' ? (/_pkey$/.test(err.constraint) ? 'abgleich.fremd' : 'abgleich.schluessel') : null
          if (!fehler) throw err
          ergebnisse[i] = { ...kopf(e), status: 'abgelehnt', fehler, zeile: null }
          return
        }
      }
    }
    for (const x of reihe) if (offen.has(kennungVon(x.e))) await einer(x)
    for (const h of new Set(geschrieben.filter(x => x.d.verlauf).map(x => x.besitzer))) await this.verlaufBegrenzen(c, h)
    await this.folgen(c, geschrieben, { herkunft, jetzt })
    if (anfrage && Object.keys(neuGemerkt).length) {
      await c.query(`INSERT INTO abgleich_anfrage AS a (benutzer_id, anfrage, eintraege) VALUES ($1, $2, $3) ON CONFLICT (benutzer_id, anfrage) DO UPDATE SET eintraege = CASE WHEN a.groesse < 1000000 THEN a.eintraege || EXCLUDED.eintraege ELSE EXCLUDED.eintraege END`, [person, anfrage, JSON.stringify(neuGemerkt)])
      await this.anfragenBegrenzen(c, person)
    }
    return ergebnisse
  }

  /** Folgen des Fachs (danach) je Tabelle und Besitzer. geschrieben: [{d, besitzer, alt, neu}]. */
  async folgen(c, geschrieben, angaben) {
    for (const d of this.tabellen.values()) {
      if (!d.danach) continue
      for (const [besitzer, zeilen] of Map.groupBy(geschrieben.filter(x => x.d === d), x => x.besitzer))
        await d.danach(c, zeilen.map(({ alt, neu }) => ({ alt, neu })), { ...angaben, [d.besitz]: besitzer })
    }
  }

  /** Unterlegene Fassungen einer Person begrenzen (alle, oder nur die eines Stroms), die ältesten fallen weg. */
  async konflikteBegrenzen(c, person, strom = null) {
    await c.query(`DELETE FROM abgleich_konflikt WHERE id IN (SELECT id FROM abgleich_konflikt WHERE benutzer_id = $1 AND ($3::text IS NULL OR strom = $3) ORDER BY erstellt_am DESC, id DESC OFFSET $2)`, [person, GRENZEN.konflikte, strom])
  }

  /** Gemerkte Anfragen einer Person begrenzen, die ältesten fallen weg. */
  async anfragenBegrenzen(c, person) {
    await c.query(`DELETE FROM abgleich_anfrage a USING (SELECT anfrage, row_number() OVER w AS n, sum(groesse) OVER w AS byte FROM abgleich_anfrage WHERE benutzer_id = $1 WINDOW w AS (ORDER BY am DESC, anfrage)) x
      WHERE a.benutzer_id = $1 AND a.anfrage = x.anfrage AND (x.n > $2 OR x.byte > $3)`, [person, GRENZEN.anfragen, GRENZEN.anfragenByte])
  }

  // ---------- Lesen (im Schnappschuss, ohne Sperre) ----------

  /**
   * Ergebnisse eines Korbs mit den Zeilen von jetzt. Hat eine inzwischen eine andere Version oder gibt es sie nicht mehr, gilt der Server als Gewinner;
   * eine Ablehnung bleibt eine. Darf die Person die Zeile nicht mehr sehen, ist der Eintrag abgelehnt.
   * @param {Ergebnis[]} ergebnisse
   */
  async ergebnisseLesen(c, person, ergebnisse) {
    const mitglied = await mitgliedschaften(c, person), da = new Map()
    for (const [t, liste] of Map.groupBy(ergebnisse, r => r.tabelle)) {
      const { rows } = await c.query(`SELECT * FROM ${t} WHERE id = ANY($1)`, [liste.map(r => (r.zeile ?? r).id)])
      for (const z of rows) da.set(t + ':' + z.id, z)
    }
    return ergebnisse.map(({ haushalt_id: hh, ...r }) => {
      const z = da.get(r.tabelle + ':' + (r.zeile ?? r).id)
      const sichtbar = z && (z.haushalt_id ? mitglied.get(z.haushalt_id)?.ruht === false : z.benutzer_id === person), zeile = sichtbar ? this.ausgabe(r.tabelle, z) : null
      if (r.status === 'abgelehnt') return { ...r, zeile }
      if (!r.zeile) return r
      if (hh && mitglied.get(hh)?.ruht !== false) return { tabelle: r.tabelle, id: r.id, status: 'abgelehnt', fehler: mitglied.has(hh) ? 'haushalt.ruht' : 'haushalt.kein_mitglied', zeile: null }
      return zeile && zeile.version === r.zeile.version ? { ...r, zeile } : { ...r, status: 'konflikt', gewinner: 'server', zeile }
    })
  }

  /**
   * Was sich in den genannten Strömen seit dem Stand des Geräts geändert hat. Ein Strom, den die Person nicht (mehr) lesen darf, fehlt in der Antwort.
   * Zusammen höchstens GRENZEN.seite Zeilen und GRENZEN.seiteByte: Jeder Strom bekommt zuerst denselben Anteil, der Rest geht reihum, und jeder mit
   * Rest bekommt mindestens eine Zeile.
   * @param {any} c
   * @param {string} person
   * @param {{strom: string, seit: number, laden_bis?: number, bereinigt?: number}[]} stroeme
   * @param {{fensterAb?: Record<string, string>, tabellen?: string[], bisMindestens?: number, form?: (d: Tabelle, z: any) => any}} [angaben]
   *   fensterAb: Beginn des Fensters je Tabelle; tabellen: nur diese; bisMindestens: Ein Stand vor dieser Nummer lädt neu; form: Gestalt einer Zeile, null lässt sie weg
   */
  async stroemeLesen(c, person, stroeme, { fensterAb = {}, tabellen = this.namen, bisMindestens = 0, form = (d, z) => this.ausgabe(d.name, z) } = {}) {
    const mitglied = await mitgliedschaften(c, person)
    // Nach dem Zurückspielen einer Sicherung lädt jeder Strom neu, auch einer, den es in ihr noch nicht gab
    const { rows: [n] } = await c.query(`SELECT wert FROM einstellung WHERE schluessel = 'abgleich_neu_ab'`), neuAb = Number(n?.wert ?? 0)
    const aus = [], offen = []
    for (const q of stroeme) {
      const [, art, besitzer] = STROM.exec(q.strom) ?? []
      if (!art || (art === 'h' ? mitglied.get(besitzer)?.ruht !== false : besitzer !== person)) continue
      // Bis zu dieser Nummer sind Zeilen entfernt: Ein älterer Stand muss alles neu laden (voll). Wer schon ab 0 neu lädt, schickt die Nummer als
      // bereinigt mit und blättert ohne erneutes voll weiter
      const { rows: [b] } = await c.query('SELECT bis_nr FROM abgleich_bereinigt WHERE strom = $1', [q.strom]), bis = Math.max(neuAb, bisMindestens, Number(b?.bis_nr ?? 0))
      const o = { strom: q.strom, seit: q.seit, bis, ladenBis: 0, hoechste: 0, kopf: [], n: 0, byte: 0, voll: q.seit > 0 && q.seit < bis && (q.bereinigt || 0) < bis }
      aus.push(o)
      if (o.voll) continue
      offen.push(o)
      const liste = this.imStrom(art).filter(d => tabellen.includes(d.name))
      for (const d of liste) o.hoechste = Math.max(o.hoechste, Number((await c.query(`SELECT max(aenderung_nr) AS nr FROM ${d.name} WHERE ${d.besitzer} = $1`, [besitzer])).rows[0].nr ?? 0))
      // Erstes Laden: Bis zu dieser Nummer fehlen Zeilen vor dem Fenster, danach kommt alles, auch alte Tage
      o.ladenBis = q.laden_bis || (q.seit === 0 ? o.hoechste : 0)
      for (const d of liste) {
        const ab = d.fenster ? fensterAb[d.name] : undefined
        const { rows } = await c.query(`SELECT id, aenderung_nr, groesse FROM ${d.name} WHERE ${d.besitzer} = $1 AND aenderung_nr > $2${ab ? ` AND (aenderung_nr > $4 OR ${d.tag} IS NULL OR ${d.tag} >= $5::date)` : ''} ORDER BY aenderung_nr LIMIT $3`,
          [besitzer, q.seit, GRENZEN.seite + 1, ...(ab ? [o.ladenBis, ab] : [])])
        for (const z of rows) o.kopf.push({ d, id: z.id, nr: Number(z.aenderung_nr), byte: z.groesse })
      }
      // Hatte eine Tabelle mehr Zeilen als gelesen, liegen ihre übrigen hinter der letzten gelieferten Nummer
      o.kopf.sort((x, y) => x.nr - y.nr)
    }
    if (offen.length) {
      const teil = Math.max(1, Math.floor(GRENZEN.seite / offen.length)), teilByte = GRENZEN.seiteByte / offen.length
      let zeilen = 0, byte = 0
      const nimm = (o) => { const x = o.kopf[o.n++]; o.byte += x.byte; zeilen++; byte += x.byte }
      for (const o of offen) while (o.n < o.kopf.length && o.n < teil && (!o.n || o.byte + o.kopf[o.n].byte <= teilByte)) nimm(o)
      for (let weiter = true; weiter;) {
        weiter = false
        for (const o of offen) if (o.n < o.kopf.length && zeilen < GRENZEN.seite && byte + o.kopf[o.n].byte <= GRENZEN.seiteByte) { nimm(o); weiter = true }
      }
    }
    const antwort = []
    for (const o of aus) {
      if (o.voll) { antwort.push({ strom: o.strom, aenderungen: [], stand: 0, mehr: false, laden_bis: 0, voll: true, bereinigt: o.bis }); continue }
      const seite = o.kopf.slice(0, o.n), alle = [], mehr = o.n < o.kopf.length
      for (const [d, liste] of Map.groupBy(seite, x => x.d)) alle.push(...(await c.query(`SELECT * FROM ${d.name} WHERE id = ANY($1)`, [liste.map(x => x.id)])).rows.map(z => form(d, z)).filter(Boolean))
      alle.sort((x, y) => x.aenderung_nr - y.aenderung_nr)
      // Stand: bis zur letzten Nummer der Seite ist alles da. Auf der letzten Seite die höchste des Stroms, auch wenn das Fenster Zeilen wegließ, und
      // mindestens die Nummer, bis zu der entfernt ist: Sonst läge der neue Stand gleich wieder davor, und die nächste Antwort wäre wieder voll
      antwort.push({ strom: o.strom, aenderungen: alle, stand: mehr ? seite.at(-1).nr : Math.max(o.seit, o.bis, o.hoechste), mehr, laden_bis: o.ladenBis, voll: false, bereinigt: o.bis })
    }
    return antwort
  }

  /**
   * Nicht gelöschte Zeilen einer Tabelle nach Tag und Kennung, höchstens zeilen und byte. ab: {tag, id} der letzten schon gelieferten.
   * Ohne Zeitraum (von und bis leer) oder ohne Tag in der Tabelle kommen alle. filter: SQL, welche Zeilen überhaupt zählen.
   * @returns {Promise<{zeilen: any[], weiter: {tag: string|null, id: string}|null, byte: number}>}
   */
  async zeilenLesen(c, d, besitzer, { von = null, bis = null, ab = null, filter = 'true' }, { zeilen, byte }) {
    const tag = d.tag ? `${d.tag}` : 'NULL::date'
    const { rows } = await c.query(`SELECT id, groesse, ${tag} AS tag FROM ${d.name} WHERE ${d.besitzer} = $1 AND geloescht_am IS NULL AND (${filter})
        ${d.tag ? `AND ($2::date IS NULL OR ${tag} >= $2) AND ($3::date IS NULL OR ${tag} <= $3)` : 'AND ($2::date IS NULL OR true) AND ($3::date IS NULL OR true)'}
        AND ($5::uuid IS NULL OR (coalesce(${tag}, '-infinity'::date), id) > (coalesce($4::date, '-infinity'::date), $5::uuid))
      ORDER BY coalesce(${tag}, '-infinity'::date), id LIMIT $6`, [besitzer, von, bis, ab?.tag ?? null, ab?.id ?? null, zeilen + 1])
    let n = 0, summe = 0
    while (n < rows.length && n < zeilen && (!n || summe + rows[n].groesse <= byte)) summe += rows[n++].groesse
    const da = new Map((await c.query(`SELECT * FROM ${d.name} WHERE id = ANY($1)`, [rows.slice(0, n).map(z => z.id)])).rows.map(z => [z.id, z]))
    return { zeilen: rows.slice(0, n).map(z => da.get(z.id)), weiter: n < rows.length && n ? { tag: rows[n - 1].tag, id: rows[n - 1].id } : null, byte: summe }
  }

  /** Haushalte der Person mit ihren Mitgliedern. Ruht die eigene Mitgliedschaft, nur Kennung und Name. */
  async haushalteLesen(c, person) {
    const { rows } = await c.query(`SELECT h.id, h.name, m.rolle, m.ruht, m.vorgabe,
        (SELECT json_agg(json_build_object('id', b.id, 'name', b.anzeigename, 'rolle', x.rolle) ORDER BY x.seit, b.id) FROM haushalt_mitglied x JOIN benutzer b ON b.id = x.benutzer_id WHERE x.haushalt_id = h.id AND NOT x.ruht AND b.loeschen_seit IS NULL) AS mitglieder
      FROM haushalt_mitglied m JOIN haushalt h ON h.id = m.haushalt_id WHERE m.benutzer_id = $1 ORDER BY m.seit, h.id`, [person])
    const andere = [...new Set(rows.filter(h => !h.ruht).flatMap(h => h.mitglieder.map(m => m.id)))].filter(id => id !== person)
    // Darf ich eintragen? Das Gerät muss es auch ohne Netz wissen. Mit mehreren solchen Bereichen zählt jeder
    let erlaubt = new Set(this.eintragBereiche.length ? andere : [])
    for (const bereich of this.eintragBereiche) { const x = await erlaubtVon(c, this.bereiche, { geber: andere, bereich, zweck: 'eintragen', empfaenger: person }); erlaubt = new Set([...erlaubt].filter(id => x.has(id))) }
    return rows.map(h => (h.ruht ? { id: h.id, name: h.name, ruht: true }
      : { id: h.id, name: h.name, ruht: false, rolle: h.rolle, vorgabe: h.vorgabe, mitglieder: h.mitglieder.map(m => ({ ...m, darf_ich_eintragen: erlaubt.has(m.id) })) }))
  }

  /** Eigene, gültige Freigaben für den Coach: Das Gerät braucht sie, um ohne Netz zu wissen, was er benutzen darf. */
  async coachFreigaben(c, person) {
    return (await c.query(`SELECT bereich, felder, mit_notizen, bis, textfassung FROM freigabe WHERE geber = $1 AND zweck = 'coach' AND widerrufen_am IS NULL AND NOT ruht AND (bis IS NULL OR bis > now()) ORDER BY bereich`, [person])).rows
  }
}
