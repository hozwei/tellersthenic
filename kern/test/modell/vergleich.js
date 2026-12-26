// Führt einen zufälligen Ablauf des Modells am echten Server aus (Abgleich, Sperren, Aufräumen, Konto löschen) und vergleicht nach jedem Vorgang
// Antwort und Bestand. Hält das Modell seine Bedingungen und stimmt jeder Schritt überein, hält sie auch der Server.
//
// Der Ablauf läuft zuerst ganz im Modell und schreibt eine Spur; dann wird sie nachgeholt. Kennungen und Zeiten werden umgerechnet. Nummern
// vergibt die Datenbank selbst: Verglichen wird, dass sie je Besitzer dieselbe Reihenfolge haben.
import { createHash } from 'node:crypto'
import Fastify from 'fastify'
import { einstellungen, frischeDb } from '../hilfe.js'
import { pool as neuerPool } from '../../server/db.js'
import { migrieren } from '../../server/migration.js'
import { fachLesen } from '../../server/fach.js'
import { GRENZEN } from '../../server/abgleich.js'
import { FRISTEN, besitzerAufraeumen } from '../../server/aufbewahrung.js'
import { haushaltLoeschen, kontoLoeschen } from '../../server/konto.js'
import { bereichLoeschen } from '../../server/bereich.js'
import { mitgliedschaftBeenden, papierkorbLeeren } from '../../server/haushalt.js'
import { haushalt, imSchnappschuss, mitSperren, person } from '../../server/sperren.js'
import { ANFRAGE, GRAB, KONFLIKT, REIHE, TAB, TAG } from './server.js'
import { ausfuehren, rahmen, schritteBauen } from './lauf.js'
import { fach as modell } from './fach.js'

export class Abweichung extends Error {}
const TAGE = ['tag', 'datum']
const NULLPUNKT = Date.UTC(2020, 0, 1)
const tagText = (n) => (n === null || n === undefined ? null : new Date(NULLPUNKT + n * 86400_000).toISOString().slice(0, 10))
const zeitText = (min) => new Date(NULLPUNKT + min * 60_000).toISOString()
const TABELLE = { bereich: 'bereich_einstellung' }, tabelleVon = (t) => TABELLE[t] ?? t

/** Umgebung für beliebig viele Abläufe: eigene Datenbank, deren now() die Uhr des Modells ist. */
export async function umgebungBauen() {
  const db = await frischeDb(), e = await einstellungen(db.name)
  // now() ohne Schema meint damit überall die Uhr des Ablaufs, auch in Vorgabewerten und Auslösern; der Kern merkt davon nichts
  const pool = neuerPool({ ...e.db, options: '-c search_path=public,uhr,pg_catalog -c synchronous_commit=off' })
  await pool.query(`CREATE SCHEMA uhr; CREATE TABLE uhr.zeit (jetzt timestamptz NOT NULL); INSERT INTO uhr.zeit VALUES (pg_catalog.now());
    CREATE FUNCTION uhr.now() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT jetzt FROM uhr.zeit'`)
  const fach = fachLesen(modell)
  await migrieren(pool, { ordner: fach.migrationen })
  Object.assign(FRISTEN, { grabstein: GRAB / TAG, konflikt: KONFLIKT / TAG, anfrage: ANFRAGE / TAG })
  // Dieselbe Prüfung der Schemas wie im Betrieb: Sie hängt an der Anfrage
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allErrors: false } } })
  let req = null
  app.get('/', async (r) => { req = r; return {} })
  await app.inject('/')
  return { pool, fach, req, async ende() { await app.close(); await pool.end(); await db.loeschen() } }
}

/** Zustand des Modells als einfache Werte, ohne die Marken seiner Nachverfolgung. */
const inhalt = (d) => { if (!d) return d; const { m, ...rest } = d; return { ...rest, ...(d.teile ? { teile: d.teile.map(({ g, ...x }) => x) } : {}), ...(d.texte ? { texte: d.texte.map(x => x.k) } : {}) } }
const zeile = (z) => ({ t: z.t, id: z.id, bes: z.bes, hh: z.hh, d: inhalt(z.d), v: z.v, nr: z.nr, weg: z.weg || null, zeit: z.zeit, erst: z.erst, von: z.von, stand: z.stand, ziel: z.ziel ?? null, zv: z.zv ?? null, aus: z.aus })
const lage = (s) => ({ personen: [...s.personen], haushalte: [...s.haushalte].map(([h, x]) => [h, [...x.mitglieder].map(([p, m]) => [p, m.rolle, !!m.ruht]), x.von ?? null, x.aufgeloest ?? null]), freigaben: [...s.freigaben].map(([k, f]) => [k, !!f.ruht]) })
const bestand = (s) => ({ zeilen: REIHE.flatMap(t => [...s.zeilen[t].values()].map(zeile)), bereinigt: [...s.bereinigt], konflikte: s.konflikte.map(k => ({ t: k.t, id: k.id, strom: k.strom, person: k.person, d: inhalt(k.d), weg: k.weg, zeit: k.zeit })) })
const eintragKopie = (e) => (e.nachsehen ? { ...e } : { t: e.t, id: e.id, hh: e.hh ?? null, basis: e.basis, d: inhalt(e.d), zeit: e.zeit, weg: !!e.weg })
const ergebnisKopie = (r) => ({ t: r.t, id: r.id, status: r.status, fehler: r.fehler, gewinner: r.gewinner, zeile: r.zeile && { id: r.zeile.id, v: r.zeile.v, nr: r.zeile.nr, weg: r.zeile.weg } })

/** Läuft im Modell und ergibt die Spur: [{art, …, vorher, nachher, seite}]. Ergebnis null: Das Modell selbst fand eine Verletzung. */
export function spurAufzeichnen(saat, schritte, R = {}, nur = null) {
  const spur = [], liste = nur ?? schritteBauen(saat, schritte)
  const verletzt = ausfuehren(liste.filter(x => !['sichern', 'zurueckspielen'].includes(x.a)), { ...R, o_ohne_sicherung: 1, o_streng: 0 }, { ...rahmen(saat), maxAnfragen: 1e9, spur: (w) => {
    spur.push({ art: 'anfang', jetzt: w.jetzt, lage: lage(w.s), nachher: bestand(w.s) })
    return (art, a) => {
      const x = { art, jetzt: w.jetzt, seite: w.seite, lage: lage(w.s), person: a.person, haushalt: a.haushalt, bereich: a.bereich }
      if (art === 'schreiben') Object.assign(x, { anfrage: a.anfrage, aend: a.aend.map(eintragKopie) })
      if (art === 'lesen') Object.assign(x, { anfrage: a.anfrage, stroeme: a.stroeme.map(q => ({ ...q })), fenster: { ...a.fenster_ab } })
      if (art !== 'lesen') x.vorher = bestand(w.s)
      spur.push(x)
      return (r) => {
        if (r.ergebnisse) x.ergebnisse = r.ergebnisse.map(ergebnisKopie)
        if (art === 'lesen') { x.antwort = r.stroeme.map(q => ({ strom: q.strom, stand: q.stand, mehr: q.mehr, voll: !!q.voll, laden_bis: q.laden_bis, bereinigt: q.bereinigt, zeilen: q.aenderungen.map(z => [z.t, z.id, z.nr, z.v, !!z.weg]) })); x.haushalte = r.haushalte.map(h => ({ ...h, mitglieder: h.mitglieder.map(m => [m.id, m.darf]) })) } else { x.nachher = bestand(w.s); x.lageNachher = lage(w.s) }
      }
    }
  } })
  // Mit einer abgeschalteten Regel endet das Modell oft mit einer Verletzung; bis dahin zählt die Spur
  return { spur: spur.filter(x => x.art === 'anfang' || x.antwort || x.nachher), verletzt }
}

/** Holt eine Spur am echten Server nach. Wirft Abweichung beim ersten Unterschied. */
export async function nachholen({ pool, fach, req }, saat, spur) {
  const kennungen = new Map(), nummern = new Map([[0, 0]]), { abgleich } = fach
  const uuid = (id) => {
    if (id === null || id === undefined) return null
    if (!kennungen.has(id)) kennungen.set(id, createHash('sha256').update(saat + '/' + id).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-7$3-8$4-$5'))
    return kennungen.get(id)
  }
  const zurueck = (u) => { for (const [k, v] of kennungen) if (v === u) return k; return u }
  let wo = ''
  const gleich = (ist, soll, was) => { const a = JSON.stringify(ist), b = JSON.stringify(soll); if (a !== b) throw new Abweichung(`${wo}: ${was}\n  Server ${a}\n  Modell ${b}`) }
  const nr = (n) => { if (!nummern.has(n)) throw new Abweichung(`${wo}: Nummer ${n} des Modells ist unbekannt`); return nummern.get(n) }
  /** Nummer n des Modells und die der Datenbank gehören zusammen. */
  const paar = (n, echt, was) => { if (!nummern.has(n)) nummern.set(n, echt); else gleich(echt, nummern.get(n), was) }
  const strom = (s) => { const i = s.indexOf(':'); return s.slice(0, i + 1) + uuid(s.slice(i + 1)) }
  const mitPersonen = (t) => t === 'fuer_andere'
  /** Zeiten je Spalte (einzeln), in einer Reihenfolge. */
  const zeiten = (am, f = (x) => new Date(NULLPUNKT + x).toISOString()) => Object.fromEntries(Object.keys(am).sort().map(k => [k, f(am[k])]))
  const teile = (l) => l.map(x => ({ k: x.k, menge: x.menge, am: zeitText(x.am), weg: !!x.weg })).sort((a, b) => (a.k < b.k ? -1 : 1))
  /** Inhalt des Modells → Spalten der Datenbank. */
  const daten = (t, d) => (t === 'bereich' ? { bereich: d.name, an: d.an, seit: null } : Object.fromEntries(Object.entries(d).filter(([k]) => !(t === 'eintrag' && k === 'von')).map(([k, v]) => k === 'am' ? ['gesetzt', zeiten(v)] : [k,
    TAGE.includes(k) ? tagText(v) : k === 'rez' || (k === 'an' && mitPersonen(t)) ? uuid(v) : k === 'teile' ? teile(v) : k === 'texte' ? [...v].sort() : v])))
  const db = (sql, werte) => pool.query(sql, werte)

  const besitzerAlle = (l) => [...l.personen.map(p => person(uuid(p))), ...l.haushalte.map(([h]) => haushalt(uuid(h)))]
  async function gesperrt(l, fn) { return mitSperren(pool, { besitzer: () => besitzerAlle(l) }, fn) }

  /** Mitgliedschaften und Freigaben, die das Modell ohne eigenen Vorgang ändert, übernehmen. */
  let bekannt = { personen: [], haushalte: [], freigaben: [] }
  async function lageSetzen(soll) {
    if (JSON.stringify(soll) === JSON.stringify(bekannt)) return
    await gesperrt({ personen: [...new Set([...soll.personen, ...bekannt.personen])], haushalte: [...soll.haushalte, ...bekannt.haushalte] }, async (c) => {
      for (const p of soll.personen) if (!bekannt.personen.includes(p)) await c.query('INSERT INTO benutzer (id, name, anzeigename) VALUES ($1, $2, $2)', [uuid(p), `p-${uuid(p)}`])
      for (const [h] of bekannt.haushalte) if (!soll.haushalte.some(x => x[0] === h)) await haushaltLoeschen(c, fach, uuid(h))
      for (const [h, liste, von] of soll.haushalte) {
        await c.query('INSERT INTO haushalt (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uuid(h), h])
        await c.query('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND NOT benutzer_id = ANY($2)', [uuid(h), liste.map(x => uuid(x[0]))])
        for (const [i, [p, rolle, ruht]] of liste.entries()) await c.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle, ruht, seit) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (haushalt_id, benutzer_id) DO UPDATE SET rolle = EXCLUDED.rolle, ruht = EXCLUDED.ruht, seit = EXCLUDED.seit`, [uuid(h), uuid(p), rolle, ruht, zeitText(i)])
        await c.query('UPDATE haushalt SET aufgeloest_von = $2 WHERE id = $1', [uuid(h), liste.length ? null : uuid(von)])
      }
      const da = new Map(bekannt.freigaben)
      for (const [k, ruht] of soll.freigaben) {
        const [geber, empfaenger] = k.split('>').map(uuid)
        if (!da.has(k)) await c.query(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger, ruht_wegen) VALUES ($1, 'essen', 'eintragen', $2, $3)`, [geber, empfaenger, ruht ? 'bereich' : null])
        else if (da.get(k) !== ruht) await c.query(`UPDATE freigabe SET ruht_wegen = $3 WHERE geber = $1 AND empfaenger = $2 AND widerrufen_am IS NULL`, [geber, empfaenger, ruht ? 'bereich' : null])
        da.delete(k)
      }
      for (const k of da.keys()) { const [geber, empfaenger] = k.split('>').map(uuid); await c.query('UPDATE freigabe SET widerrufen_am = now() WHERE geber = $1 AND empfaenger = $2 AND widerrufen_am IS NULL', [geber, empfaenger]) }
    })
    bekannt = soll
  }
  async function lagePruefen(soll) {
    const { rows: m } = await db(`SELECT haushalt_id AS h, benutzer_id AS p, rolle, ruht FROM haushalt_mitglied WHERE benutzer_id = ANY($1)`, [bekannt.personen.map(uuid)])
    gleich(m.map(x => [zurueck(x.h), zurueck(x.p), x.rolle, x.ruht].join()).sort(), soll.haushalte.flatMap(([h, l]) => l.map(x => [h, ...x].join())).sort(), 'Mitgliedschaften')
    const { rows: f } = await db('SELECT geber, empfaenger, ruht FROM freigabe WHERE widerrufen_am IS NULL AND geber = ANY($1)', [bekannt.personen.map(uuid)])
    gleich(f.map(x => zurueck(x.geber) + '>' + zurueck(x.empfaenger) + x.ruht).sort(), soll.freigaben.map(([k, r]) => k + r).sort(), 'Freigaben')
    bekannt = soll
  }

  const spalteVon = (t) => (TAB[t].hh ? 'haushalt_id' : 'benutzer_id')
  /** Ein Vorgang, den der Kern noch nicht kennt oder den das Fach ausführt: seine Wirkung auf die Zeilen übernehmen, in der Reihenfolge des Modells. */
  async function zeilenUebernehmen(x) {
    const vorher = new Map(x.vorher.zeilen.map(z => [z.t + z.id, z])), nachher = new Map(x.nachher.zeilen.map(z => [z.t + z.id, z]))
    await gesperrt(x.lage, async (c) => {
      for (const [k, z] of vorher) if (!nachher.has(k)) await c.query(`DELETE FROM ${tabelleVon(z.t)} WHERE id = $1`, [uuid(z.id)])
      for (const z of [...nachher.values()].sort((a, b) => a.nr - b.nr)) {
        const a = vorher.get(z.t + z.id)
        if (a && a.nr === z.nr) continue
        const d = daten(z.t, z.d), satz = { ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : v])), geloescht_am: z.weg ? zeitText(z.weg) : null, geaendert_geraet: zeitText(z.zeit), ...(TAB[z.t].hh ? { erstellt_von: uuid(z.erst), geaendert_von: uuid(z.von) } : {}) }
        if (!a) Object.assign(satz, { id: uuid(z.id), [spalteVon(z.t)]: uuid(z.bes) })
        const n = Object.keys(satz), w = Object.values(satz)
        await c.query(`SELECT set_config('abgleich.schreiben', $1, true)`, [a && a.v === z.v ? 'nur_nummer' : ''])
        if (a) await c.query(`UPDATE ${tabelleVon(z.t)} SET ${n.map((s, i) => `${s} = $${i + 2}`).join(', ')} WHERE id = $1`, [uuid(z.id), ...w])
        else await c.query(`INSERT INTO ${tabelleVon(z.t)} (${n.join(', ')}) VALUES (${n.map((_, i) => '$' + (i + 1)).join(', ')})`, w)
      }
      const da = new Map(x.vorher.bereinigt)
      for (const [s, n] of x.nachher.bereinigt) if (da.get(s) !== n) {
        if (!nummern.has(n)) nummern.set(n, Number((await c.query(`SELECT nextval('aenderung_nr_folge') AS n`)).rows[0].n))
        await c.query('INSERT INTO abgleich_bereinigt VALUES ($1, $2) ON CONFLICT (strom) DO UPDATE SET bis_nr = EXCLUDED.bis_nr', [strom(s), nummern.get(n)])
      }
      if (x.nachher.konflikte.length !== x.vorher.konflikte.length) {
        const bleibt = new Set(x.nachher.konflikte.map(k => JSON.stringify([k.person, k.t])))
        for (const k of x.vorher.konflikte) if (!bleibt.has(JSON.stringify([k.person, k.t]))) await c.query('DELETE FROM abgleich_konflikt WHERE benutzer_id = $1 AND tabelle = $2', [uuid(k.person), tabelleVon(k.t)])
      }
    })
  }
  /** Eine Anweisung ändert mehrere Zeilen in beliebiger Reihenfolge: Die neuen Nummern an die Reihenfolge im Modell angleichen, sonst teilten sich die Seiten später anders. */
  async function nummernOrdnen(x) {
    const vorher = new Map(x.vorher.zeilen.map(z => [z.t + z.id, z.nr])), neu = x.nachher.zeilen.filter(z => vorher.get(z.t + z.id) !== z.nr).sort((a, b) => a.nr - b.nr)
    if (neu.length < 2) return
    const c = await pool.connect()
    try {
      await c.query('BEGIN'); await c.query('SET LOCAL session_replication_role = replica')
      const echt = []
      for (const z of neu) echt.push((await c.query(`SELECT aenderung_nr FROM ${tabelleVon(z.t)} WHERE id = $1`, [uuid(z.id)])).rows[0]?.aenderung_nr)
      if (echt.includes(undefined)) throw new Abweichung(`${wo}: Zeile fehlt nach dem Aufräumen`)
      const sortiert = echt.map(Number).sort((a, b) => a - b)
      for (const [i, z] of neu.entries()) await c.query(`UPDATE ${tabelleVon(z.t)} SET version = CASE WHEN version = aenderung_nr THEN $2 ELSE version END, aenderung_nr = $2 WHERE id = $1`, [uuid(z.id), sortiert[i]])
      await c.query('COMMIT')
    } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  }

  async function bestandPruefen(x) {
    const ids = [bekannt.personen.map(uuid), bekannt.haushalte.map(([h]) => uuid(h))], je = Map.groupBy(x.nachher.zeilen, z => z.t), reihen = new Map()
    for (const t of REIHE) {
      const { rows } = await db(`SELECT * FROM ${tabelleVon(t)} WHERE ${spalteVon(t)} = ANY($1)`, [ids[TAB[t].hh ? 1 : 0]]), echt = new Map(rows.map(z => [z.id, z])), soll = je.get(t) || []
      // Vom Server vergebene Kennungen zuordnen
      if (t === 'fuer_andere') for (const z of soll) { const e = echt.get(uuid(z.id)); if (e?.ziel_id && z.ziel && !kennungen.has(z.ziel)) kennungen.set(z.ziel, e.ziel_id) }
      if (t === 'summe') for (const z of soll) if (!kennungen.has(z.id)) { const e = rows.find(e => e.tag === tagText(z.d.tag) && e.benutzer_id === uuid(z.bes)); if (e) kennungen.set(z.id, e.id) }
      if (t === 'eintrag') { const { rows: f } = await db('SELECT id, ziel_id FROM fuer_andere WHERE benutzer_id = ANY($1) AND ziel_id IS NOT NULL', [ids[0]]), ziel = new Map(f.map(y => [y.id, y.ziel_id])); for (const z of soll) if (z.aus && !kennungen.has(z.id) && ziel.has(uuid(z.aus))) kennungen.set(z.id, ziel.get(uuid(z.aus))) }
      gleich([...echt.keys()].map(zurueck).sort(), soll.map(z => z.id).sort(), `Zeilen in ${t}`)
      for (const z of soll) {
        const e = echt.get(uuid(z.id)), was = `${t} ${z.id}`
        paar(z.nr, Number(e.aenderung_nr), `${was}: Nummer`); paar(z.v, Number(e.version), `${was}: Version`)
        const d = daten(t, z.d), ist = {}
        for (const k of Object.keys(d)) ist[k] = k === 'teile' ? teile(e.teile.map(y => ({ ...y, am: (Date.parse(y.am) - NULLPUNKT) / 60_000 }))) : k === 'texte' ? [...e.texte].sort() : k === 'gesetzt' ? zeiten(e.gesetzt, x => x) : e[k]
        gleich(ist, d, `${was}: Inhalt`)
        gleich([!!e.geloescht_am, TAB[t].nurLesen ? null : e.geaendert_geraet?.toISOString()], [!!z.weg, TAB[t].nurLesen ? null : zeitText(z.zeit)], `${was}: gelöscht, Gerätezeit`)
        if (TAB[t].hh) gleich([zurueck(e.erstellt_von), zurueck(e.geaendert_von)], [z.erst, z.von], `${was}: von wem`)
        if (t === 'fuer_andere') gleich([e.stand, e.ziel_id && zurueck(e.ziel_id), e.ziel_version && Number(e.ziel_version)], [z.stand, z.ziel, z.zv && nr(z.zv)], `${was}: Spiegelung`)
        const b = spalteVon(t) + z.bes; if (!reihen.has(b)) reihen.set(b, []); reihen.get(b).push([z.nr, Number(e.aenderung_nr)])
      }
    }
    for (const [b, l] of reihen) { l.sort((p, q) => p[0] - q[0]); if (l.some((p, i) => i && p[1] <= l[i - 1][1])) throw new Abweichung(`${wo}: Reihenfolge der Nummern bei ${b}: ${JSON.stringify(l)}`) }
    const { rows: ber } = await db(`SELECT strom, bis_nr FROM abgleich_bereinigt WHERE split_part(strom, ':', 2) = ANY($1)`, [ids.flat()])
    // Beim Löschen eines Haushalts oder Kontos verschwindet sein Eintrag; das Modell lässt ihn stehen
    const lebt = new Set(ids.flat()), soll = new Map(x.nachher.bereinigt.map(([s, n]) => [strom(s), n]).filter(([s]) => lebt.has(s.slice(s.indexOf(':') + 1))))
    gleich(ber.map(z => z.strom).sort(), [...soll.keys()].sort(), 'bereinigt: Ströme')
    for (const z of ber) paar(soll.get(z.strom), Number(z.bis_nr), `bereinigt ${z.strom}`)
    const { rows: kon } = await db('SELECT * FROM abgleich_konflikt WHERE benutzer_id = ANY($1)', [ids[0]])
    const form = (t, id, s, p, d, weg, zeit) => JSON.stringify([t, id, s, p, weg, zeit, Object.fromEntries(Object.entries(d).filter(([k]) => !['ek', 'datum', 'stand', 'angelegt_von'].includes(k)).sort())])
    gleich(kon.map(k => form(k.tabelle, k.zeile_id, k.strom, k.benutzer_id, { ...k.unterlegen, ...(k.unterlegen.teile ? { teile: teile(k.unterlegen.teile.map(y => ({ ...y, am: (Date.parse(y.am) - NULLPUNKT) / 60_000 }))) } : {}), ...(k.unterlegen.texte ? { texte: [...k.unterlegen.texte].sort() } : {}), ...(k.unterlegen.gesetzt ? { gesetzt: zeiten(k.unterlegen.gesetzt, x => x) } : {}) }, k.unterlegen_geloescht, k.unterlegen_geraet.toISOString())).sort(),
      x.nachher.konflikte.map(k => form(tabelleVon(k.t), uuid(k.id), strom(k.strom), uuid(k.person), daten(k.t, k.d), k.weg, zeitText(k.zeit))).sort(), 'Konflikte')
  }

  const senden = (x, aend) => {
    const l = aend.map(e => (e.nachsehen ? { tabelle: tabelleVon(e.t), id: uuid(e.id), nachsehen: true } : { tabelle: tabelleVon(e.t), id: uuid(e.id), haushalt_id: uuid(e.hh), version_basis: e.basis === null ? null : nr(e.basis), daten: e.d ? daten(e.t, e.d) : null, geaendert_geraet: zeitText(e.zeit), geloescht: e.weg })), ich = uuid(x.person)
    return mitSperren(pool, { person: ich, besitzer: (c) => abgleich.besitzerBestimmen(c, ich, l) }, (c, g) => abgleich.korbSchreiben(c, req, ich, l, { gesperrt: g, anfrage: uuid('anfrage ' + x.anfrage) }))
  }
  const kurz = (r) => [r.status, r.fehler ?? null, r.gewinner ?? null]
  /** Ergebnisse je Anfrage bis zum Lesen (dazwischen kann eine andere liegen), und was der Server sich davon gemerkt hat. */
  const geschrieben = new Map(), gemerkt = new Set()

  for (const [i, x] of spur.entries()) {
    wo = `Saat ${saat}, Vorgang ${i} (${x.art}${x.person ? ' ' + x.person : ''})`
    await db('UPDATE uhr.zeit SET jetzt = $1', [zeitText(x.jetzt)])
    await lageSetzen(x.lage)
    if (x.art === 'anfang') await zeilenUebernehmen({ ...x, vorher: { zeilen: [], bereinigt: [], konflikte: [] } })
    else if (x.art === 'zeilen') await zeilenUebernehmen(x)
    else if (x.art === 'schreiben') {
      const r = await senden(x, x.aend), merker = x.aend.map(e => `${x.person} ${x.anfrage} ${e.t}:${e.id}`), neu = (_, j) => !gemerkt.has(merker[j])
      geschrieben.set(x.person + x.anfrage, r)
      // Was aus einer Wiederholung wird, entscheidet der Server erst beim Lesen
      gleich(r.filter(neu).map(kurz), x.ergebnisse.filter(neu).map(kurz), 'Ergebnisse ' + JSON.stringify(x.aend))
      r.forEach((y, j) => { if (y.zeile && y.status !== 'abgelehnt') gemerkt.add(merker[j]) })
      // I5: Dieselbe Anfrage noch einmal ändert nichts
      if (i % 3 === 0) {
        const da = x.aend.filter((_, j) => x.ergebnisse[j].status !== 'abgelehnt'), folge = async () => (await db('SELECT last_value FROM aenderung_nr_folge')).rows[0].last_value, vor = await folge()
        if (da.length) { await senden(x, da); gleich(await folge(), vor, 'dieselbe Anfrage vergibt eine neue Nummer') }
      }
    } else if (x.art === 'aufraeumen') {
      for (const b of besitzerAlle(x.lage)) await mitSperren(pool, { besitzer: () => [b] }, (c) => besitzerAufraeumen(c, fach, b, 'now()', { grabsteine: 0, verwaist: 0, elemente: 0, konflikte: 0 }))
      await lageSetzen(x.lageNachher)
      await nummernOrdnen(x)
    } else if (x.art === 'austritt') await mitSperren(pool, { besitzer: () => [person(uuid(x.person)), haushalt(uuid(x.haushalt))] }, (c) => mitgliedschaftBeenden(c, uuid(x.haushalt), uuid(x.person)))
    else if (x.art === 'papierkorb') await mitSperren(pool, { besitzer: () => [haushalt(uuid(x.haushalt))] }, (c) => papierkorbLeeren(c, fach, uuid(x.haushalt)))
    else if (x.art === 'bereich_loeschen') await mitSperren(pool, { besitzer: () => [person(uuid(x.person))] }, (c) => bereichLoeschen(c, fach, uuid(x.person), x.bereich))
    else if (x.art === 'konto') await kontoLoeschen(pool, fach, uuid(x.person))
    else if (x.art === 'lesen') {
      GRENZEN.seite = x.seite
      const ich = uuid(x.person)
      const a = await imSchnappschuss(pool, ich, async (c) => ({
        ergebnisse: x.ergebnisse.length ? await abgleich.ergebnisseLesen(c, ich, geschrieben.get(x.person + x.anfrage)) : [],
        stroeme: await abgleich.stroemeLesen(c, ich, x.stroeme.map(q => ({ strom: strom(q.strom), seit: nr(q.seit), laden_bis: nr(q.laden_bis || 0), bereinigt: nr(q.bereinigt || 0) })), { fensterAb: Object.fromEntries(Object.entries(x.fenster).map(([t, n]) => [t, tagText(n)])) }),
        haushalte: await abgleich.haushalteLesen(c, ich)
      }))
      gleich(a.ergebnisse.map(r => [...kurz(r), r.zeile && [zurueck(r.zeile.id), r.zeile.version, r.zeile.aenderung_nr, r.zeile.geloescht, r.zeile.daten === null]]),
        x.ergebnisse.map(r => [...kurz(r), r.zeile && [r.zeile.id, nr(r.zeile.v), nr(r.zeile.nr), !!r.zeile.weg, !!r.zeile.weg]]), 'Zeilen der Ergebnisse')
      const nachStrom = (p, q) => (p[0] < q[0] ? -1 : 1)
      gleich(a.stroeme.map(s => [s.strom, s.stand, s.mehr, s.voll, s.laden_bis, s.bereinigt, s.aenderungen.map(z => [z.tabelle, zurueck(z.id), z.aenderung_nr, z.version, z.geloescht])]).sort(nachStrom),
        x.antwort.map(s => [strom(s.strom), nr(s.stand), s.mehr, s.voll, nr(s.laden_bis), nr(s.bereinigt), s.zeilen.map(([t, id, n, v, weg]) => [tabelleVon(t), id, nr(n), nr(v), weg])]).sort(nachStrom), 'Ströme ' + JSON.stringify(x.stroeme))
      const h = (l) => l.map(y => JSON.stringify([y.id, y.ruht, y.ruht ? null : y.rolle, [...y.mitglieder].sort()])).sort()
      gleich(h(a.haushalte.map(y => ({ ...y, id: zurueck(y.id), mitglieder: (y.mitglieder || []).map(m => [zurueck(m.id), m.darf_ich_eintragen]) }))), h(x.haushalte), 'Haushalte')
    } else throw new Error('unbekannter Vorgang ' + x.art)
    if (x.lageNachher) await lagePruefen(x.lageNachher)
    if (x.nachher) await bestandPruefen(x)
  }
  return spur.length
}
