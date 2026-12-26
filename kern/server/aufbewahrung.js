// Aufbewahrung (ASVS 14.2.4): läuft jede Nacht nach der Sicherung.
//
// - Gelöschte Einträge (Grabsteine) behalten 30 Tage ihren Inhalt, damit andere Geräte die Löschung abgleichen; danach werden sie entfernt. Bis zu
//   ihrer höchsten Änderungsnummer merkt sich die Datenbank je Strom den Stand (abgleich_bereinigt); ein Gerät mit älterem Stand bekommt
//   „voll“ und lädt alles neu. Lebende Zeilen entfernt der Lauf nie: Davon erführe kein Gerät.
// - Gibt es das Ziel eines festen Bezugs nicht mehr, wird die Zeile zum Grabstein und verschwindet 30 Tage später.
// - Entfernte Elemente in Listen 30 Tage, gemerkte Anfragen 400 Tage, unterlegene Fassungen aus Konflikten 90 Tage, Protokoll 365 Tage, abgelaufene Sitzungen und Gerätekennungen sofort,
//   Fehlversuche 1 Tag, Hinweise 30 Tage, Zugriffe und Kontoereignisse 365 Tage, aufgelöste Haushalte 30 Tage, abgelaufene Einladungen und Schlüssel sofort bzw. nach 30 Tagen, erledigte Aufträge 7 Tage, gescheiterte 30.
//   Sicherungen enthalten gelöschte Daten noch so lange, wie sie aufbewahrt werden (APP_SICHERUNG_ANZAHL).
// - Alles je Besitzer einzeln unter seiner Sperre, damit der Lauf niemanden lange aufhält. Ist einer gerade besetzt, kommt er in der nächsten Nacht dran.
import { stromVon } from './abgleich.js'
import { HINWEIS_TAGE } from './ereignis.js'
import { HAUSHALT, antragPruefen } from './haushalt.js'
import { haushaltLoeschen, kontoLoeschen } from './konto.js'
import { haushalt, mitSperren, person } from './sperren.js'

export const FRISTEN = { grabstein: 30, konflikt: 90, anfrage: 400, protokoll: 365, auftrag: 7, auftrag_gescheitert: 30 }

/** Aufräumen bei einem Besitzer ('p:…' oder 'h:…'). Der Aufrufer hält die Sperre. */
export async function besitzerAufraeumen(c, fach, besitzer, jetzt, ergebnis) {
  const id = besitzer.slice(2), art = besitzer[0] === 'h' ? 'haushalt' : 'person', bis = {}, folgen = [], alt = `${jetzt} - make_interval(days => ${FRISTEN.grabstein})`
  const tabellen = [...fach.abgleich.tabellen.values()].filter(d => d.besitz === art)
  for (const d of tabellen) {
    // Eine Zeile mit fester Kennung bleibt auch gelöscht liegen: Es ist höchstens eine je Person, und jedes Konto hat sie von Anfang an.
    if (d.festeId) continue
    if (d.spiegelt) {
      // Bleibt ohne Inhalt liegen: Sonst legte ein Gerät, das länger weg war, den gelöschten Eintrag bei der anderen Person neu an
      const leer = Object.keys(d.spalten).filter(k => k !== d.spiegelt?.person)
      ergebnis.grabsteine += (await c.query(`UPDATE ${d.name} SET ${[...leer, 'ziel_version'].map(k => `${k} = NULL`).join(', ')}, herkunft = 'server'
        WHERE benutzer_id = $1 AND geloescht_am < ${alt} AND num_nonnulls(${leer.join(', ')}) > 0`, [id])).rowCount
      continue
    }
    const { rows } = await c.query(`DELETE FROM ${d.name} WHERE ${d.besitzer} = $1 AND geloescht_am < ${alt} RETURNING id, aenderung_nr`, [id])
    if (!rows.length) continue
    ergebnis.grabsteine += rows.length
    if (d.verlauf) await c.query('DELETE FROM verlauf WHERE tabelle = $1 AND zeile_id = ANY($2)', [d.name, rows.map(z => z.id)])
    bis[d.strom] = Math.max(bis[d.strom] ?? 0, ...rows.map(z => Number(z.aenderung_nr)))
  }
  for (const [strom, nr] of Object.entries(bis)) await c.query(`INSERT INTO abgleich_bereinigt (strom, bis_nr) VALUES ($1, $2)
    ON CONFLICT (strom) DO UPDATE SET bis_nr = GREATEST(abgleich_bereinigt.bis_nr, EXCLUDED.bis_nr)`, [stromVon(strom, id), nr])
  for (const d of tabellen) for (const [spalte, { ziel, art: bezug }] of Object.entries(d.bezug)) {
    if (bezug !== 'fest') continue
    const { rows: vorher } = await c.query(`SELECT * FROM ${d.name} x WHERE x.${d.besitzer} = $1 AND x.geloescht_am IS NULL
      AND x.${spalte} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${ziel} z WHERE z.id = x.${spalte}) FOR UPDATE`, [id])
    if (!vorher.length) continue
    const { rows: neu } = await c.query(`UPDATE ${d.name} SET geloescht_am = ${jetzt}, herkunft = 'server' WHERE id = ANY($1) RETURNING *`, [vorher.map(z => z.id)]), je = new Map(neu.map(z => [z.id, z]))
    ergebnis.verwaist += neu.length
    folgen.push(...vorher.map(z => ({ d, besitzer: id, alt: z, neu: je.get(z.id) })))
  }
  // Entfernte Elemente in Listen: Bis hierher hielt „weg“ fest, dass sie nicht zurückkommen. Neue Nummer, keine neue Version: Das soll zu den Geräten,
  // aber mit keiner Eingabe zusammenstoßen
  await c.query(`SELECT set_config('abgleich.schreiben', 'nur_nummer', true)`)
  for (const d of tabellen) for (const [spalte, feld] of Object.entries(d.vereinigen)) {
    if (feld === null) continue
    const faellig = `coalesce((x ->> 'weg')::boolean, false) AND (x ->> 'am')::timestamptz < ${alt}`
    ergebnis.elemente += (await c.query(`UPDATE ${d.name} t SET ${spalte} = (SELECT coalesce(jsonb_agg(x ORDER BY nr) FILTER (WHERE NOT (${faellig})), '[]') FROM jsonb_array_elements(t.${spalte}) WITH ORDINALITY AS l (x, nr))
      WHERE ${d.besitzer} = $1 AND jsonb_typeof(${spalte}) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.${spalte}) AS l (x) WHERE ${faellig})`, [id])).rowCount
  }
  await c.query(`SELECT set_config('abgleich.schreiben', '', true)`)
  if (folgen.length) await fach.abgleich.folgen(c, folgen, { herkunft: 'server', jetzt: folgen[0].neu.geaendert_am })
  if (art === 'person') {
    ergebnis.konflikte += (await c.query(`DELETE FROM abgleich_konflikt WHERE benutzer_id = $1 AND erstellt_am < ${jetzt} - make_interval(days => $2)`, [id, FRISTEN.konflikt])).rowCount
    await c.query(`DELETE FROM abgleich_anfrage WHERE benutzer_id = $1 AND am < ${jetzt} - make_interval(days => $2)`, [id, FRISTEN.anfrage])
    await fach.abgleich.konflikteBegrenzen(c, id)
    await fach.abgleich.anfragenBegrenzen(c, id)
  }
}

/** Beim Haushalt dazu: seit 30 Tagen aufgelöst (dann verschwindet er ganz, Ergebnis true), Anträge, verfallene Einladungen. Der Aufrufer hält die Sperre. */
export async function haushaltAufraeumen(c, fach, id, jetzt) {
  if ((await c.query(`SELECT 1 FROM haushalt h WHERE id = $1 AND aufgeloest_am < ${jetzt} - make_interval(days => $2) AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = h.id)`, [id, HAUSHALT.aufgeloestTage])).rowCount) { await haushaltLoeschen(c, fach, id); return true }
  await antragPruefen(c, id, jetzt)
  await c.query(`DELETE FROM haushalt_einladung WHERE haushalt_id = $1 AND (laeuft_ab < ${jetzt} OR benutzt_am IS NOT NULL)`, [id])
  return false
}

/**
 * @param {import('pg').Pool} pool
 * @param {import('./fach.js').Fach} fach
 * @param {string} jetzt SQL-Ausdruck für die Zeit des Laufs (Tests verstellen sie)
 */
export async function aufraeumen(pool, fach, jetzt = 'now()') {
  const ergebnis = { grabsteine: 0, verwaist: 0, elemente: 0, konflikte: 0, haushalte: 0, protokoll: 0, ausgelassen: 0, fehler: [] }
  // Ein Besitzer, bei dem etwas scheitert, hält die übrigen nicht auf. Gemeldet wird ohne Inhalt der Zeile
  const einzeln = async (fn) => { try { await fn() } catch (e) { if (e.status === 503) ergebnis.ausgelassen++; else ergebnis.fehler.push(`${e.code ?? ''} ${e.message}`.trim()) } }
  // Konten, deren Löschen abgebrochen ist
  for (const { id } of (await pool.query('SELECT id FROM benutzer WHERE loeschen_seit IS NOT NULL ORDER BY id')).rows) await einzeln(() => kontoLoeschen(pool, fach, id))
  const { rows } = await pool.query(`SELECT 'p' AS art, id FROM benutzer WHERE loeschen_seit IS NULL UNION ALL SELECT 'h', id FROM haushalt ORDER BY art DESC, id`)
  for (const { art, id } of rows) {
    const b = art === 'h' ? haushalt(id) : person(id)
    // Zählt nur, was festgeschrieben wurde: fn kann mehrmals laufen
    await einzeln(async () => {
      const e = await mitSperren(pool, { besitzer: () => [b] }, async (c) => { const e = { grabsteine: 0, verwaist: 0, elemente: 0, konflikte: 0, haushalte: 0 }; if (art === 'h' && await haushaltAufraeumen(c, fach, id, jetzt)) return { ...e, haushalte: 1 }; await besitzerAufraeumen(c, fach, b, jetzt, e); return e })
      for (const k of Object.keys(e)) ergebnis[k] += e[k]
    })
  }
  ergebnis.protokoll = (await pool.query(`DELETE FROM protokoll WHERE zeit < ${jetzt} - make_interval(days => $1)`, [FRISTEN.protokoll])).rowCount ?? 0
  await pool.query(`DELETE FROM kontoereignis WHERE am < ${jetzt} - make_interval(days => $1)`, [FRISTEN.protokoll])
  await pool.query(`DELETE FROM zugriff WHERE tag < (${jetzt} - make_interval(days => $1))::date`, [FRISTEN.protokoll])
  await pool.query(`DELETE FROM hinweis WHERE am < ${jetzt} - make_interval(days => $1)`, [HINWEIS_TAGE])
  await pool.query(`DELETE FROM verbindung WHERE laeuft_ab < ${jetzt} - interval '30 days'`)
  await pool.query(`DELETE FROM sitzung WHERE laeuft_ab < now()`)
  await pool.query(`DELETE FROM anmeldeschritt WHERE laeuft_ab < now()`)
  await pool.query(`UPDATE benutzer SET totp_neu = NULL, totp_neu_bis = NULL WHERE totp_neu_bis < now()`)
  await pool.query(`DELETE FROM anmeldegeraet WHERE laeuft_ab < now()`)
  await pool.query(`DELETE FROM anmeldeversuch WHERE zeit < now() - interval '1 day'`)
  // Von erledigten Aufträgen bleiben Art, Zeit und Fehler. Eine Art, die es nicht mehr gibt, holt niemand mehr ab
  await pool.query(`DELETE FROM auftrag WHERE (stand IN ('fertig', 'verfallen') AND beendet_am < ${jetzt} - make_interval(days => $1)) OR (stand = 'gescheitert' AND beendet_am < ${jetzt} - make_interval(days => $2)) OR (stand = 'offen' AND art <> ALL($3) AND faellig_am < ${jetzt} - make_interval(days => $2))`, [FRISTEN.auftrag, FRISTEN.auftrag_gescheitert, Object.keys(fach.auftraege)])
  for (const schritt of fach.aufbewahrung) await schritt(pool, { jetzt })
  return ergebnis
}
