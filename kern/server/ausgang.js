// Der einzige Weg des Servers nach draußen (Test: kein anderes Modul öffnet eine Verbindung; nur die Anmeldung über OIDC behält ihre Bibliothek).
// Jedes Ziel steht in einer Liste (ZIELE hier, `ziele` des Fachs). Dazu gilt für alle:
// - nur https auf Port 443, außer bei Zielen, deren Adresse der Betreiber in der Umgebung festlegt
// - nie ins eigene Netz: Geprüft wird jede Adresse, zu der ein Name auflöst, und genau mit dieser entsteht die Verbindung. Ein zweites Nachschlagen, bei
//   dem ein Name plötzlich ins Heimnetz zeigt, gibt es nicht. Adressen aus Ziffern lehnt der Ausgang vorher ab, für sie schlüge Node nichts nach
// - Umleitungen höchstens 3, jede neu geprüft; keine Cookies, kein Referer; Fristen und Höchstgrößen, auch für ausgepackte Antworten
// - ins Protokoll kommen Ziel, Auftrag, Status, Dauer und Größe, nie eine Adresse oder ein Inhalt
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { Readable } from 'node:stream'
import zlib from 'node:zlib'
import { Fehler } from './hilfen.js'
import { VERSION } from './version.js'
import { MARKE } from '../../marke.js'

const KB = 1024
/**
 * Angaben eines Ziels:
 *   namen        erlaubte Namen, „*.example.org“ für alles darunter; oder 'oeffentlich': jede öffentliche Adresse
 *   umgebung     statt namen: Umgebungsvariable mit der Adresse, auch mit Pfad (http und Heimnetz erlaubt). Ohne Wert ist das Ziel aus
 *   frist        Sekunden für alles zusammen; ohneDaten: stattdessen nur Sekunden ohne neue Daten (große Dateien, mit strom())
 *   hoechstens   Byte der Antwort, ausgepackt
 *   typen        erlaubte Inhaltstypen einer Antwort mit 200
 *   pause        'ziel' (Vorgabe) oder 'name': wofür die Pause nach Fehlern gilt
 *   jePerson, gesamt  {anzahl, minuten}: höchstens so viele Abrufe
 */
export const ZIELANGABEN = ['namen', 'umgebung', 'frist', 'ohneDaten', 'hoechstens', 'typen', 'pause', 'jePerson', 'gesamt']
export const ZIELE = {
  push: { namen: ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'], frist: 10, hoechstens: 10 * KB, pause: 'name' }
}
export const PAUSE = { fehler: 5, minuten: 5 }
const UMLEITUNGEN = 3, MERKEN = 10_000

/** Prüft die Ziele des Fachs beim Start. */
export function zieleLesen(roh = {}) {
  for (const [name, z] of Object.entries(roh)) {
    const f = (was) => { throw new Error(`Ziel ${name}: ${was}`) }
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(name) || Object.hasOwn(ZIELE, name)) f('ungültiger Name')
    for (const k of Object.keys(z)) if (!ZIELANGABEN.includes(k)) f(`unbekannte Angabe „${k}“`)
    if (!z.namen === !z.umgebung) f('namen oder umgebung')
    if (z.umgebung && !z.umgebung.startsWith(MARKE.vorsatz)) f(`umgebung muss mit ${MARKE.vorsatz} beginnen`)
    if (z.namen && z.namen !== 'oeffentlich' && !(Array.isArray(z.namen) && z.namen.length && z.namen.every(n => /^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/.test(n)))) f('namen: Liste aus Namen oder „oeffentlich“')
    if (z.namen === 'oeffentlich' && !z.jePerson) f('ein offenes Ziel braucht jePerson')
    if (!(z.frist > 0) === !(z.ohneDaten > 0)) f('frist oder ohneDaten')
    if (!(z.hoechstens > 0)) f('hoechstens fehlt')
    for (const k of ['jePerson', 'gesamt']) if (z[k] && !(z[k].anzahl > 0 && z[k].minuten > 0)) f(`${k}: anzahl und minuten`)
  }
  return { ...ZIELE, ...roh }
}

// Alles, was nicht zum öffentlichen Netz gehört. Bei IPv6 gilt umgekehrt nur 2000::/3 als öffentlich (gesperrt()); hier stehen die Ausnahmen darin, auch 2002::/16,
// das eine IPv4-Adresse einbettet
const ZU = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']
const OEFFENTLICH6 = new BlockList()
OEFFENTLICH6.addSubnet('2000::', 3, 'ipv6')
/** Nimmt „10.0.0.0/8“ oder eine einzelne Adresse in die Sperre auf (neueSperre). Wirft, wenn es keine ist. */
export function netzDazu(sperre, netz) {
  const [adresse, laenge, mehr] = netz.split('/'), art = isIP(adresse), max = art === 6 ? 128 : 32, n = laenge === undefined ? max : /^\d{1,3}$/.test(laenge) ? Number(laenge) : -1
  if (!art || mehr !== undefined || n < 1 || n > max) throw new Error(`„${netz}“ ist keine IP-Adresse und kein Netz`)
  sperre[art].addSubnet(adresse, n, art === 6 ? 'ipv6' : 'ipv4')
}
/** Je Art eine eigene Liste: In einer gemeinsamen träfe ein Netz unter ::ffff:0:0/96 auch gewöhnliche IPv4-Adressen. */
export const neueSperre = () => ({ 4: new BlockList(), 6: new BlockList() })

/** Zählt für die Pause: die Gegenseite war nicht zu erreichen. */
const unerreichbar = (e) => ['ausgang.nicht_erreichbar', 'ausgang.zu_langsam'].includes(e.schluessel)
const passt = (namen, host) => namen.some(n => (n.startsWith('*.') ? host.endsWith(n.slice(1)) && host.length > n.length - 1 : host === n))

export class Ausgang {
  #sperre = neueSperre()
  /** @type {Map<string, {fehler: number, bis: number}>} */
  #pausen = new Map()
  /** @type {Map<string, number[]>} */
  #abrufe = new Map()
  /** Eigene Adressen der App, gemerkt für eine Minute. */
  #eigene = { bis: 0, liste: /** @type {string[]|null} */ (null) }
  /** @type {Promise<string[]|null>|null} */
  #fragt = null

  /**
   * @param {import('./einstellungen.js').Einstellungen} e
   * @param {Record<string, any>} ziele geprüft (zieleLesen)
   * @param {{log?: any, aufloesen?: (name: string) => Promise<{address: string, family: number}[]>, leitung?: (adresse: string, port: number) => {address: string, port: number}, ca?: string, uhr?: () => number}} [mehr]
   *   aufloesen, leitung, ca, uhr: für Tests. leitung lenkt erst um, nachdem die Adresse geprüft ist
   */
  constructor(e, ziele, { log = null, aufloesen, leitung, ca, uhr = Date.now } = {}) {
    this.e = e; this.ziele = ziele; this.log = log; this.leitung = leitung; this.ca = ca; this.uhr = uhr
    this.aufloesen = aufloesen ?? ((name) => dns.promises.lookup(name, { all: true, verbatim: true }))
    this.eigen = new URL(e.url).hostname.replace(/^\[|\]$/g, '')
    for (const n of [...ZU, ...e.ausgang.gesperrt]) netzDazu(this.#sperre, n)
    this.kennung = `${MARKE.name}/${VERSION} (${e.ausgang.kontakt})`
  }

  /** Ist ein Ziel eingerichtet? */
  an(name) { const z = this.ziele[name]; return !!z && (!z.umgebung || !!this.e.ausgang.adressen[name]) }

  gesperrt(adresse) {
    const a = adresse.split('%')[0], art = isIP(a)
    if (art === 6) return !OEFFENTLICH6.check(a, 'ipv6') || this.#sperre[6].check(a, 'ipv6')
    return art !== 4 || this.#sperre[4].check(a, 'ipv4')
  }

  /** Prüft eine Adresse gegen ihr Ziel, ohne sie aufzulösen. basis: Adresse des Betreibers. */
  #adresse(z, name, roh) {
    const nein = () => new Fehler(400, 'ausgang.adresse')
    let u
    const basis = z.umgebung && this.e.ausgang.adressen[name]
    if (z.umgebung && !basis) throw new Fehler(422, 'ausgang.aus')
    // Ein Pfad gilt unter dem des Betreibers: http://ki/basis und /v1/x ergeben http://ki/basis/v1/x
    try { u = new URL(basis && roh.startsWith('/') ? basis.replace(/\/+$/, '') + roh : roh) } catch { throw nein() }
    if (u.username || u.password) throw nein()
    if (basis) { if (u.origin !== new URL(basis).origin) throw nein(); return u }
    // „example.org.“ ist derselbe Name; ohne Punkt gelten Listen und Zertifikate gleich
    if (u.hostname.endsWith('.')) u.hostname = u.hostname.slice(0, -1)
    if (u.protocol !== 'https:' || u.port || isIP(u.hostname.replace(/^\[|\]$/g, '')) || !u.hostname.includes('.') || u.hostname === this.eigen) throw nein()
    if (z.namen !== 'oeffentlich' && !passt(z.namen, u.hostname)) throw nein()
    return u
  }

  /** Gehört die Adresse zu einem Ziel? Für Adressen, die jemand ablegt und die der Server später anspricht. */
  erlaubt(name, adresse) { try { this.#adresse(this.ziele[name], name, adresse); return true } catch { return false } }

  /**
   * Adressen, zu denen der Name der App auflöst, oder null, solange das unbekannt ist. Kennt der Server sie schon, wartet er höchstens 2 Sekunden auf neue: Ein
   * stummer Namensdienst hielte sonst jeden Abruf auf. Eine späte Antwort gilt für die nächsten.
   */
  async #eigeneAdressen() {
    if (this.uhr() <= this.#eigene.bis) return this.#eigene.liste
    const bekannt = this.#eigene.liste
    this.#fragt ??= (isIP(this.eigen) ? Promise.resolve([{ address: this.eigen }]) : this.aufloesen(this.eigen)).then(l => l.map(a => a.address), (err) => (err.code === 'ENOTFOUND' ? bekannt ?? [] : null)).then(neu => {
      this.#eigene = { bis: this.uhr() + (neu ? 60_000 : 30_000), liste: neu ?? this.#eigene.liste }
      this.#fragt = null
      return this.#eigene.liste
    })
    if (!bekannt) return this.#fragt
    let ende
    return Promise.race([this.#fragt, new Promise((/** @type {(l: string[]) => void} */ ok) => { ende = setTimeout(() => ok(bekannt), 2000) })]).finally(() => clearTimeout(ende))
  }

  /** Löst den Namen auf und prüft jede Adresse. Eine gesperrte genügt für die Ablehnung. */
  async #ziel(z, u) {
    const host = u.hostname.replace(/^\[|\]$/g, ''), adressen = isIP(host) ? [{ address: host, family: isIP(host) }] : await this.aufloesen(host).catch((err) => {
      // Bei offenen Zielen dieselbe Antwort wie bei einem Namen im eigenen Netz, gleich warum es nicht ging: Sonst ließe sich abfragen, was es dort gibt
      throw z.namen === 'oeffentlich' ? new Fehler(400, 'ausgang.adresse') : err
    })
    if (!adressen.length) throw Object.assign(new Error('keine Adresse'), { code: 'ENOTFOUND' })
    if (z.umgebung) return adressen
    if (adressen.some(a => this.gesperrt(a.address))) throw new Fehler(400, 'ausgang.adresse')
    // Zurück zur App selbst führt nur ein Name, den eine Person nennt. Ist unklar, wohin der eigene zeigt, geht dorthin nichts
    if (z.namen === 'oeffentlich') {
      const eigene = await this.#eigeneAdressen()
      if (!eigene) throw new Fehler(502, 'ausgang.nicht_erreichbar')
      if (adressen.some(a => eigene.includes(a.address))) throw new Fehler(400, 'ausgang.adresse')
    }
    return adressen
  }

  /** Zählt einen Abruf und lehnt ab, wenn der Anteil aufgebraucht ist. */
  #anteil(name, wer, grenze) {
    if (!grenze) return
    const k = `${name}:${wer}`, ab = this.uhr() - grenze.minuten * 60_000, l = (this.#abrufe.get(k) ?? []).filter(t => t > ab)
    if (l.length >= grenze.anzahl) throw new Fehler(429, 'ausgang.zu_viele')
    if (this.#abrufe.size > MERKEN) for (const [x, v] of this.#abrufe) if (v.at(-1) <= this.uhr() - 24 * 3600_000) this.#abrufe.delete(x)
    this.#abrufe.set(k, [...l, this.uhr()])
  }

  #pruefePause(k) { if ((this.#pausen.get(k)?.bis ?? 0) > this.uhr()) throw new Fehler(503, 'ausgang.pause') }
  #merke(k, gut) {
    if (gut) { this.#pausen.delete(k); return }
    // Nach der Pause genügt ein weiterer Fehler für die nächste: Die Reihe ist erst mit einer guten Antwort zu Ende
    const fehler = (this.#pausen.get(k)?.fehler ?? 0) + 1
    if (this.#pausen.size > MERKEN) this.#pausen.delete(this.#pausen.keys().next().value)
    this.#pausen.set(k, { fehler, bis: fehler >= PAUSE.fehler ? this.uhr() + PAUSE.minuten * 60_000 : 0 })
  }

  /** @typedef {{url: string, methode?: 'GET'|'POST', kopf?: Record<string, string>, koerper?: string|Buffer, person?: string|null, auftrag?: string|null, signal?: AbortSignal|null}} Anfrage */

  /**
   * Ruft eine Adresse ab und liefert die ganze Antwort. Auch 404 oder 500 der Gegenseite sind eine Antwort; Fehler wirft nur, was keine brachte.
   * @param {string} name Ziel
   * @param {Anfrage} anfrage
   *   url: bei Zielen aus der Umgebung auch nur der Pfad
   * @returns {Promise<{status: number, kopf: import('node:http').IncomingHttpHeaders, daten: Buffer}>}
   */
  async abrufen(name, anfrage) {
    const teile = []
    const r = await this.#lauf(name, anfrage, async (strom) => { for await (const d of strom) teile.push(d) })
    return { status: r.status, kopf: r.kopf, daten: Buffer.concat(teile) }
  }

  /**
   * Wie abrufen, reicht den Inhalt aber als Strom an nimm(strom, {status, kopf}) weiter. Erst wenn nimm fertig ist, ist es der Abruf.
   * @param {string} name
   * @param {Anfrage} anfrage
   * @param {(strom: Readable, antwort: {status: number, kopf: any}) => Promise<void>} nimm
   */
  async strom(name, anfrage, nimm) { return this.#lauf(name, anfrage, nimm) }

  /** @param {string} name  @param {Anfrage} anfrage  @param {(strom: Readable, antwort: {status: number, kopf: any}) => Promise<void>} nimm */
  async #lauf(name, { url, methode = 'GET', kopf = {}, koerper, person = null, auftrag = null, signal = null }, nimm) {
    const z = this.ziele[name]
    if (!z) throw new Error(`unbekanntes Ziel ${name}`)
    for (const k of Object.keys(kopf)) if (/^(cookie|referer|host|user-agent|content-length|accept-encoding)$/i.test(k)) throw new Error(`Ziel ${name}: Kopfzeile ${k} setzt der Ausgang`)
    const beginn = performance.now(), zaehler = { byte: 0 }
    let u = this.#adresse(z, name, url), pause = z.pause === 'name' || z.namen === 'oeffentlich' ? `${name}:${u.hostname}` : name, status = 0, grund = null
    if (z.jePerson && !person) throw new Error(`Ziel ${name}: person fehlt`)
    const frist = new AbortController(), weg = signal ? AbortSignal.any([frist.signal, signal]) : frist.signal
    let ende = setTimeout(() => frist.abort(), (z.frist ?? z.ohneDaten) * 1000)
    // ohneDaten misst nur das Warten auf die Gegenseite, nicht die Zeit, in der nimm ein Stück verarbeitet
    const lebt = () => { if (z.ohneDaten) { clearTimeout(ende); ende = setTimeout(() => frist.abort(), z.ohneDaten * 1000) } }, haelt = () => { if (z.ohneDaten) clearTimeout(ende) }
    try {
      this.#pruefePause(pause)
      this.#anteil(name, 'person:' + person, z.jePerson)
      this.#anteil(name, 'alle', z.gesamt)
      for (let n = 0; ; n++) {
        const erste = u.origin
        const antwort = await this.#senden(z, u, { methode, kopf, koerper, weg })
        status = antwort.statusCode ?? 0
        lebt()
        if (status >= 300 && status < 400 && antwort.headers.location) {
          antwort.destroy()
          // Ein Schreiben noch einmal an eine andere Adresse zu schicken gäbe seinen Inhalt weiter
          if (methode !== 'GET' || n >= UMLEITUNGEN) throw new Fehler(422, 'ausgang.umleitung')
          if (!URL.canParse(antwort.headers.location, u.href)) throw new Fehler(422, 'ausgang.umleitung')
          u = this.#adresse(z, name, new URL(antwort.headers.location, u).href)
          if (u.origin !== erste) kopf = Object.fromEntries(Object.entries(kopf).filter(([k]) => k.toLowerCase() === 'accept'))
          if (z.namen === 'oeffentlich' && pause !== `${name}:${u.hostname}`) this.#pruefePause(pause = `${name}:${u.hostname}`)
          continue
        }
        await this.#lesen(z, antwort, nimm, { zaehler, lebt, haelt, weg })
        // Dass der Dienst antwortet, beendet eine Reihe von Fehlern; 429 und 5xx zählen dazu
        this.#merke(pause, status !== 429 && status < 500)
        return { status, kopf: antwort.headers }
      }
    } catch (err) {
      let f = err
      if (!(err instanceof Fehler)) {
        if (signal?.aborted) f = new Fehler(499, 'ausgang.abgebrochen')
        // Was beim Verarbeiten scheitert, liegt nicht am Dienst, auch wenn darüber die Frist verstrich
        else if (err.nimm) f = err.nimm
        else if (frist.signal.aborted) f = new Fehler(504, 'ausgang.zu_langsam')
        else f = new Fehler(502, 'ausgang.nicht_erreichbar')
      }
      if (unerreichbar(f)) this.#merke(pause, false)
      grund = f.schluessel ?? f.code ?? f.name
      throw f
    } finally {
      clearTimeout(ende)
      this.log?.[grund ? 'warn' : 'info']({ ausgang: name, auftrag, status, ms: Math.round(performance.now() - beginn), byte: zaehler.byte, ...(grund ? { grund } : {}) }, 'Abruf')
    }
  }

  /** Eine Anfrage ohne Umleitungen. Ergebnis ist die Antwort, sobald ihre Kopfzeilen da sind. */
  async #senden(z, u, { methode, kopf, koerper, weg }) {
    const abbruch = new Promise((_, nein) => { if (weg.aborted) nein(new Error('abgebrochen')); weg.addEventListener('abort', () => nein(new Error('abgebrochen')), { once: true }) })
    abbruch.catch(() => {})
    const adressen = await Promise.race([this.#ziel(z, u), abbruch]), sicher = u.protocol === 'https:', port = Number(u.port || (sicher ? 443 : 80))
    const um = adressen.map(a => (this.leitung ? { ...a, ...this.leitung(a.address, port) } : a)), host = u.hostname.replace(/^\[|\]$/g, '')
    // Node fragt hier nicht noch einmal nach: Es bekommt genau die geprüften Adressen. Kein Agent: keine alte Verbindung, kein Proxy aus der Umgebung
    const lookup = (_, o, fertig) => (o.all ? fertig(null, um.map(({ address }) => ({ address, family: isIP(address) }))) : fertig(null, um[0].address, isIP(um[0].address)))
    return new Promise((ok, nein) => {
      const r = (sicher ? https : http).request({
        method: methode, host, port: um[0].port ?? port, path: u.pathname + u.search, lookup, agent: false, signal: weg, maxHeaderSize: 32 * KB,
        ...(sicher && !isIP(host) ? { servername: host } : {}), ...(this.ca ? { ca: this.ca } : {}),
        headers: { ...kopf, host: u.host, 'user-agent': this.kennung, 'accept-encoding': 'gzip, br, identity', ...(koerper === undefined ? {} : { 'content-length': Buffer.byteLength(koerper) }) }
      }, ok)
      r.on('error', nein)
      // Eine Antwort, die auf ein anderes Protokoll wechselt, meldet Node weder als Antwort noch als Fehler
      r.on('upgrade', (_, leitung) => { leitung.destroy(); nein(new Error('Protokollwechsel')) })
      r.on('close', () => nein(new Error('geschlossen')))
      r.end(koerper)
    })
  }

  /** Reicht den Inhalt weiter: ausgepackt und mit Höchstgröße für das, was herauskommt. Sonst genügten wenige KB, um den Speicher zu füllen. */
  async #lesen(z, antwort, nimm, { zaehler, lebt, haelt, weg }) {
    // Ein Fehler, bevor nimm das erste Stück liest, hätte sonst keinen Empfänger und beendete den Server
    antwort.on('error', () => {})
    let auspacken = null
    const typ = String(antwort.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(), art = String(antwort.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
    try {
      if (antwort.statusCode === 200 && z.typen && !z.typen.includes(typ)) throw new Fehler(422, 'ausgang.inhalt')
      if (Number(antwort.headers['content-length']) > z.hoechstens) throw new Fehler(422, 'ausgang.zu_gross')
      const packer = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, br: zlib.createBrotliDecompress, identity: null, '': null }
      if (!Object.hasOwn(packer, art)) throw new Fehler(422, 'ausgang.inhalt')
      let gepackt = 0
      if (packer[art]) {
        const p = auspacken = packer[art]()
        p.on('error', () => {})
        antwort.on('data', (d) => { gepackt += d.length }).on('error', (e) => p.destroy(e)).pipe(p)
      }
      const roh = auspacken ?? antwort, abbrechen = () => { antwort.destroy(new Error('abgebrochen')); auspacken?.destroy(new Error('abgebrochen')) }
      weg.addEventListener('abort', abbrechen, { once: true })
      async function * gezaehlt() {
        lebt()
        try {
          for await (const d of roh) {
            if ((zaehler.byte += d.length) > z.hoechstens) throw new Fehler(422, 'ausgang.zu_gross')
            haelt()
            yield d
            lebt()
          }
        } catch (e) {
          // Ohne Inhalt gibt es nichts auszupacken, auch wenn die Kopfzeile es behauptet
          if (!(auspacken && gepackt === 0 && antwort.complete)) throw e
        }
        haelt()
        // Reißt die Verbindung mittendrin ab, ist das kein Ende
        if (!antwort.complete) throw new Error('unvollständig')
      }
      haelt()
      const strom = Readable.from(gezaehlt(), { objectMode: false })
      let quelle = null
      strom.on('error', (e) => { quelle = e })
      // Ein Fehler beim Verarbeiten ist keiner der Verbindung und zählt nicht für die Pause
      try { await nimm(strom, { status: antwort.statusCode, kopf: antwort.headers }) } catch (e) { throw quelle ?? Object.assign(new Error('nimm'), { nimm: e }) } finally { weg.removeEventListener('abort', abbrechen); strom.destroy() }
      if (quelle) throw quelle
    } finally { antwort.destroy(); auspacken?.destroy() }
  }
}
