// Beim Wechsel des Haushalts kommen selbst angelegte Zeilen als Kopie mit, dazu, was sie brauchen. Das Original bleibt stehen. Der Aufrufer hält die
// Sperren beider Haushalte. Welche Tabellen mitkommen und was eine Zeile braucht, sagt das Fach (mitnehmen).
import { Fehler } from './hilfen.js'

/**
 * @param {any} c
 * @param {import('./fach.js').Fach} fach
 * @param {{von: string, nach: string, person: string, kuerzen?: boolean}} angaben
 *   kuerzen: Was nicht in die Grenze des Ziels passt, bleibt weg (entfernt durch andere); sonst bricht der ganze Wechsel ab
 * @returns {Promise<{kopiert: number, ausgelassen: number}>}
 */
export async function mitnehmen(c, fach, { von, nach, person, kuerzen = false }) {
  const { abgleich } = fach, tabellen = [...abgleich.tabellen.values()].filter(d => d.mitnehmen), schluessel = (t, id) => t + ':' + id
  // Was kommt mit? Eigenes, dann alles, was es braucht, auch von anderen angelegt
  const dabei = new Map(), offen = []
  const dazu = (d, zeilen) => { for (const z of zeilen) if (!dabei.has(schluessel(d.name, z.id))) { dabei.set(schluessel(d.name, z.id), { d, z, daten: abgleich.inhalt(d.name, z) }); offen.push(schluessel(d.name, z.id)) } }
  for (const d of tabellen) dazu(d, (await c.query(`SELECT * FROM ${d.name} WHERE haushalt_id = $1 AND erstellt_von = $2 AND geloescht_am IS NULL ORDER BY aenderung_nr`, [von, person])).rows)
  while (offen.length) {
    const { d, daten } = dabei.get(offen.pop())
    for (const { tabelle, id } of d.mitnehmen.braucht(daten)) {
      const D = abgleich.tabellen.get(tabelle)
      if (D?.mitnehmen && !dabei.has(schluessel(tabelle, id))) dazu(D, (await c.query(`SELECT * FROM ${tabelle} WHERE haushalt_id = $1 AND id = $2 AND geloescht_am IS NULL`, [von, id])).rows)
    }
  }
  // Kennungen vorab: Verweise im Inhalt dürfen auch auf Zeilen derselben Tabelle zeigen
  const karte = new Map(), neu = (t, id) => karte.get(schluessel(t, id)) ?? null, geschrieben = []
  let ausgelassen = 0
  const plan = []
  for (const d of tabellen) for (const x of dabei.values()) if (x.d === d) plan.push(x)
  const mengen = new Map()
  for (const { d, z, daten } of plan) {
    // Gibt es im Ziel schon eine Zeile mit diesem Schlüssel, bleibt sie, und Verweise zeigen auf sie
    const wo = Object.entries(d.schluesselWo ?? {}), roh = (s) => z[s] ?? null
    if (d.schluessel.length && wo.every(([s, w]) => (roh(s) === null) === (w === 'leer'))) {
      const { rows: [da] } = await c.query(`SELECT id FROM ${d.name} WHERE haushalt_id = $1${d.schluessel.map((s, i) => ` AND ${s} IS NOT DISTINCT FROM $${i + 2}`).join('')}${wo.map(([s, w]) => ` AND ${s} IS ${w === 'leer' ? '' : 'NOT '}NULL`).join('')}${d.schluesselWo ? ' AND geloescht_am IS NULL' : ''}`, [nach, ...d.schluessel.map(roh)])
      if (da) { karte.set(schluessel(d.name, z.id), da.id); continue }
    }
    if (!mengen.has(d)) { const { rows: [m] } = await c.query(`SELECT count(*)::int AS zeilen, coalesce(sum(groesse), 0)::float8 AS byte FROM ${d.name} WHERE haushalt_id = $1`, [nach]); mengen.set(d, m) }
    const m = mengen.get(d)
    if (m.zeilen + 1 > d.grenze.zeilen || m.byte + z.groesse > d.grenze.byte) { if (!kuerzen) throw new Fehler(409, 'haushalt.kein_platz'); ausgelassen++; continue }
    m.zeilen++; m.byte += z.groesse
    const { rows: [{ id }] } = await c.query('SELECT uuidv7() AS id')
    karte.set(schluessel(d.name, z.id), id)
    geschrieben.push({ d, id, daten })
  }
  const fertig = []
  for (const { d, id, daten } of geschrieben) {
    const kopie = structuredClone(daten)
    // Ohne das Ziel eines festen Bezugs hat eine Zeile keinen Sinn (eine Notiz an einem fremden Rezept)
    let sinnlos = false, vorher
    for (const [s, { ziel, art }] of Object.entries(d.bezug)) if (kopie[s]) { vorher = schluessel(ziel, kopie[s]); kopie[s] = neu(ziel, kopie[s]); if (!kopie[s] && art === 'fest') { sinnlos = true; if (dabei.has(vorher)) ausgelassen++ } }
    if (sinnlos) continue
    d.mitnehmen.umschreiben(kopie, neu)
    const satz = { id, haushalt_id: nach, erstellt_von: person, geaendert_von: person, geaendert_geraet: null, herkunft: 'server', ...Object.fromEntries(Object.entries(d.spalten).map(([n, [typ]]) => [n, kopie[n] === null || kopie[n] === undefined ? null : typ === 'json' ? JSON.stringify(kopie[n]) : kopie[n]])) }
    const namen = Object.keys(satz), { rows: [z] } = await c.query(`INSERT INTO ${d.name} (${namen.join(', ')}) VALUES (${namen.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING *`, Object.values(satz))
    if (d.verlauf) await abgleich.verlaufMerken(c, d, z)
    fertig.push({ d, besitzer: nach, alt: null, neu: z })
  }
  if (fertig.some(x => x.d.verlauf)) await abgleich.verlaufBegrenzen(c, nach)
  if (fertig.length) await abgleich.folgen(c, fertig, { herkunft: 'server', jetzt: fertig[0].neu.geaendert_am })
  return { kopiert: fertig.length, ausgelassen }
}

/** Hat die Person in diesem Haushalt etwas angelegt, das mitkäme? */
export async function etwasMitzunehmen(c, fach, haushalt, person) {
  for (const d of fach.abgleich.tabellen.values()) if (d.mitnehmen && (await c.query(`SELECT 1 FROM ${d.name} WHERE haushalt_id = $1 AND erstellt_von = $2 AND geloescht_am IS NULL LIMIT 1`, [haushalt, person])).rowCount) return true
  return false
}
