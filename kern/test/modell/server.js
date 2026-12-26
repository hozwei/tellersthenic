// Modell des Servers: das Protokoll des Abgleichs im Speicher, jede Schreibtransaktion läuft am Stück. An ihm wurden die Regeln mit Millionen
// zufälliger Abläufe geprüft; vergleich.js führt dieselben Abläufe am echten Server aus und vergleicht jeden Schritt.
// w.R schaltet Regeln ab (g_…: eine Regel absichtlich weggelassen). So zeigt der Vergleich, dass er das Fehlen einer Regel bemerkt.
// Zwischen Schreiben und Lesen einer Anfrage kann etwas anderes geschehen (w.zwischen). w.spur bekommt jeden Vorgang am Server.
// Inhalte (d) werden nie an Ort und Stelle geändert, immer ersetzt; deshalb dürfen Zeilen sie teilen.
export const TAG = 1440 // Zeit in Minuten
export const MS = 60_000 // Zeiten je Spalte (einzeln) in Millisekunden
export const FENSTER = { position: 10, bogen: 10, eintrag: 10, fuer_andere: 4, tageswert: 10 } // Text: 62 und 400 Tage, hier verkleinert
export const TAGFELD = { position: 'datum', bogen: 'tag', eintrag: 'tag', fuer_andere: 'tag', stimmung: 'tag', summe: 'tag', tageswert: 'tag' }
export const GRAB = 6 * TAG // Text: 30 Tage
export const KONFLIKT = 20 * TAG // Text: 90 Tage
export const GRENZE = 12 // Rezepte je Haushalt, gelöschte zählen mit (abgleich.grenze)
export const GRENZE_E = 16 // Einträge je Person, gelöschte zählen mit; bei der Zielperson: haushalt.nicht_erlaubt
export const ANFRAGE = 80 * TAG // 3.4: 400 Tage, im Verhältnis zu GRAB
export const REIHE = ['rezept', 'notiz', 'eigen', 'artikel', 'position', 'bereich', 'profil', 'tageswert', 'bogen', 'eintrag', 'fuer_andere', 'stimmung', 'angabe', 'summe']
const darfLoeschen = (alt, weg, k) => !(weg && alt && !alt.weg && alt.erst !== k.person && k.rolle !== 'verwalter')
export const TAB = {
  rezept: { hh: true, strom: 'h', darf: darfLoeschen, grenze: GRENZE },
  notiz: { hh: true, strom: 'h', fest_bezug: 'rez', darf: (alt, weg, k) => !alt || alt.erst === k.person || (alt.erst === null && weg && k.rolle === 'verwalter') },
  eigen: { hh: true, strom: 'h', schluessel: 'ers', wo: (z) => !z.weg && z.d.ers !== null, darf: darfLoeschen }, // eigenes_lebensmittel: „ersetzt, nur mit Wert“
  artikel: { hh: true, strom: 'h', schluessel: 'artikel', liste: 'teile' }, // einkauf_artikel: Schlüssel ohne Einschränkung, vereinigen
  position: { hh: true, strom: 'h', schluessel: 'artikel', wo: (z) => !z.weg && z.d.ek === null, liste: 'teile', lesen: true }, // einkauf_position
  profil: { strom: 'ich', fest: true, liste: 'texte', einzeln: ['wert', 'zwei'] }, // am: {Spalte: Zeit in ms}, m: {Spalte: Marken}
  bereich: { strom: 'ich', schluessel: 'name' }, // bereich_einstellung
  tageswert: { strom: 'ich', schluessel: 'sl' }, // sl: datum/quelle, schreibt auch die Lieferung vom Handy
  bogen: { strom: 'ich', schluessel: 'tag' },
  eintrag: { strom: 'ich', grenze: GRENZE_E },
  fuer_andere: { strom: 'ich' },
  stimmung: { strom: 'empfindlich', schluessel: 'tag' },
  angabe: { strom: 'empfindlich', fest: true }, // zyklus_einstellung
  summe: { strom: 'ich', nurLesen: true } // tagessumme, führt nur der Server (danach)
}
export const RANG = Object.fromEntries(REIHE.map((t, i) => [t, i]))
export const JE_STROM = { h: REIHE.filter(t => TAB[t].strom === 'h'), ich: REIHE.filter(t => TAB[t].strom === 'ich'), empfindlich: REIHE.filter(t => TAB[t].strom === 'empfindlich') }
/** Daten eines Bereichs löschen: Tabellen je Bereich. */
export const BEREICHE = { essen: ['eintrag', 'summe'], blatt: ['bogen'], befinden: ['stimmung', 'angabe'], bewegung: ['tageswert'] }
export class Verletzung extends Error { constructor(nr, text) { super(nr + ': ' + text); this.nr = nr; this.was = text } }
/** Verletzung melden. o_weiter: Der Lauf geht weiter, damit der Vergleich auch sieht, was ohne die Regel daraus wird. */
const verletzt = (w, nr, text) => { if (!w.R.o_weiter) throw new Verletzung(nr, text) }
export const zaehler = {}
export const zaehle = (k, n = 1) => { zaehler[k] = (zaehler[k] || 0) + n }

export const artVon = (strom) => strom.slice(0, strom.indexOf(':'))
export const tagVon = (z) => (TAGFELD[z.t] === undefined ? null : z.d[TAGFELD[z.t]])
export const gListe = (d) => { let m = 0n; if (d) { if (d.teile) for (const x of d.teile) m |= x.g; if (d.texte) for (const x of d.texte) m |= x.g; if (d.m) for (const k in d.m) m |= d.m[k] } return m }
export const teilGleich = (a, b, mitAm) => a.menge === b.menge && !!a.weg === !!b.weg && (!mitAm || a.am === b.am)
const NUR_SERVER = { position: ['ek', 'datum'] }
/** Inhalt gleich? ohne: Spalten, die nur der Server führt. */
export function dGleich(a, b, mitAm = true, ohne = null) {
  for (const k in a) {
    if ((ohne && ohne.includes(k)) || k === 'm') continue
    if (k === 'am') {
      if (Object.keys({ ...a.am, ...b.am }).some(n => a.am[n] !== b.am[n])) return false
    } else if (k === 'teile') {
      if (a.teile.length !== b.teile.length) return false
      for (const x of a.teile) { const y = b.teile.find(y => y.k === x.k); if (!y || !teilGleich(x, y, mitAm)) return false }
    } else if (k === 'texte') {
      if (a.texte.length !== b.texte.length || !a.texte.every(x => b.texte.some(y => y.k === x.k))) return false
    } else if (a[k] !== b[k]) return false
  }
  return true
}

export function neuerServer(personen) {
  return { zeilen: Object.fromEntries(REIHE.map(t => [t, new Map()])), folge: 0, bereinigt: new Map(), neu_ab: 0, konflikte: [], haushalte: new Map(), freigaben: new Map(), personen, spiegel: new Map(), anfragen: new Map(), geloeschteBereiche: new Map() }
}
export function kopieServer(s) {
  return { zeilen: Object.fromEntries(REIHE.map(t => [t, new Map([...s.zeilen[t]].map(([k, z]) => [k, { ...z }]))])), folge: s.folge, bereinigt: new Map(s.bereinigt), neu_ab: s.neu_ab,
    konflikte: s.konflikte.map(k => ({ ...k })), haushalte: new Map([...s.haushalte].map(([h, x]) => [h, { ...x, mitglieder: new Map([...x.mitglieder].map(([p, m]) => [p, { ...m }])) }])),
    freigaben: new Map([...s.freigaben].map(([k, f]) => [k, { ...f }])), personen: [...s.personen], spiegel: new Map([...s.spiegel].map(([k, v]) => [k, { ...v }])), anfragen: new Map([...s.anfragen].map(([k, a]) => [k, { person: a.person, am: a.am, erg: new Map(a.erg) }])), geloeschteBereiche: new Map(s.geloeschteBereiche) }
}
export const mitgliedschaft = (s, h, p) => s.haushalte.get(h)?.mitglieder.get(p) || null
/** Mitglied: Mitgliedschaft ruht nicht (Abschnitt 1). */
export const mitglied = (s, h, p) => { const m = mitgliedschaft(s, h, p); return m && !m.ruht ? m : null }
export const gemeinsam = (s, a, b) => { for (const h of s.haushalte.keys()) if (mitglied(s, h, a) && mitglied(s, h, b)) return true; return false }
export const stromVon = (t, besitzer) => TAB[t].strom + ':' + besitzer
const stromVonKurz = (t, bes) => (TAB[t].strom === 'h' ? 'h:' : TAB[t].strom + ':') + bes
export const sichtbarerStrom = (s, strom, p) => { const a = artVon(strom), b = strom.slice(a.length + 1); return a === 'h' ? !!mitglied(s, b, p) : b === p }
/** bereich_einstellung: ab Werk ist nur „Essen“ an. */
export const bereichAn = (s, p, name) => { for (const z of s.zeilen.bereich.values()) if (z.bes === p && z.d.name === name && !z.weg) return z.d.an; return name === 'essen' }
/** Abschnitt 5, „Erlaubt“: gemeinsamer Haushalt, Freigabe eintragen (ruht nicht), die Zielperson hält den Bereich fest. */
export const erlaubt = (s, person, an) => { if (an === null || !gemeinsam(s, person, an)) return false; const f = s.freigaben.get(an + '>' + person); return !!f && !f.ruht && bereichAn(s, an, 'essen') }

export function ausgabe(z) { // ein Grabstein geht ohne daten hinaus
  return { t: z.t, id: z.id, strom: z.strom, hh: z.hh, d: z.weg ? null : z.d, v: z.v, nr: z.nr, weg: !!z.weg, zeit: z.zeit, g: z.g, gl: z.gl, erst: z.erst, von: z.von, stand: z.stand }
}
class Abgelehnt extends Error { constructor(fehler, zeile = null) { super(fehler); this.fehler = fehler; this.zeile = zeile } }

// ---------- Schreiben mit Sicherungspunkt ----------
/** Auslöser der Datenbank: Jede Änderung bekommt neue Nummer und Version ('inhalt'); 'nummer' nur eine neue Nummer; 'still' weder noch. */
function setzen(w, z, felder, art = 'inhalt') {
  w.j?.push([z, { ...z }])
  Object.assign(z, felder)
  if (art !== 'still') z.nr = ++w.s.folge
  if (art === 'inhalt') z.v = z.nr
  return z
}
function anlegen(w, z) {
  w.j?.push([null, z]); z.nr = z.v = ++w.s.folge; w.s.zeilen[z.t].set(z.id, z)
  return z
}
function zurueck(w, bis, konflikte, erledigt) {
  while (w.j.length > bis) { const [z, alt] = w.j.pop(); if (z) Object.assign(z, alt); else w.s.zeilen[alt.t].delete(alt.id) }
  w.s.konflikte.length = konflikte; w.erledigt = erledigt
}

/** 4.1: andere Zeile mit demselben Schlüssel im Geltungsbereich. */
function schluesselSuchen(s, t, bes, id, d, weg) {
  const T = TAB[t]
  if (T.wo && !T.wo({ d, weg })) return null
  for (const z of s.zeilen[t].values()) if (z.bes === bes && z.id !== id && z.d[T.schluessel] === d[T.schluessel] && (!T.wo || T.wo(z))) return z
  return null
}

/** 4.3 (vierte Fassung): Schema und pruefen einer Liste, hier höchstens 2 Elemente und zusammen höchstens 6. Das Gerät hält sich daran, nur das Vereinigen kann es verletzen. */
export const passt = (l) => l.length <= 2 && l.reduce((n, x) => n + (x.weg ? 0 : x.menge || 0), 0) <= 6
/** Vereinigte Fassung oder null: Passt sie nicht, gilt die Fassung des Gewinners ohne Vereinigung. */
function vereinigePassend(T, a, b, R) {
  const m = vereinige(T, a, b, R)
  if (passt(m.liste) || R.g_unpassend_schreiben) return m
  zaehle('Vereinigung passt nicht'); return null
}
/** 4.3, Listen aus vereinigen. a: Fassung des Servers, b: Fassung des Geräts. */
function vereinige(T, a, b, R) {
  if (T.liste === 'texte') {
    const aus = a.texte.map(x => { const y = b.texte.find(y => y.k === x.k); return y ? { k: x.k, g: x.g | y.g } : x })
    for (const y of b.texte) if (!a.texte.some(x => x.k === y.k)) aus.push(y)
    return { liste: aus, verlorenS: false, verlorenG: false, vomServer: aus.length > b.texte.length, vomGeraet: aus.length > a.texte.length }
  }
  const aus = []; let verlorenS = false, verlorenG = false, vomServer = false, vomGeraet = false
  for (const x of a.teile) {
    const y = b.teile.find(y => y.k === x.k)
    if (!y) { aus.push(x); vomServer = true; continue }
    if (teilGleich(x, y, false)) { aus.push({ ...x, am: Math.max(x.am, y.am), g: x.g | y.g }); continue }
    if (R.g_ohne_am ? false : y.am > x.am) { aus.push(y); verlorenS = true; vomGeraet = true } else { aus.push(x); verlorenG = true; vomServer = true }
  }
  for (const y of b.teile) if (!a.teile.some(x => x.k === y.k)) { aus.push(y); vomGeraet = true }
  return { liste: aus, verlorenS, verlorenG, vomServer, vomGeraet }
}

/**
 * einzeln: je Spalte der Wert mit der späteren Zeit, bei Gleichstand der des Servers; ohne Zeiten der des Siegers. Verloren ist, was jetzt anders lautet, außer
 * es war leer und ohne Zeit: Das hat niemand eingegeben. a: Fassung des Servers, b: Fassung des Geräts.
 */
function jeSpalte(T, a, b, sieger, R) {
  const d = { am: { ...a.am }, m: {} }; let verlorenS = false, verlorenG = false
  for (const k of [...T.einzeln, T.liste]) {
    const x = a.am[k], y = b.am[k], juenger = y !== undefined && (x === undefined || y > x)
    if (juenger) d.am[k] = y
    if (k === T.liste) continue
    const g = R.g_ganze_zeile || (x === undefined && y === undefined) ? sieger === 'geraet' : juenger, [gilt, weg, zeit] = g ? [b, a, x] : [a, b, y]
    d[k] = gilt[k]; d.m[k] = (gilt.m[k] || 0n) | (a[k] === b[k] ? weg.m[k] || 0n : 0n)
    if (a[k] !== b[k] && (zeit !== undefined || weg[k] !== null)) if (g) verlorenS = true; else verlorenG = true
  }
  return { d, verlorenS, verlorenG }
}

/** abgleich_konflikt: Person ist, von wem die unterlegene Fassung stammt. Unbekannt oder kein Mitglied mehr: entfällt. */
function konfliktMerken(w, z, person, inhalt) {
  const s = w.s, g = inhalt.g | gListe(inhalt.d) | (inhalt.gl || 0n)
  if (w.R.g_ohne_konflikt) return
  if (z.hh) {
    if (person === null) { w.erledigt |= g; zaehle('Konflikt entfällt (unbekannt)'); return }
    const m = mitgliedschaft(s, z.hh, person)
    if (!m) { w.erledigt |= g; zaehle('Konflikt entfällt (Austritt)'); return }
    if (m.ruht && w.R.g_konflikt_ruht) { zaehle('Konflikt entfällt (ruht)'); return }
  }
  s.konflikte.push({ t: z.t, id: z.id, strom: z.strom, person, d: inhalt.d, weg: !!inhalt.weg, zeit: inhalt.zeit, g, am: w.jetzt })
  zaehle('Konflikt')
}
const vonWem = (z) => (z.hh ? z.von : z.bes) // geaendert_von gibt es nur bei Haushaltszeilen

/** I4: jeder Schreibzugriff einer Person wird geprüft. */
function schreibrecht(w, z, person) {
  if (z.hh ? !mitglied(w.s, z.hh, person) : z.bes !== person) verletzt(w, 'I4', `${person} ändert ${z.t} ${z.id} von ${z.bes}`)
}

/** Grenze der Zieltabelle (Abschnitt 5). */
const grenzeErreicht = (s, p) => { let n = 0; for (const z of s.zeilen.eintrag.values()) if (z.bes === p) n++; return n >= GRENZE_E }
/** 4.3 und pruefen nach dem Vereinigen. Kommt in eine abgehakte Position ein lebendes Element, das die abgehakte Fassung nicht hatte, geht sie wieder auf. */
function wiederOeffnen(w, t, d, a, b) {
  if (t !== 'position' || !d.erl || w.R.g_nicht_oeffnen) return d
  const lebt = (f, x) => f.erl && f.teile.some(y => y.k === x.k && !y.weg)
  if (d.teile.some(x => !x.weg && !lebt(a, x) && !lebt(b, x))) { zaehle('abgehakte Position wieder geöffnet'); return { ...d, erl: false } }
  return d
}
/** Abschnitt 5. war: null (neu) oder { weg } (Zustand davor). */
function spiegeln(w, person, f, war, weg, ctx) {
  if (f.d.an === null && !w.R.g_an_leer) { zaehle('Zielperson leer, nur die eigene Zeile'); return } // Konto gibt es nicht mehr: ohne Prüfung der Erlaubnis
  const s = w.s, R = w.R, darf = R.g_ohne_erlaubnis_loeschen && weg ? true : erlaubt(s, person, f.d.an), merk = s.spiegel.get(f.id)
  const z = f.ziel ? s.zeilen.eintrag.get(f.ziel) : null
  const pruefe = (was) => {
    if (!w.ja.has((z ? z.bes : f.d.an) + '>' + person)) verletzt(w, 'I8', `${was} bei ${z ? z.bes : f.d.an}, obwohl die Person nach dem Ausschalten nicht wieder zugestimmt hat (fuer_andere ${f.id})`)
    if (!erlaubt(s, person, z ? z.bes : f.d.an)) verletzt(w, 'I8', `${was} bei ${z ? z.bes : f.d.an} ohne Erlaubnis (fuer_andere ${f.id})`)
    if (merk?.beruehrt) verletzt(w, 'I8', `${was} bei ${f.d.an}, obwohl die Zielperson den Eintrag geändert oder gelöscht hatte (fuer_andere ${f.id})`)
  }
  if (weg) {
    if (darf && z && !z.weg && z.v === f.zv) { pruefe('gelöscht'); ctx.tage.push([z.bes, z.d.tag]); setzen(w, z, { weg: w.jetzt, zeit: f.zeit }); setzen(w, f, { zv: z.v }, 'still'); zaehle('Spiegel gelöscht') } else if (!darf) zaehle('eigene Zeile gelöscht, Ziel bleibt (ohne Erlaubnis)')
    return
  }
  if (!darf && !R.g_ohne_erlaubnis) throw new Abgelehnt('haushalt.nicht_erlaubt', war ? f : null) // f ist dann schon zurückgesetzt
  if (!war) {
    pruefe('neu angelegt')
    if (grenzeErreicht(s, f.d.an)) { zaehle('Grenze der Zielperson'); throw new Abgelehnt('haushalt.nicht_erlaubt', null) }
    const n = anlegen(w, { t: 'eintrag', id: 's' + (++w.kennung), bes: f.d.an, strom: 'ich:' + f.d.an, hh: null, d: { tag: f.d.tag, wert: f.d.wert, rez: null, nw: null }, v: 0, nr: 0, weg: null, zeit: f.zeit, von: person, erst: person, g: 0n, gl: 0n, aus: f.id })
    setzen(w, f, { ziel: n.id, zv: n.v, stand: 'gespiegelt' }, 'still'); s.spiegel.set(f.id, { beruehrt: false }); ctx.tage.push([n.bes, n.d.tag]); zaehle('Spiegel neu')
    return
  }
  const passt = z && (z.v === f.zv || R.g_spiegel_ohne_version)
  if (passt && (!z.weg || war.weg)) {
    pruefe(z.weg ? 'wiederhergestellt' : 'geändert')
    zaehle(z.weg ? 'Spiegel wiederhergestellt' : war.weg ? 'Spiegel geändert, eigene Zeile wiederhergestellt, Ziel lebte noch' : 'Spiegel geändert')
    ctx.tage.push([z.bes, z.d.tag], [z.bes, f.d.tag])
    setzen(w, z, { weg: null, d: { ...z.d, tag: f.d.tag, wert: f.d.wert }, zeit: f.zeit }); setzen(w, f, { zv: z.v, stand: 'gespiegelt' }, 'still')
    return
  }
  setzen(w, f, { stand: 'uebernommen' }, 'still'); zaehle('Spiegel übernommen')
}

export const K_ = (e) => e.t + ':' + e.id
/** Ein Eintrag des Korbs, Schritte nach Abschnitt 4. */
function eintragSchreiben(w, person, e, ctx) {
  const s = w.s, R = w.R, T = TAB[e.t], jetzt = w.jetzt, weg = !!e.weg
  const zeit = e.zeit > jetzt + 5 ? jetzt : e.zeit
  let sd = weg ? null : e.d, sg = e.g
  if (sd?.teile && sd.teile.some(x => x.am > jetzt + 5) && !R.g_am_nicht_kappen) sd = { ...sd, teile: sd.teile.map(x => (x.am > jetzt + 5 ? { ...x, am: jetzt } : x)) }
  if (sd?.am && !R.g_am_nicht_kappen) sd = { ...sd, am: Object.fromEntries(Object.entries(sd.am).map(([k, am]) => [k, am > (jetzt + 5) * MS ? jetzt * MS : am])) }
  // 1 Zeile suchen
  const A = s.zeilen[e.t].get(e.id) || null
  if (A && T.hh && A.hh !== e.hh) throw new Abgelehnt('abgleich.fremd')
  // 2 Sichtbar?
  const bes = T.hh ? e.hh : person
  if (T.hh) {
    const m = mitgliedschaft(s, bes, person)
    if (!m && !R.g_ohne_mitglied) throw new Abgelehnt('haushalt.kein_mitglied')
    if (m?.ruht) throw new Abgelehnt('haushalt.ruht')
  } else if (A ? A.bes !== person : T.fest && e.id !== person) throw new Abgelehnt('abgleich.fremd')
  if (T.nurLesen) throw new Error('Modellfehler: Gerät schreibt ' + e.t)
  // 3 Zeile unbekannt
  if (!A) {
    if (weg) { // erledigt. War die Zeile aber (als neue) auf eine andere übergegangen und lebt ihr Inhalt dort, ging das Löschen ins Leere
      const B = !w.probe && w.umgeleitet.get(person + K_(e)), z = B && s.zeilen[e.t].get(B)
      if (z && !z.weg && z.bes === bes && marken(z) & e.g) zaehle('Löschen ging ins Leere, der Inhalt lebt anderswo') // Ausnahme zu I2
      w.erledigt |= e.g; return { status: 'ok', zeile: null }
    }
    if (e.basis !== null && !R.g_ohne_entfernt) throw new Abgelehnt('abgleich.entfernt')
  }
  // 4 Schema, pruefen
  const uebergangen = (z) => (z.v !== e.basis && !R.g_uebergangen_ok ? { status: 'konflikt', gewinner: 'server', zeile: z } : { status: 'ok', zeile: z })
  if (sd && (sd.wert === 9 || sd.zwei === 9 || (T.liste && !passt(sd[T.liste])))) throw new Abgelehnt('abgleich.schema', A)
  if (e.t === 'position' && A && !A.weg && A.d.ek !== null && !R.g_position_offen) { // abgeschlossene Positionen sind fest
    if (weg) { zaehle('Löschen nach dem Abschluss übergangen'); w.erledigt |= e.g; return uebergangen(A) }
    if (sd.erl && dGleich(A.d, sd, false, ['ek', 'datum'])) { zaehle('Abhaken nach dem Abschluss übergangen'); return uebergangen(gutschreiben(w, A, sg, sd)) }
    throw new Abgelehnt('einkauf.abgeschlossen', A)
  }
  if (e.t === 'fuer_andere' && sd && A && sd.an !== A.d.an) { // Zielperson ist fest. Ist die gespeicherte leer (Konto gelöscht), zählt die gesendete nicht
    if (A.d.an !== null || R.g_an_leer) throw new Abgelehnt('abgleich.schema', A)
    sd = { ...sd, an: null }
  }
  if (e.t === 'fuer_andere' && sd && !A && sd.an === null) throw new Abgelehnt('abgleich.schema') // neu ohne Zielperson
  // 5 Bezüge
  if (e.t === 'notiz' && sd) {
    const r = s.zeilen.rezept.get(sd.rez)
    if (!r) throw new Abgelehnt('abgleich.bezug_fehlt', A)
    if (r.hh !== bes) throw new Abgelehnt('abgleich.fremd', A)
  }
  if (e.t === 'eintrag' && sd && sd.rez && (!A || A.d.rez !== sd.rez)) {
    const r = s.zeilen.rezept.get(sd.rez)
    if (r && !mitglied(s, r.hh, person)) {
      if (mitgliedschaft(s, r.hh, person)) zaehle('Bezug bleibt, die Mitgliedschaft ruht nur'); else { sd = { ...sd, rez: null }; zaehle('Bezug geleert') }
    }
  }
  // 6 Schlüssel
  let ziel = A, basis = e.basis, ueberSchluessel = false, vonA = false // vonA: aus der Fassung des Servers von A kam etwas dazu
  if (A && A.v === e.basis) sg |= A.gl
  if (T.schluessel && sd && !R.g_ohne_schluessel) {
    const inGeltung = (z) => !T.wo || T.wo(z), neuD = e.t === 'position' ? { ...sd, ek: A ? A.d.ek : null } : sd
    const suchen = inGeltung({ d: neuD, weg: false }) && (!A || A.weg || A.d[T.schluessel] !== sd[T.schluessel] || (!inGeltung(A) && !R.g_ohne_geltung))
    const B = suchen ? schluesselSuchen(s, e.t, bes, e.id, neuD, false) : null
    if (B) {
      if (ctx.offen.has(K_(B)) && !R.g_korb_reihenfolge) { zaehle('Treffer steht selbst im Korb'); throw { zuerst: K_(B) } }
      if (A && A.v !== e.basis && !R.g_konflikt_an_A) { // zuerst den Konflikt an A entscheiden
        if (!(zeit > A.zeit)) {
          konfliktMerken(w, A, person, { d: sd, weg, zeit, g: sg }); zaehle('Konflikt an A, Server gewinnt')
          return { status: 'konflikt', gewinner: 'server', zeile: A }
        }
        konfliktMerken(w, A, vonWem(A), A); zaehle('Konflikt an A, Gerät gewinnt')
        const mA = T.liste && !A.weg ? vereinigePassend(T, A.d, sd, R) : null
        if (mA) { const vor = sd, m = mA; sd = wiederOeffnen(w, e.t, { ...sd, [T.liste]: m.liste }, A.d, sd); vonA = m.vomServer && !R.g_von_a_still; if (m.verlorenG) konfliktMerken(w, A, person, { d: vor, weg, zeit, g: sg }) }
      }
      ziel = B; basis = null; ueberSchluessel = true; zaehle('über den Schlüssel auf eine andere Zeile'); if (!A && !w.probe) w.umgeleitet.set(person + K_(e), B.id); if (A && !A.weg) zaehle('… und die gesendete lebte')
    }
  }
  const grabstein = () => { // A wird zum Grabstein, behält ihre alten Schlüsselwerte
    if (!ueberSchluessel || !A || A.weg || R.g_ohne_grabstein) return
    if (A.d.teile) setzen(w, A, { weg: jetzt, zeit, von: person, g: 0n, gl: 0n, d: { ...A.d, teile: A.d.teile.map(x => ({ ...x, g: 0n })) } }) // Marken: der Inhalt lebt in B oder steht in abgleich_konflikt
    else setzen(w, A, { weg: jetzt, zeit, von: person, g: 0n, gl: 0n })
    zaehle('gesendete Zeile zum Grabstein')
  }
  const alt = ziel
  // Zeile einer Ablehnung, wenn der Eintrag auf B wirkt: die der gesendeten Kennung (A). g_zeile_b: die, auf die er wirkt
  const zurueckZeile = R.g_zeile_b ? alt : A
  // 7 Rechte
  if (T.darf && !R.g_ohne_darf) {
    const k = { person, rolle: mitgliedschaft(s, bes, person)?.rolle }
    if (!T.darf(alt, weg, k)) throw new Abgelehnt('haushalt.keine_rechte', zurueckZeile)
    if (ueberSchluessel && A && !A.weg && !T.darf(A, true, k)) { if (!R.g_darf_a) { zaehle('Löschen von A nicht erlaubt'); throw new Abgelehnt('haushalt.keine_rechte', zurueckZeile) } else if (!w.probe) verletzt(w, 'Z7', `${person} macht ${K_(A)} von ${A.erst} zum Grabstein, ohne sie löschen zu dürfen`) }
  }
  const mitA = (r) => (vonA ? { status: 'konflikt', gewinner: 'server', zeile: r.zeile } : r) // 4.3: Gewinnt das Gerät und kommt etwas vom Server dazu
  // 8 Gleich
  if (alt && !!alt.weg === weg && (!sd || dGleich(alt.d, sd, true, NUR_SERVER[e.t]))) { gutschreiben(w, alt, sg, sd); grabstein(); return mitA({ status: 'ok', zeile: alt }) }

  const schreiben = (d, zeitNeu, g = sg) => {
    const neuD = d ? (e.t === 'position' ? { ...d, ek: alt ? alt.d.ek : null, datum: alt ? alt.d.datum : null } : d) : alt.d
    // 10 Grenze
    if (T.grenze && !alt) { let n = 0; for (const z of s.zeilen[e.t].values()) if (z.bes === bes) n++; if (n >= T.grenze) throw new Abgelehnt('abgleich.grenze', zurueckZeile) }
    if (T.schluessel && !R.g_ohne_schluessel && schluesselSuchen(s, e.t, bes, alt ? alt.id : e.id, neuD, weg)) throw 23505
    // 11 Schreiben
    let z
    if (!alt) {
      z = { t: e.t, id: e.id, bes, strom: stromVonKurz(e.t, bes), hh: T.hh ? bes : null, d: neuD, v: 0, nr: 0, weg: null, zeit: zeitNeu, von: person, erst: person, g, gl: 0n, stand: undefined }
      schreibrecht(w, z, person); anlegen(w, z)
    } else {
      schreibrecht(w, alt, person); z = alt
      if (e.t === 'eintrag') { ctx.tage.push([bes, alt.d.tag]); if (alt.aus) { const m = s.spiegel.get(alt.aus); if (m && !w.probe) m.beruehrt = true } }
      var war = { weg: !!alt.weg }
      setzen(w, z, { d: neuD, weg: weg ? alt.weg || jetzt : null, zeit: zeitNeu, von: person, g, gl: 0n, ...(z.geliefert ? { geliefert: false } : {}) })
    }
    if (e.t === 'eintrag') ctx.tage.push([bes, z.d.tag])
    if ((sg | gListe(sd)) & w.tot & ~w.frei && !w.probe && !weg) verletzt(w, 'Z1', `${K_(e)}: Inhalt eines gelöschten Bereichs kehrt von selbst zurück`)
    // 12 Folgen in der Zeile
    if (e.t === 'fuer_andere') spiegeln(w, person, z, war || null, weg, ctx)
    if (e.t === 'bereich' && !z.weg && !z.d.an) freigabenRuhen(w, bes, z.d.name)
    return z
  }
  // 9 Konflikt
  if (!alt) return { status: 'ok', zeile: schreiben(sd, zeit) }
  if (alt.v === basis) { const z = schreiben(sd, zeit); grabstein(); return mitA({ status: 'ok', zeile: z }) }
  if (alt.weg && basis === null && !weg && (ueberSchluessel || T.fest || R.g_grabstein_immer_neu)) {
    if (ueberSchluessel || T.fest) w.erledigt |= alt.g | gListe(alt.d) | alt.gl // gelöscht, und der Tag wird danach neu benutzt
    const z = schreiben(sd, R.g_wiederbeleben_zeit ? zeit : Math.max(alt.zeit, zeit)); grabstein(); zaehle('Grabstein neu benutzt'); return mitA({ status: 'ok', zeile: z })
  }
  const mitListe = T.liste && sd && !alt.weg
  if (zeit > alt.zeit) {
    const m = mitListe && !R.g_ohne_vereinigen ? vereinigePassend(T, alt.d, sd, R) : null, x = m && T.einzeln ? jeSpalte(T, alt.d, sd, 'geraet', R) : null
    const alles = ohneVerlust(x, x?.verlorenS || m?.vomGeraet, R) // Fehlte der unterlegenen Fassung ein Text, hat sie ihn vielleicht herausgenommen
    if (!alles) konfliktMerken(w, alt, vonWem(alt), alt)
    if ((m?.verlorenG || x?.verlorenG) && !R.g_ohne_zweiten_konflikt) konfliktMerken(w, alt, person, { d: sd, weg, zeit, g: sg })
    const neu = m ? wiederOeffnen(w, e.t, { ...sd, ...x?.d, [T.liste]: m.liste }, alt.d, sd) : sd, vomServer = m?.vomServer || (!!x && !dGleich(neu, sd))
    const z = schreiben(neu, zeit, alles ? sg | alt.g | alt.gl : sg); grabstein(); zaehle('Gerät gewinnt')
    return mitA({ status: 'konflikt', gewinner: vomServer ? 'server' : 'geraet', zeile: z })
  }
  const m = mitListe && !R.g_ohne_vereinigen ? vereinigePassend(T, alt.d, sd, R) : null, x = m && T.einzeln ? jeSpalte(T, alt.d, sd, 'server', R) : null
  const alles = ohneVerlust(x, x?.verlorenG || m?.vomServer, R)
  if (!alles) konfliktMerken(w, alt, person, { d: sd || alt.d, weg, zeit, g: sg }); zaehle('Server gewinnt')
  if (x) {
    if (x.verlorenS && !R.g_ohne_zweiten_konflikt) konfliktMerken(w, alt, vonWem(alt), alt)
    const d = { ...alt.d, ...x.d, [T.liste]: m.liste }, g = alles ? sg : 0n
    if (dGleich(d, alt.d)) setzen(w, alt, { d, g: alt.g | g, gl: alt.gl | (alles ? sg | gListe(sd) : 0n) }, 'still')
    else { schreibrecht(w, alt, person); setzen(w, alt, { d, von: person, g: alt.g | alt.gl | g, gl: 0n }); zaehle('Spalten vom Gerät') }
  } else if (m) {
    if (m.vomGeraet) {
      if (m.verlorenS && !R.g_ohne_zweiten_konflikt) konfliktMerken(w, alt, vonWem(alt), alt)
      schreibrecht(w, alt, person); setzen(w, alt, { d: wiederOeffnen(w, e.t, { ...alt.d, [T.liste]: m.liste }, alt.d, sd), von: person })
    }
  }
  grabstein()
  return { status: 'konflikt', gewinner: 'server', zeile: alt }
}
/** Mit einzeln: Steht alles aus der unterlegenen Fassung in der neuen, kommt sie nicht unter die Konflikte. */
function ohneVerlust(x, verloren, R) { const alles = !!x && !verloren && !R.g_konflikt_immer; if (alles) zaehle('Konflikt ohne Verlust'); return alles }
/** Ausschalten lässt alle Freigaben des Bereichs ruhen, bis die Person sie bestätigt. */
function freigabenRuhen(w, p, name) {
  if (name !== 'essen' || w.R.g_ohne_ruhen) return // im Modell gibt es nur Freigaben zum Eintragen, Bereich essen
  for (const [k, f] of w.s.freigaben) if (k.startsWith(p + '>') && !f.ruht) { w.j?.push([f, { ...f }]); f.ruht = true; zaehle('Freigabe ruht (Bereich aus)') }
}
/** Gleicher Inhalt: nichts geschrieben, nur die Nachverfolgung der Eingaben (gl: Marken, die jemand mit dieser Version nicht kennt). */
function gutschreiben(w, z, g, d) {
  let neu = z.d
  if (d?.teile) neu = { ...z.d, teile: z.d.teile.map(x => { const y = d.teile.find(y => y.k === x.k); return y && y.g & ~x.g ? { ...x, g: x.g | y.g } : x }) }
  if (d?.texte) neu = { ...z.d, texte: z.d.texte.map(x => { const y = d.texte.find(y => y.k === x.k); return y && y.g & ~x.g ? { ...x, g: x.g | y.g } : x }) }
  if (d?.m) neu = { ...neu, m: Object.fromEntries(Object.keys({ ...neu.m, ...d.m }).map(k => [k, (neu.m[k] || 0n) | (d.m[k] || 0n)])) }
  setzen(w, z, { g: z.g | g, gl: z.gl | g | gListe(d), d: neu }, 'still')
  return z
}

/** danach (Abschnitt 4): die Tagessumme betroffener Tage. Schreibt nur, wenn sich ein Wert ändert. */
export function danach(w, tage) {
  const je = new Map(); for (const [p, tag] of tage) { if (!je.has(p)) je.set(p, new Set()); je.get(p).add(tag) } // je Person einmal, Tage der Reihe nach
  for (const [p, liste] of je) for (const tag of [...liste].sort((a, b) => a - b)) {
    let n = 0; for (const z of w.s.zeilen.eintrag.values()) if (z.bes === p && !z.weg && z.d.tag === tag) n += z.d.wert
    let da = null; for (const z of w.s.zeilen.summe.values()) if (z.bes === p && z.d.tag === tag) da = z
    if (da ? da.d.wert === n : !n) continue
    if (da) setzen(w, da, { d: { tag, wert: n } }); else anlegen(w, { t: 'summe', id: 't' + (++w.kennung), bes: p, strom: 'ich:' + p, hh: null, d: { tag, wert: n }, v: 0, nr: 0, weg: null, zeit: w.jetzt, von: null, erst: null, g: 0n, gl: 0n })
    zaehle('Tagessumme')
  }
}

// ---------- 3.4 ----------
/** Prüfsumme eines gesendeten Eintrags (alles außer den Marken des Modells). */
function pruefsumme(e) {
  let x = `${e.basis}|${e.hh}|${e.zeit}|${e.weg}`
  if (e.d) for (const k in e.d) { const v = e.d[k]; if (k === 'm') continue; x += '|' + k + '='; if (k === 'am') x += JSON.stringify(Object.entries(v).sort()); else if (k === 'teile' || k === 'texte') for (const y of v) x += `${y.k}/${y.menge}/${y.am}/${y.weg},`; else x += v }
  return x
}
const merken = (r, ps) => ({ ps, status: r.status, gewinner: r.gewinner, zid: r.zeile?.id, v: r.zeile?.v })
function nochmal(w, person, e, m) {
  zaehle('Eintrag wiederholt')
  if (TAB[e.t].hh) { const x = mitgliedschaft(w.s, e.hh, person); if (x?.ruht) w.ruhteBeimWiederholen.add(person + K_(e)); if (!x || x.ruht) return { t: e.t, id: e.id, status: 'abgelehnt', fehler: x ? 'haushalt.ruht' : 'haushalt.kein_mitglied', zeile: null } }
  if (!m.zid) return { t: e.t, id: e.id, status: m.status, gewinner: m.gewinner, zeile: null }
  const z = w.s.zeilen[e.t].get(m.zid), A = m.zid !== e.id && w.s.zeilen[e.t].get(e.id)
  if (A && !A.weg) zaehle('umgeleitet, die gesendete lebt wieder')
  if (!z || z.v !== m.v) return { t: e.t, id: e.id, status: 'konflikt', gewinner: 'server', zeile: z ? ausgabe(z) : null }
  return { t: e.t, id: e.id, status: m.status, gewinner: m.gewinner, zeile: ausgabe(z) }
}

export function korbSchreiben(w, person, aend, anfrage) {
  const s = w.s, R = w.R, erg = new Array(aend.length), eigenesJ = !w.j; if (eigenesJ) w.j = []
  const mk = person + '!' + anfrage, alt = R.g_ohne_anfrage ? null : s.anfragen.get(mk)
  const reihe = aend.map((e, i) => ({ e, i, m: alt?.erg.get(K_(e)) })).sort((a, b) => RANG[a.e.t] - RANG[b.e.t] || a.i - b.i)
  const offen = new Map(), ctx = { offen, tage: [] }, neu = new Map()
  for (const x of reihe) {
    if (x.m && (x.e.nachsehen || x.m.status === 'unbekannt' || x.m.ps === pruefsumme(x.e))) erg[x.i] = nochmal(w, person, x.e, x.m)
    // Aufgegeben: Das Gerät will nur wissen, ob der Eintrag ausgeführt ist. Er ist es nicht und wird es auch nicht mehr
    else if (x.e.nachsehen) { erg[x.i] = { t: x.e.t, id: x.e.id, status: 'unbekannt', zeile: null }; neu.set(K_(x.e), { ps: null, status: 'unbekannt' }); zaehle('nachgesehen: nicht ausgeführt') } else offen.set(K_(x.e), x)
  }
  const eins = ({ e, i }) => {
    offen.delete(K_(e)) // ab jetzt an der Reihe
    if (!w.probe && !alt?.erg.has(K_(e)) && w.gesehen.has(mk + K_(e)) && !R.o_streng) { w.frei |= e.g | gListe(e.d); zaehle('vergessene anfrage kommt noch einmal') } // Z1 gilt nur, solange der Server die anfrage kennt
    let r = null; const vorher = [s.folge, s.konflikte.length]
    for (let versuch = 0; !r;) {
      const sp = [w.j.length, s.konflikte.length, w.erledigt], tage = ctx.tage.length
      try { r = eintragSchreiben(w, person, e, ctx) } catch (err) {
        if (err instanceof Verletzung) throw err
        zurueck(w, ...sp); ctx.tage.length = tage
        if (err?.zuerst) { eins(offen.get(err.zuerst)); continue }
        if (err === 23505) { zaehle('23505'); if (!R.g_ohne_grabstein) verletzt(w, 'Z3', `${K_(e)}: Der Schlüssel ist trotz Suche belegt (nacheinander ausgeführt darf das nie vorkommen)`); if (!versuch++) continue; r = { status: 'abgelehnt', fehler: 'abgleich.schluessel', zeile: s.zeilen[e.t].get(e.id) || null } } else if (err instanceof Abgelehnt) r = { status: 'abgelehnt', fehler: err.fehler, zeile: err.zeile }; else throw err
        zaehle('abgelehnt ' + r.fehler)
      }
    }
    const ps = pruefsumme(e)
    if (r.status !== 'abgelehnt' && (r.zeile || R.g_merkt_alles)) neu.set(K_(e), merken(r, ps)) // 3.4: nur nicht abgelehnte, die eine Zeile ergaben
    if (r.status !== 'abgelehnt' && r.zeile && !w.probe) { // I5 auch über verschiedene anfrage: Derselbe Eintrag, schon einmal ausgeführt, darf nichts mehr bewirken
      const k = String(anfrage).split('.')[0] + '|' + K_(e) + '|' + ps + '|' + e.rev // je Gerät; rev: dieselbe Eingabe, nicht nur derselbe Inhalt zur selben Minute
      if (w.ausgefuehrt.has(k) && (s.folge !== vorher[0] || s.konflikte.length !== vorher[1])) {
        if (!s.anfragen.get(person + '!' + w.ausgefuehrt.get(k))?.erg.has(K_(e)) && !R.o_streng) zaehle('vergessene anfrage noch einmal ausgeführt'); else if (w.ruhteBeimWiederholen.has(person + K_(e))) zaehle('ausgeführt, Antwort verloren, dann ruhte die Mitgliedschaft: noch einmal ausgeführt') // hingenommen
        else verletzt(w, 'I5x', `${K_(e)} wurde zweimal ausgeführt (anfrage ${w.ausgefuehrt.get(k)} und ${anfrage})`)
      }
      w.ausgefuehrt.set(k, anfrage)
    }
    erg[i] = { t: e.t, id: e.id, status: r.status, gewinner: r.gewinner, fehler: r.fehler, zeile: r.zeile ? ausgabe(r.zeile) : null }
  }
  for (const x of reihe) if (offen.has(K_(x.e))) eins(x)
  danach(w, ctx.tage)
  if (neu.size && !w.probe) { const a = alt || { person, am: w.jetzt, erg: new Map() }; for (const [k, m] of neu) a.erg.set(k, m); s.anfragen.set(mk, a) }
  if (eigenesJ) w.j = null
  return erg
}

// ---------- Lesen ----------
function lesen(w, person, req) {
  const s = w.s, R = w.R, aus = [], offen = []
  for (const q of req.stroeme) {
    if (!sichtbarerStrom(s, q.strom, person)) continue // auch ruhende Mitgliedschaft
    const eigen = s.bereinigt.get(q.strom) || 0, bis = R.g_neu_ab_einzeln ? eigen : Math.max(eigen, s.neu_ab)
    if (q.seit > 0 && ((q.seit < bis && q.bereinigt < bis) || (R.g_neu_ab_einzeln && q.seit < s.neu_ab)) && !R.g_ohne_voll) { aus.push({ strom: q.strom, aenderungen: [], stand: 0, mehr: false, voll: true, bereinigt: bis, laden_bis: 0 }); zaehle('voll'); continue }
    let hoechste = 0
    const alle = []
    for (const t of JE_STROM[artVon(q.strom)]) for (const z of s.zeilen[t].values()) if (z.strom === q.strom) { if (z.nr > hoechste) hoechste = z.nr; if (z.nr > q.seit) alle.push(z) }
    const laden_bis = q.laden_bis || (q.seit === 0 ? hoechste : 0)
    const kand = alle.filter(z => {
      const ab = FENSTER[z.t] === undefined ? undefined : req.fenster_ab[z.t], tag = tagVon(z)
      if (ab === undefined || (tag === null && !R.g_ohne_tag_weg)) return true
      return !((R.g_ohne_laden_bis || z.nr <= laden_bis) && tag < ab)
    }).sort((a, b) => a.nr - b.nr)
    offen.push({ q, bis, hoechste, laden_bis, kand, n: 0 })
  }
  if (offen.length) { // 3.1: jeder ein n-tel (mindestens eine Zeile), der Rest reihum
    const teil = Math.max(1, Math.floor(w.seite / offen.length))
    let rest = w.seite
    for (const o of offen) { o.n = Math.min(teil, o.kand.length); rest -= o.n }
    for (let lauf = true; rest > 0 && lauf;) { lauf = false; for (const o of offen) if (rest > 0 && o.n < o.kand.length) { o.n++; rest--; lauf = true } }
    for (const o of offen) {
      const seite = o.kand.slice(0, o.n), mehr = o.n < o.kand.length
      if (mehr) zaehle('mehr')
      aus.push({ strom: o.q.strom, aenderungen: seite.map(ausgabe), stand: mehr && !R.g_stand_zu_hoch ? seite.at(-1).nr : Math.max(o.q.seit, R.g_stand_ohne_bereinigt ? 0 : o.bis, o.hoechste), mehr, laden_bis: o.laden_bis, voll: false, bereinigt: o.bis })
    }
  }
  return aus
}

export function abgleich(w, person, req) {
  if (req.aend.length && !req.anfrage) throw new Error('Modellfehler: anfrage fehlt')
  const alt = w.s.anfragen.get(person + '!' + req.anfrage)?.erg
  for (const e of req.aend) if (!e.nachsehen) { // ohne Inhalt nimmt niemand Anstoß
    const art = w.gift.get(K_(e))
    if (art === 403 && !w.gesehen.has(person + '!' + req.anfrage + K_(e))) { zaehle('403'); throw { status: 403 } } // vor dem Server abgewiesen, nichts ausgeführt
    if (art === 500 && (alt?.get(K_(e))?.status ?? 'abgelehnt') === 'abgelehnt') { zaehle('500'); throw { status: 500 } } // Transaktion zurück
  }
  const fertig = req.aend.length ? w.spur?.('schreiben', { person, aend: req.aend, anfrage: req.anfrage }) : null
  const ergebnisse = req.aend.length ? korbSchreiben(w, person, req.aend, req.anfrage) : []
  fertig?.({ ergebnisse })
  for (const e of req.aend) if (!e.nachsehen) w.gesehen.add(person + '!' + req.anfrage + K_(e))
  if (req.aend.length) w.nachSchreiben?.(person, req, ergebnisse)
  if (w.zwischen) { const f = w.zwischen; w.zwischen = null; f() } // zwischen Festschreiben und Lesen
  const gelesen = w.spur?.('lesen', { person, anfrage: req.anfrage, stroeme: req.stroeme, fenster_ab: req.fenster_ab })
  const s = w.s, stroeme = lesen(w, person, req)
  // 2.3: Die Zeilen in ergebnisse kommen aus demselben Schnappschuss. Wörtlich gilt die Regel aus 3.4 (konflikt, gewinner server) auch für Ablehnungen
  if (!w.R.g_ergebnis_schnappschuss) ergebnisse.forEach((r) => {
    if (!r.zeile) { const z = r.status === 'abgelehnt' && s.zeilen[r.t].get(r.id); if (z && (z.hh ? mitglied(s, z.hh, person) : z.bes === person)) { r.zeile = ausgabe(z); zaehle('Ergebnis im Schnappschuss doch sichtbar') } return }
    const z = s.zeilen[r.t].get(r.zeile.id)
    if (r.zeile.hh && r.status !== 'abgelehnt' && !mitglied(s, r.zeile.hh, person)) { zaehle('Ergebnis im Schnappschuss nicht mehr sichtbar'); Object.assign(r, { status: 'abgelehnt', fehler: mitgliedschaft(s, r.zeile.hh, person) ? 'haushalt.ruht' : 'haushalt.kein_mitglied', gewinner: undefined, zeile: null }); return } // 3.4: „sofern die Person sie noch sehen darf (sonst wie Abschnitt 4, Schritt 2)“
    if (r.status === 'abgelehnt') { r.zeile = z && (!z.hh || mitglied(s, z.hh, person)) ? ausgabe(z) : null; return } // eine Ablehnung bleibt eine, nur die Zeile ist die von jetzt
    if (z && z.v === r.zeile.v) { r.zeile = ausgabe(z); return }
    zaehle('Ergebnis im Schnappschuss schon anders')
    r.status = 'konflikt'; r.gewinner = 'server'; r.zeile = z && (!z.hh || mitglied(s, z.hh, person)) ? ausgabe(z) : null
  })
  const haushalte = [...s.haushalte].filter(([h]) => mitgliedschaft(s, h, person)).map(([h, x]) => {
    const m = x.mitglieder.get(person)
    return m.ruht ? { id: h, ruht: true, mitglieder: [] } : { id: h, ruht: false, rolle: m.rolle, mitglieder: [...x.mitglieder.keys()].filter(p => mitglied(s, h, p)).map(p => ({ id: p, darf: erlaubt(s, person, p) })) }
  })
  gelesen?.({ ergebnisse, stroeme, haushalte })
  return { ergebnisse, stroeme, haushalte, folge: s.folge, epoche: w.epoche }
}

// ---------- Abschnitt 8 ----------
const entfernen = (w, z) => { w.s.zeilen[z.t].delete(z.id); w.s.bereinigt.set(z.strom, Math.max(w.s.bereinigt.get(z.strom) || 0, z.nr)) }
const marken = (z) => z.g | gListe(z.d) | z.gl
function aufraeumen_(w) {
  const s = w.s, R = w.R, jetzt = w.jetzt
  for (const t of REIHE) for (const z of [...s.zeilen[t].values()]) if (z.weg && z.weg < jetzt - GRAB && !TAB[t].fest) { // feste Kennung: bleibt liegen
    if (t === 'fuer_andere' && !R.g_fa_entfernen) { if (z.d.wert !== null) { w.erledigt |= marken(z); setzen(w, z, { d: { an: R.g_fa_an_leer ? null : z.d.an, tag: null, wert: null }, zv: null, g: 0n, gl: 0n }); zaehle('fuer_andere geleert') } continue }
    w.erledigt |= marken(z); entfernen(w, z); zaehle('Zeile entfernt')
  }
  for (const z of [...s.zeilen.notiz.values()]) if (!z.weg && !s.zeilen.rezept.has(z.d.rez)) {
    if (R.g_notiz_entfernen) { w.erledigt |= marken(z); entfernen(w, z) } else setzen(w, z, { weg: jetzt }); zaehle('Notiz ohne Rezept')
  }
  for (const t of ['artikel', 'position']) for (const z of s.zeilen[t].values()) {
    if (!z.d.teile.some(x => x.weg && x.am < jetzt - GRAB)) continue
    for (const x of z.d.teile) if (x.weg && x.am < jetzt - GRAB) w.erledigt |= x.g
    setzen(w, z, { d: { ...z.d, teile: z.d.teile.filter(x => !(x.weg && x.am < jetzt - GRAB)) } }, R.g_weg_ohne_nummer ? 'still' : R.g_weg_mit_version ? 'inhalt' : 'nummer'); zaehle('Element entfernt')
  }
  for (const [k, a] of s.anfragen) if (a.am < jetzt - (R.g_anfrage_kurz ? GRAB : ANFRAGE)) { s.anfragen.delete(k); zaehle('anfrage nach 400 Tagen vergessen') }
  for (const p of s.personen) { const da = [...s.anfragen].filter(([, a]) => a.person === p).sort((a, b) => a[1].am - b[1].am); for (const [k] of da.slice(0, Math.max(0, da.length - w.maxAnfragen))) { s.anfragen.delete(k); zaehle('anfrage über der Grenze vergessen') } }
  const KONFLIKTE = w.maxKonflikte, jeP = new Map(); for (const k of s.konflikte) jeP.set(k.person, (jeP.get(k.person) || 0) + 1)
  s.konflikte = s.konflikte.filter(k => { const n = jeP.get(k.person); if (k.am >= jetzt - KONFLIKT && n <= KONFLIKTE) return true; if (n > KONFLIKTE) zaehle('Konflikt über der Grenze'); jeP.set(k.person, n - 1); w.erledigt |= k.g; return false })
  for (const [h, x] of [...s.haushalte]) if (!x.mitglieder.size && x.aufgeloest < jetzt - GRAB) haushaltLoeschen(w, h)
}
function haushaltLoeschen(w, h) {
  const s = w.s
  s.haushalte.delete(h); zaehle('Haushalt gelöscht')
  for (const t of JE_STROM.h) for (const z of [...s.zeilen[t].values()]) if (z.hh === h) { w.erledigt |= marken(z); s.zeilen[t].delete(z.id) }
  s.konflikte = s.konflikte.filter(k => { if (k.strom !== 'h:' + h) return true; w.erledigt |= k.g; return false })
}
/** Ein Verwalter leert den Papierkorb endgültig. */
function papierkorbLeeren_(w, h) {
  for (const t of JE_STROM.h) for (const z of [...w.s.zeilen[t].values()]) if (z.hh === h && z.weg) { w.erledigt |= marken(z); entfernen(w, z); zaehle('Papierkorb geleert') }
}
/** Fehlende Nährstoffe ergänzen: neue Nummer, keine neue Version (Abschnitt 1). */
function ergaenzen_(w, r) {
  let n = 0
  for (const z of w.s.zeilen.eintrag.values()) if (!z.weg && z.d.nw === null && (n++ + Math.floor(r * 3)) % 3 < 2) { setzen(w, z, { d: { ...z.d, nw: 1 } }, w.R.g_ergaenzen_mit_version ? 'inhalt' : 'nummer'); zaehle('Nährstoffe ergänzt') }
}
function bereichLoeschen_(w, p, b, wieder = false) {
  const s = w.s, je = new Map()
  let g = 0n, n = 0, lebend = 0n
  for (const t of BEREICHE[b]) for (const z of [...s.zeilen[t].values()]) if (z.bes === p) {
    g |= marken(z); n++; if (!z.weg && !TAB[t].fest) lebend |= marken(z); je.set(z.strom, Math.max(je.get(z.strom) || 0, z.nr)); s.zeilen[t].delete(z.id)
    if (z.aus && s.spiegel.has(z.aus)) s.spiegel.get(z.aus).beruehrt = true
  }
  s.konflikte = s.konflikte.filter(k => { if (k.person !== p || !BEREICHE[b].includes(k.t)) return true; g |= k.g; return false })
  w.erledigt |= g
  if (wieder) return
  if (!w.R.g_bereinigt_bereich) for (const [strom, nr] of je) s.bereinigt.set(strom, Math.max(s.bereinigt.get(strom) || 0, w.R.g_bereich_hoechste ? nr : ++s.folge)) // eine neue Nummer
  w.tot |= lebend // Z1: Inhalt lebender Zeilen darf nicht von selbst zurückkommen (feste Kennungen ausgenommen: Die Person kann sie neu angelegt haben)
  s.geloeschteBereiche.set(p + '|' + b, w.jetzt); w.geloescht.set(p + '|' + b, w.jetzt); w.epoche++; if (n) zaehle('Bereich gelöscht')
}
/** Lieferung vom Handy: die letzten Tage einer Quelle, je Tag eine Zeile. Schreibt als Verbindung, nicht als Person. */
function lieferung_(w, p, tage, wert) {
  const s = w.s, R = w.R
  if (!bereichAn(s, p, 'bewegung')) { zaehle('Lieferung verworfen (Bereich aus)'); return }
  const geloescht = s.geloeschteBereiche.get(p + '|bewegung'), abTag = geloescht === undefined || R.g_lieferung_frei ? -Infinity : Math.floor(geloescht / TAG)
  for (const [i, tag] of tage.entries()) {
    if (tag < abTag) { zaehle('Lieferung für einen Tag vor dem Löschen übergangen'); continue }
    const d = { sl: tag + '/uhr', tag, quelle: 'uhr', wert: wert + (i % 2) }, da = schluesselSuchen(s, 'tageswert', p, null, d, false)
    if (!da) anlegen(w, { t: 'tageswert', id: 'l' + (++w.kennung), bes: p, strom: 'ich:' + p, hh: null, d, v: 0, nr: 0, weg: null, zeit: w.jetzt, von: null, erst: null, g: 0n, gl: 0n, geliefert: true })
    else if (da.weg || da.d.wert !== d.wert) { w.erledigt |= marken(da); setzen(w, da, { d, weg: null, zeit: w.jetzt, von: null, g: 0n, gl: 0n, geliefert: true }) } else continue
    zaehle('Lieferung geschrieben')
  }
}
/** Ein Verwalter entfernt jemanden und löscht das von ihm Angelegte (Grabsteine). */
function angelegtesLoeschen_(w, h, p) {
  for (const t of JE_STROM.h) for (const z of w.s.zeilen[t].values()) if (z.hh === h && z.erst === p && !z.weg) { setzen(w, z, { weg: w.jetzt, g: z.g | gListe(z.d) }); zaehle('Angelegtes gelöscht') }
}
function austritt_(w, h, p) {
  const s = w.s, x = s.haushalte.get(h)
  x.mitglieder.delete(p); w.epoche++; zaehle('Austritt')
  s.konflikte = s.konflikte.filter(k => { if (k.strom !== 'h:' + h || k.person !== p) return true; w.erledigt |= k.g; return false })
  for (const y of s.personen) if (y !== p && ![...s.haushalte.keys()].some(h => mitgliedschaft(s, h, y) && mitgliedschaft(s, h, p))) { s.freigaben.delete(y + '>' + p); s.freigaben.delete(p + '>' + y) } // eine ruhende Mitgliedschaft zählt hier
  if (!x.mitglieder.size) { x.aufgeloest = w.jetzt; x.von = p; zaehle('Haushalt aufgelöst') } else if (![...x.mitglieder.values()].some(m => m.rolle === 'verwalter')) ([...x.mitglieder.values()].find(m => !m.ruht) ?? x.mitglieder.values().next().value).rolle = 'verwalter'
}
function kontoLoeschen_(w, p) {
  const s = w.s
  // 2: Verweise leeren, ohne neue Nummer
  for (const t of REIHE) for (const z of s.zeilen[t].values()) {
    if (z.erst === p) z.erst = null
    if (z.von === p) z.von = null
    if (t === 'fuer_andere' && z.d.an === p) setzen(w, z, { d: { ...z.d, an: null }, ziel: null, zv: null, stand: 'uebernommen' }, 'still')
  }
  s.konflikte = s.konflikte.map(k => (k.t === 'fuer_andere' && k.d.an === p ? { ...k, d: { ...k.d, an: null } } : k)) // auch in unterlegenen Fassungen
  // 3 und 4
  for (const [h, x] of s.haushalte) if (x.mitglieder.has(p)) austritt_(w, h, p)
  for (const [h, x] of [...s.haushalte]) if (!x.mitglieder.size && x.von === p) haushaltLoeschen(w, h) // sofort gelöscht statt aufgelöst, auch früher verlassene
  for (const [k, a] of s.anfragen) if (a.person === p) s.anfragen.delete(k)
  for (const t of REIHE) for (const z of [...s.zeilen[t].values()]) if (z.bes === p) { w.erledigt |= marken(z); s.zeilen[t].delete(z.id) }
  s.konflikte = s.konflikte.filter(k => { if (k.person !== p) return true; w.erledigt |= k.g; return false })
  for (const f of [...s.freigaben.keys()]) if (f.startsWith(p + '>') || f.endsWith('>' + p)) s.freigaben.delete(f)
  s.personen = s.personen.filter(x => x !== p); w.epoche++; zaehle('Konto gelöscht')
}
/** Einkauf abschließen: alle erledigten Positionen in einem Schritt. */
function abschliessen_(w, h, p) {
  const s = w.s, ek = 'k' + (++w.kennung), datum = Math.floor(w.jetzt / TAG)
  for (const z of s.zeilen.position.values()) if (z.hh === h && !z.weg && z.d.ek === null && z.d.erl) { setzen(w, z, { d: { ...z.d, ek, datum }, von: p }); zaehle('abgeschlossen') }
}
/** mitStand: Rechte aus dem jetzigen Stand; sonst neuer Server: einfache Mitglieder und Freigaben ruhen. */
export function zurueckspielen(w, sicherung, am, mitStand) {
  const alt = w.s, neu = kopieServer(sicherung)
  neu.folge = alt.folge + 1000; neu.neu_ab = neu.folge
  w.s = neu; w.epoche++; zaehle(mitStand ? 'zurückgespielt mit jetzigem Stand' : 'zurückgespielt ohne jetzigen Stand')
  if (mitStand) {
    neu.haushalte = alt.haushalte; neu.freigaben = alt.freigaben; neu.geloeschteBereiche = alt.geloeschteBereiche
    const fort = neu.personen.filter(p => !alt.personen.includes(p)); neu.personen = alt.personen
    neu.zeilen.bereich = new Map([...alt.zeilen.bereich].map(([k, z]) => { const nr = ++neu.folge; return [k, { ...z, nr, v: nr }] })) // bereich_einstellung zählt als Recht, neue Nummern
    neu.neu_ab = neu.folge
    for (const k of alt.konflikte) if (k.t === 'bereich') w.erledigt |= k.g // die Zeile gilt weiter, ihre unterlegenen Fassungen kommen aus der Sicherung (Ausnahme zu I2)
    for (const [k, zeit] of neu.geloeschteBereiche) if (zeit >= am) bereichLoeschen_(w, ...k.split('|'), true)
    const leer = (x) => { if (!alt.haushalte.has(x)) { for (const t of JE_STROM.h) for (const z of [...neu.zeilen[t].values()]) if (z.hh === x) neu.zeilen[t].delete(z.id); neu.konflikte = neu.konflikte.filter(k => k.strom !== 'h:' + x) } }
    for (const x of sicherung.haushalte.keys()) leer(x)
    for (const p of fort) for (const t of REIHE) for (const z of [...neu.zeilen[t].values()]) { if (z.bes === p) neu.zeilen[t].delete(z.id); if (z.von === p) z.von = null; if (z.erst === p) z.erst = null; if (t === 'fuer_andere' && z.d.an === p) Object.assign(z, { d: { ...z.d, an: null }, ziel: null, zv: null, stand: 'uebernommen' }) }
    for (const [k, a] of neu.anfragen) if (fort.includes(a.person)) neu.anfragen.delete(k)
    neu.konflikte = neu.konflikte.filter(k => !fort.includes(k.person) && (!k.strom.startsWith('h:') || mitgliedschaft(neu, k.strom.slice(2), k.person)))
  } else {
    for (const f of neu.freigaben.values()) f.ruht = true
    w.ja.clear(); w.geloescht = new Map(neu.geloeschteBereiche); w.tot = 0n
    for (const x of neu.haushalte.values()) for (const m of x.mitglieder.values()) if (m.rolle !== 'verwalter') m.ruht = true
  }
}

/** Z4: Nach dem Löschen eines Bereichs legt keine Lieferung mehr etwas für frühere Tage an. */
export function pruefeLieferung(w) {
  for (const z of w.s.zeilen.tageswert.values()) if (z.geliefert && !z.weg) { const am = w.geloescht.get(z.bes + '|bewegung'); if (am !== undefined && z.d.tag < Math.floor(am / TAG)) verletzt(w, 'Z4', `${z.id} von ${z.bes} (Tag ${z.d.tag}) kam nach dem Löschen des Bereichs (Tag ${Math.floor(am / TAG)}) durch eine Lieferung zurück`) }
}
/** I7 */
export function pruefeSchluessel(w) {
  for (const t of REIHE) if (TAB[t].liste) for (const z of w.s.zeilen[t].values()) if (!passt(z.d[TAB[t].liste])) verletzt(w, 'Z8', `${t} ${z.id}: Liste passt nicht zum Schema`)
  for (const t of REIHE) {
    const T = TAB[t]; if (!T.schluessel) continue
    const da = new Set()
    for (const z of w.s.zeilen[t].values()) { if (T.wo && !T.wo(z)) continue; const k = z.bes + '|' + z.d[T.schluessel]; if (da.has(k)) verletzt(w, 'I7', `${t} doppelt: ${k}`); da.add(k) }
  }
  const da = new Set()
  for (const z of w.s.zeilen.summe.values()) { const k = z.bes + '|' + z.d.tag; if (da.has(k)) verletzt(w, 'I7', `summe doppelt: ${k}`); da.add(k) }
}
export { marken, anlegen as anlegenRoh }

/** Jeder Vorgang am Server geht durch die Spur, damit der Vergleich ihn am echten Server nachholen kann. */
const mitSpur = (art, fn, angaben = () => ({})) => (w, ...a) => { const fertig = w.spur?.(art, angaben(...a)), r = fn(w, ...a); fertig?.({}); return r }
export const aufraeumen = mitSpur('aufraeumen', aufraeumen_)
export const austritt = mitSpur('austritt', austritt_, (haushalt, person) => ({ haushalt, person }))
export const kontoLoeschen = mitSpur('konto', kontoLoeschen_, (person) => ({ person }))
export const papierkorbLeeren = mitSpur('papierkorb', papierkorbLeeren_, (haushalt) => ({ haushalt }))
export const ergaenzen = mitSpur('zeilen', ergaenzen_)
export const lieferung = mitSpur('zeilen', lieferung_)
export const angelegtesLoeschen = mitSpur('zeilen', angelegtesLoeschen_)
export const abschliessen = mitSpur('zeilen', abschliessen_)
export const bereichLoeschen = mitSpur('bereich_loeschen', bereichLoeschen_, (person, bereich) => ({ person, bereich }))
