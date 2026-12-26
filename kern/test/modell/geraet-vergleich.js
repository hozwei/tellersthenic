// Führt einen zufälligen Ablauf des Modells am echten Gerät aus (web/speicher.js, web/geraet.js mit nachgebautem IndexedDB) und vergleicht nach jedem
// Vorgang, was es senden will und was auf dem Gerät liegt. Hält das Modell seine Bedingungen und stimmt jeder Schritt überein, hält sie auch das Gerät.
//
// Der Ablauf läuft zuerst ganz im Modell und schreibt je Gerät eine Spur mit den Antworten des Servers; dann holt das Gerät sie nach, eines nach dem
// anderen. Die Bedingungen, die sich am Gerät selbst ablesen lassen (I2, I3, I9), prüft pruefen() zusätzlich an dem, was wirklich in den Ablagen steht.
import { idbNachbau } from '../idb.js'
import { fachSetzen } from '../../web/fach.js'
import { MARKE } from '../../../marke.js'
import { FENSTER, TAB } from './server.js'
import { ausfuehren, rahmen, schritteBauen } from './lauf.js'
import { einstellung, uhr } from './geraet.js'
import { fach as modell } from './fach.js'

process.env.TZ = 'UTC'
const merker = new Map()
globalThis.localStorage = { getItem: (k) => merker.get(k) ?? null, setItem: (k, w) => { merker.set(k, String(w)) }, removeItem: (k) => { merker.delete(k) } }
const s = await import('../../web/speicher.js'), g = await import('../../web/geraet.js')

export class Abweichung extends Error {}
const NULLPUNKT = Date.UTC(2020, 0, 1), echteUhr = Date.now
const tagText = (n) => (n === null || n === undefined ? null : new Date(NULLPUNKT + n * 86400_000).toISOString().slice(0, 10))
const zeitText = (min) => new Date(NULLPUNKT + min * 60_000).toISOString()
const tabelleVon = (t) => (t === 'bereich' ? 'bereich_einstellung' : t)

/** Inhalt des Modells → daten einer Zeile, ohne die Marken seiner Nachverfolgung. */
const daten = (t, d, stand) => (!d ? null : t === 'bereich' ? { bereich: d.name, an: d.an } : { ...Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'm').map(([k, v]) => k === 'am' ? ['gesetzt', Object.fromEntries(Object.entries(v).map(([n, x]) => [n, new Date(NULLPUNKT + x).toISOString()]))] : [k, k === 'tag' || k === 'datum' ? tagText(v) : k === 'teile' ? v.map(({ k, menge, am, weg }) => ({ k, menge, am, weg: !!weg })) : k === 'texte' ? v.map(x => x.k) : v])), ...(t === 'fuer_andere' ? { stand: stand ?? null } : {}) })
const vomServer = (z) => z && { tabelle: tabelleVon(z.t), id: z.id, haushalt_id: z.hh, version: z.v, aenderung_nr: z.nr, geloescht: z.weg, geaendert_geraet: zeitText(z.zeit), ...(z.hh ? { erstellt_von: z.erst, geaendert_von: z.von } : {}), daten: z.weg ? null : daten(z.t, z.d, z.stand) }
const version = (v) => (v === -1 ? 0 : v || null)

/** Läuft im Modell und ergibt je Gerät die Spur: [{art, jetzt, …, nachher}]. */
export function spurAufzeichnen(saat, schritte, R = {}, nur = null) {
  const spuren = []
  const verletzt = ausfuehren(nur ?? schritteBauen(saat, schritte), R, { ...rahmen(saat), gspur: (w) => (ger, art, a) => {
    let spur = spuren.findLast(x => x.name === ger.name)
    if (art === 'neu') spuren.push(spur = { name: ger.name, person: ger.person, schalter: ger.schalter, nr: ger.nr, teil: einstellung.teil, vorgaenge: [] })
    const x = { art, jetzt: uhr(w, ger), a }
    return () => {
      x.nachher = { zeilen: [...ger.zeilen], korb: [...ger.korb].map(([k, y]) => [k, y.zeit]), stroeme: [...ger.stroeme].map(([k, y]) => [k, { ...y }]), abgelehnt: [...ger.abgelehnt], wartet: [...ger.wartet].map(([k, y]) => [k, { ...y }]), angekommen: ger.angekommen, unterwegs: [...ger.unterwegs], haushalte: ger.haushalte, letzte: ger.letzte, schalter: ger.schalter }
      spur.vorgaenge.push(x)
    }
  } })
  return { spuren, verletzt }
}

const sortiert = (x) => (Array.isArray(x) ? x.map(sortiert) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => [k, sortiert(x[k])])) : x)
const text = (x) => JSON.stringify(sortiert(x))
const nachSchluessel = (l) => [...l].sort((a, b) => (a[0] < b[0] ? -1 : 1))
const kurz = (k) => { const i = k.indexOf(':'); return tabelleVon(k.slice(0, i)) + k.slice(i) }
const eintrag = (e) => (e.nachsehen ? { tabelle: tabelleVon(e.t), id: e.id, nachsehen: true } : { tabelle: tabelleVon(e.t), id: e.id, haushalt_id: e.hh ?? null, version_basis: e.basis, daten: daten(e.t, e.d, null), geaendert_geraet: zeitText(e.zeit), geloescht: !!e.weg })
const ohneStand = (l) => l.map(e => (e.daten && 'stand' in e.daten ? { ...e, daten: { ...e.daten, stand: null } } : e))
const anfrageVon = (r) => ({ stroeme: nachSchluessel(r.stroeme.map(q => [q.strom, q.seit, q.laden_bis, q.bereinigt])), fenster_ab: Object.fromEntries(Object.entries(r.fenster_ab).filter(([t]) => t[0] !== '_').map(([t, n]) => [t, typeof n === 'number' ? tagText(n) : n])) })
const antwortVon = (r) => ({ ergebnisse: r.ergebnisse.map(e => ({ tabelle: tabelleVon(e.t), id: e.id, status: e.status, fehler: e.fehler, gewinner: e.gewinner, zeile: vomServer(e.zeile) })),
  stroeme: r.stroeme.map(q => ({ ...q, voll: !!q.voll, aenderungen: q.aenderungen.map(vomServer) })), haushalte: r.haushalte.map(h => ({ ...h, name: 'Haushalt ' + h.id })), freigaben: [], konflikte: 0, hinweise: [] })

/** Holt die Spur eines Geräts nach. Wirft Abweichung beim ersten Unterschied. abbruch: Vorgänge zuerst scheitern lassen (Speicher voll, App beendet) und dann wiederholen. */
async function nachholen(saat, spur, { abbruch = false } = {}) {
  const idb = globalThis.indexedDB = idbNachbau(), name = MARKE.technisch + '-' + spur.person, ich = spur.person, anfragen = new Map(), geloescht = new Map(), gewaehlt = new Map()
  let wo = '', lauf = null, flug = null, verworfen = null, halt = null
  merker.clear(); s.schliessen(); g.vergessen()
  g.GRENZEN.teil = spur.teil
  const gleich = (ist, soll, was) => { const a = text(ist), b = text(soll); if (a !== b) throw new Abweichung(`${wo}: ${was}\n  Gerät  ${a}\n  Modell ${b}`) }
  const ablage = (n) => [...idb.lager.get(name).get(n).zeilen.values()], meta = (k, sonst) => ablage('meta').find(m => m.k === k)?.w ?? sonst
  /** Kennung der Anfrage: Das Gerät vergibt sie selbst, dieselbe des Modells muss immer dieselbe sein. */
  const paar = (soll, ist) => { if (!anfragen.has(soll)) { if ([...anfragen.values()].includes(ist)) throw new Abweichung(`${wo}: anfrage doppelt benutzt`); anfragen.set(soll, ist) } gleich(ist, anfragen.get(soll), 'anfrage') }
  const zeileVon = (z) => ({ tabelle: tabelleVon(z.t), id: z.id, haushalt_id: z.hh ?? null, daten: daten(z.t, z.d, z.stand), version: version(z.v), aenderung_nr: z.nr || 0, erstellt_von: z.hh ? z.erst ?? null : null })

  function bestandPruefen({ nachher: n }) {
    const korb = new Set(n.korb.map(([k]) => k)), form = (z, k) => [z.strom, z.haushalt_id, 'stand' in (z.daten || {}) && korb.has(k) ? { ...z.daten, stand: null } : z.daten, z.version, z.aenderung_nr, z.geaendert_geraet, z.geloescht, z.haushalt_id && [z.erstellt_von, z.geaendert_von], korb.has(k) ? z.rev : 0]
    const ist = new Map(ablage('zeilen').map(z => [z.tabelle + ':' + z.id, z]))
    gleich([...ist.keys()].sort(), n.zeilen.map(([k]) => kurz(k)).sort(), 'Zeilen')
    for (const [k, z] of n.zeilen) gleich(form(ist.get(kurz(k)), k), form({ ...zeileVon(z), strom: z.strom, geaendert_geraet: zeitText(z.zeit), geloescht: !!z.weg, geaendert_von: z.von, erstellt_von: z.erst, rev: z.rev }, k), 'Zeile ' + k)
    gleich(nachSchluessel(ablage('korb').map(k => [k.tabelle + ':' + k.id, k.zeit, k.strom])), nachSchluessel(n.korb.map(([k, zeit]) => [kurz(k), zeitText(zeit), n.zeilen.find(([x]) => x === k)[1].strom])), 'Korb')
    gleich(nachSchluessel(ablage('stroeme').map(x => [x.strom, x.stand, x.laden_bis, x.bereinigt, x.geladen_ab, x.unvollstaendig])), nachSchluessel(n.stroeme.map(([k, x]) => [k, x.stand, x.laden_bis, x.bereinigt, x.geladen_ab && Object.fromEntries(Object.entries(x.geladen_ab).map(([t, y]) => [t, tagText(y)])), x.unvollstaendig])), 'Ströme')
    gleich(ablage('abgelehnt').sort((a, b) => a.nr - b.nr).map(x => [x.nr, x.tabelle, x.id, x.haushalt_id, x.version, x.geloescht, x.fehler, { ...x.daten, stand: null }]), n.abgelehnt.map(([k, z]) => [Number(k.slice(1)), tabelleVon(z.t), z.id, z.hh ?? null, version(z.v), !!z.weg, z.fehler, { ...daten(z.t, z.d), stand: null }]).sort((a, b) => a[0] - b[0]), 'abgelehnt')
    gleich(nachSchluessel(Object.entries(meta('wartet', {})).map(([k, { rev, am, halt }]) => [k, { rev, am, halt: !!halt }])), nachSchluessel(n.wartet.map(([k, x]) => [kurz(k), { rev: x.rev, am: NULLPUNKT + x.am * 60_000, halt: !!x.halt }])), 'wartet')
    gleich(meta('angekommen', []).map(x => [x.tabelle + ':' + x.id, x.rev]), n.angekommen.map(([k, rev]) => [kurz(k), rev]), 'angekommen')
    const unterwegs = meta('unterwegs', [])
    gleich(unterwegs.map(u => [ohneStand(u.eintraege), u.revs]), n.unterwegs.map(u => [u.eintraege.map(eintrag), u.revs]), 'unterwegs')
    unterwegs.forEach((u, i) => paar(n.unterwegs[i].anfrage, u.anfrage))
    gleich((meta('haushalte', [])).map(h => [h.id, h.ruht]), n.haushalte.map(h => [h.id, h.ruht]), 'Haushalte')
    // I2, I3, I9 an den Ablagen selbst
    for (const k of ablage('korb')) if (!ist.has(k.tabelle + ':' + k.id)) throw new Abweichung(`${wo}: I2, Korb ohne Zeile`)
    const dort = [...ablage('zeilen'), ...ablage('korb').map(k => ({ ...k, haushalt_id: k.strom.startsWith('h:') ? k.strom.slice(2) : null })), ...unterwegs.flatMap(u => u.eintraege), ...meta('geloescht', []).filter(x => x.strom.startsWith('h:')).map(x => ({ haushalt_id: x.strom.slice(2) }))]
    for (const z of dort) if (z.haushalt_id && !n.letzte.includes('h:' + z.haushalt_id)) throw new Abweichung(`${wo}: I3, hält etwas von ${z.haushalt_id}`)
    if (!n.schalter) for (const [wort, alles] of [['Ablagen', JSON.stringify(['zeilen', 'korb', 'abgelehnt', 'stroeme', 'meta'].map(ablage))], ['localStorage', JSON.stringify([...merker])]]) for (const t of ['"stimmung', '"angabe', '"empfindlich:']) if (alles.includes(t)) throw new Abweichung(`${wo}: I9, ${t} in ${wort}`)
  }
  /** Ein Vorgang, der abbricht, ändert nichts: Danach steht alles wie vorher, und der nächste Versuch gelingt. */
  async function mitAbbruch(fn) {
    if (!abbruch) return fn()
    const abbild = () => JSON.stringify(['zeilen', 'korb', 'stroeme', 'abgelehnt', 'meta'].map(ablage)), vor = abbild(), schalter = JSON.stringify([...merker])
    idb.stoere = true
    let ging = false
    try { await fn(); ging = true } catch {} finally { idb.stoere = false }
    if (ging) throw new Abweichung(`${wo}: meldet Erfolg, obwohl nichts gespeichert ist`)
    if (abbild() !== vor) throw new Abweichung(`${wo}: Nach dem Abbruch ist etwas anders`)
    // Nur der Schalter darf vermerken, was gewollt war; bereitmachen() bringt beides wieder zusammen
    if (JSON.stringify([...merker]) !== schalter) { merker.clear(); for (const [k, w] of JSON.parse(schalter)) merker.set(k, w) }
    return fn()
  }

  const VORGANG = {
    async neu() {
      if (spur.schalter) merker.set(MARKE.kurz + '.geraet.' + ich, 'an')
      await s.oeffnen(ich); await g.bereitmachen(); await s.metaSchreiben('nr', spur.nr)
    },
    async runde({ req, teil, ausgang, resp }) {
      lauf ??= { voll: null }
      const voll = lauf.voll, a = await mitAbbruch(() => { lauf.voll = voll; return g.anfrageHolen(lauf) })
      gleich(anfrageVon(a.daten), anfrageVon(req), 'Anfrage')
      gleich(ohneStand(a.daten.aenderungen), req.aend.map(eintrag), 'gesendeter Teil')
      gleich(a.teil?.revs, teil?.revs, 'revs')
      if (req.anfrage) paar(req.anfrage, a.daten.anfrage)
      if (ausgang === 'ok') { flug = { a, resp }; return }
      lauf = null
      if (ausgang === 500 && await g.teilGestoert(a.teil)) await g.teilHalbieren(a.teil)
      if (ausgang === 403) await g.teilAbgewiesen(a.teil)
    },
    async empfang({ resp, ende }) {
      const { a } = flug, antwort = antwortVon(resp); flug = null
      // Nach einem Abbruch beginnt ein neuer Lauf; hier genügt es, die gesammelten Seiten zurückzusetzen
      const voll = lauf.voll, kopie = voll && { ...voll, zeilen: new Map(voll.zeilen) }
      const weiter = await mitAbbruch(() => { lauf.voll = voll; if (voll) Object.assign(voll, { ...kopie, zeilen: new Map(kopie.zeilen) }); return g.antwortUebernehmen(lauf, a, antwort) })
      gleich(!weiter, ende, 'Lauf zu Ende')
      if (!weiter) lauf = null
    },
    async schreiben({ z }) {
      const t = tabelleVon(z.t), da = await s.holen(t, z.id)
      const r = await mitAbbruch(() => s.speichern(t, z.id, daten(z.t, z.d, z.stand), { loeschen: !!z.weg, haushalt_id: z.hh, ...(!da && z.v ? { zeile: zeileVon(z) } : {}) }))
      if (z.weg) geloescht.set(z.t + z.id, r)
    },
    rueckgaengig: ({ x }) => mitAbbruch(() => s.rueckgaengig(geloescht.get(x.t + x.id))),
    async verwerfen({ ka }) { verworfen = await mitAbbruch(() => g.abgelehntVerwerfen(Number(ka.slice(1)))) },
    async zuruecklegen({ ergebnis }) { gleich(await (ergebnis ? mitAbbruch : (fn) => fn())(() => g.abgelehntZurueck(verworfen)), ergebnis, 'zurückgelegt') },
    nochmal: ({ ka, neu, z }) => mitAbbruch(() => g.abgelehntNochmal(Number(ka.slice(1)), { daten: daten(z.t, z.d), neu, id: z.id })),
    inHaushalt: ({ ka, z }) => mitAbbruch(() => g.abgelehntInHaushalt(Number(ka.slice(1)), z.hh, { daten: daten(z.t, z.d), id: z.id })),
    async anhalten({ auswahl }) {
      const merkmale = [...auswahl.offen.map(([k, rev]) => kurz(k) + ':' + rev), ...auswahl.abgelehnt.map(ka => 'nr:' + ka.slice(1))], alle = await g.empfindlichOffenes()
      gewaehlt.set(auswahl, alle.filter(x => merkmale.includes(g.merkmal(x)))); gleich(gewaehlt.get(auswahl).length, merkmale.length, 'Auswahl')
      halt = await mitAbbruch(() => g.empfindlichAnhalten(gewaehlt.get(auswahl), { bisher: halt }))
    },
    async loslassen() { const h = halt; halt = null; await g.empfindlichLoslassen(h) },
    async ausschalten({ verwerfen, ergebnis }) { const liste = verwerfen === true ? await g.empfindlichOffenes() : gewaehlt.get(verwerfen) || []; gleich(await mitAbbruch(() => g.empfindlichAusschalten({ verwerfen: liste })) === 0, ergebnis, 'ausgeschaltet') },
    einschalten: () => mitAbbruch(() => g.empfindlichEinschalten()),
    async sitzung() { lauf = flug = null; await mitAbbruch(() => s.nurOffeneBehalten()); g.vergessen(); await g.bereitmachen() },
    // Mit der Seite stirbt ihr offenes Blatt; das räumt der nächste Abgleich weg (abgleich.js)
    async absturz() { lauf = flug = null; g.vergessen(); s.schliessen(); await s.oeffnen(ich); await g.bereitmachen(); await g.halteVergessen(await g.halte()) },
    async abriss() { lauf = flug = null },
    tagesroutine: () => mitAbbruch(() => g.aufraeumen())
  }
  let n = 0
  for (const [i, x] of spur.vorgaenge.entries()) {
    wo = `Saat ${saat}, ${spur.name}, Vorgang ${i} (${x.art}${x.a.ausgang ? ' ' + x.a.ausgang : ''})`
    Date.now = () => NULLPUNKT + x.jetzt * 60_000
    try { await VORGANG[x.art](x.art === 'runde' ? { ...x.a, resp: spur.vorgaenge.slice(i + 1).find(y => y.art === 'empfang' || y.art === 'runde')?.a.resp } : x.a) } catch (e) { if (e instanceof Abweichung) throw e; throw new Abweichung(`${wo}: ${e.stack}`) }
    bestandPruefen(x); n++
  }
  return n
}

/** Alle Geräte eines Ablaufs. Ergebnis: Anzahl der Vorgänge. */
export async function vergleichen(saat, spuren, wie) {
  const teil = g.GRENZEN.teil
  try { let n = 0; for (const spur of spuren) n += await nachholen(saat, spur, wie); return n } finally { Date.now = echteUhr; g.GRENZEN.teil = teil; s.schliessen(); g.vergessen(); merker.clear() }
}
// Kennt das Gerät dieselben Fenster wie das Modell?
fachSetzen({ tabellen: modell.tabellen })
for (const t of Object.keys(FENSTER)) if (modell.tabellen[t].fenster !== FENSTER[t] || !TAB[t]) throw new Error('Fenster von ' + t)
