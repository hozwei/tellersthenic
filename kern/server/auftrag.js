// Aufträge im Hintergrund: eine Warteschlange in der Datenbank und ein Arbeiter im Server.
//
// - Plätze je Gewicht, damit nichts Eiliges auf etwas Langes wartet (PLAETZE). Schwere laufen in einem eigenen Faden mit eigener Verbindung.
// - Ein Auftrag hält keine Verbindung zur Datenbank, während er arbeitet. Dass er läuft, steht als Sperre mit Ablauf in seiner Zeile, und der Arbeiter
//   verlängert sie. Endet der Server, läuft sie ab, und der Auftrag beginnt neu. Deshalb muss jede Art doppelt laufen dürfen. Wer seine Sperre verloren
//   hat, schreibt kein Ergebnis mehr.
// - Wiederholt wird nach Störungen (Fehler ab 500, Zeitüberschreitung, unerwartete Fehler), nie nach Fehlern der Eingabe.
// - Eingaben verschwinden mit dem Ende, das Ergebnis nach dem Abholen, spätestens nach 24 Stunden. Die Zeile selbst löscht die Aufbewahrung.
import { Worker } from 'node:worker_threads'
import pg from 'pg'
import { transaktion } from './db.js'
import { Fehler } from './hilfen.js'
import { ARTEN as MELDUNGEN, melden } from './push.js'
import { bisNaechste } from './sicherung.js'
import { MARKE } from '../../marke.js'

/** zugleich; Vorgaben je Platz: frist in Sekunden je Lauf, wiederholen: so oft noch einmal. */
export const PLAETZE = {
  meldung: { zugleich: 1, frist: 60, wiederholen: 1 },
  leicht: { zugleich: 2, frist: 120, wiederholen: 3 },
  // höchstens einer je Person zugleich
  ki: { zugleich: 3, frist: 200, wiederholen: 1 },
  // höchstens ein unerledigter je Person
  schwer: { zugleich: 1, frist: 3600, wiederholen: 1 }
}
/** sperre: Sekunden ohne Lebenszeichen, bis ein Auftrag neu beginnt; takt: Millisekunden, nach denen der Arbeiter spätestens nachsieht; warten: Sekunden vor jeder Wiederholung;
 * nachlauf: so lange darf eine Funktion nach ihrem Abbruch noch laufen; speichern: Millisekunden vor jedem neuen Versuch, einen Stand zu speichern; horchen: bis zur neuen Verbindung für Meldungen;
 * faden: so lange darf ein Faden nach seinem Ergebnis noch aufräumen; abbrueche: so oft darf ein Auftrag mit dem Server enden; ende: Millisekunden beim Beenden; ergebnis, eingang, abgeholt: Minuten, die etwas liegen bleibt */
export const ZEITEN = { sperre: 60, takt: 30_000, pflege: 60_000, warten: [60, 300, 1800], abbrueche: 3, ende: 5000, nachlauf: 30_000, speichern: [500, 2000, 5000, 10_000], horchen: 10_000, faden: 1000, ergebnis: 24 * 60, eingang: 15, abgeholt: 5 }
const warte = (ms) => new Promise(ok => setTimeout(ok, ms))
const ARTANGABEN = ['platz', 'lauf', 'datei', 'frist', 'wiederholen']

/** Prüft Aufträge und Zeitplan des Fachs beim Start. */
export function auftraegeLesen(roh = {}, plan = []) {
  /** @type {Record<string, any>} */
  const auftraege = {}
  for (const [art, a] of Object.entries({ ...MELDUNGEN, ...roh })) {
    const f = (was) => { throw new Error(`Auftrag ${art}: ${was}`) }
    if (!/^[a-z][a-z0-9_.]{0,59}$/.test(art) || (art.startsWith('kern.') && Object.hasOwn(roh, art))) f('ungültiger Name')
    for (const k of Object.keys(a)) if (!ARTANGABEN.includes(k)) f(`unbekannte Angabe „${k}“`)
    if (!Object.hasOwn(PLAETZE, a.platz)) f('platz: ' + Object.keys(PLAETZE).join(', '))
    if (a.platz === 'schwer' ? !(a.datei instanceof URL) || a.lauf : typeof a.lauf !== 'function' || a.datei) f('schwere Aufträge nennen eine datei (URL), alle anderen eine Funktion lauf')
    const { frist, wiederholen } = PLAETZE[a.platz]
    auftraege[art] = { frist, wiederholen, ...a }
    if (!(auftraege[art].frist > 0)) f('frist')
    if (!(auftraege[art].wiederholen >= 0 && auftraege[art].wiederholen <= ZEITEN.warten.length)) f(`wiederholen: 0 bis ${ZEITEN.warten.length}`)
  }
  for (const p of plan) {
    if (!Object.hasOwn(auftraege, p.art)) throw new Error(`Zeitplan: Auftrag „${p.art}“ gibt es nicht`)
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.uhrzeit ?? '') === !(p.alle > 0)) throw new Error(`Zeitplan ${p.art}: uhrzeit (HH:MM) oder alle (Minuten)`)
  }
  if (new Set(plan.map(p => p.art)).size !== plan.length) throw new Error('Zeitplan: eine Art steht doppelt')
  return { auftraege, zeitplan: plan }
}

/**
 * Legt einen Auftrag an. In einer Transaktion gilt er mit ihrem Festschreiben.
 * @param {any} db
 * @param {Record<string, string>} plaetze Art → Platz
 * @param {{art: string, person?: string|null, daten?: any, faellig?: Date|null, schluessel?: string|null, eingang?: {typ: string, name: string, daten: Buffer}|null}} auftrag
 *   schluessel: ersetzt einen offenen derselben Art mit demselben Schlüssel (ein Wecker, dessen Zeit sich ändert)
 * @returns {Promise<string>} Kennung
 */
export async function einreihen(db, plaetze, { art, person = null, daten = {}, faellig = null, schluessel = null, eingang = null }) {
  if (!Object.hasOwn(plaetze, art)) throw new Error(`Auftrag „${art}“ gibt es nicht`)
  const einzeln = plaetze[art] === 'schwer' && person ? 'schwer:' + person : null
  if (schluessel && (einzeln || eingang)) throw new Error(`Auftrag ${art}: ein Schlüssel geht nicht mit einer Datei und nicht mit einem schweren Auftrag einer Person`)
  const { rows } = await db.query(`WITH a AS (
      INSERT INTO auftrag (art, benutzer_id, daten, faellig_am, schluessel, einzeln) VALUES ($1, $2, $3, coalesce($4, now()), $5, $6)
      ${schluessel ? `ON CONFLICT (art, schluessel) WHERE stand = 'offen' DO UPDATE SET daten = EXCLUDED.daten, faellig_am = EXCLUDED.faellig_am, benutzer_id = EXCLUDED.benutzer_id, versuche = 0, abbrueche = 0` : 'ON CONFLICT DO NOTHING'} RETURNING id
    ), d AS (INSERT INTO auftrag_anhang (auftrag_id, rolle, typ, name, daten, verfaellt_am) SELECT id, 'eingang', $7, $8, $9, now() + make_interval(mins => $10) FROM a WHERE $7::text IS NOT NULL)
    SELECT id FROM a`, [art, person, JSON.stringify(daten), faellig, schluessel, einzeln, eingang?.typ ?? null, eingang?.name ?? null, eingang?.daten ?? null, ZEITEN.eingang])
  if (!rows.length) throw new Fehler(409, 'auftrag.laeuft_schon')
  return rows[0].id
}
/** Nimmt einen offenen Auftrag zurück. Einer, der schon läuft, läuft weiter. */
export async function abbestellen(db, art, schluessel) { return !!(await db.query(`DELETE FROM auftrag WHERE art = $1 AND schluessel = $2 AND stand = 'offen'`, [art, schluessel])).rowCount }

/**
 * Was ein Lauf bekommt. Dasselbe im Server und im eigenen Faden (auftrag-faden.js).
 * @param {{pool: import('pg').Pool, e: import('./einstellungen.js').Einstellungen, geheim: import('./geheim.js').Geheim, ausgang: import('./ausgang.js').Ausgang, plaetze: Record<string, string>, anlaesse: string[], log: any}} dienste
 * @param {{id: string, art: string, person: string|null, daten: any, versuch: number}} a
 * @param {AbortSignal} signal
 */
export function kontext({ pool, e, geheim, ausgang, plaetze, anlaesse, log }, a, signal) {
  const mit = (x) => ({ person: a.person, ...x, auftrag: a.id, signal })
  const k = {
    ...a, signal, pool, e, geheim, log,
    /** Der Weg nach draußen, mit Kennung und Abbruch dieses Auftrags. */
    ausgang: { an: (n) => ausgang.an(n), abrufen: (n, x) => ausgang.abrufen(n, mit(x)), strom: (n, x, nimm) => ausgang.strom(n, mit(x), nimm) },
    einreihen: (x, db = pool) => einreihen(db, plaetze, x),
    /** Die mitgegebene Datei, oder null, wenn ihre Zeit um ist. */
    eingang: async () => (await pool.query(`SELECT typ, name, daten FROM auftrag_anhang WHERE auftrag_id = $1 AND rolle = 'eingang' AND verfaellt_am > now()`, [a.id])).rows[0] ?? null
  }
  return { ...k, /** Meldung auf die Geräte einer Person (push.js). */ melden: (x) => melden({ ...k, anlaesse }, x) }
}

/** Fehler der Datenbank nennen in detail und where den Inhalt der Zeile. */
const ohneInhalt = (err) => { for (const k of ['detail', 'where', 'internalQuery']) delete err?.[k]; return err }

export class Auftraege {
  /** @type {Map<string, {abbrechen: (grund: string) => void, fertig: Promise<void>, platz: string}>} */
  #laufend = new Map()
  #timer; #horcher = null; #horchen; #an = false; #pumpt = false; #nochmal = false; #gepflegt = 0
  /** @param {{pool: import('pg').Pool, e: any, fach: import('./fach.js').Fach, geheim: any, ausgang: any, log: any}} dienste */
  constructor({ pool, e, fach, geheim, ausgang, log }) {
    this.pool = pool; this.fach = fach; this.log = log
    /** @type {Record<string, string>} */
    this.plaetze = Object.fromEntries(Object.entries(fach.auftraege).map(([art, a]) => [art, a.platz]))
    this.dienste = { pool, e, geheim, ausgang, plaetze: this.plaetze, anlaesse: fach.anlaesse, log }
  }

  /** @param {Parameters<typeof einreihen>[2]} auftrag */
  einreihen(auftrag, db = this.pool) { return einreihen(db, this.plaetze, auftrag) }
  abbestellen(art, schluessel, db = this.pool) { return abbestellen(db, art, schluessel) }

  starten() { this.#an = true; this.#verbinden(); this.wecken() }

  /** Hört auf, bricht ab, was läuft, und gibt es frei: Der nächste Start macht gleich damit weiter. Dauert höchstens ZEITEN.ende. */
  async stoppen() {
    this.#an = false
    clearTimeout(this.#timer); clearTimeout(this.#horchen)
    this.#horcher?.end().catch(() => {})
    for (const l of this.#laufend.values()) l.abbrechen('ende')
    const bis = Date.now() + ZEITEN.ende
    while ((this.#pumpt || this.#laufend.size) && Date.now() < bis) await warte(10)
  }

  /** Eigene Verbindung, auf der die Datenbank neue Aufträge meldet. Fällt sie aus, bleibt der Takt. */
  #verbinden() {
    const c = new pg.Client({ ...this.dienste.e.db, application_name: MARKE.technisch })
    this.#horcher = c
    let zu = false
    const wieder = () => { if (zu) return; zu = true; c.end().catch(() => {}); if (this.#an) { this.#horchen = setTimeout(() => this.#verbinden(), ZEITEN.horchen); this.#horchen.unref() } }
    c.on('error', wieder); c.on('end', wieder); c.on('notification', () => this.wecken())
    c.connect().then(() => c.query('LISTEN auftrag')).then(() => this.wecken()).catch(wieder)
  }

  /** Sieht sofort nach. Läuft das gerade, danach noch einmal. */
  wecken() {
    if (!this.#an) return
    if (this.#pumpt) { this.#nochmal = true; return }
    this.#pumpt = true
    clearTimeout(this.#timer)
    this.#pumpen().catch(err => { this.log.error(ohneInhalt(err), 'Aufträge'); return ZEITEN.takt }).then(ms => {
      this.#pumpt = false
      if (!this.#an) return
      if (this.#nochmal) { this.#nochmal = false; this.wecken(); return }
      this.#timer = setTimeout(() => this.wecken(), Math.min(ZEITEN.takt, Math.max(ms ?? ZEITEN.takt, 0)))
      this.#timer.unref()
    })
  }

  /** Startet alles, wofür ein Platz frei ist. Ergebnis: Millisekunden bis zur nächsten Fälligkeit, null: keine. */
  async #pumpen() {
    if (Date.now() - this.#gepflegt > ZEITEN.pflege) { this.#gepflegt = Date.now(); await this.pflegen() }
    // Gefragt wird nach allem, was seit hier fällig wurde: Sonst verschliefe der Arbeiter, was zwischen Holen und Nachfragen fällig wird
    const { rows: [{ ab }] } = await this.pool.query('SELECT now()::text AS ab')
    for (const [platz, { zugleich }] of Object.entries(PLAETZE)) {
      while (this.#an && [...this.#laufend.values()].filter(l => l.platz === platz).length < zugleich) {
        const a = await this.#holen(platz)
        if (!a) break
        // Inzwischen beendet jemand den Server: gleich wieder freigeben, statt noch anzufangen
        if (!this.#an) { await this.#zurueck(a, 0, false); return null }
        this.#beginnen(a, platz)
      }
    }
    const { rows: [n] } = await this.pool.query(`SELECT (extract(epoch FROM min(w) - now()) * 1000)::float8 AS ms FROM (SELECT CASE stand WHEN 'offen' THEN faellig_am ELSE gesperrt_bis END AS w FROM auftrag WHERE stand IN ('offen', 'laeuft') AND art = ANY($1)) x WHERE w > $2::timestamptz`, [Object.keys(this.plaetze), ab])
    // Ein Wecker, der einen Bruchteil zu früh geht, fände noch nichts
    return n.ms === null ? null : Math.ceil(n.ms) + 2
  }

  /** Nimmt den ältesten fälligen Auftrag eines Platzes, auch einen, dessen Sperre abgelaufen ist. */
  #holen(platz) {
    const arten = Object.keys(this.plaetze).filter(a => this.plaetze[a] === platz)
    if (!arten.length) return null
    return transaktion(this.pool, async (c) => {
      // Zwei Prozesse sähen sonst zugleich, dass für eine Person noch nichts läuft
      if (platz === 'ki') await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('auftrag:ki', 0))`)
      return (await c.query(`UPDATE auftrag SET stand = 'laeuft', lauf = gen_random_uuid(), gesperrt_bis = now() + make_interval(secs => $2), abbrueche = abbrueche + (stand = 'laeuft')::int
        WHERE id = (SELECT a.id FROM auftrag a WHERE a.art = ANY($1) AND ((a.stand = 'offen' AND a.faellig_am <= now()) OR (a.stand = 'laeuft' AND a.gesperrt_bis < now()))
          ${platz === 'ki' ? `AND NOT EXISTS (SELECT 1 FROM auftrag b WHERE b.benutzer_id = a.benutzer_id AND b.art = ANY($1) AND b.stand = 'laeuft' AND b.gesperrt_bis >= now())` : ''}
          ORDER BY a.faellig_am, a.id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, art, benutzer_id AS person, daten, versuche, abbrueche, lauf, benutzer_id IS NULL OR EXISTS (SELECT 1 FROM benutzer b WHERE b.id = benutzer_id AND b.aktiv AND b.loeschen_seit IS NULL) AS gilt`, [arten, ZEITEN.sperre])).rows[0] ?? null
    })
  }

  #beginnen(a, platz) {
    const ende = new AbortController()
    let grund = null
    const abbrechen = (g) => { grund ??= g; ende.abort() }
    const fertig = this.#ausfuehren(a, ende.signal, abbrechen, () => grund).catch(err => this.log.error({ auftrag: a.id, art: a.art, err: ohneInhalt(err) }, 'Auftrag: Stand nicht gespeichert'))
      .finally(() => { this.#laufend.delete(a.lauf); this.wecken() })
    this.#laufend.set(a.lauf, { abbrechen, fertig, platz })
  }

  async #ausfuehren(a, signal, abbrechen, grund) {
    const art = this.fach.auftraege[a.art]
    if (!a.gilt) return this.#gescheitert(a, 'auftrag.konto')
    if (a.abbrueche > ZEITEN.abbrueche) return this.#gescheitert(a, 'auftrag.abgebrochen')
    const frist = setTimeout(() => abbrechen('frist'), art.frist * 1000), beginn = performance.now()
    const puls = setInterval(() => {
      this.pool.query('UPDATE auftrag SET gesperrt_bis = now() + make_interval(secs => $3) WHERE id = $1 AND lauf = $2', [a.id, a.lauf, ZEITEN.sperre]).then(r => { if (!r.rowCount) abbrechen('verloren') }, () => {})
    }, ZEITEN.sperre * 1000 / 3)
    const angaben = { id: a.id, art: a.art, person: a.person, daten: a.daten, versuch: a.versuche + 1 }, vorbei = new Promise((_, nein) => signal.addEventListener('abort', () => nein(new Error('abgebrochen')), { once: true }))
    vorbei.catch(() => {})
    const arbeit = art.datei ? this.#imFaden(art, angaben, signal) : (async () => art.lauf(kontext(this.dienste, angaben, signal)))()
    try {
      const ergebnis = await Promise.race([vorbei, arbeit])
      const { ergebnis: wert = null, datei = null } = ergebnis ?? {}
      let text
      try { text = wert === null ? null : JSON.stringify(wert) } catch (err) { this.log.error({ auftrag: a.id, art: a.art, err: { message: err.message } }, 'Auftrag: Ergebnis passt nicht'); throw new Fehler(422, 'auftrag.fehler') }
      // Die Arbeit ist getan. Eine Störung beim Speichern kostet keinen zweiten Lauf
      clearTimeout(frist)
      if (await this.#beharrlich(() => this.#fertig(a, text, datei))) this.log.info({ auftrag: a.id, art: a.art, ms: Math.round(performance.now() - beginn) }, 'Auftrag fertig')
      else this.log.warn({ auftrag: a.id, art: a.art }, 'Auftrag: Sperre verloren, Ergebnis verworfen')
    } catch (err) {
      const g = grund()
      if (g && g !== 'ende') await this.#auslaufen(a, arbeit)
      if (g === 'verloren') return this.log.warn({ auftrag: a.id, art: a.art }, 'Auftrag: Sperre verloren, Ergebnis verworfen')
      if (g === 'ende') return await this.#zurueck(a, 0, false)
      const eigener = g !== 'frist' && err instanceof Fehler, fehler = g === 'frist' ? 'auftrag.zu_lang' : eigener ? err.schluessel : 'auftrag.fehler'
      if (g !== 'frist' && !eigener) this.log.error({ auftrag: a.id, art: a.art, err: ohneInhalt(err) }, 'Auftrag: Fehler')
      if ((eigener && err.status < 500) || a.versuche >= art.wiederholen) return await this.#beharrlich(() => this.#gescheitert(a, fehler))
      this.log.warn({ auftrag: a.id, art: a.art, fehler }, 'Auftrag: später noch einmal')
      await this.#beharrlich(() => this.#zurueck(a, ZEITEN.warten[a.versuche], true))
    } finally { clearTimeout(frist); clearInterval(puls) }
  }

  /**
   * Nach einem Abbruch behält der Auftrag Platz und Sperre, bis seine Funktion wirklich endet: Eine, die den Abbruch übergeht, liefe sonst neben ihrer
   * Wiederholung. Nach ZEITEN.nachlauf geht es trotzdem weiter, sonst blockierte sie den Platz für immer.
   */
  async #auslaufen(a, arbeit) {
    let zu = false
    arbeit.then(() => { zu = true }, () => { zu = true })
    for (const bis = Date.now() + ZEITEN.nachlauf; !zu && this.#an;) {
      await warte(20)
      if (Date.now() > bis) return this.log.error({ auftrag: a.id, art: a.art }, 'Auftrag übergeht seinen Abbruch und läuft weiter')
    }
  }

  /** Speichert noch einmal, wenn die Datenbank gerade nicht antwortet. Lehnt sie den Inhalt ab, hilft das nicht. */
  async #beharrlich(fn) {
    for (let n = 0; ; n++) {
      try { return await fn() } catch (err) {
        if (err instanceof Fehler) throw err
        if (/^(22|23|54)/.test(String(err.code ?? ''))) { this.log.error({ err: ohneInhalt(err) }, 'Auftrag: Ergebnis passt nicht'); throw new Fehler(422, 'auftrag.fehler') }
        if (n >= ZEITEN.speichern.length || !this.#an) throw err
        this.log.warn({ code: err.code }, 'Auftrag: Stand nicht gespeichert, gleich noch einmal')
        await warte(ZEITEN.speichern[n])
      }
    }
  }

  #imFaden(art, angaben, signal) {
    return new Promise((ok, nein) => {
      const { e, plaetze, anlaesse } = this.dienste
      const w = new Worker(new URL('./auftrag-faden.js', import.meta.url), { workerData: { datei: art.datei.href, angaben, e, plaetze, anlaesse, ziele: this.fach.ziele }, resourceLimits: { maxOldGenerationSizeMb: 512 } })
      signal.addEventListener('abort', () => { w.terminate() }, { once: true })
      w.on('message', (m) => {
        if (m.log) return this.log[m.log]?.(m.angaben, m.text)
        // Lässt der Auftrag etwas offen (Verbindung, Zeitgeber), endete der Faden nie
        setTimeout(() => { w.terminate() }, ZEITEN.faden).unref()
        if (m.fehler) nein(m.fehler.schluessel ? new Fehler(m.fehler.status, m.fehler.schluessel) : Object.assign(new Error(m.fehler.text), { stack: m.fehler.stack }))
        else ok(m.ergebnis?.datei ? { ...m.ergebnis, datei: { ...m.ergebnis.datei, daten: Buffer.from(m.ergebnis.datei.daten) } } : m.ergebnis)
      })
      w.on('error', nein)
      w.on('exit', (code) => nein(new Error(`Faden beendet (${code})`)))
    })
  }

  /** ergebnis: JSON als Text; datei: {typ, name, daten}. Ergebnis false: Die Sperre gehört inzwischen einem anderen Lauf. */
  async #fertig(a, ergebnis, datei) {
    const etwas = ergebnis !== null || !!datei
    if (etwas && !a.person) { this.log.error({ auftrag: a.id, art: a.art }, 'Ein Auftrag des Servers hat kein Ergebnis: Niemand könnte es abholen'); throw new Fehler(422, 'auftrag.fehler') }
    return transaktion(this.pool, async (c) => {
      const r = await c.query(`UPDATE auftrag SET stand = 'fertig', daten = NULL, lauf = NULL, gesperrt_bis = NULL, fehler = NULL, ergebnis = $3, beendet_am = now(), verfaellt_am = CASE WHEN $4 THEN now() + make_interval(mins => $5) END
        WHERE id = $1 AND lauf = $2`, [a.id, a.lauf, ergebnis, etwas, ZEITEN.ergebnis])
      if (!r.rowCount) return false
      await c.query('DELETE FROM auftrag_anhang WHERE auftrag_id = $1', [a.id])
      if (datei) await c.query(`INSERT INTO auftrag_anhang (auftrag_id, rolle, typ, name, daten, verfaellt_am) VALUES ($1, 'ergebnis', $2, $3, $4, now() + make_interval(mins => $5))`, [a.id, datei.typ, datei.name, datei.daten, ZEITEN.ergebnis])
      return true
    })
  }

  async #gescheitert(a, fehler) {
    this.log.warn({ auftrag: a.id, art: a.art, fehler }, 'Auftrag gescheitert')
    await transaktion(this.pool, async (c) => {
      const r = await c.query(`UPDATE auftrag SET stand = 'gescheitert', daten = NULL, lauf = NULL, gesperrt_bis = NULL, versuche = versuche + 1, fehler = $3, beendet_am = now() WHERE id = $1 AND lauf = $2`, [a.id, a.lauf, fehler])
      if (r.rowCount) await c.query('DELETE FROM auftrag_anhang WHERE auftrag_id = $1', [a.id])
    })
  }

  /** Wieder offen, fällig in so vielen Sekunden. gezaehlt: Es war ein gescheiterter Versuch. */
  async #zurueck(a, sekunden, gezaehlt) {
    try {
      await this.pool.query(`UPDATE auftrag SET stand = 'offen', lauf = NULL, gesperrt_bis = NULL, versuche = versuche + $4, faellig_am = CASE WHEN $4 = 1 THEN now() + make_interval(secs => $3) ELSE faellig_am END WHERE id = $1 AND lauf = $2`, [a.id, a.lauf, sekunden, gezaehlt ? 1 : 0])
    } catch (err) {
      // Inzwischen ist einer mit demselben Schlüssel offen: Der gilt
      if (err.code !== '23505') throw err
      await this.#gescheitert(a, 'auftrag.ersetzt')
    }
  }

  /** Jede Minute: Abgelaufenes löschen, die nächsten Läufe des Zeitplans anlegen. */
  async pflegen() {
    // Eine Datei, deren Zeit um ist, nimmt ihren wartenden Auftrag mit
    await this.pool.query(`WITH weg AS (DELETE FROM auftrag_anhang WHERE verfaellt_am <= now() RETURNING auftrag_id, rolle)
      UPDATE auftrag a SET stand = 'gescheitert', daten = NULL, fehler = 'auftrag.verfallen', beendet_am = now() FROM weg WHERE a.id = weg.auftrag_id AND weg.rolle = 'eingang' AND a.stand = 'offen'`)
    await this.pool.query(`UPDATE auftrag a SET ergebnis = NULL, verfaellt_am = (SELECT verfaellt_am FROM auftrag_anhang WHERE auftrag_id = a.id), stand = CASE WHEN EXISTS (SELECT 1 FROM auftrag_anhang WHERE auftrag_id = a.id) THEN 'fertig' ELSE 'verfallen' END
      WHERE stand = 'fertig' AND verfaellt_am <= now()`)
    // Der nächste Lauf passt nicht mehr zum Zeitplan (neue Uhrzeit): vorziehen. Läge der neue Termin später, bleibt der alte noch
    // einmal: lieber an einem Tag zweimal als an einem gar nicht. Was fällig ist oder auf eine Wiederholung wartet, bleibt
    const geplant = (await this.pool.query(`SELECT id, art, faellig_am FROM auftrag WHERE schluessel = 'plan' AND stand = 'offen' AND versuche = 0 AND faellig_am > now()`)).rows
    for (const { art, uhrzeit, zufall = 0, alle } of this.fach.zeitplan) {
      const ms = uhrzeit ? bisNaechste(uhrzeit) + Math.random() * zufall * 60_000 : alle * 60_000, neu = new Date(Date.now() + ms), z = geplant.find(z => z.art === art), d = z?.faellig_am
      const passt = !z || (uhrzeit ? (d.getHours() * 60 + d.getMinutes() - Number(uhrzeit.slice(0, 2)) * 60 - Number(uhrzeit.slice(3)) + 1440) % 1440 <= zufall : d <= neu)
      if (!passt && neu < d) await this.pool.query(`UPDATE auftrag SET faellig_am = $2 WHERE id = $1 AND stand = 'offen'`, [z.id, neu])
      // Einer, der noch läuft oder auf seine Wiederholung wartet, kommt zuerst zu Ende
      await this.pool.query(`INSERT INTO auftrag (art, daten, faellig_am, schluessel) SELECT $1, '{}', $2, 'plan' WHERE NOT EXISTS (SELECT 1 FROM auftrag WHERE art = $1 AND schluessel = 'plan' AND stand IN ('offen', 'laeuft')) ON CONFLICT DO NOTHING`, [art, neu])
    }
  }
}
