// Der Abgleich auf dem Gerät: was hinausgeht, was eine Antwort ändert, was ein Haushalt oder der Schalter für Empfindliches ändert. Jeder Schritt ist
// eine Transaktion in IndexedDB; bricht die App dazwischen ab, macht der nächste Lauf dort weiter. Das Netz spricht nur abgleich.js an.
// kern/test/modell/geraet.js ist dasselbe Gerät als Modell, mit derselben Schnittstelle; geraet-vergleich.js hält beide nebeneinander.
import { MARKE } from '../../marke.js'
import { datumPlus, lokal } from '../gemeinsam/zeit.js'
import { uuid7 } from '../gemeinsam/uuid.js'
import { fach } from './fach.js'
import { ALLE, ereignisse, metaLesen, offenFuer, p, stromVon, tagSpalte, tx, verbindung } from './speicher.js'

/** teil: Einträge je Anfrage; byte: deutlich unter der Grenze des Servers (4 MB); pause: so lange wartet ein Eintrag, den Server oder Proxy nicht annehmen; merken: Einträge in den Listen geloescht, ersetzt und angekommen. */
export const GRENZEN = { teil: 200, byte: 2_000_000, pause: 24 * 3600 * 1000, merken: 100 }
/** Verkleinerte Teile, nur bis zum Neuladen der Seite. */
const ANFANG = { teil: 0, byte: 0 }
const drossel = { ...ANFANG }
/** Lauf, dessen „von vorn laden“ gerade Seiten sammelt. */
let aktuell = null
export const vergessen = () => { Object.assign(drossel, ANFANG); aktuell = null }

const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length
const schl = (tabelle, id) => tabelle + ':' + id
const artVon = (strom) => strom.slice(0, strom.indexOf(':'))
const neuerStrom = (strom) => ({ strom, stand: 0, laden_bis: 0, bereinigt: 0, geladen_ab: null, unvollstaendig: true })
const heute = () => { let zone; try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone } catch {} return lokal(Date.now(), zone || 'Europe/Berlin').datum }
/** Beginn des Fensters je Tabelle, heute gerechnet; art: nur die Tabellen eines Stroms. */
function fensterJetzt(art = null) {
  const h = heute()
  return Object.fromEntries(Object.entries(fach.tabellen).filter(([, d]) => d.fenster && (!art || d.strom === art)).map(([t, d]) => [t, datumPlus(h, -d.fenster)]))
}

// ---------- Der Schalter „Auch ohne Netz auf diesem Gerät“ ----------
const SCHALTER = MARKE.kurz + '.geraet.'
const schalterLesen = (person) => { try { return localStorage.getItem(SCHALTER + person) } catch { return null } }
const schalterSetzen = (person, w) => { try { if (w) localStorage.setItem(SCHALTER + person, w); else localStorage.removeItem(SCHALTER + person) } catch {} }
/** Beim ausdrücklichen Abmelden; eine abgelaufene Sitzung lässt den Schalter, wie er ist. */
export const schalterVergessen = (person) => schalterSetzen(person, null)
export const istSchalter = (schluessel) => schluessel.startsWith(SCHALTER)

// ---------- Arbeiten in einer Transaktion ----------
/** Ablagen einer Transaktion mit Korb und Strömen im Speicher; zeilen sammelt, was sich für die Seiten geändert hat. */
class Arbeit {
  constructor(s, person) { this.s = s; this.person = person; this.zeilen = []; this.geaendert = false; this.stroemeNeu = false }
  static async beginnen(s, person) {
    const a = new Arbeit(s, person)
    const [korb, stroeme, fremd] = await Promise.all([p(s.korb.getAll()), p(s.stroeme.getAll()), p(s.meta.get('fremd'))])
    a.fremd = a.fremdVorher = fremd?.w || 0
    a.korb = new Map(korb.map(k => [schl(k.tabelle, k.id), k])); a.stroeme = new Map(stroeme.map(x => [x.strom, x]))
    return a
  }
  async meta(k, sonst = null) { return (await p(this.s.meta.get(k)))?.w ?? sonst }
  metaSetzen(k, w) { return p(this.s.meta.put({ k, w })) }
  holen(tabelle, id) { return p(this.s.zeilen.get([tabelle, id])) }
  async setzen(z) { await p(this.s.zeilen.put(z)); this.zeilen.push(z); this.geaendert = true }
  /** Nicht mehr auf dem Gerät. zeile: ihre Fassung vom Server, wenn sie nur außerhalb des Fensters liegt. */
  async weg(tabelle, id, zeile = null) { await p(this.s.zeilen.delete([tabelle, id])); this.zeilen.push({ ...(zeile || { tabelle, id, geloescht: true }), weg: true }); this.geaendert = true }
  async ausKorb(tabelle, id) { this.korb.delete(schl(tabelle, id)); await p(this.s.korb.delete([tabelle, id])); this.geaendert = true }
  async strom(x) { this.stroeme.set(x.strom, x); this.stroemeNeu = true; await p(this.s.stroeme.put(x)) }
  async liste(k, eintrag) { await this.metaSetzen(k, [...(await this.meta(k, [])).filter(x => x.tabelle !== eintrag.tabelle || x.id !== eintrag.id), eintrag].slice(-GRENZEN.merken)) }
  async nummer() { const nr = (await this.meta('nr', 0)) + 1; await this.metaSetzen('nr', nr); return nr }
  ruht = async (strom) => artVon(strom) === 'h' && (await this.meta('haushalte', [])).some(h => h.ruht && 'h:' + h.id === strom)
  /** Zeilen eines Stroms ohne die im Korb. */
  async uebertragene(strom) { return (await p(this.s.zeilen.index('strom').getAll(strom))).filter(z => !this.korb.has(schl(z.tabelle, z.id))) }

  /**
   * Fassung des Servers ablegen. ergebnis: aus ergebnisse, gilt immer; sonst wird eine kleinere Nummer als die gespeicherte übergangen. eigen:
   * Bestätigung einer Fassung dieses Geräts, sonst kommt der Inhalt von anderswo (fremd).
   */
  async ablegen(v, { ergebnis = false, eigen = false } = {}) {
    const { tabelle, id } = v, strom = stromVon(tabelle, v.haushalt_id, this.person), st = this.stroeme.get(strom), alt = await this.holen(tabelle, id)
    if (!st) { if (alt) await this.weg(tabelle, id); return } // den Strom hat das Gerät nicht (mehr)
    if (alt && !ergebnis && v.aenderung_nr < (alt.aenderung_nr || 0)) return
    if (v.geloescht) { await this.weg(tabelle, id, { tabelle, id, geloescht: true, version: v.version, aenderung_nr: v.aenderung_nr }); return }
    const ab = st.geladen_ab?.[tabelle], tag = v.daten[tagSpalte(tabelle)]
    if (ab && tag && tag < ab) { await this.weg(tabelle, id, v); return }
    // Auch der Inhalt: Wird ein Konto gelöscht, leert der Server Verweise darauf ohne neue Nummer
    const inhalt = (z) => JSON.stringify([z.version, z.aenderung_nr, Date.parse(z.geaendert_geraet), z.erstellt_von ?? null, z.geaendert_von ?? null, z.daten])
    const dieselbe = !!alt && alt.aenderung_nr === v.aenderung_nr && inhalt(alt) === inhalt(v)
    if (dieselbe && !ergebnis) return
    await this.setzen({ tabelle, id, strom, haushalt_id: v.haushalt_id ?? null, daten: v.daten, version: v.version, aenderung_nr: v.aenderung_nr, geaendert_geraet: v.geaendert_geraet, geloescht: false,
      erstellt_von: v.erstellt_von ?? null, geaendert_von: v.geaendert_von ?? null, rev: alt?.rev || 0, fremd: alt && (eigen || dieselbe) ? alt.fremd : ++this.fremd })
  }
  /** Eigene Fassung ganz nach „Nicht übernommen“. */
  async ablehnen(z, fehler) {
    const haushalt = z.haushalt_id ? (await this.meta('haushalte', [])).find(h => h.id === z.haushalt_id)?.name ?? null : null
    const { tabelle, id, strom, haushalt_id, daten, version, geaendert_geraet, geloescht, erstellt_von } = z
    await p(this.s.abgelehnt.put({ nr: await this.nummer(), tabelle, id, strom, haushalt_id, haushalt, daten, version, geaendert_geraet, geloescht, erstellt_von, fehler, zeit: new Date(Date.now()).toISOString() })); this.geaendert = true
  }

  /** Ein Strom beginnt: Was von ihm schon übertragen hier liegt, gehört zu keinem Stand. */
  async anlegen(strom) {
    for (const z of await this.uebertragene(strom)) await this.weg(z.tabelle, z.id)
    await this.strom(neuerStrom(strom))
  }
  /** Strom vom Gerät nehmen (Austritt, Schalter aus). austritt: Offenes mit Inhalt vorher nach „Nicht übernommen“. */
  async nehmen(strom, { austritt = false } = {}) {
    const wartet = await this.meta('wartet', {})
    for (const z of (await p(this.s.zeilen.index('strom').getAll(strom))).sort((x, y) => x.rev - y.rev)) { // in der Reihenfolge der Eingaben
      if (this.korb.has(schl(z.tabelle, z.id))) { if (austritt && !z.geloescht) await this.ablehnen(z, 'haushalt.kein_mitglied'); await this.ausKorb(z.tabelle, z.id) }
      await this.weg(z.tabelle, z.id); delete wartet[schl(z.tabelle, z.id)]
    }
    await this.metaSetzen('wartet', wartet)
    for (const k of ['geloescht', 'ersetzt', 'angekommen']) await this.metaSetzen(k, (await this.meta(k, [])).filter(x => x.strom !== strom))
    await this.ausUnterwegs(e => stromVon(e.tabelle, e.haushalt_id, this.person) === strom)
    this.stroeme.delete(strom); this.stroemeNeu = true; await p(this.s.stroeme.delete(strom))
    if (aktuell?.voll?.strom === strom) aktuell.voll = null
  }
  unterwegsSetzen(teile) { return this.metaSetzen('unterwegs', teile.filter(t => t.eintraege.length)) }
  /** Diese Einträge gehen mit keinem gemerkten Teil mehr hinaus, auch mit keiner Hälfte; die übrigen behalten ihre anfrage. */
  async ausUnterwegs(weg) {
    await this.unterwegsSetzen((await this.meta('unterwegs', [])).map(t => {
      const bleibt = t.eintraege.map((e, i) => i).filter(i => !weg(t.eintraege[i]))
      return { ...t, eintraege: bleibt.map(i => t.eintraege[i]), revs: bleibt.map(i => t.revs[i]) }
    }))
  }
  /**
   * Was von einem Strom nur auf diesem Gerät liegt, in der Reihenfolge der Eingaben: Einträge aus dem Korb (rev) und abgelehnte (nr, fehler). vielleicht: Er
   * ging schon einmal hinaus, und es kam keine Antwort; dann weiß niemand, ob ihn der Server hat.
   */
  async nurHier(strom) {
    const offen = await Promise.all([...this.korb.values()].filter(k => k.strom === strom).map(k => this.holen(k.tabelle, k.id))), abgelehnt = (await p(this.s.abgelehnt.getAll())).filter(x => x.strom === strom)
    const wartet = await this.meta('wartet', {}), gesendet = new Set((await this.meta('unterwegs', [])).filter(t => t.gesendet).flatMap(t => t.eintraege.map(e => schl(e.tabelle, e.id))))
    const vielleicht = (z) => { const k = schl(z.tabelle, z.id); return gesendet.has(k) || (!!wartet[k]?.vielleicht && wartet[k].rev === z.rev) }
    return [...offen.map(z => ({ tabelle: z.tabelle, id: z.id, rev: z.rev, daten: z.daten, version: z.version, geloescht: z.geloescht, geaendert_geraet: z.geaendert_geraet, ...(vielleicht(z) && { vielleicht: true }) })), ...abgelehnt].sort((x, y) => Date.parse(x.geaendert_geraet) - Date.parse(y.geaendert_geraet) || (x.rev ?? x.nr) - (y.rev ?? y.nr))
  }

  /** Einmal am Tag rückt das Fenster vor. Ergebnis: Ströme, die von vorn zu laden sind: Ihr Fenster beginnt früher als das geladene, oder es fehlt eine Tabelle, die die App jetzt kennt. */
  async tagesroutine() {
    const vorn = []
    for (const st of [...this.stroeme.values()]) {
      if (st.fehlt?.some(t => Object.hasOwn(fach.tabellen, t))) { vorn.push(st.strom); continue }
      const neu = fensterJetzt(artVon(st.strom)), tabellen = Object.keys(neu), ab = st.geladen_ab
      if (!ab || (!st.stand && !st.laden_bis && st.unvollstaendig)) { // Laden hat noch nicht begonnen
        if (tabellen.length && JSON.stringify(ab) !== JSON.stringify(neu)) await this.strom({ ...st, geladen_ab: neu })
        continue
      }
      // Die Uhr ging vor, oder eine neue Fassung der App hat ein größeres oder gar kein Fenster mehr
      if (tabellen.some(t => neu[t] < (ab[t] ?? neu[t])) || Object.keys(ab).some(t => !neu[t])) { vorn.push(st.strom); continue }
      if (st.unvollstaendig || tabellen.every(t => neu[t] === ab[t])) continue // während des Ladens gilt weiter das erste Datum
      for (const z of await this.uebertragene(st.strom)) { const tag = neu[z.tabelle] && z.daten?.[tagSpalte(z.tabelle)]; if (tag && tag < neu[z.tabelle]) await this.weg(z.tabelle, z.id, z) }
      await this.strom({ ...st, geladen_ab: neu })
    }
    return vorn
  }

  /**
   * Der Korb in der Reihenfolge des Sendens: Tabellen wie im Server (Ziele fester Bezüge zuerst), je Tabelle erst, was der Server schon kennt,
   * dann Neues, dann nach Zeit. Was wartet, was zu einem ruhenden Haushalt gehört und was fest an einer solchen neuen Zeile hängt, bleibt liegen.
   * genug: nach so vielen aufhören. ausgelassen: [{tabelle, id, grund}], grund: „ruht“, „halt“ (die Person verwirft es vielleicht gerade), „bezug“ oder
   * keiner: Server oder Proxy nehmen den Eintrag nicht an.
   */
  async sendbares(genug) {
    const dran = [], ausgelassen = [], fehlen = new Set(), je = Map.groupBy(this.korb.values(), k => k.tabelle)
    if (!je.size) return { dran, ausgelassen }
    const wartet = await this.meta('wartet', {}), ruhend = new Set((await this.meta('haushalte', [])).filter(h => h.ruht).map(h => 'h:' + h.id))
    const pausiert = (z) => { const x = wartet[schl(z.tabelle, z.id)], d = x && Date.now() - x.am; return !x || x.rev !== z.rev ? null : x.halt ? { grund: 'halt' } : d >= 0 && d < GRENZEN.pause ? {} : null }
    for (const [tabelle, d] of Object.entries(fach.tabellen)) {
      if (dran.length >= genug) break
      const fest = Object.entries(d.bezug || {}).filter(([, b]) => b.art === 'fest')
      const zeilen = (await Promise.all((je.get(tabelle) || []).map(k => this.holen(tabelle, k.id)))).filter(Boolean)
      zeilen.sort((a, b) => (a.version === null) - (b.version === null) || Date.parse(a.geaendert_geraet) - Date.parse(b.geaendert_geraet) || a.rev - b.rev)
      for (const z of zeilen) {
        const warum = ruhend.has(z.strom) ? { grund: 'ruht' } : pausiert(z) || (!z.geloescht && fest.some(([spalte, b]) => fehlen.has(schl(b.ziel, z.daten?.[spalte]))) ? { grund: 'bezug' } : null)
        if (warum) { ausgelassen.push({ tabelle, id: z.id, ...warum }); if (z.version === null) fehlen.add(schl(tabelle, z.id)) } else dran.push(z)
      }
    }
    return { dran, ausgelassen }
  }
  /** Schlüssel dessen, was die Person gerade verwerfen will (empfindlichAnhalten) und seither nicht geändert hat. */
  async angehalten() {
    const da = Object.entries(await this.meta('wartet', {})).filter(([k, x]) => x.halt && this.korb.has(k)), zeilen = await Promise.all(da.map(([k]) => this.holen(this.korb.get(k).tabelle, this.korb.get(k).id)))
    return new Set(da.filter(([, x], i) => zeilen[i]?.rev === x.rev).map(([k]) => k))
  }

  /** Haushalte aus der Antwort: neue Ströme anlegen, verlassene vom Gerät nehmen. Ergebnis: Kam einer dazu? */
  async haushalteUebernehmen(liste) {
    const da = new Set(liste.map(h => 'h:' + h.id)), hier = new Set([...this.stroeme.keys(), ...[...this.korb.values()].map(k => k.strom)])
    // Auch Reste nach einer abgelaufenen Sitzung, deren Strom noch nicht wieder angelegt ist (von ihnen bleibt nur, was im Korb liegt). Erst nehmen, dann die neue Liste ablegen: „Nicht übernommen“ braucht den Namen.
    for (const strom of [...hier].sort()) if (artVon(strom) === 'h' && !da.has(strom)) await this.nehmen(strom, { austritt: true })
    if (JSON.stringify(await this.meta('haushalte')) !== JSON.stringify(liste)) { await this.metaSetzen('haushalte', liste); this.stroemeNeu = true }
    let neu = false
    for (const strom of da) if (!this.stroeme.has(strom)) { await this.anlegen(strom); neu = true }
    return neu
  }

  /**
   * Zeilen eines Stroms ohne Tabellen, die diese Fassung der App nicht kennt (der Server ist schon neuer). Ihre Namen merkt sich der Strom: Kennt eine
   * spätere Fassung sie, lädt er von vorn.
   */
  bekannte(zeilen, fehlt) { return zeilen.filter(z => { if (Object.hasOwn(fach.tabellen, z.tabelle)) return true; if (!fehlt.includes(z.tabelle)) fehlt.push(z.tabelle); return false }) }

  /** Was der Server aus jedem gesendeten Eintrag gemacht hat. */
  async ergebnisse(teil, ergebnisse) {
    const legeAb = async (v, eigen) => { if (!this.korb.has(schl(v.tabelle, v.id))) await this.ablegen(v, { ergebnis: true, eigen }) }
    for (const [i, r] of ergebnisse.entries()) {
      const { tabelle, id } = teil.eintraege[i], k = schl(tabelle, id), z = await this.holen(tabelle, id)
      if (!z || !this.korb.has(k)) continue // inzwischen vom Gerät genommen
      if (r.status === 'unbekannt') continue // nachgesehen: Der Server hat ihn nicht und nimmt ihn aus dieser Anfrage auch nicht mehr an
      const unveraendert = z.rev === teil.revs[i], v = r.zeile
      if (r.status === 'abgelehnt') {
        if (r.fehler === 'haushalt.ruht') continue // wartet, bis die Mitgliedschaft bestätigt ist
        if (!v && !unveraendert) continue
        await this.ausKorb(tabelle, id); await this.ablehnen(z, r.fehler); await this.weg(tabelle, id)
        if (v) await legeAb(v)
        continue
      }
      const eigen = r.status === 'ok' || r.gewinner === 'geraet', andere = !!v && v.id !== id
      if (v?.geloescht && !andere) await this.liste('geloescht', { tabelle, id, strom: z.strom, version: v.version, aenderung_nr: v.aenderung_nr })
      if (andere) await this.liste('ersetzt', { tabelle, id, strom: z.strom, nach: v.id })
      if (unveraendert) {
        await this.ausKorb(tabelle, id)
        if (v && artVon(z.strom) === 'empfindlich') await this.liste('angekommen', { tabelle, id, strom: z.strom, rev: z.rev })
        if (!v || andere) await this.weg(tabelle, id)
        if (v) await legeAb(v, eigen)
        continue
      }
      if (!v) { // Der Server kannte sie, sie ist entfernt
        if (r.status === 'konflikt') { await this.ausKorb(tabelle, id); if (!z.geloescht) await this.ablehnen(z, 'abgleich.entfernt'); await this.weg(tabelle, id) }
        continue
      }
      if (!andere) {
        // Hat sich die gesendete Fassung durchgesetzt, baut die neue auf ihr auf. Hat der Server gewonnen, bleibt die alte Version, damit er beim
        // nächsten Senden wieder einen Konflikt erkennt; war die Zeile für das Gerät noch neu, sagt 0, dass es sie jetzt kennt.
        if (eigen && artVon(z.strom) === 'empfindlich') await this.liste('angekommen', { tabelle, id, strom: z.strom, rev: teil.revs[i], ...(v.geloescht && { geloescht: true }) })
        if (eigen) await this.setzen({ ...z, version: v.version, aenderung_nr: Math.max(z.aenderung_nr, v.aenderung_nr) })
        else if (z.version === null) await this.setzen({ ...z, version: 0 })
        continue
      }
      if (this.korb.has(schl(tabelle, v.id))) { // Beide im Korb: bleibt bis zum nächsten Senden unter der alten Kennung
        if (z.geloescht) { await this.ausKorb(tabelle, id); await this.weg(tabelle, id) }
        continue
      }
      const eintrag = this.korb.get(k)
      await this.ausKorb(tabelle, id); await this.weg(tabelle, id)
      await this.setzen({ ...z, id: v.id, version: eigen ? v.version : 0, aenderung_nr: v.aenderung_nr })
      this.korb.set(schl(tabelle, v.id), { ...eintrag, id: v.id }); await p(this.s.korb.put({ ...eintrag, id: v.id }))
    }
  }

  /** Von vorn geladen: in einem Schritt alle Zeilen des Stroms ersetzen, die nicht im Korb liegen. */
  async ersetzen(voll, antwort) {
    for (const z of await this.uebertragene(voll.strom)) if (!voll.zeilen.has(schl(z.tabelle, z.id))) await this.weg(z.tabelle, z.id)
    const st = this.stroeme.get(voll.strom), eigene = Object.keys(fensterJetzt(artVon(voll.strom)))
    await this.strom({ ...st, stand: antwort.stand, fehlt: voll.fehlt, laden_bis: voll.laden_bis, bereinigt: voll.bereinigt, unvollstaendig: false, geladen_ab: eigene.length ? Object.fromEntries(eigene.map(t => [t, voll.fenster_ab[t]])) : null })
    // Der alte Bestand gilt nicht mehr, auch wo er eine höhere Nummer trägt (ergebnis: immer übernehmen)
    await Promise.all([...voll.zeilen].filter(([k]) => !this.korb.has(k)).map(([, v]) => this.ablegen(v, { ergebnis: true })))
  }
}

/** Eine Transaktion über alle Ablagen; danach erfahren die Seiten davon, aber nur, wenn sich etwas geändert hat (sonst zeichnet jeder Abgleich neu). */
async function arbeiten(fn) {
  const person = offenFuer()
  let a
  const ergebnis = await tx(ALLE, 'readwrite', async (s) => { a = await Arbeit.beginnen(s, person); const e = await fn(a); if (a.fremd !== a.fremdVorher) await a.metaSetzen('fremd', a.fremd); if (a.stroemeNeu) a.lage = { stroeme: [...a.stroeme.values()].sort((x, y) => (x.strom < y.strom ? -1 : 1)), haushalte: await a.meta('haushalte') }; return e })
  if (a.geaendert || a.stroemeNeu) ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: false, zeilen: a.zeilen, stroeme: a.stroemeNeu, lage: a.stroemeNeu ? a.lage : null } }))
  return ergebnis
}

// ---------- Für den Start und die Seiten ----------
/**
 * Nach dem Öffnen: Der eigene Strom ist da, und Empfindliches liegt nur mit eingeschaltetem Schalter hier. Fehlt die Angabe (der Browser hat sie
 * geleert), liegt aber noch etwas da, war er an. Steht er auf aus, riss das Ausschalten ab: Es wird beendet, außer es liegt noch Offenes da.
 */
export async function bereitmachen() {
  const person = offenFuer(), strom = 'empfindlich:' + person, wahl = schalterLesen(person)
  const an = await arbeiten(async (a) => {
    if (!a.stroeme.has('ich:' + person)) await a.anlegen('ich:' + person)
    const offen = (await a.nurHier(strom)).length, da = offen > 0 || a.stroeme.has(strom), an = offen > 0 || (wahl === 'aus' ? false : wahl === 'an' || da)
    if (an && !a.stroeme.has(strom)) await a.anlegen(strom)
    if (!an && da) await a.nehmen(strom)
    return an
  })
  if (an || wahl === 'aus') schalterSetzen(person, an ? 'an' : null)
  return an
}

/** Scheitert es, bleibt der Schalter, wie er war: Sonst holte der nächste Start Empfindliches auf das Gerät, obwohl die Seite einen Fehler zeigte. */
export async function empfindlichEinschalten() {
  const person = offenFuer(), vorher = schalterLesen(person)
  schalterSetzen(person, 'an')
  try { await arbeiten((a) => a.anlegen('empfindlich:' + person)) } catch (e) { schalterSetzen(person, vorher); throw e }
}
/** Alles Offene und Abgelehnte des Stroms „empfindlich“ (Arbeit.nurHier): {tabelle, id, daten, version, geloescht, geaendert_geraet} mit rev und vielleicht (offen) oder nr und fehler (abgelehnt). */
export const empfindlichOffenes = () => arbeiten((a) => a.nurHier('empfindlich:' + a.person))
/**
 * Dasselbe für das Blatt beim Ausschalten: {liste, dort}. dort: [{tabelle, id, rev, geloescht}], was der Server bestätigt hat, auch wenn ein anderes Fenster die
 * Antwort bekam oder die Person seither weiter geändert hat (dann ist rev kleiner als die der Zeile). Fehlt etwas in der Liste und steht nicht in dort, weiß das Gerät nur, dass es nicht mehr hier liegt.
 */
export const empfindlichLage = () => arbeiten(async (a) => ({ liste: await a.nurHier('empfindlich:' + a.person), dort: await a.meta('angekommen', []) }))
/** Merkmal eines Eintrags aus empfindlichOffenes. Mit rev: Wer ihn seither geändert hat, hat über die neue Fassung nicht entschieden. */
export const merkmal = (x) => (x.nr ? 'nr:' + x.nr : schl(x.tabelle, x.id) + ':' + x.rev)
/** verwerfen: Einträge aus empfindlichOffenes, die verloren gehen dürfen (die Person hat sie gesehen). Ergebnis: Anzahl dessen, was sonst noch da liegt; 0: ausgeschaltet. */
export async function empfindlichAusschalten({ verwerfen = [] } = {}) {
  const person = offenFuer(), strom = 'empfindlich:' + person, weg = new Set(verwerfen.map(merkmal))
  schalterSetzen(person, 'aus')
  try {
    const rest = await arbeiten(async (a) => {
      const alle = await a.nurHier(strom), bleibt = alle.filter(x => !weg.has(merkmal(x))).length
      if (bleibt) return bleibt
      await a.nehmen(strom)
      for (const x of alle) if (x.nr) await p(a.s.abgelehnt.delete(x.nr))
      return 0
    })
    schalterSetzen(person, rest ? 'an' : null)
    return rest
  } catch (e) { schalterSetzen(person, 'an'); throw e }
}
/** Stellt in wartet wieder, was vor dem Anhalten galt, außer wo seither etwas anderes steht. */
const zuruecksetzen = (wartet, { kennung, vorher }) => { for (const [k, x] of Object.entries(vorher)) if (wartet[k]?.halt === kennung) { if (x) wartet[k] = x; else delete wartet[k] } }
/**
 * Diese offenen Einträge will die Person verwerfen: Kein Abgleich schickt sie mehr, auch keiner im Hintergrund oder in einem anderen Fenster. Was schon einmal
 * hinausging und keine Antwort bekam, bleibt gemerkt, und der nächste Abgleich fragt nur nach, ob der Server es hat (anfrageHolen). Die übrigen des Stroms
 * versuchen es alle noch einmal. Verworfen wird erst mit dem Ausschalten; bis dahin liegt alles da. Angehalten ist etwas nur, solange sein Blatt offen ist:
 * Endet die App dazwischen, gibt es der nächste Abgleich frei (halteVergessen).
 * bisher: Ergebnis des vorigen Aufrufs, das hiermit endet. kennung: die des Blatts. alles: Was ein anderes Fenster angehalten hat, geht jetzt doch hinaus.
 */
export async function empfindlichAnhalten(eintraege, { bisher = null, kennung = bisher?.kennung ?? uuid7(), alles = false } = {}) {
  const halt = { v: verbindung(), kennung, vorher: {} }, weg = new Set(eintraege.map(merkmal))
  await arbeiten(async (a) => {
    const wartet = await a.meta('wartet', {}), am = Date.now()
    if (bisher?.v === halt.v) zuruecksetzen(wartet, bisher)
    for (const x of await a.nurHier('empfindlich:' + a.person)) if (x.rev) {
      const k = schl(x.tabelle, x.id)
      if (!weg.has(merkmal(x))) { if (alles || !wartet[k]?.halt) delete wartet[k]; continue }
      halt.vorher[k] = wartet[k]; wartet[k] = { rev: x.rev, am, halt: kennung, ...(wartet[k]?.vielleicht && { vielleicht: true }) }
    }
    await a.metaSetzen('wartet', wartet)
  })
  return halt
}
/** Woran die App einen beantworteten Hinweis wiedererkennt, auch in einer Antwort von vorher: Meldet sich ein abgemeldetes Gerät neu an, ist es derselbe Hinweis mit einer neuen Sitzung. */
export const hinweisMarke = ({ id, angaben: a }) => JSON.stringify([id, a.sitzung ?? a.schluessel ?? a.freigabe ?? null])
/**
 * Dieses Gerät zeigt den Hinweis nicht mehr, beim Server und auf den anderen bleibt er offen: für das, was sich hier nicht erledigen lässt, obwohl die Person
 * alles getan hat, was sie hier tun kann. Lässt er sich später doch hier erledigen (darf), kommt er wieder.
 */
export const hinweisWeglegen = (marke) => arbeiten(async (a) => a.metaSetzen('weggelegt', [...(await a.meta('weggelegt', [])).filter(x => x !== marke), marke].slice(-GRENZEN.merken)))
/** Hinweise des Servers ohne die hier weggelegten. */
export const hinweiseHier = async (liste) => { const weg = await metaLesen('weggelegt').catch(() => null) || []; return liste.filter(h => h.darf || !weg.includes(hinweisMarke(h))) }
/** Doch nicht verwerfen: Was schon einmal unterwegs war, geht mit seiner alten anfrage noch einmal hinaus, und der Server erkennt es. */
export async function empfindlichLoslassen(halt) {
  if (halt.v === verbindung()) await arbeiten(async (a) => { const wartet = await a.meta('wartet', {}); zuruecksetzen(wartet, halt); await a.metaSetzen('wartet', wartet) })
}
/** Kennungen der Blätter, die etwas anhalten. */
export const halte = async () => [...new Set(Object.values(await metaLesen('wartet') || {}).flatMap(x => x.halt ?? []))]
/** Diese Blätter gibt es nicht mehr, ihr Fenster ist zu oder neu geladen: Was sie anhielten, geht wieder hinaus wie jeder andere Eintrag. */
export const halteVergessen = (tot) => arbeiten(async (a) => a.metaSetzen('wartet', Object.fromEntries(Object.entries(await a.meta('wartet', {})).filter(([, x]) => !tot.includes(x.halt)))))
/** „Jetzt abgleichen“: Alles, was wartet, versucht es gleich noch einmal, nur nicht, was jemand in einem anderen Fenster gerade verwerfen will. */
export const wartendesNochmal = () => arbeiten(async (a) => a.metaSetzen('wartet', Object.fromEntries(Object.entries(await a.meta('wartet', {})).filter(([, x]) => x.halt))))

/** Das Fenster vorrücken, auch ohne Netz. */
export const aufraeumen = () => arbeiten(async (a) => { await a.tagesroutine() })

/** Zeile aus „Nicht übernommen“ wieder in den Korb, mit jetziger Gerätezeit. */
async function wiederholen(a, x, z) {
  const da = await a.holen(z.tabelle, z.id), zeit = new Date(Date.now()).toISOString(), strom = stromVon(z.tabelle, z.haushalt_id, a.person)
  await p(a.s.abgelehnt.delete(x.nr)); a.geaendert = true
  const neu = { tabelle: z.tabelle, id: z.id, strom, haushalt_id: z.haushalt_id, daten: z.daten, version: z.version, aenderung_nr: da?.aenderung_nr ?? 0, geaendert_geraet: zeit, geloescht: z.geloescht,
    erstellt_von: z.haushalt_id ? z.erstellt_von : null, geaendert_von: z.haushalt_id ? a.person : null, rev: await a.nummer(), fremd: da?.fremd || 0 }
  await a.setzen(neu); await p(a.s.korb.put({ tabelle: z.tabelle, id: z.id, strom, zeit }))
  return neu
}
const lokalMelden = () => ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: true, zeilen: [] } }))
/**
 * „Nochmal versuchen“: mit der alten Version, damit ein Konflikt sichtbar bleibt. Ist die Zeile auf dem Server entfernt (oder neu: das Fach will es
 * so), entsteht sie neu, mit neuer Kennung außer bei fester. Ergebnis: die Zeile, oder null, solange für sie schon etwas im Korb liegt oder der
 * Haushalt nicht (mehr) auf dem Gerät ist.
 */
export async function abgelehntNochmal(nr, { daten, neu = false, id = uuid7() } = {}) {
  const z = await arbeiten(async (a) => {
    const x = await p(a.s.abgelehnt.get(nr))
    if (!x || a.korb.has(schl(x.tabelle, x.id)) || !a.stroeme.has(x.strom)) return null
    const frisch = neu || x.fehler === 'abgleich.entfernt', fest = !!fach.tabellen[x.tabelle].festeId
    return wiederholen(a, x, { ...x, daten: daten ?? x.daten, id: frisch && !fest ? id : x.id, version: frisch ? null : x.version, erstellt_von: frisch ? a.person : x.erstellt_von })
  })
  if (z) lokalMelden()
  return z
}
/** „In meinen Haushalt übernehmen“: neue Zeile mit neuer Kennung. Ergebnis null: nicht möglich (keine Haushaltszeile, gelöscht, kein solcher Haushalt). */
export async function abgelehntInHaushalt(nr, haushalt, { daten, id = uuid7() } = {}) {
  const z = await arbeiten(async (a) => {
    const x = await p(a.s.abgelehnt.get(nr))
    if (!x?.haushalt_id || x.geloescht || !(await a.meta('haushalte', [])).some(h => h.id === haushalt)) return null
    return wiederholen(a, x, { ...x, daten: daten ?? x.daten, id, haushalt_id: haushalt, version: null, erstellt_von: a.person })
  })
  if (z) lokalMelden()
  return z
}
/** Ergebnis: für abgelehntZurueck; null: Er war schon weg. */
export async function abgelehntVerwerfen(nr) {
  const v = verbindung(), x = await arbeiten(async (a) => { const x = await p(a.s.abgelehnt.get(nr)); if (x) { await p(a.s.abgelehnt.delete(nr)); a.geaendert = true } return x })
  return x ? { v, x } : null
}
/**
 * „Rückgängig“: legt Verworfenes unverändert zurück. Es gehört der Datenbank, aus der es kam: Nach dem Abmelden oder mit einem anderen Konto geschieht
 * nichts, ebenso, wenn Empfindliches inzwischen nicht mehr auf dem Gerät liegen darf. Ergebnis: Liegt es wieder da?
 */
export async function abgelehntZurueck({ v, x }) {
  if (v !== verbindung()) return false
  return arbeiten(async (a) => {
    if (artVon(x.strom) === 'empfindlich' && !a.stroeme.has(x.strom)) return false
    await p(a.s.abgelehnt.put(x)); a.geaendert = true
    return true
  })
}

// ---------- Für abgleich.js ----------
const vonVorn = (strom, bereinigt) => ({ strom, seit: 0, laden_bis: 0, bereinigt, fenster_ab: fensterJetzt(), zeilen: new Map(), fehlt: [] })

/**
 * Die nächste Anfrage. lauf: {voll} eines Laufs, voll sammelt die Seiten eines Stroms, der von vorn lädt (ohne Korb). Ein Teil des Korbs wird
 * in derselben Transaktion als unterwegs gemerkt; geht die Antwort verloren, geht genau er noch einmal hinaus. Der Server erkennt ihn an anfrage.
 * Was die Person daraus inzwischen verwerfen will, geht nicht mehr mit: Das Gerät fragt nur nach (nachsehen), ob der Server es schon hat.
 * ohneNetz: Der Browser hat keine Verbindung, es geht also nichts hinaus. Ergebnis: {daten: Anfrage ohne benutzer_id, teil, voll, ausgelassen}.
 */
export const anfrageHolen = (lauf, { ohneNetz = false } = {}) => arbeiten(async (a) => {
  aktuell = lauf
  if (!a.stroeme.has('ich:' + a.person)) await a.anlegen('ich:' + a.person)
  const vorn = await a.tagesroutine(), unterwegs = await a.meta('unterwegs', [])
  if (!lauf.voll && !unterwegs.length) for (const strom of vorn.sort()) if (!(await a.ruht(strom))) { lauf.voll = vonVorn(strom, a.stroeme.get(strom).bereinigt); break }
  const v = lauf.voll
  if (v) return { voll: v, teil: null, daten: { stroeme: [{ strom: v.strom, seit: v.seit, laden_bis: v.laden_bis, bereinigt: v.bereinigt }], fenster_ab: v.fenster_ab, aenderungen: [] } }
  let ausgelassen = null
  if (!unterwegs.length) {
    const hoechstens = drossel.teil || GRENZEN.teil, platz = drossel.byte || GRENZEN.byte, s = await a.sendbares(hoechstens), eintraege = [], revs = []
    ausgelassen = s.ausgelassen
    let groesse = 0
    for (const z of s.dran.slice(0, hoechstens)) {
      const e = { tabelle: z.tabelle, id: z.id, haushalt_id: z.haushalt_id, version_basis: z.version, daten: z.geloescht ? null : z.daten, geaendert_geraet: z.geaendert_geraet, geloescht: z.geloescht }, n = bytes(e)
      if (eintraege.length && groesse + n > platz) break
      groesse += n; eintraege.push(e); revs.push(z.rev)
    }
    if (eintraege.length) { unterwegs.push({ kennung: uuid7(), anfrage: uuid7(), eintraege, revs }); if (ohneNetz) await a.unterwegsSetzen(unterwegs) }
  }
  const teil = unterwegs[0] || null, ab = fensterJetzt(), gewaehlt = await a.angehalten(), aufgegeben = (e) => gewaehlt.has(schl(e.tabelle, e.id))
  if (teil && !teil.gesendet && !ohneNetz && !teil.eintraege.every(aufgegeben)) { teil.gesendet = true; await a.unterwegsSetzen(unterwegs) }
  // Eine Angabe je Tabelle für alle Ströme: das früheste Fenster derer, die noch laden; für fertig geladene ist sie ohne Wirkung
  for (const st of a.stroeme.values()) if (st.unvollstaendig && st.geladen_ab) for (const [t, tag] of Object.entries(st.geladen_ab)) if (ab[t] && tag < ab[t]) ab[t] = tag
  return { voll: null, teil, ausgelassen, daten: { stroeme: [...a.stroeme.values()].map(st => ({ strom: st.strom, seit: st.stand, laden_bis: st.laden_bis, bereinigt: st.bereinigt })), fenster_ab: ab, aenderungen: (teil?.eintraege || []).map(e => (aufgegeben(e) ? { tabelle: e.tabelle, id: e.id, nachsehen: true } : e)), ...(teil && { anfrage: teil.anfrage }) } }
})

/** Antwort auf anfrageHolen übernehmen, alles in einer Transaktion. Ergebnis: true, wenn gleich noch eine Runde folgt. */
export const antwortUebernehmen = (lauf, { daten, teil, voll }, antwort) => arbeiten(async (a) => {
  let weiter = false
  if (voll) {
    const x = antwort.stroeme[0]
    if (lauf.voll === voll) {
      if (!x || !a.stroeme.has(voll.strom)) lauf.voll = null
      else if (x.voll) lauf.voll = vonVorn(voll.strom, x.bereinigt)
      else {
        for (const z of a.bekannte(x.aenderungen, voll.fehlt)) voll.zeilen.set(schl(z.tabelle, z.id), z)
        Object.assign(voll, { seit: x.stand, laden_bis: x.laden_bis, bereinigt: Math.max(voll.bereinigt, x.bereinigt) })
        if (!x.mehr) { await a.ersetzen(voll, x); lauf.voll = null }
      }
    }
    weiter = true
  } else {
    // Nur, wenn der Teil noch unterwegs ist: Sonst hat ein anderes Fenster die Antwort schon, oder er ist mit seinem Strom oder Konto verschwunden
    const unterwegs = await a.meta('unterwegs', [])
    if (teil && unterwegs.some(t => t.kennung === teil.kennung)) {
      await a.ergebnisse(teil, antwort.ergebnisse)
      await a.unterwegsSetzen(unterwegs.filter(t => t.kennung !== teil.kennung))
      // Angehaltenes, das noch hier liegt, bleibt angehalten: Geändert ist nur, was der Server davon weiß
      const wartet = await a.meta('wartet', {}), k = teil.eintraege.map(e => schl(e.tabelle, e.id)).filter(k => wartet[k] && !(wartet[k].halt && a.korb.has(k)))
      if (k.length) { for (const x of k) delete wartet[x]; await a.metaSetzen('wartet', wartet) }
    }
    for (const x of antwort.stroeme) {
      const st = a.stroeme.get(x.strom), q = daten.stroeme.find(q => q.strom === x.strom)
      if (!st || !q || st.stand !== q.seit || st.laden_bis !== q.laden_bis) continue // vom Gerät genommen, oder die Antwort gehört zu einem anderen Stand
      if (x.voll) { lauf.voll ||= vonVorn(x.strom, x.bereinigt); weiter = true; continue }
      // Die Anfragen an IndexedDB gehen gemeinsam hinaus, statt jede einzeln abzuwarten (bis zu 1.000 Zeilen; jede kommt darin einmal vor)
      const fehlt = [...(st.fehlt || [])]
      await Promise.all(a.bekannte(x.aenderungen, fehlt).filter(z => !a.korb.has(schl(z.tabelle, z.id))).map(z => a.ablegen(z)))
      const neu = { ...st, stand: x.stand, laden_bis: x.laden_bis, bereinigt: x.bereinigt, unvollstaendig: st.unvollstaendig && x.mehr, ...(fehlt.length && { fehlt }) }
      if (fehlt.length !== (st.fehlt?.length || 0) || neu.unvollstaendig !== st.unvollstaendig || neu.stand !== st.stand || neu.laden_bis !== st.laden_bis || neu.bereinigt !== st.bereinigt) { const gemeldet = a.stroemeNeu; await a.strom(neu); a.stroemeNeu = gemeldet || neu.unvollstaendig !== st.unvollstaendig }
      if (x.mehr) weiter = true
    }
  }
  if (await a.haushalteUebernehmen(antwort.haushalte)) weiter = true
  if (JSON.stringify(await a.meta('freigaben')) !== JSON.stringify(antwort.freigaben ?? null)) await a.metaSetzen('freigaben', antwort.freigaben)
  if (!voll && ((await a.meta('unterwegs', [])).length || (await a.sendbares(1)).dran.length)) weiter = true
  if (!weiter) { aktuell = null; drossel.teil = 0 }
  return weiter
})

/** Der eine Eintrag eines Teils steht fest: Er wartet, alles andere geht weiter. vielleicht: Es kann sein, dass der Server ihn doch ausgeführt hat. */
async function warten(a, teil, vielleicht = {}) {
  const wartet = await a.meta('wartet', {}), k = schl(teil.eintraege[0].tabelle, teil.eintraege[0].id)
  // Angehaltenes bleibt angehalten; auch die Frage danach blieb ohne Antwort
  await a.metaSetzen('wartet', { ...wartet, [k]: (await a.angehalten()).has(k) ? { ...wartet[k], vielleicht: true } : { rev: teil.revs[0], am: Date.now(), ...vielleicht } })
}
/** Der Teil, wie er jetzt gemerkt ist: Seit dem Senden kann ihm der Austritt oder der Schalter Einträge genommen haben, und die dürfen nicht zurückkommen. */
const gemerkt = async (a, teil) => { const alle = await a.meta('unterwegs', []); return { alle, da: alle.find(t => t.kennung === teil.kennung) } }
/** Der Server scheiterte an diesem Teil (500). Gezählt wird am gemerkten Teil, auch über einen Neustart der App. Ergebnis: Ist es das dritte Mal? */
export const teilGestoert = (teil) => arbeiten(async (a) => {
  const { alle, da } = await gemerkt(a, teil)
  if (!da) return false
  da.gescheitert = (da.gescheitert || 0) + 1
  await a.unterwegsSetzen(alle)
  return da.gescheitert >= 3
})
/** Der Server antwortet, nur nicht auf diesen Teil: Er wird halbiert, beide Hälften behalten die anfrage, denn vielleicht ist er doch ausgeführt. Ein einzelner Eintrag wartet. */
export const teilHalbieren = (teil) => arbeiten(async (a) => {
  const { alle, da } = await gemerkt(a, teil), rest = alle.filter(t => t !== da)
  if (!da) return
  const n = da.eintraege.length, m = Math.ceil(n / 2)
  if (n > 1) rest.unshift(...[[0, m], [m, n]].map(([von, bis]) => ({ kennung: uuid7(), anfrage: da.anfrage, gesendet: da.gesendet, eintraege: da.eintraege.slice(von, bis), revs: da.revs.slice(von, bis) })))
  else await warten(a, da, { vielleicht: true })
  await a.unterwegsSetzen(rest)
})
/** Server oder Proxy nehmen diesen Teil nicht an (400, 403, 413), nichts davon ist ausgeführt: künftig kleinere Teile, bis der eine Eintrag feststeht. */
export const teilAbgewiesen = (teil, { zuGross = false } = {}) => arbeiten(async (a) => {
  const { alle, da } = await gemerkt(a, teil)
  if (!da) return
  const n = da.eintraege.length
  if (n === 1) { await warten(a, da); drossel.teil = 0 } else if (zuGross) drossel.byte = Math.max(1, Math.floor(bytes(da.eintraege) / 2)); else drossel.teil = Math.ceil(n / 2)
  await a.unterwegsSetzen(alle.filter(t => t !== da))
})
