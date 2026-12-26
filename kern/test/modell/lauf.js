// Ein zufälliger Ablauf mit festem Zufallsstart; jeder Schritt trägt seine Zufallszahlen selbst, damit sich Abläufe verkleinern lassen.
import { TAB, REIHE, FENSTER, TAG, GRAB, tagVon, gListe, neuerServer, kopieServer, mitglied, mitgliedschaft, gemeinsam, stromVon, ausgabe, korbSchreiben, abgleich, bereichAn, marken, K_,
  aufraeumen, papierkorbLeeren, ergaenzen, bereichLoeschen, austritt, kontoLoeschen, abschliessen, zurueckspielen, pruefeSchluessel, pruefeLieferung, lieferung, angelegtesLoeschen, sichtbarerStrom, Verletzung, zaehle, anlegenRoh, passt } from './server.js'
import { einstellung, K, neuesGeraet, uhr, heute, runde, empfang, lokalSchreiben, ausschalten, einschalten, sitzungAbgelaufen, tagesroutine, absturz, rueckgaengig, verwerfen, zuruecklegen, anhalten, loslassen, nochmal, inHaushalt, abriss, pruefeGeraet, pruefeBestand, alleMarken } from './geraet.js'

export function zufall(saat) { // mulberry32
  let a = saat >>> 0
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
const wahl = (liste, r) => liste[Math.min(liste.length - 1, Math.floor(r * liste.length))]
const VERSATZ = [0, 0, 0, 3, 60, -60, 3 * TAG, -3 * TAG, 25 * TAG, -30 * TAG, -12 * TAG]
const TAGE = [0, 0, 0, -1, -1, -2, -3, 1, -8, -9, -10, -11, -12, -15]
const ARTIKEL = ['milch', 'brot', 'zimt'], TEILE = ['tipp', 'r1', 'r2'], TEXTE = ['nuss', 'ei', 'soja'], ERS = ['bls1', 'bls2', null]
const PERSONEN = ['a', 'b', 'c']

export function neueWelt(R, seite, maxAnfragen = 1e9) {
  const w = { R, jetzt: 100 * TAG + 600, seite, s: neuerServer([...PERSONEN]), geraete: [], gift: new Map(), sicherung: null, epoche: 0, pflicht: 0n, erledigt: 0n, tot: 0n, frei: 0n, marken: 0, namen: 0, kennung: 0, haushaltNr: 2, teile: 0, ausgefuehrt: new Map(), umgeleitet: new Map(), ruhteBeimWiederholen: new Set(), protokoll: null, spur: null, maxKonflikte: 25, zwischen: null, imAbgleich: null, alte: [], j: null, maxAnfragen,
    ja: new Set(['a>b', 'b>a']), geloescht: new Map(), aus: new Set(), gesehen: new Set() } // ja: Zustimmung zum Eintragen seit dem letzten Ausschalten (unabhängig vom Server geführt); geloescht: wann ein Bereich gelöscht wurde
  const s = w.s
  s.haushalte.set('h1', { mitglieder: new Map([['a', { rolle: 'verwalter' }], ['b', { rolle: 'mitglied' }]]) })
  s.haushalte.set('h2', { mitglieder: new Map([['c', { rolle: 'verwalter' }]]) })
  for (const x of ['a>b', 'b>a']) s.freigaben.set(x, { ruht: false })
  for (const p of PERSONEN) anlegenRoh(w, { t: 'profil', id: p, bes: p, strom: 'ich:' + p, hh: null, d: { wert: 1, zwei: null, texte: [], am: {}, m: {} }, v: 0, nr: 0, weg: null, zeit: 0, von: null, erst: null, g: 0n, gl: 0n })
  for (const p of PERSONEN) anlegenRoh(w, { t: 'bereich', id: 'bw' + p, bes: p, strom: 'ich:' + p, hh: null, d: { name: 'bewegung', an: true }, v: 0, nr: 0, weg: null, zeit: 0, von: null, erst: null, g: 0n, gl: 0n })
  w.geraete = [neuesGeraet('a1', 'a', 0, true), neuesGeraet('a2', 'a', 0, true), neuesGeraet('b1', 'b', 0, true), neuesGeraet('b2', 'b', 0, false), neuesGeraet('c1', 'c', 0, false)]
  if (!R.o_ohne_i5) w.nachSchreiben = (person, req, erg) => i5(w, person, req, erg)
  w.fertig = (g, f) => {
    if (g.korb.size || g.unterwegs.length || f.resp.folge !== w.s.folge || f.resp.epoche !== w.epoche || f.resp.stroeme.some(a => a.mehr || a.voll)) return
    if ([...g.stroeme].some(([k, s]) => !k.startsWith('h:') || !g.haushalte.some(h => h.ruht && 'h:' + h.id === k) ? s.neu_laden || s.unvollstaendig || !f.req.stroeme.some(q => q.strom === k) : false)) return
    if (w.R.o_weiter) return; zaehle('I1 sofort geprüft'); pruefeBestand(w, g, 'nach dem Abgleich', false)
  }
  return w
}
const marke = (w) => 1n << BigInt(w.marken++)
const neueKennung = (w, g) => g.name + '-' + (++w.namen)

/** Dieselbe Anfrage noch einmal auf dem Stand von jetzt ausführen und alles zurücknehmen. */
function probe(w, person, aend, anfrage, wann, erst = null) {
  const alt = [w.jetzt, w.erledigt, w.j], k = w.s.konflikte.length
  w.j = []; w.probe = true; w.jetzt += 1
  try {
    const erg = korbSchreiben(w, person, aend, anfrage)
    // Was beim ersten Mal abgelehnt wurde, prüft der Server neu (3.4); geht es jetzt, ist das keine Verletzung von I5
    if (erst && erst.some((r, i) => r.status === 'abgelehnt' && erg[i].status !== 'abgelehnt')) { zaehle('abgelehnt, bei der Wiederholung angenommen'); return erst }
    if (w.j.some(([z, x]) => !z || z.nr !== x.nr)) throw new Verletzung('I5', `derselbe Korb (${wann}) ergibt eine neue Nummer (${aend.map(K_).join(', ')})`)
    if (w.s.konflikte.length !== k) throw new Verletzung('I5', `derselbe Korb (${wann}) ergibt einen zweiten Eintrag in abgleich_konflikt (${aend.map(K_).join(', ')})`)
    return erg
  } finally {
    while (w.j.length) { const [z, x] = w.j.pop(); if (z) Object.assign(z, x); else w.s.zeilen[x.t].delete(x.id) }
    w.s.konflikte.length = Math.min(w.s.konflikte.length, k); [w.jetzt, w.erledigt, w.j] = alt; w.probe = false
  }
}
function i5(w, person, req, erg) {
  if (w.R.o_weiter) return
  ausgeschaltet(w)
  const noch = probe(w, person, req.aend, req.anfrage, 'sofort', erg)
  erg.forEach((r, i) => { const n = noch[i]; if (r.status !== n.status || r.gewinner !== n.gewinner || r.zeile?.id !== n.zeile?.id) if (!(r.zeile && w.s.zeilen[r.t].get(r.zeile.id)?.v !== r.zeile.v)) throw new Verletzung('I5', `Wiederholung antwortet anders: ${r.t}:${r.id} ${r.status}/${r.gewinner} dann ${n.status}/${n.gewinner}`) })
  w.alte.push({ person, aend: req.aend, anfrage: req.anfrage, am: w.jetzt }); if (w.alte.length > 6) w.alte.shift()
}

function orte(w, server = true) {
  let m = 0n
  if (server) {
    for (const t of REIHE) for (const z of w.s.zeilen[t].values()) { m |= z.g; if (TAB[t].liste) m |= gListe(z.d) }
    for (const k of w.s.konflikte) m |= k.g
  }
  for (const g of w.geraete) {
    for (const k of g.korb.keys()) { const z = g.zeilen.get(k); if (z) m |= alleMarken(z) }
    for (const u of g.unterwegs) for (const e of u.eintraege) m |= e.g | gListe(e.d)
    for (const z of g.abgelehnt.values()) m |= alleMarken(z)
  }
  return m
}
/** Ist ein Bereich gerade ausgeschaltet worden, gilt keine frühere Zustimmung mehr. */
function ausgeschaltet(w) {
  for (const p of w.s.personen) if (bereichAn(w.s, p, 'essen')) w.aus.delete(p); else if (!w.aus.has(p)) { w.aus.add(p); for (const k of [...w.ja]) if (k.startsWith(p + '>')) w.ja.delete(k) }
}
export function pruefen(w) {
  if (w.R.o_weiter) return ausgeschaltet(w)
  pruefeSchluessel(w)
  if (!w.R.o_ohne_z4) pruefeLieferung(w)
  ausgeschaltet(w)
  for (const g of w.geraete) pruefeGeraet(w, g)
  const weg = w.pflicht & ~(orte(w) | w.erledigt)
  if (weg) { let i = 0; while (!(weg >> BigInt(i) & 1n)) i++; throw new Verletzung('I2', `Eingabe ${i} ist nirgends mehr${w.marken_text ? ': ' + w.marken_text.get(i) : ''}`) }
}

// ---------- Eingaben ----------
const wert = (r) => (r > 0.975 ? 9 : 1 + Math.floor(r * 3.9) % 3)
const tagWahl = (w, g, r) => (r < 0.1 ? heute(w, g) : Math.floor(w.jetzt / TAG) + wahl(TAGE, (r * 7) % 1))
export const kurz = (d) => JSON.stringify(d, (k, v) => (k === 'g' || typeof v === 'bigint' ? undefined : v))
function eingabe(w, text) { const t = marke(w); w.pflicht |= t; w.marken_text?.set(w.marken - 1, text); return t }
const eigenerStrom = (g, t) => stromVon(t, g.person)
const lokaleListe = (g, f = () => true) => [...g.zeilen.values()].filter(z => !z.weg && !TAB[z.t].nurLesen && f(z))
function zeileSchreiben(w, g, z, d, was, weg = false, ohneMarke = 0n, zurueck = null) {
  const m = ohneMarke || eingabe(w, `${g.name} ${was} ${K(z.t, z.id)}`)
  w.protokoll?.(`   ${g.name} ${was} ${K(z.t, z.id)} ${kurz(d)} (Marke ${w.marken - 1}, Version ${g.zeilen.get(K(z.t, z.id))?.v ?? z.v ?? 0})`)
  const neu = { ...z, d, weg, g: ohneMarke ? z.g : z.g | m | (weg ? gListe(z.d) : 0n) }
  return zurueck ? rueckgaengig(w, g, zurueck, neu) : lokalSchreiben(w, g, neu)
}
/** Zeile einer Tabelle mit Schlüssel oder fester Kennung: die vorhandene ändern oder eine anlegen. */
function oderNeu(w, g, t, da, d, id = null) {
  if (da) return zeileSchreiben(w, g, da, { ...da.d, ...d }, 'ändert')
  const hier = id && g.zeilen.get(K(t, id)) // feste Kennung, gerade gelöscht und noch im Korb: selbst ersetzt
  return zeileSchreiben(w, g, { t, id: id || neueKennung(w, g), strom: eigenerStrom(g, t), hh: null, v: 0, g: hier ? alleMarken(hier) : 0n }, d, 'legt an')
}
function teileAendern(w, g, d, r1, r2, r3) {
  const k = wahl(TEILE, r1), alt = d.teile.find(x => x.k === k), weg = !!alt && !alt.weg && r2 < 0.3, m = eingabe(w, `${g.name} Element ${k}`)
  return { ...d, teile: [...d.teile.filter(x => x.k !== k), { k, menge: weg ? alt.menge : 1 + Math.floor(r3 * 4), am: uhr(w, g), weg, g: (alt?.g || 0n) | m }] }
}
const listePasst = (d) => passt(d.teile || d.texte)

/** Schalter aus: sofort als Anfrage mit leeren stroeme, nie auf dem Gerät. Pflicht ist die Eingabe erst mit der Antwort; bis dahin wiederholt die Seite dieselbe anfrage. */
function direkt(w, g, z, d, weg, r) {
  if (!g.direkt) {
    const t = marke(w); w.marken_text?.set(w.marken - 1, `${g.name} direkt ${K(z.t, z.id)}`)
    g.direkt = { t, z, anfrage: g.name + '.' + (++g.anfragen), e: { t: z.t, id: z.id, hh: null, basis: z.v || null, d: weg ? null : d, zeit: uhr(w, g), weg, g: z.g | t } }
  } else zaehle('direkt noch einmal')
  direktSenden(w, g, r)
}
function direktSenden(w, g, r) {
  const x = g.direkt
  if (r < 0.15 || w.gesperrt) return
  let a
  try { a = abgleich(w, g.person, { stroeme: [], fenster_ab: {}, aend: [x.e], anfrage: x.anfrage }) } catch (err) { if (err?.status) return; throw err }
  if (r < 0.35) { zaehle('direkt, Antwort verloren'); return }
  g.direkt = null
  const y = a.ergebnisse[0]
  if (y.status !== 'abgelehnt') { w.pflicht |= x.t; zaehle('direkt gespeichert') }
  g.fluechtig = g.fluechtig.filter(q => q.id !== x.z.id && q.id !== y.zeile?.id); if (y.zeile && !y.zeile.weg) g.fluechtig.push(y.zeile)
}
const zustimmen = (w, k) => { w.s.freigaben.set(k, { ruht: false }); w.ja.add(k) }
const lebendeHaushalte = (w, p) => [...w.s.haushalte].filter(([, x]) => x.mitglieder.has(p)).map(([h]) => h)
const neuerHaushalt = (w, p) => { w.s.haushalte.set('h' + (++w.haushaltNr), { mitglieder: new Map([[p, { rolle: 'verwalter' }]]) }); w.epoche++; zaehle('Haushalt angelegt') }
const anderes = (w) => w.geraete.filter(g => g.name !== w.imAbgleich)

export const SCHRITTE = {
  minuten: [8, (w, r) => { w.jetzt += Math.floor(r[0] * 90) }],
  tag: [7, (w, r) => { w.jetzt += TAG * (r[0] < 0.7 ? 1 : 2) + Math.floor(r[1] * 300) }],
  pause: [5, (w, r) => { w.jetzt += TAG * (4 + Math.floor(r[0] * 12)) }],
  senden: [22, (w, r) => { const g = wahl(w.geraete, r[0]); sende(w, g, r[1] < 0.72 ? 'ok' : r[1] < 0.82 ? 'anfrage_weg' : 'antwort_weg') }],
  empfang: [22, (w, r) => { const da = w.geraete.filter(g => g.flug); if (da.length) empfang(w, wahl(da, r[0])) }],
  ganz: [13, (w, r) => { const g = wahl(w.geraete, r[0]); if (!g.flug) sende(w, g, 'ok'); for (let i = 0; g.flug; i++) { if (i > 200) throw new Verletzung('I6', `${g.name} hört nicht auf abzugleichen`); if (empfang(w, g)) break; sende(w, g, 'ok') } }],
  zwischen: [4, (w, r) => { // geschieht in der nächsten Anfrage zwischen Festschreiben und Lesen
    const was = wahl(['andere', 'andere', 'austritt', 'beitritt', 'aufraeumen', 'abschliessen', 'bereich_loeschen', 'freigabe', 'bestaetigen', 'ergaenzen'], r[0]), q = [r[1], r[2], r[3], r[4], r[5], r[0]]
    w.zwischen = () => { zaehle('zwischen Schreiben und Lesen: ' + was); if (was !== 'andere') return SCHRITTE[was][1](w, q); const da = anderes(w).filter(g => !g.flug); if (da.length) sende(w, wahl(da, q[0]), 'ok') }
  }],
  bogen: [6, (w, r) => { const g = wahl(w.geraete, r[0]), tag = tagWahl(w, g, r[1]); oderNeu(w, g, 'bogen', lokaleListe(g, z => z.t === 'bogen' && z.d.tag === tag)[0], { tag, wert: wert(r[2]) }) }],
  stimmung: [6, (w, r) => {
    const g = wahl(w.geraete, r[0]), tag = Math.floor(w.jetzt / TAG) - Math.floor(r[1] * 3), fest = r[4] < 0.3, t = fest ? 'angabe' : 'stimmung', d = fest ? { wert: wert(r[2]) } : { tag, wert: wert(r[2]) }, passt = (z) => z.t === t && (fest || z.d.tag === tag)
    if (g.schalter) return oderNeu(w, g, t, lokaleListe(g, passt)[0], d, fest ? g.person : null)
    direkt(w, g, g.fluechtig.find(passt) || { t, id: fest ? g.person : neueKennung(w, g), v: 0, g: 0n }, d, false, r[3])
  }],
  profil: [3, (w, r) => {
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => z.t === 'profil')[0], alt = da ? da.d : { wert: 1, zwei: null, texte: [], am: {}, m: {} }, z = da || { t: 'profil', id: g.person, strom: 'ich:' + g.person, hh: null, v: 0, g: 0n }
    if (r[1] < 0.3) { // eine Spalte für sich; „zwei“ lässt sich auch leeren
      const n = r[1] < 0.12 ? 'wert' : 'zwei', neu = n === 'zwei' && r[2] < 0.35 ? null : wert(r[2])
      if (alt[n] === neu) return // die App schreibt dann nichts
      const m = eingabe(w, `${g.name} Spalte ${n}`)
      return zeileSchreiben(w, g, z, { ...alt, [n]: neu, m: { ...alt.m, [n]: (alt.m[n] || 0n) | m } }, 'Spalte', false, 1n)
    }
    const k = wahl(TEXTE, r[2]), x = alt.texte.find(x => x.k === k)
    if (!x && alt.texte.length >= 2) return
    const m = eingabe(w, `${g.name} Text ${k} ${x ? 'weg' : 'dazu'}`)
    zeileSchreiben(w, g, { ...z, g: z.g | (x ? x.g | m : 0n) }, { ...alt, texte: x ? alt.texte.filter(y => y !== x) : [...alt.texte, { k, g: m }] }, 'Texte', false, m)
  }],
  bereich: [3, (w, r) => { const g = wahl(w.geraete, r[0]), name = r[2] < 0.7 ? 'essen' : 'bewegung', da = lokaleListe(g, z => z.t === 'bereich' && z.d.name === name)[0]; oderNeu(w, g, 'bereich', da, { name, an: da ? !da.d.an : r[1] < 0.3 }) }],
  tageswert: [3, (w, r) => { const g = wahl(w.geraete, r[0]), tag = tagWahl(w, g, r[1]), sl = tag + '/hand'; oderNeu(w, g, 'tageswert', lokaleListe(g, z => z.t === 'tageswert' && z.d.sl === sl)[0], { sl, tag, quelle: 'hand', wert: wert(r[2]) }) }],
  lieferung: [4, (w, r) => { const h = Math.floor(w.jetzt / TAG); lieferung(w, wahl(w.s.personen, r[0]), [0, 1, 2, 3, 4].map(i => h - i), 1 + Math.floor(r[1] * 3)) }],
  eintrag: [6, (w, r) => {
    const g = wahl(w.geraete, r[0]), rezepte = lokaleListe(g, z => z.t === 'rezept')
    zeileSchreiben(w, g, { t: 'eintrag', id: neueKennung(w, g), strom: eigenerStrom(g, 'eintrag'), hh: null, v: 0, g: 0n }, { tag: tagWahl(w, g, r[1]), wert: wert(r[2]), rez: r[3] < 0.35 && rezepte.length ? wahl(rezepte, r[4]).id : null, nw: null }, 'legt an')
  }],
  fuer_andere: [8, (w, r) => {
    const g = wahl(w.geraete, r[0]), ziele = [...new Set(g.haushalte.flatMap(h => h.mitglieder.filter(m => m.darf && m.id !== g.person).map(m => m.id)))]
    if (ziele.length) zeileSchreiben(w, g, { t: 'fuer_andere', id: neueKennung(w, g), strom: eigenerStrom(g, 'fuer_andere'), hh: null, v: 0, g: 0n }, { an: wahl(ziele, r[1]), tag: tagWahl(w, g, r[2]), wert: wert(r[3]) }, 'legt an')
  }],
  rezept: [6, (w, r) => {
    const g = wahl(w.geraete, r[0]); if (!g.haushalte.length) return
    const h = wahl(g.haushalte, r[1]).id, eigen = r[3] < 0.35
    zeileSchreiben(w, g, { t: eigen ? 'eigen' : 'rezept', id: neueKennung(w, g), strom: 'h:' + h, hh: h, v: 0, g: 0n }, eigen ? { ers: wahl(ERS, r[4]), wert: wert(r[2]) } : { wert: wert(r[2]) }, 'legt an')
  }],
  notiz: [6, (w, r) => {
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => z.t === 'rezept'); if (!da.length) return
    const x = wahl(da, r[1])
    zeileSchreiben(w, g, { t: 'notiz', id: neueKennung(w, g), strom: x.strom, hh: x.hh, v: 0, g: 0n }, { rez: x.id, wert: wert(r[2]) }, 'legt an')
  }],
  position: [13, (w, r) => {
    const g = wahl(w.geraete, r[0]); if (!g.haushalte.length) return
    const h = wahl(g.haushalte, r[1]).id, artikel = wahl(ARTIKEL, r[2]), t = (r[2] * 10) % 1 < 0.2 ? 'artikel' : 'position'
    const da = lokaleListe(g, z => z.t === t && z.hh === h && z.d.artikel === artikel && (t === 'artikel' || z.d.ek === null))[0]
    const z = da || { t, id: neueKennung(w, g), strom: 'h:' + h, hh: h, v: 0, g: 0n }
    const pflicht = w.pflicht
    const d = teileAendern(w, g, da ? da.d : t === 'artikel' ? { artikel, wert: 2, teile: [] } : { artikel, wert: 2, erl: false, ek: null, datum: null, teile: [] }, r[3], r[4], r[5])
    if (!listePasst(d)) { w.pflicht = pflicht; return } // die App lässt es nicht zu
    zeileSchreiben(w, g, z, d, da ? 'ändert' : 'legt an', false, 1n)
  }],
  abhaken: [7, (w, r) => { const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => z.t === 'position' && z.d.ek === null); if (!da.length) return; const z = wahl(da, r[1]); zeileSchreiben(w, g, z, { ...z.d, erl: !z.d.erl || r[2] < 0.5 }, 'hakt ab') }],
  aendern: [20, (w, r) => {
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => (z.t !== 'notiz' || z.erst === g.person || r[5] < 0.2) && z.t !== 'bereich' && z.t !== 'profil' && (z.t !== 'position' || z.d.ek === null || r[5] < 0.05)); if (!da.length) return
    const z = wahl(da, r[1]), d = { ...z.d }
    if (z.t === 'tageswert') { if (z.d.quelle !== 'hand') return; if (r[2] < 0.3) { d.tag = tagWahl(w, g, r[3]); d.sl = d.tag + '/hand' } else d.wert = wert(r[3]) } else if (z.t === 'position' || z.t === 'artikel') { if (r[2] < 0.5) d.artikel = wahl(ARTIKEL, r[3]); else d.wert = wert(r[3]) } else if (z.t === 'eigen') { if (r[2] < 0.5) d.ers = wahl(ERS, r[3]); else d.wert = wert(r[3]) } else if (d.tag !== undefined && r[2] < (z.t === 'bogen' || z.t === 'stimmung' ? 0.35 : 0.5)) d.tag = tagWahl(w, g, r[3])
    else d.wert = wert(r[3])
    if (z.t === 'eintrag' && r[4] < 0.1) d.rez = null
    zeileSchreiben(w, g, z, d, 'ändert')
  }],
  loeschen: [12, (w, r) => {
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => (z.t !== 'notiz' || z.erst === g.person || r[5] < 0.2) && z.t !== 'bereich' && z.t !== 'profil' && (z.t !== 'position' || z.d.ek === null || r[5] < 0.05)); if (!da.length) return
    const z = wahl(da, r[1]); zeileSchreiben(w, g, z, z.d, 'löscht', true)
  }],
  rueckgaengig: [4, (w, r) => { // „Rückgängig“ gleich nach dem Löschen: aus dem Korb, sonst mit derselben Kennung ohne Version
    const g = wahl(w.geraete, r[0]), da = g.papier.filter(z => g.stroeme.has(z.strom)); if (!da.length) return
    const x = wahl(da, r[1]), z = g.zeilen.get(K(x.t, x.id)); if (z && !z.weg) return
    zaehle(z ? 'rückgängig im Korb' : 'rückgängig ohne Version'); g.papier = g.papier.filter(y => y !== x)
    if (z) return zeileSchreiben(w, g, z, z.d, 'macht rückgängig', false, 0n, x)
    w.frei |= alleMarken(x); if (w.R.g_rueckgaengig) { x.v = 0; x.nr = 0 } zeileSchreiben(w, g, { ...x, stand: undefined }, x.d, 'macht rückgängig (neu)', false, 0n, x)
  }],
  fluechtig_lesen: [3, (w, r) => {
    const g = wahl(w.geraete, r[0]), ab = g.stroeme.get('ich:' + g.person).geladen_ab, liste = []
    for (const t of ['bogen', 'eintrag', 'fuer_andere', 'tageswert']) for (const z of w.s.zeilen[t].values()) if (z.bes === g.person && !z.weg && (!ab || z.d.tag < ab[t])) liste.push(ausgabe(z))
    if (!g.schalter) for (const t of ['stimmung', 'angabe']) for (const z of w.s.zeilen[t].values()) if (z.bes === g.person && !z.weg) liste.push(ausgabe(z))
    g.fluechtig = liste.filter((_, i) => i % 5 < 4)
  }],
  fluechtig_aendern: [4, (w, r) => {
    const g = wahl(w.geraete, r[0]); if (!g.fluechtig.length) return
    const x = wahl(g.fluechtig, r[1]), k = K(x.t, x.id), weg = r[2] < 0.3, z = g.zeilen.get(k) || x // was gespeichert ist, gilt
    if (z.weg) return
    const d = { ...z.d }
    if (z.t === 'tageswert') { if (z.d.quelle !== 'hand' && !weg) return; d.wert = wert(r[4]) } else if (r[3] < 0.5 && z.t !== 'angabe') d.tag = z.t === 'stimmung' ? Math.floor(w.jetzt / TAG) - Math.floor(r[4] * 3) : tagWahl(w, g, r[4]); else d.wert = wert(r[4])
    if (TAB[z.t].strom === 'empfindlich') { if (!g.schalter) direkt(w, g, z, d, weg, r[5]); return }
    zaehle('Zeile außerhalb des Speichers geändert')
    zeileSchreiben(w, g, z, weg ? z.d : d, weg ? 'löscht (flüchtig)' : 'ändert (flüchtig)', weg)
  }],
  direkt_noch_einmal: [2, (w, r) => { const da = w.geraete.filter(g => g.direkt); if (da.length) { zaehle('direkt noch einmal'); direktSenden(w, wahl(da, r[0]), r[1]) } }],
  wiederherstellen: [4, (w, r) => { // aus dem Papierkorb des Haushalts, mit der Version des Grabsteins
    const g = wahl(w.geraete, r[0]), liste = []
    for (const t of REIHE) if (TAB[t].hh) for (const z of w.s.zeilen[t].values()) if (z.weg && g.stroeme.has(z.strom) && sichtbarerStrom(w.s, z.strom, g.person) && !g.zeilen.has(K(t, z.id)) && (t !== 'notiz' || z.erst === g.person)) liste.push(z)
    if (!liste.length) return
    const z = wahl(liste, r[1]); zaehle('aus dem Papierkorb')
    zeileSchreiben(w, g, { t: z.t, id: z.id, strom: z.strom, hh: z.hh, v: z.v, nr: z.nr, g: z.g | z.gl, erst: z.erst }, z.d, 'stellt wieder her')
  }],
  abgelehntes: [5, (w, r) => {
    const g = wahl(w.geraete, r[0]); if (!g.abgelehnt.size) return
    const [ka, z] = wahl([...g.abgelehnt], r[1]), k = K(z.t, z.id), alles = alleMarken(z), gut = (d) => ({ ...d, ...(d.wert === 9 && { wert: 1 }), ...(d.zwei === 9 && { zwei: 1 }) })
    if (r[2] < 0.3) { verwerfen(w, g, ka); g.verworfen.marken = alles & ~w.erledigt; w.erledigt |= alles; zaehle('verworfen'); return }
    if (r[2] < 0.75) { // Nochmal versuchen
      if (g.korb.has(k) || !g.stroeme.has(z.strom)) return
      w.frei |= alles; zaehle('nochmal versucht (' + z.fehler + ')')
      const neu = z.fehler === 'abgleich.entfernt' || (z.fehler === 'einkauf.abgeschlossen' && !z.weg), da = neu ? null : g.zeilen.get(k), fest = TAB[z.t].fest // bei abgeschlossenen: „Neu auf die Liste“
      const id = neu && !fest && !w.R.g_entfernt_alte_kennung ? neueKennung(w, g) : z.id, m = eingabe(w, `${g.name} versucht nochmal ${k} als ${id}`), d = gut(z.d)
      nochmal(w, g, ka, neu, { t: z.t, id, strom: z.strom, hh: z.hh, erst: neu ? g.person : z.erst, v: neu ? 0 : z.v, nr: da ? da.nr : 0, d: z.t === 'position' && neu ? { ...d, erl: false, ek: null, datum: null } : d, weg: z.weg, g: alles | m })
      return
    }
    if (!z.hh || z.t === 'notiz' || z.weg || !g.haushalte.length) return
    const h = wahl(g.haushalte, r[3]).id
    zaehle('in meinen Haushalt übernommen')
    const m = eingabe(w, `${g.name} übernimmt ${k}`), d = gut(z.d)
    inHaushalt(w, g, ka, { t: z.t, id: neueKennung(w, g), strom: 'h:' + h, hh: h, v: 0, nr: 0, d: z.t === 'position' ? { ...d, ek: null, datum: null, erl: false } : d, weg: false, g: alles | m })
  }],
  uhr: [3, (w, r) => { const g = wahl(w.geraete, r[0]); g.versatz = wahl(VERSATZ, r[1]) }],
  schalter: [4, (w, r) => { const g = wahl(w.geraete, r[0]); if (g.schalter) ausschalten(w, g, r[1] < 0.6); else einschalten(w, g) }],
  absturz: [3, (w, r) => { const g = wahl(w.geraete, r[0]); absturz(w, g); if (r[1] < 0.5) tagesroutine(w, g) }],
  sitzung: [2, (w, r) => sitzungAbgelaufen(w, wahl(w.geraete, r[0]))],
  abmelden: [1, (w, r) => { // ausdrücklich: Die App fragt, löscht alles und auch den Schalter
    const i = Math.min(w.geraete.length - 1, Math.floor(r[0] * w.geraete.length)), g = w.geraete[i]
    for (const k of g.korb.keys()) w.erledigt |= alleMarken(g.zeilen.get(k)); for (const z of g.abgelehnt.values()) w.erledigt |= alleMarken(z)
    w.geraete[i] = Object.assign(neuesGeraet(g.name, g.person, g.versatz, false), { nr: g.nr, anfragen: g.anfragen }); w.gspur?.(w.geraete[i], 'neu', {})(); zaehle('abgemeldet')
  }],
  beitritt: [4, (w, r) => {
    const p = wahl(w.s.personen, r[0]), h = wahl([...w.s.haushalte.keys()], r[1]), x = w.s.haushalte.get(h)
    if (!x || x.mitglieder.has(p) || lebendeHaushalte(w, p).length >= 5) return
    if (!x.mitglieder.size && x.von !== p) return // aufgelöst: Nur die letzte Person bekommt ihn zurück
    x.mitglieder.set(p, { rolle: x.mitglieder.size ? 'mitglied' : 'verwalter' }); w.epoche++; zaehle('Beitritt')
    if (r[2] < 0.6) for (const q of x.mitglieder.keys()) if (q !== p) { zustimmen(w, p + '>' + q); if (r[3] < 0.7) zustimmen(w, q + '>' + p) }
  }],
  austritt: [2, (w, r) => {
    const p = wahl(w.s.personen, r[0]), hs = lebendeHaushalte(w, p); if (!hs.length) return
    const h = wahl(hs, r[1])
    austritt(w, h, p); if (r[2] < 0.25) angelegtesLoeschen(w, h, p)
    if (!lebendeHaushalte(w, p).length) neuerHaushalt(w, p) // niemand bleibt ohne Haushalt
  }],
  rolle: [1, (w, r) => { const x = wahl([...w.s.haushalte.values()], r[0]); if (!x?.mitglieder.size) return; const m = wahl([...x.mitglieder.values()], r[1]); m.rolle = m.rolle === 'verwalter' ? 'mitglied' : 'verwalter'; w.epoche++ }],
  freigabe: [4, (w, r) => { const a = wahl(w.s.personen, r[0]), b = wahl(w.s.personen, r[1]); if (a === b) return; const k = a + '>' + b; w.epoche++; if (w.s.freigaben.has(k)) { w.s.freigaben.delete(k); w.ja.delete(k); zaehle('Erlaubnis entzogen') } else if (gemeinsam(w.s, a, b)) zustimmen(w, k) }],
  freigabe_bestaetigen: [3, (w, r) => { const p = wahl(w.s.personen, r[0]); if (bereichAn(w.s, p, 'essen')) for (const [k, f] of w.s.freigaben) if (k.startsWith(p + '>') && f.ruht) { zustimmen(w, k); zaehle('Freigabe nach dem Ruhen bestätigt') } }],
  fa_ohne_erlaubnis: [2, (w, r) => { // löscht für andere, nachdem die Erlaubnis entzogen ist; danach manchmal Erlaubnis wieder da und „Rückgängig“
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => z.t === 'fuer_andere' && z.d.an && !g.korb.has(K(z.t, z.id))); if (!da.length || g.flug) return
    const z = wahl(da, r[1]), k = z.d.an + '>' + g.person, f = w.s.freigaben.get(k); if (!f) return
    if (r[2] < 0.7) { w.s.freigaben.delete(k); w.ja.delete(k) }
    zeileSchreiben(w, g, z, z.d, 'löscht', true); w.epoche++
    if (r[3] < 0.8) SCHRITTE.ganz[1](w, [(w.geraete.indexOf(g) + 0.5) / w.geraete.length])
    if (r[4] < 0.7 && gemeinsam(w.s, z.d.an, g.person)) zustimmen(w, k)
    if (r[5] < 0.7) { const x = g.papier.find(x => K(x.t, x.id) === K(z.t, z.id)), y = g.zeilen.get(K(z.t, z.id)); if (y) zeileSchreiben(w, g, y, y.d, 'macht rückgängig', false, 0n, x); else if (x && g.stroeme.has(x.strom)) { g.papier = g.papier.filter(y => y !== x); w.frei |= alleMarken(x); zeileSchreiben(w, g, { ...x, stand: undefined }, x.d, 'macht rückgängig (neu)', false, 0n, x) } }
  }],
  eigen_umhaengen: [2, (w, r) => { // eine fremde Zeile bekommt den Schlüssel einer vorhandenen (4.1: darf auch A gelöscht werden?)
    const g = wahl(w.geraete, r[0]), da = lokaleListe(g, z => z.t === 'eigen'), z = da.length && wahl(da, r[1]); if (!z) return
    const b = da.filter(y => y.hh === z.hh && y.id !== z.id && y.d.ers !== null); if (!b.length) return
    zeileSchreiben(w, g, z, { ...z.d, ers: wahl(b, r[2]).d.ers }, 'hängt um')
  }],
  aufraeumen: [9, (w) => { aufraeumen(w); w.epoche++ }],
  ergaenzen: [4, (w, r) => ergaenzen(w, r[0])],
  bereich_loeschen: [2, (w, r) => { bereichLoeschen(w, wahl(w.s.personen, r[0]), wahl(['essen', 'essen', 'blatt', 'befinden', 'bewegung', 'bewegung'], r[1])) }],
  papierkorb: [2, (w, r) => { const h = wahl([...w.s.haushalte.keys()], r[0]); if (h && [...w.s.haushalte.get(h).mitglieder.values()].some(m => m.rolle === 'verwalter' && !m.ruht)) papierkorbLeeren(w, h); w.epoche++ }],
  konto_loeschen: [1, (w, r) => {
    if (r[0] < 0.6 || w.s.personen.length < 3) return
    const p = wahl(w.s.personen, r[1]); if (!w.geraete.some(g => g.person !== p)) return
    for (const g of w.geraete) if (g.person === p) { for (const k of g.korb.keys()) w.erledigt |= alleMarken(g.zeilen.get(k)); for (const z of g.abgelehnt.values()) w.erledigt |= alleMarken(z); for (const u of g.unterwegs) for (const e of u.eintraege) w.erledigt |= e.g | gListe(e.d) }
    if (w.imAbgleich && w.geraete.find(g => g.name === w.imAbgleich)?.person === p) return
    w.geraete = w.geraete.filter(g => g.person !== p); kontoLoeschen(w, p)
  }],
  abschliessen: [5, (w, r) => { const p = wahl(w.s.personen, r[0]), hs = [...w.s.haushalte.keys()].filter(h => mitglied(w.s, h, p)); if (hs.length) abschliessen(w, wahl(hs, r[1]), p) }],
  sichern: [2, (w) => { w.sicherung = [kopieServer(w.s), w.jetzt] }],
  zurueckspielen: [2, (w, r) => {
    if (w.R.o_ohne_sicherung) return
    if (!w.sicherung || r[2] < 0.3) w.sicherung = [kopieServer(w.s), w.jetzt] // Umzug auf einen neuen Server: Sicherung von eben
    const vorher = orte({ ...w, geraete: [] })
    for (const g of w.geraete) abriss(w, g) // der Server steht dabei still, offene Anfragen reißen ab
    zurueckspielen(w, ...w.sicherung, r[0] < 0.45); w.alte = []; w.ausgefuehrt.clear(); w.umgeleitet.clear(); w.tot = 0n; w.erledigt |= vorher & ~orte(w)
    const fehlt = w.geraete.filter(g => !w.s.personen.includes(g.person)); if (fehlt.length) throw new Error('Modellfehler: Person fehlt')
  }],
  ruhen: [1, (w, r) => { // sonst nur nach dem Zurückspielen; so auch mitten im Betrieb
    const x = wahl([...w.s.haushalte.values()], r[0]), da = x && [...x.mitglieder.values()].filter(m => m.rolle !== 'verwalter'); if (!da?.length || r[2] < 0.4) return
    wahl(da, r[1]).ruht = true; w.epoche++; zaehle('Mitgliedschaft ruht')
  }],
  bestaetigen: [3, (w) => { for (const x of w.s.haushalte.values()) for (const m of x.mitglieder.values()) if (m.ruht) { m.ruht = false; w.epoche++; zaehle('Mitgliedschaft bestätigt') } }],
  nachzuegler: [2, (w, r) => { // eine schon ausgeführte Anfrage kommt später noch einmal an
    const da = w.alte.filter(x => x.am > w.jetzt - GRAB && w.s.personen.includes(x.person) && w.s.anfragen.has(x.person + '!' + x.anfrage)); if (!da.length) return
    const x = wahl(da, r[0]), m = w.s.anfragen.get(x.person + '!' + x.anfrage).erg, aend = x.aend.filter(e => (m.get(K_(e))?.status ?? 'abgelehnt') !== 'abgelehnt'); if (!aend.length) return
    zaehle('Nachzügler'); probe(w, x.person, aend, x.anfrage, 'später')
  }],
  gift: [2, (w, r) => { const da = w.geraete.flatMap(g => [...g.korb.keys()]); if (da.length) w.gift.set(wahl(da, r[0]), r[1] < 0.8 ? 500 : 403) }],
  sperre: [2, (w) => { w.gesperrt = true }], // eine Schutzregel davor weist alles mit 403 ab
  heilen: [3, (w) => { w.gift.clear(); w.gesperrt = false }]
}
/** Wege, die später dazukamen und nur das Gerät angehen. Sie stehen nicht in SCHRITTE: Sonst ergäbe jede Saat einen anderen Ablauf, und die Gegenproben suchten von vorn. */
const DAZU = {
  zuruecklegen: (w, r) => { const da = w.geraete.filter(g => g.verworfen); if (!da.length) return; const g = wahl(da, r[0]), { marken } = g.verworfen; if (zuruecklegen(w, g)) { w.erledigt &= ~marken; zaehle('zurückgelegt') } },
  anhalten: (w, r) => {
    const empf = (z) => TAB[z.t].strom === 'empfindlich', da = w.geraete.filter(g => g.schalter && ([...g.korb.keys()].some(k => empf(g.zeilen.get(k))) || [...g.abgelehnt.values()].some(empf))); if (!da.length) return
    const g = wahl(da, r[0]), dabei = (i) => (r[1 + i % 5] * 7) % 1 < 0.6
    if (r[5] < 0.4 && !g.flug) sende(w, g, 'antwort_weg') // eben hinausgegangen, und die Antwort kam nie an
    anhalten(w, g, { offen: [...g.zeilen].filter(([k, z]) => g.korb.has(k) && empf(z)).map(([k, z]) => [k, z.rev]).filter((_, i) => dabei(i)), abgelehnt: [...g.abgelehnt].filter(([, z]) => empf(z)).map(([ka]) => ka).filter((_, i) => dabei(i + 1)) })
  },
  einzeln_aus: (w, r) => {
    const da = w.geraete.filter(g => g.auswahl); if (!da.length) return
    const g = wahl(da, r[0])
    if (r[1] < 0.5) SCHRITTE.ganz[1](w, [(w.geraete.indexOf(g) + 0.5) / w.geraete.length])
    if (r[2] < 0.7 && g.schalter && !g.gehalten.tot && ausschalten(w, g, g.auswahl)) zaehle('einzeln verworfen und aus')
    if (g.auswahl) loslassen(w, g)
  }
}
function sende(w, g, netz) { const vor = w.imAbgleich; w.imAbgleich = g.name; try { runde(w, g, netz) } finally { w.imAbgleich = vor } }
const LISTE = Object.entries(SCHRITTE).flatMap(([n, [gewicht]]) => Array(gewicht).fill(n))

export function schritteBauen(saat, anzahl) {
  const z = zufall(saat)
  // Jeder Lauf bekommt eigene Gewichte (manche Schritte fehlen ganz, andere kommen dreimal so oft): So entstehen auch einseitige Abläufe.
  const immer = new Set(['senden', 'empfang', 'ganz', 'minuten', 'tag', 'aendern'])
  // Was viel zurücksetzt, fehlt in den meisten Läufen: Sonst bleiben die Abläufe flach.
  const stoerend = new Set(['zurueckspielen', 'abmelden', 'konto_loeschen', 'sitzung', 'austritt', 'bereich_loeschen', 'gift', 'sperre', 'papierkorb', 'schalter', 'zwischen', 'ruhen'])
  const liste = saat % 8 === 0 ? LISTE : Object.entries(SCHRITTE).flatMap(([n, [gewicht]]) => { const x = z(); return Array(gewicht * (x < (stoerend.has(n) ? 0.6 : 0.3) ? (immer.has(n) ? 1 : 0) : x < 0.8 ? 1 : 3)).fill(n) })
  return Array.from({ length: anzahl }, () => ({ a: liste[Math.floor(z() * liste.length)], r: Array.from({ length: 6 }, z) }))
}

/** Derselbe Ablauf, dazwischen oft Empfindliches, Abgelehntes und was eine Seite damit tut. */
export function schritteMitVerworfenem(saat, anzahl) {
  const z = zufall(saat ^ 0x3c6ef372), r = (fest = {}) => Object.assign(Array.from({ length: 6 }, z), fest)
  const dazu = [() => ({ a: 'stimmung', r: r() }), () => ({ a: 'stimmung', r: r({ 2: 0.99 }) }), () => ({ a: 'abgelehntes', r: r({ 2: 0.1 }) }), () => ({ a: 'zuruecklegen', r: r() }), () => ({ a: 'anhalten', r: r() }), () => ({ a: 'einzeln_aus', r: r() }), () => ({ a: 'schalter', r: r() }), () => ({ a: 'ganz', r: r() })]
  return schritteBauen(saat, anzahl).flatMap(x => (z() < 0.6 ? [x, wahl(dazu, z())()] : [x]))
}

/** Rahmen eines Laufs: Seitengröße, beteiligte Geräte (wenige Geräte stoßen öfter zusammen), schon abgeglichen oder nicht, Teilgröße. */
const GRUPPEN = [null, ['a1', 'a2'], ['a1', 'b1'], ['a1', 'a2', 'b1'], ['a1', 'b1', 'b2'], ['a1', 'c1'], ['b1', 'b2'], null]
export const rahmen = (saat) => ({ seite: 2 + saat % 5, gruppe: GRUPPEN[(saat >> 3) % 8], abgeglichen: (saat >> 6) % 3 > 0, teil: [3, 3, 2, 50][(saat >> 7) % 4], maxAnfragen: [1e9, 1e9, 12, 1e9, 4][(saat >> 4) % 5] })
export function ausfuehren(schritte, R, { seite = 4, gruppe = null, abgeglichen = false, teil = 3, protokoll = null, maxAnfragen = 1e9, spur = null, gspur = null } = {}) {
  const w = neueWelt(R, seite, maxAnfragen)
  if (spur) { w.maxKonflikte = 1e9; w.spur = spur(w) }
  if (gruppe) w.geraete = w.geraete.filter(g => gruppe.includes(g.name))
  einstellung.teil = teil
  if (gspur) { w.gspur = gspur(w); for (const g of w.geraete) w.gspur(g, 'neu', {})() }
  if (abgeglichen) for (const g of w.geraete) for (let i = 0; i < 9; i++) { sende(w, g, 'ok'); if (!g.flug || empfang(w, g)) break }
  if (protokoll) { w.protokoll = protokoll; w.marken_text = new Map() }
  let i = -1
  try {
    for (i = 0; i < schritte.length; i++) {
      const x = schritte[i]
      w.jetzt += 1
      const vorher = protokoll ? stand(w) : null
      if (protokoll) protokoll(`${i} ${x.a} [${x.r.slice(0, 3).map(y => y.toFixed(2))}] Tag ${(w.jetzt / TAG).toFixed(2)}`)
      const tun = DAZU[x.a] || SCHRITTE[x.a][1]; tun(w, x.r)
      if (protokoll) { const n = stand(w); for (const k of Object.keys(n)) if (n[k] !== vorher[k]) protokoll(`     ${k}: ${n[k]}`) }
      pruefen(w)
    }
    i = 'Ruhe'
    ruhe(w)
  } catch (e) {
    if (!(e instanceof Verletzung)) { e.message += ` (Schritt ${i})`; throw e }
    return { nr: e.nr, was: e.was, schritt: i }
  }
  return null
}
function stand(w) {
  const a = { Server: [...REIHE.flatMap(t => [...w.s.zeilen[t].values()])].filter(z => z.t !== 'profil' || z.nr > 3).map(z => `${K(z.t, z.id)}@${z.strom} v${z.v} n${z.nr}${z.weg ? ' WEG' : ''} ${kurz(z.d)}${z.zv ? ' zv' + z.zv + z.stand : ''} z${z.zeit}`).join('; '), Konflikte: w.s.konflikte.length + '', bereinigt: JSON.stringify([...w.s.bereinigt]) + w.s.neu_ab, haushalte: JSON.stringify([...w.s.haushalte].map(([h, x]) => [h, [...x.mitglieder].map(([p, m]) => p + (m.ruht ? '(ruht)' : ''))])), freigaben: [...w.s.freigaben].map(([k, f]) => k + (f.ruht ? '(ruht)' : '')).join() }
  for (const g of w.geraete) a[g.name] = `${[...g.zeilen].filter(([, z]) => z.t !== 'profil' || g.korb.has(K(z.t, z.id))).map(([k, z]) => `${k} v${z.v} n${z.nr}${z.weg ? ' WEG' : ''}${g.korb.has(k) ? ' KORB' : ''} ${kurz(z.d)}`).join('; ')} | ${[...g.stroeme].map(([k, s]) => `${k}:${s.stand}/${s.laden_bis}/${s.bereinigt}${s.geladen_ab ? '/ab' + JSON.stringify(s.geladen_ab) : ''}${s.unvollstaendig ? '/unv' : ''}`).join(' ')} | abgelehnt ${[...g.abgelehnt.values()].map(z => K(z.t, z.id) + ' ' + z.fehler)} | unterwegs ${g.unterwegs.map(u => u.eintraege.map(e => K(e.t, e.id))).join(' / ') || '-'} | flug ${g.flug ? 'ja' : '-'} Uhr ${(g.versatz / TAG).toFixed(2)}`
  return a
}

/** Alle Geräte gleichen ab, bis nichts mehr kommt: I6 und I1. */
function ruhe(w) {
  w.gift.clear(); w.gesperrt = false; w.zwischen = null
  for (const g of w.geraete) if (g.auswahl) loslassen(w, g) // kein Blatt bleibt für immer offen
  SCHRITTE.bestaetigen[1](w)
  let still = 0, folge = -1
  for (let durchgang = 0; ; durchgang++) {
    if (durchgang > 25) throw new Verletzung('I6', `nach ${durchgang} Durchgängen noch offen: ${w.geraete.filter(g => g.korb.size).map(g => g.name + ' ' + [...g.korb.keys()]).join('; ')}`)
    w.jetzt += 5 * 60
    let offen = false
    for (const g of w.geraete) {
      let n = 0
      abriss(w, g)
      do { if (++n > 200) throw new Verletzung('I6', `${g.name} hört nicht auf abzugleichen`); sende(w, g, 'ok') } while (g.flug && !empfang(w, g))
      pruefen(w)
      if (g.korb.size) offen = true
    }
    if (!offen && w.s.folge === folge) { if (++still >= 2) break } else still = 0
    folge = w.s.folge
  }
  if (!w.R.o_weiter) for (const g of w.geraete) pruefeBestand(w, g, 'Ruhe', true)
}
