// Modell des Geräts: Speicher, Ausgangskorb, Ströme und das Übernehmen der Antworten. w.R wie in server.js.
//
// Schnittstelle, die auch das echte Gerät erfüllt (web/geraet.js, web/speicher.js); w.gspur bekommt jeden Vorgang, geraet-vergleich.js holt ihn dort nach:
//   runde            anfrageHolen, danach je nach Antwort nichts (Netz weg), teilGestoert (500), teilAbgewiesen (403) oder die Antwort merken
//   empfang          antwortUebernehmen           lokalSchreiben   speichern, speichernAlle        rueckgaengig   rueckgaengig
//   nochmal          abgelehntNochmal             inHaushalt       abgelehntInHaushalt              verwerfen      abgelehntVerwerfen
//   einschalten      empfindlichEinschalten       ausschalten      empfindlichAusschalten           tagesroutine   aufraeumen
//   sitzungAbgelaufen nurOffeneBehalten           absturz          neues Laden der Seite
//   zuruecklegen     abgelehntZurueck             anhalten         empfindlichAnhalten              loslassen      empfindlichLoslassen
import { MS, TAB, RANG, REIHE, JE_STROM, FENSTER, TAG, tagVon, artVon, gListe, dGleich, abgleich, Verletzung, zaehle, mitgliedschaft, sichtbarerStrom } from './server.js'

export const K = (t, id) => t + ':' + id
export const einstellung = { teil: 3 }
const FT = Object.fromEntries(Object.entries(JE_STROM).map(([a, l]) => [a, l.filter(t => FENSTER[t] !== undefined)])) // Tabellen mit Fenster je Stromart
const neuerStrom = () => ({ stand: 0, laden_bis: 0, bereinigt: 0, geladen_ab: null, unvollstaendig: true, neu_laden: false })
export function neuesGeraet(name, person, versatz, schalter) {
  const g = { name, person, versatz, schalter, zeilen: new Map(), korb: new Map(), stroeme: new Map(), abgelehnt: new Map(), wartet: new Map(), unterwegs: [], haushalte: [], nr: 0, anfragen: 0,
    letzte: [], // für I3: haushalte beim letzten erfolgreichen Abgleich
    lauf: null, flug: null, fluechtig: [], direkt: null, papier: [], anzahl: 0, verworfen: null, auswahl: null, gehalten: null, // flüchtig
    angekommen: [], // [Schlüssel, rev] von Empfindlichem, das der Server bestätigt hat, auch vor der letzten Änderung
    zaehl500: null } // steht am gemerkten Teil
  g.stroeme.set('ich:' + person, neuerStrom())
  if (schalter) g.stroeme.set('empfindlich:' + person, neuerStrom())
  return g
}
export const uhr = (w, g) => w.jetzt + g.versatz
export const heute = (w, g) => Math.floor(uhr(w, g) / TAG)
const fensterJetzt = (w, g, art) => { const h = heute(w, g), aus = {}; for (const t of art ? FT[art] : Object.keys(FENSTER)) aus[t] = h - FENSTER[t]; return aus }
export const ruht = (g, strom) => strom.startsWith('h:') && g.haushalte.some(h => h.ruht && 'h:' + h.id === strom)
export const alleMarken = (z) => z.g | gListe(z.d)

/** Fassung des Servers ablegen, mit den Regeln aus 3.2 und 7.3, Schritt 3. */
function ablegen(w, g, z, ausErgebnis = false) {
  const k = K(z.t, z.id), alt = g.zeilen.get(k), st = g.stroeme.get(z.strom)
  if (!st) { g.zeilen.delete(k); return } // den Strom hat das Gerät nicht (mehr)
  if (alt && z.nr < alt.nr && !w.R.g_ohne_nr_vergleich && (!ausErgebnis || w.R.g_ergebnis_nr)) { zaehle(ausErgebnis ? 'Ergebnis mit kleinerer Nummer übergangen' : 'kleinere Nummer übergangen'); return }
  if (z.weg) { g.zeilen.delete(k); return }
  const ab = st.geladen_ab?.[z.t], tag = tagVon(z)
  if (ab !== undefined && tag !== null && tag < ab) { if (alt) { zaehle('aus dem Fenster geändert'); if (!w.R.g_hinaus_bleibt) g.zeilen.delete(k) } return }
  g.zeilen.set(k, { t: z.t, id: z.id, strom: z.strom, hh: z.hh, d: z.d, v: z.v, nr: z.nr, zeit: z.zeit, weg: false, rev: alt?.rev || 0, g: z.g, erst: z.erst, von: z.von, stand: z.stand })
}
function nachAbgelehnt(w, g, z, fehler) {
  zaehle('nach abgelehnt')
  g.abgelehnt.set(w.R.g_abgelehnt_eine ? K(z.t, z.id) : 'x' + (++g.nr), { ...z, fehler })
}

/** Einmal am Tag, 3.2. */
function tagesroutine_(w, g) {
  for (const [strom, s] of g.stroeme) {
    const art = artVon(strom); if (!FT[art].length) continue
    const neu = fensterJetzt(w, g, art)
    if (!s.geladen_ab || (s.stand === 0 && s.laden_bis === 0 && s.unvollstaendig)) { s.geladen_ab = neu; continue } // Laden hat noch nicht begonnen
    if (FT[art].some(t => neu[t] < s.geladen_ab[t])) { s.neu_laden = !w.R.g_fenster_vor; continue }
    s.neu_laden = false
    if (s.unvollstaendig) continue // „Ändert sich das Datum während des Ladens, gilt weiter das erste“
    if (!w.R.g_fenster_nie_leeren) for (const [k, z] of g.zeilen) if (z.strom === strom && neu[z.t] !== undefined && !g.korb.has(k)) { const tag = tagVon(z); if (tag !== null && tag < neu[z.t]) { g.zeilen.delete(k); zaehle('aus dem Fenster gelaufen') } }
    s.geladen_ab = neu
  }
}

const wartet = (w, g, k, z) => { const x = g.wartet.get(k); if (!x || x.rev !== z.rev) return false; if (x.halt) return true; const d = uhr(w, g) - x.am; return d < TAG && (d >= 0 || !!w.R.g_wartet_zukunft) }
/** Was jetzt nicht hinausgeht: wartet, Mitgliedschaft ruht, fester Bezug auf eine wartende neue Zeile. */
function auslassen(w, g, k, z) {
  if (ruht(g, z.strom) && !w.R.g_ruhende_senden) return 'ruht'
  if (wartet(w, g, k, z)) return 'wartet'
  if (z.t === 'notiz' && !z.weg) { const kr = K('rezept', z.d.rez), r = g.zeilen.get(kr); if (r && !r.v && g.korb.has(kr) && wartet(w, g, kr, r)) return 'haengt' }
  return null
}
/** 7.5: Das will die Person gerade verwerfen. Es geht auch mit keinem gemerkten Teil mehr hinaus; das Gerät fragt nur nach, ob der Server es schon hat. */
const haelt = (g, k) => { const x = g.wartet.get(k); return !!x?.halt && x.rev === g.zeilen.get(k)?.rev }
/** 7.3 Schritt 1. */
function teilWaehlen(w, g) {
  const liste = [...g.korb].map(([k, x]) => ({ k, x, z: g.zeilen.get(k) }))
    .sort((a, b) => RANG[a.z.t] - RANG[b.z.t] || (w.R.g_bekannte_zuerst ? 0 : (a.z.v ? 0 : 1) - (b.z.v ? 0 : 1)) || a.x.zeit - b.x.zeit || a.z.rev - b.z.rev)
  const eintraege = [], revs = [], hoechstens = g.anzahl || einstellung.teil
  for (const { k, z } of liste) {
    if (eintraege.length >= hoechstens) break
    if (auslassen(w, g, k, z)) continue
    eintraege.push({ t: z.t, id: z.id, hh: z.hh, basis: z.v === -1 ? 0 : z.v || null, d: z.weg ? null : z.d, zeit: z.zeit, weg: z.weg, rev: z.rev, g: z.g | (z.weg ? gListe(z.d) : 0n) }); revs.push(z.rev)
  }
  return { eintraege, revs }
}
/** 7.3 Schritt 5: „solange … im Korb etwas liegt, das nicht wartet“. */
function nochZuSenden(w, g) {
  for (const k of g.korb.keys()) { const a = auslassen(w, g, k, g.zeilen.get(k)); if (!a || (a === 'haengt' && w.R.g_weiter)) return true }
  return false
}
const neuVoll = (w, g, strom, bereinigt) => ({ strom, seit: 0, laden_bis: 0, bereinigt, fenster_ab: fensterJetzt(w, g), zeilen: new Map() })

/** Eine Runde: senden, der Server antwortet. netz: 'ok', 'anfrage_weg', 'antwort_weg'. */
export function runde(w, g, netz) {
  if (g.flug) return
  const x = {}, fertig = w.gspur?.(g, 'runde', x)
  runde_(w, g, netz, x); fertig?.()
}
function runde_(w, g, netz, x) {
  tagesroutine_(w, g)
  const L = g.lauf ||= { voll: null }
  if (!L.voll && !(!w.R.g_erst_unterwegs && g.unterwegs.length)) for (const [strom, s] of [...g.stroeme].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (s.neu_laden && !ruht(g, strom)) { L.voll = neuVoll(w, g, strom, s.bereinigt); s.neu_laden = false; zaehle('neu laden wegen Fenster'); break }
  let req, teil = null
  if (L.voll) req = { stroeme: [{ strom: L.voll.strom, seit: L.voll.seit, laden_bis: L.voll.laden_bis, bereinigt: L.voll.bereinigt }], fenster_ab: L.voll.fenster_ab, aend: [] }
  else {
    if (g.unterwegs.length) zaehle('unterwegs noch einmal'); else { const t = teilWaehlen(w, g); if (t.eintraege.length) g.unterwegs.push({ nr: ++w.teile, anfrage: g.name + '.' + (++g.anfragen), ...t }) }
    teil = g.unterwegs[0] || null
    // Eine Angabe je Tabelle für alle Ströme (3): das früheste Fenster der Ströme, die noch laden; für die übrigen ist sie ohne Wirkung.
    const ab = fensterJetzt(w, g)
    if (w.R.w_fenster_vom_ersten) { let erst = true; for (const [strom, s] of g.stroeme) if (s.geladen_ab) for (const t in s.geladen_ab) if (erst || !strom.startsWith('h:') || ab['_' + t] === undefined) { ab[t] = s.geladen_ab[t]; ab['_' + t] = 1; erst = false } } else for (const s of g.stroeme.values()) if (s.unvollstaendig && s.geladen_ab) for (const t in s.geladen_ab) ab[t] = Math.min(ab[t], s.geladen_ab[t])
    req = { stroeme: [...g.stroeme].map(([strom, s]) => ({ strom, seit: s.stand, laden_bis: s.laden_bis, bereinigt: s.bereinigt })), fenster_ab: ab, aend: teil ? teil.eintraege.map(e => (haelt(g, K(e.t, e.id)) && !w.R.g_halt_sendet ? { t: e.t, id: e.id, nachsehen: true } : e)) : [], anfrage: teil?.anfrage }
  }
  if (w.gesperrt && netz !== 'anfrage_weg') netz = 'gesperrt'
  Object.assign(x, { req, teil: teil && { revs: teil.revs }, ausgang: netz })
  if (netz === 'anfrage_weg') { g.lauf = null; zaehle('Anfrage verloren'); return }
  let resp
  try { if (netz === 'gesperrt') { if (!teil) { g.lauf = null; return } throw { status: 403, sperre: true } } resp = abgleich(w, g.person, req) } catch (e) {
    if (e?.status !== 500 && e?.status !== 403) throw e
    g.lauf = null
    if (!e.sperre) x.ausgang = e.status
    const n = teil.eintraege.length, eins = () => { g.wartet.set(K(teil.eintraege[0].t, teil.eintraege[0].id), { rev: teil.revs[0], am: uhr(w, g) }); zaehle('Eintrag wartet 24 h') }
    if (e.sperre) { if (w.R.g_403_weg) g.unterwegs.shift(); zaehle('Weg gesperrt'); return } // Scheitert auch die leere Anfrage, bleibt unterwegs
    if (e.status === 403) { // nichts ausgeführt, kleinere Teile aus dem Korb
      g.unterwegs.shift()
      if (n > 1) g.anzahl = Math.ceil(n / 2); else { eins(); g.anzahl = 0 }
      return
    }
    // Das echte Gerät fragt vor dem Halbieren, ob der Server ohne Einträge antwortet; hier tut er es immer
    if (g.zaehl500?.teil === teil.nr) g.zaehl500.n++; else g.zaehl500 = { teil: teil.nr, n: 1 }
    if (g.zaehl500.n < 3) return
    g.zaehl500 = null; g.unterwegs.shift()
    if (n > 1) {
      const m = Math.ceil(n / 2), haelfte = (a, b) => ({ nr: ++w.teile, anfrage: w.R.g_haelften_neu ? g.name + '.' + (++g.anfragen) : teil.anfrage, eintraege: teil.eintraege.slice(a, b), revs: teil.revs.slice(a, b) })
      g.unterwegs.unshift(haelfte(0, m), haelfte(m)); zaehle('Teil halbiert')
    } else eins()
    return
  }
  if (netz === 'antwort_weg') { g.lauf = null; zaehle('Antwort verloren'); return }
  g.flug = { req, teil, voll: L.voll, resp }
}

/** Antwort übernehmen (eine Transaktion). Ergebnis: true, wenn der Lauf zu Ende ist. */
export function empfang(w, g) {
  if (!g.flug) return false
  const f = g.flug, x = { req: f.req, resp: f.resp }, fertig = w.gspur?.(g, 'empfang', x), ende = x.ende = empfang_(w, g)
  fertig?.()
  if (ende && !f.voll) w.fertig?.(g, f)
  return ende
}
function empfang_(w, g) {
  const f = g.flug
  g.flug = null
  const L = g.lauf, { resp } = f, R = w.R
  let weiter = false
  if (f.voll) {
    const a = resp.stroeme[0], v = f.voll
    if (!a || !g.stroeme.has(v.strom)) L.voll = null
    else if (a.voll) L.voll = neuVoll(w, g, v.strom, a.bereinigt)
    else {
      for (const z of a.aenderungen) v.zeilen.set(K(z.t, z.id), z)
      Object.assign(v, { seit: a.stand, laden_bis: a.laden_bis, bereinigt: R.g_bereinigt_nicht_mit ? 0 : Math.max(v.bereinigt, a.bereinigt) })
      if (!a.mehr) { ersetzen(w, g, v, a); L.voll = null }
    }
    weiter = true
  } else {
    if (f.teil && (g.unterwegs.some(u => u.nr === f.teil.nr) || R.g_teil_weg)) { // nur, solange er noch gemerkt ist
      ergebnisse(w, g, f, resp.ergebnisse)
      g.unterwegs = g.unterwegs.filter(u => u.nr !== f.teil.nr); g.zaehl500 = null
      for (const e of f.teil.eintraege) { const k = K(e.t, e.id); if (!(g.wartet.get(k)?.halt && g.korb.has(k)) || R.g_antwort_loest) g.wartet.delete(k) } // Angehaltenes, das noch hier liegt, bleibt angehalten
    }
    for (const a of resp.stroeme) {
      const s = g.stroeme.get(a.strom), q = f.req.stroeme.find(x => x.strom === a.strom)
      if (!s) { if (R.g_schalter_unterwegs) for (const z of a.aenderungen) if (z.d) g.zeilen.set(K(z.t, z.id), { ...z, rev: 0 }); continue }
      if (s.stand !== q.seit || s.laden_bis !== q.laden_bis) continue // Die Antwort gehört zu einem anderen Stand
      if (a.voll) { if (!L.voll) L.voll = neuVoll(w, g, a.strom, a.bereinigt); weiter = true; continue }
      for (const z of a.aenderungen) if (!g.korb.has(K(z.t, z.id)) || R.g_korb_ueberschreiben) ablegen(w, g, z)
      Object.assign(s, { stand: a.stand, laden_bis: a.laden_bis, bereinigt: a.bereinigt, unvollstaendig: s.unvollstaendig && a.mehr })
      if (a.mehr) weiter = true
    }
  }
  if (haushalteVergleichen(w, g, resp.haushalte)) weiter = true
  if (!f.voll && (g.unterwegs.length || nochZuSenden(w, g))) weiter = true
  if (!weiter) { g.lauf = null; g.anzahl = 0 }
  return !weiter
}

/** Tabelle „Ergebnisse je Eintrag“, 7.3. */
function ergebnisse(w, g, f, erg) {
  const R = w.R
  const legeAb = (z) => { const kb = K(z.t, z.id); if (g.korb.has(kb) && !R.g_antwort_ueberschreibt_korb) { zaehle('Antwort trifft Zeile im Korb'); return } ablegen(w, g, z, true) }
  /** Nur Nachverfolgung: Marken der bestätigten Fassung in die seither geänderte übernehmen; was daraus entfernt ist, hat die Person in Kenntnis entfernt. */
  const bestaetigt = (lokal, z) => {
    let g = lokal.g | z.g, d = lokal.d
    if (d.m && z.d?.m) d = { ...d, m: Object.fromEntries(Object.keys({ ...d.m, ...z.d.m }).map(k => [k, (d.m[k] || 0n) | (z.d.m[k] || 0n)])) }
    for (const f of ['teile', 'texte']) if (d[f] && z.d?.[f]) { d = { ...d, [f]: d[f].map(y => { const x = z.d[f].find(x => x.k === y.k); return x ? { ...y, g: y.g | x.g } : y }) }; for (const x of z.d[f]) if (!d[f].some(y => y.k === x.k)) g |= x.g }
    return { g, d }
  }
  erg.forEach((r, i) => {
    const e = f.teil.eintraege[i], k = K(e.t, e.id), lokal = g.zeilen.get(k)
    if (!lokal || !g.korb.has(k)) return // inzwischen vom Gerät genommen
    if (r.status === 'unbekannt') { zaehle('nachgesehen: noch nur hier'); return }
    const unver = lokal.rev === f.teil.revs[i] || !!R.g_ohne_rev
    if (r.status === 'abgelehnt') {
      if (r.fehler === 'haushalt.ruht' && !R.g_ruht_abgelehnt) { zaehle('Eintrag wartet, Mitgliedschaft ruht'); return }
      if (!r.zeile && !unver) return
      g.korb.delete(k); nachAbgelehnt(w, g, lokal, r.fehler); g.zeilen.delete(k)
      if (r.zeile) legeAb(r.zeile)
      return
    }
    if (!w.R.g_fluechtig) g.fluechtig = g.fluechtig.flatMap(x => (x.t !== e.t || x.id !== e.id ? [x] : r.zeile && !r.zeile.weg ? [r.zeile] : []))
    if (!w.R.g_rueckgaengig && r.zeile?.weg && r.zeile.id === e.id) for (const x of g.papier) if (x.t === e.t && x.id === e.id) { x.v = r.zeile.v; x.nr = r.zeile.nr; x.g |= r.zeile.g } // „Rückgängig“ baut auf dem Grabstein auf (Marken: Gelöschtes, wieder benutzt)
    const eigen = r.status === 'ok' || r.gewinner === 'geraet', andere = r.zeile && r.zeile.id !== e.id
    if (unver) {
      g.korb.delete(k)
      if (r.zeile && TAB[e.t].strom === 'empfindlich') g.angekommen = [...g.angekommen.filter(([x]) => x !== k), [k, lokal.rev]].slice(-100)
      if (!r.zeile) { g.zeilen.delete(k); return }
      if (andere) { g.zeilen.delete(k); zaehle('Kennung ersetzt') }
      legeAb(r.zeile); return
    }
    if (r.status === 'konflikt' && !eigen && !lokal.v) { // Das Gerät weiß jetzt, dass der Server die Zeile hat: ab da version_basis 0 (hier -1)
      if (R.g_basis_0) w.frei |= alleMarken(lokal); else if (r.zeile && !andere) g.zeilen.set(k, { ...lokal, v: -1 })
    }
    if (eigen && r.zeile?.d && e.d && !R.o_ohne_z6) for (const f of ['teile', 'texte']) for (const x of r.zeile.d[f] || []) if (!x.weg && !e.d[f].some(y => y.k === x.k && !y.weg)) throw new Verletzung('Z6', `${g.name} übernimmt bei ${k} die Version einer Zeile mit ${x.k}, das es nicht geschickt hat`)
    if (eigen && r.zeile?.d && e.d && !R.o_ohne_z6) for (const n of TAB[e.t].einzeln || []) if (r.zeile.d[n] !== e.d[n]) throw new Verletzung('Z6', `${g.name} übernimmt bei ${k} die Version einer Zeile mit anderem Wert in ${n}`)
    if (!r.zeile) { // konflikt ohne Zeile: Der Server kannte sie, sie ist entfernt
      if (!R.g_entfernt_geaendert && r.status === 'konflikt') { g.korb.delete(k); g.zeilen.delete(k); if (lokal.weg) w.erledigt |= alleMarken(lokal); else nachAbgelehnt(w, g, lokal, 'abgleich.entfernt') }
      return
    }
    if (!andere && eigen && TAB[e.t].strom === 'empfindlich') g.angekommen = [...g.angekommen.filter(([x]) => x !== k), [k, f.teil.revs[i]]].slice(-100) // eine Fassung vor der letzten Änderung
    if (!andere) { if (eigen && !R.g_version_nicht) g.zeilen.set(k, { ...lokal, v: r.zeile.v, nr: Math.max(lokal.nr, r.zeile.nr), ...bestaetigt(lokal, r.zeile) }); else if (!eigen && R.g_version_immer) g.zeilen.set(k, { ...lokal, v: r.zeile.v }); return }
    const kb = K(r.zeile.t, r.zeile.id)
    if (g.korb.has(kb)) {
      zaehle('Kennung ersetzen, beide im Korb'); w.frei |= alleMarken(lokal) // Z1, Restfall
      if (lokal.weg) { g.korb.delete(k); g.zeilen.delete(k); zaehle('gelöschte fällt weg'); w.erledigt |= alleMarken(lokal) }
      return // bleibt unter der alten Kennung bis zum nächsten Senden
    }
    const x = g.korb.get(k); g.korb.delete(k); g.zeilen.delete(k)
    g.zeilen.set(kb, { ...lokal, id: r.zeile.id, v: eigen ? r.zeile.v : R.g_basis_0 ? 0 : -1, nr: r.zeile.nr, ...(eigen ? bestaetigt(lokal, r.zeile) : {}) }); g.korb.set(kb, x)
    zaehle('Kennung ersetzt, seither geändert')
  })
}

/** 3.3: am Ende in einem Schritt ersetzen. */
function ersetzen(w, g, v, a) {
  const s = g.stroeme.get(v.strom)
  for (const [k, z] of g.zeilen) if (z.strom === v.strom) { if (!g.korb.has(k)) g.zeilen.delete(k) }
  Object.assign(s, { stand: a.stand, laden_bis: v.laden_bis, bereinigt: v.bereinigt, unvollstaendig: false, neu_laden: false })
  if (FT[artVon(v.strom)].length) s.geladen_ab = Object.fromEntries(FT[artVon(v.strom)].map(t => [t, v.fenster_ab[t]]))
  for (const [k, z] of v.zeilen) if (!g.korb.has(k)) ablegen(w, g, z)
  zaehle('neu aufgebaut')
}

/** Einträge aus den gemerkten Teilen nehmen; ein leerer Teil fällt weg. */
function ausUnterwegs(g, weg) {
  g.unterwegs = g.unterwegs.map(u => { const i = u.eintraege.map((e, i) => (weg(e) ? -1 : i)).filter(i => i >= 0); return i.length === u.eintraege.length ? u : { nr: u.nr, anfrage: u.anfrage, eintraege: i.map(j => u.eintraege[j]), revs: i.map(j => u.revs[j]) } }).filter(u => u.eintraege.length)
}
/** Was sich eine Seite aus der vorigen Verbindung gemerkt hat, gilt nicht mehr. */
const neuGeoeffnet = (g) => { for (const x of [g.verworfen, g.gehalten]) if (x) x.tot = true }
/** Abschnitt 6, „Strom vom Gerät nehmen“. austritt: Offenes mit Inhalt vorher nach abgelehnt. */
function stromNehmen(w, g, strom, austritt) {
  const eigen = (x) => x.strom === strom
  for (const [k, z] of [...g.zeilen].sort((a, b) => a[1].rev - b[1].rev)) if (eigen(z)) {
    if (g.korb.has(k)) { if (austritt && !z.weg && !w.R.g_austritt_verwirft) nachAbgelehnt(w, g, z, 'haushalt.kein_mitglied'); else if (!austritt || z.weg) w.erledigt |= alleMarken(z); g.korb.delete(k) } // offene Löschungen: Ausnahme zu I2; Schalter: verworfen
    g.zeilen.delete(k); g.wartet.delete(k)
  }
  if (!w.R.g_unterwegs_bleibt) ausUnterwegs(g, e => (TAB[e.t].strom + ':' + (e.hh || g.person)) === strom)
  if (artVon(strom) === 'empfindlich') g.angekommen = []
  g.stroeme.delete(strom)
  if (g.lauf?.voll?.strom === strom) g.lauf.voll = null
}
function haushalteVergleichen(w, g, liste) {
  const da = new Set(liste.map(h => 'h:' + h.id))
  g.haushalte = liste; g.letzte = [...da]
  const hier = new Set(g.stroeme.keys())
  if (!w.R.w_nur_stroeme) for (const z of g.zeilen.values()) hier.add(z.strom) // auch Reste nach abgelaufener Sitzung, deren Strom noch nicht wieder angelegt ist
  for (const strom of [...hier].sort()) if (strom.startsWith('h:') && !da.has(strom) && !w.R.g_austritt_behalten) { stromNehmen(w, g, strom, true); zaehle('Haushalt verlassen') }
  let neu = false
  for (const strom of da) if (!g.stroeme.has(strom)) {
    if (!w.R.g_anlegen_leert) for (const [k, z] of g.zeilen) if (z.strom === strom && !g.korb.has(k)) g.zeilen.delete(k)
    g.stroeme.set(strom, neuerStrom()); neu = true; zaehle('neuer Haushalt')
  }
  return neu
}

/** einzeln: Jede geänderte Spalte bekommt die Zeit des Geräts, nie eine frühere als bisher. */
function mitZeiten(w, g, z) {
  const T = TAB[z.t]; if (!T.einzeln || w.R.g_ohne_zeiten) return z
  const alt = g.zeilen.get(K(z.t, z.id))?.d, am = { ...(alt ?? z.d).am }, text = (v) => (Array.isArray(v) ? v.map(x => x.k).join() || null : v ?? null)
  for (const n of [...T.einzeln, T.liste]) if (text(z.d[n]) !== text(alt?.[n])) am[n] = w.R.g_zeit_zurueck ? uhr(w, g) * MS : Math.max(uhr(w, g) * MS, (am[n] ?? 0) + 1)
  return { ...z, d: { ...z.d, am } }
}
/** schreiben: Zeile und Korb in einer Transaktion. z trägt Version und Nummer, wenn sie nicht im Speicher liegt (7.4). */
export function lokalSchreiben(w, g, z) { const fertig = w.gspur?.(g, 'schreiben', { z }), n = schreiben(w, g, mitZeiten(w, g, z)); fertig?.(); return n }
/** „Rückgängig“: x ist die gelöschte Zeile, wie die App sie hält. */
export function rueckgaengig(w, g, x, z) { const fertig = w.gspur?.(g, 'rueckgaengig', { x, z }), n = schreiben(w, g, z); fertig?.(); return n }
/** 7.2: ka ist der Schlüssel in abgelehnt. neu: ohne Version, bei Tabellen ohne feste Kennung mit neuer. */
export function verwerfen(w, g, ka) { const fertig = w.gspur?.(g, 'verwerfen', { ka }); g.verworfen = { ka, z: g.abgelehnt.get(ka) }; g.abgelehnt.delete(ka); fertig?.() }
/** „Rückgängig“ danach. tot: Die Datenbank ist seither neu geöffnet (Abmelden, anderes Konto). Ergebnis: die Zeile, wenn sie wieder da liegt. */
export function zuruecklegen(w, g) {
  const v = g.verworfen, x = { ergebnis: (!v.tot || !!w.R.g_zurueck_tot) && (TAB[v.z.t].strom !== 'empfindlich' || g.schalter || !!w.R.g_zurueck_ohne_schalter) }, fertig = w.gspur?.(g, 'zuruecklegen', x)
  if (x.ergebnis) g.abgelehnt.set(v.ka, v.z)
  g.verworfen = null; fertig?.(); return x.ergebnis ? v.z : null
}
const offenEmpfindlich = (g) => [...g.zeilen].filter(([k, z]) => g.korb.has(k) && TAB[z.t].strom === 'empfindlich')
const gewaehlt = (w, a, k, z) => a.offen.some(([x, rev]) => x === k && (rev === z.rev || w.R.g_auswahl_ohne_rev))
/** 7.5, einzeln verwerfen: auswahl {offen: [[Schlüssel im Korb, rev]], abgelehnt: [Schlüssel]} nimmt kein neuer Teil mehr mit, alles Übrige des Stroms versucht es noch einmal. */
export function anhalten(w, g, auswahl) {
  const fertig = w.gspur?.(g, 'anhalten', { auswahl }), am = uhr(w, g)
  if (g.gehalten && !w.R.g_anhalten_zweimal) zuruecksetzen(w, g)
  g.auswahl = auswahl; g.gehalten = { am, vorher: new Map() }
  for (const [k, z] of offenEmpfindlich(g)) if (gewaehlt(w, auswahl, k, z)) { g.gehalten.vorher.set(k, g.wartet.get(k)); g.wartet.set(k, { rev: z.rev, am, halt: g.gehalten }) } else g.wartet.delete(k)
  zaehle('angehalten'); fertig?.()
}
function zuruecksetzen(w, g) {
  const h = g.gehalten
  if (!h.tot) for (const [k, x] of h.vorher) if (g.wartet.get(k)?.halt === h) { if (x && !w.R.g_loslassen_vergisst) g.wartet.set(k, x); else g.wartet.delete(k) }
}
export function loslassen(w, g) { const fertig = w.gspur?.(g, 'loslassen', {}); zuruecksetzen(w, g); g.gehalten = g.auswahl = null; fertig?.() }
export function nochmal(w, g, ka, neu, z) {
  const fertig = w.gspur?.(g, 'nochmal', { ka, neu, z }); g.abgelehnt.delete(ka)
  const n = schreiben(w, g, z); n.v = z.v // die alte Version, damit ein Konflikt sichtbar bleibt
  fertig?.()
}
export function inHaushalt(w, g, ka, z) { const fertig = w.gspur?.(g, 'inHaushalt', { ka, z }); g.abgelehnt.delete(ka); schreiben(w, g, z); fertig?.() }
/** Die Seite wird neu geladen: Alles Flüchtige ist weg, und was sie angehalten hat, ist wieder frei. */
export function absturz(w, g) { const fertig = w.gspur?.(g, 'absturz', {}); neuGeoeffnet(g); if (!w.R.g_halt_bleibt) for (const [k, x] of g.wartet) if (x.halt) g.wartet.delete(k); g.flug = null; g.lauf = null; g.fluechtig = []; g.direkt = null; g.papier = []; g.anzahl = 0; fertig?.() }
/** Die offene Anfrage reißt ab. */
export function abriss(w, g) { if (!g.flug && !g.lauf) return; const fertig = w.gspur?.(g, 'abriss', {}); g.flug = null; g.lauf = null; fertig?.() }
export function tagesroutine(w, g) { const fertig = w.gspur?.(g, 'tagesroutine', {}); tagesroutine_(w, g); fertig?.() }
function schreiben(w, g, z) {
  const k = K(z.t, z.id), alt = g.zeilen.get(k), zeit = uhr(w, g)
  const neu = { t: z.t, id: z.id, strom: z.strom, hh: z.hh ?? null, d: z.d, v: alt ? alt.v : z.v || 0, nr: alt ? alt.nr : z.nr || 0, zeit, weg: !!z.weg, rev: w.R.g_rev_je_zeile ? (alt?.rev || 0) + 1 : ++g.nr, g: z.g, erst: z.erst !== undefined ? z.erst : alt ? alt.erst : g.person, von: g.person, stand: z.stand ?? alt?.stand }
  g.zeilen.set(k, neu); g.korb.set(k, { zeit })
  if (neu.weg) { g.papier = g.papier.filter(x => K(x.t, x.id) !== k).slice(-3); g.papier.push({ ...neu }) } // „Rückgängig“ in der App
  return neu
}

/** 7.5 Ausschalten. verwerfen: Die Person verwirft alles Offene und Abgelehnte (true) oder eine auswahl davon (anhalten); liegt sonst noch etwas da, bleibt der Schalter an. */
export function ausschalten(w, g, verwerfen) { const x = { verwerfen }, fertig = w.gspur?.(g, 'ausschalten', x); x.ergebnis = ausschalten_(w, g, verwerfen); fertig?.(); return x.ergebnis }
export function einschalten(w, g) { const fertig = w.gspur?.(g, 'einschalten', {}); einschalten_(g); fertig?.() }
export function sitzungAbgelaufen(w, g) { const fertig = w.gspur?.(g, 'sitzung', {}); sitzungAbgelaufen_(w, g); fertig?.() }
function ausschalten_(w, g, verwerfen) {
  const strom = 'empfindlich:' + g.person, eigen = (x) => TAB[x.t].strom === 'empfindlich'
  const a = verwerfen || { offen: [], abgelehnt: [] }
  if (a !== true && (offenEmpfindlich(g).some(([k, z]) => !gewaehlt(w, a, k, z)) || [...g.abgelehnt].some(([ka, z]) => eigen(z) && !a.abgelehnt.includes(ka)))) return false
  stromNehmen(w, g, strom, false)
  if (!w.R.g_abgelehnt_bleibt) for (const [k, z] of [...g.abgelehnt]) if (eigen(z)) { w.erledigt |= alleMarken(z); g.abgelehnt.delete(k) }
  g.papier = g.papier.filter(x => !eigen(x)); g.schalter = false; zaehle('Schalter aus')
  return true
}
function einschalten_(g) {
  const strom = 'empfindlich:' + g.person
  for (const [k, z] of g.zeilen) if (z.strom === strom && !g.korb.has(k)) g.zeilen.delete(k)
  g.schalter = true; g.fluechtig = g.fluechtig.filter(z => TAB[z.t].strom !== 'empfindlich'); g.direkt = null; g.stroeme.set(strom, neuerStrom())
}
/** 7.1: Korb, abgelehnt, unterwegs und der Zähler bleiben. Alles Übrige verschwindet, die Ströme beginnen bei 0. */
function sitzungAbgelaufen_(w, g) {
  neuGeoeffnet(g); g.flug = null; g.lauf = null; g.fluechtig = []; g.direkt = null; g.papier = []
  for (const k of [...g.zeilen.keys()]) if (!g.korb.has(k)) g.zeilen.delete(k)
  g.stroeme = new Map([['ich:' + g.person, neuerStrom()]]); if (g.schalter) g.stroeme.set('empfindlich:' + g.person, neuerStrom())
  if (w.R.g_unterwegs_weg) g.unterwegs = []
  if (w.R.g_rev_beginnt_neu) g.nr = 0
  g.haushalte = []; g.wartet.clear(); g.angekommen = []; g.anzahl = 0; zaehle('Sitzung abgelaufen')
}

// ---------- Bedingungen am Gerät ----------
const empf = (t) => TAB[t].strom === 'empfindlich'
export function pruefeGeraet(w, g) {
  for (const k of g.korb.keys()) if (!g.zeilen.has(k)) throw new Verletzung('I2', `Korb ohne Zeile ${k} auf ${g.name}`)
  for (const z of g.zeilen.values()) if (z.hh && !g.letzte.includes('h:' + z.hh)) throw new Verletzung('I3', `${g.name} hält ${z.t} ${z.id} von ${z.strom}`)
  for (const u of g.unterwegs) for (const e of u.eintraege) if (e.hh && !g.letzte.includes('h:' + e.hh)) throw new Verletzung('I3', `${g.name} hält ${e.t} ${e.id} von h:${e.hh} in unterwegs`)
  if (g.schalter) return
  for (const z of g.zeilen.values()) if (empf(z.t)) throw new Verletzung('I9', `${g.name}: ${z.t} in zeilen`)
  for (const z of g.abgelehnt.values()) if (empf(z.t)) throw new Verletzung('I9', `${g.name}: ${z.t} in abgelehnt`)
  for (const u of g.unterwegs) for (const e of u.eintraege) if (empf(e.t)) throw new Verletzung('I9', `${g.name}: ${e.t} in unterwegs`)
}

/** I1 für ein Gerät: Jeder Strom, der da sein muss, stimmt mit dem Server überein, samt Version, Nummer und Verweisen. */
export function pruefeBestand(w, g, wann, mitFenster) {
  const s = w.s, soll = ['ich:' + g.person, ...(g.schalter ? ['empfindlich:' + g.person] : []), ...[...s.haushalte.keys()].map(h => 'h:' + h).filter(x => sichtbarerStrom(s, x, g.person))]
  for (const strom of soll) if (!g.stroeme.has(strom)) throw new Verletzung('I1', `${wann}: ${g.name} fehlt ${strom}`)
  for (const strom of g.stroeme.keys()) if (!soll.includes(strom) && !(strom.startsWith('h:') && mitgliedschaft(s, strom.slice(2), g.person))) throw new Verletzung('I1', `${wann}: ${g.name} hat ${strom} zu viel`)
  for (const strom of soll) {
    const st = g.stroeme.get(strom), art = artVon(strom), jetzt = fensterJetzt(w, g, art), lokal = new Set()
    for (const [k, z] of g.zeilen) if (z.strom === strom) lokal.add(k)
    for (const t of JE_STROM[art]) {
      const ab = st.geladen_ab?.[t]
      if (mitFenster && ab !== undefined && ab > jetzt[t]) throw new Verletzung('I1', `${wann}: ${g.name} geladen_ab nach dem Fenster`)
      for (const z of s.zeilen[t].values()) if (z.strom === strom && !z.weg) {
        const tag = tagVon(z); if (ab !== undefined && tag !== null && tag < ab) continue
        const k = K(t, z.id), x = lokal.has(k) ? g.zeilen.get(k) : null
        if (!x) throw new Verletzung('I1', `${wann}: ${g.name} fehlt ${k} (Tag ${tag}, geladen ab ${ab})`)
        if (x.weg || !dGleich(z.d, x.d, true, w.R.g_i1_konto ? null : ['an'])) throw new Verletzung('I1', `${wann}: ${g.name} hat ${k} mit anderem Inhalt`)
        if (x.v !== z.v) throw new Verletzung('I1', `${wann}: ${g.name} hat ${k} mit Version ${x.v} statt ${z.v}`)
        const leer = (a, b) => a !== b && !(a === null && !w.R.g_i1_konto) // „Verweise auf gelöschte Konten“
        if (z.hh && (leer(z.erst, x.erst) || leer(z.von, x.von))) throw new Verletzung('I1', `${wann}: ${g.name} hat ${k} mit anderem Verweis auf eine Person`)
        if (t === 'fuer_andere' && x.stand !== z.stand && !(!w.R.g_i1_konto && z.d.an === null)) throw new Verletzung('I1', `${wann}: ${g.name} hat ${k} mit stand ${x.stand} statt ${z.stand}`)
        lokal.delete(k)
      }
    }
    for (const k of lokal) throw new Verletzung('I1', `${wann}: ${g.name} hält ${k} zu viel`)
  }
}
export { REIHE }
