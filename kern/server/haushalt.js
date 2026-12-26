// Haushalte: Mitgliedschaften entstehen und enden nur hier. Der Aufrufer hält die Sperren aller betroffenen Personen und Haushalte (sperren.js); ein
// Haushalt, der dabei erst entsteht, bekommt seine Kennung vorher, damit auch er gesperrt ist.
import { randomBytes } from 'node:crypto'
import { stromVon } from './abgleich.js'
import { beantwortet, ereignis, hinweisen } from './ereignis.js'
import { Fehler, tokenHash } from './hilfen.js'
import { etwasMitzunehmen, mitnehmen } from './mitnehmen.js'

/** mitglieder je Haushalt; haushalte je Person (auch aufgelöste, die sie als Letzte verließ); amTag: neue je Person; einladungen: offene je Haushalt; antragTage: Ruhe der Verwalter und Frist eines Antrags; aufgeloestTage: bis zum Löschen. */
export const HAUSHALT = { mitglieder: 12, haushalte: 5, amTag: 3, einladungen: 20, einladungTage: 7, antragTage: 14, aufgeloestTage: 30 }

/** Legt für eine Person einen eigenen Haushalt an, sie ist Verwalter. Er wird Vorgabe, wenn sie noch keine hat. Ergebnis: seine Kennung. */
export async function haushaltAnlegen(c, person, name = null, id = null) {
  const { rows: [h] } = await c.query(`INSERT INTO haushalt (id, name) SELECT coalesce($3::uuid, uuidv7()), coalesce($2, left('Haushalt von ' || anzeigename, 60)) FROM benutzer WHERE id = $1 RETURNING id`, [person, name, id])
  await c.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle, vorgabe) VALUES ($1, $2, 'verwalter', NOT EXISTS (SELECT 1 FROM haushalt_mitglied WHERE benutzer_id = $2 AND vorgabe))`, [h.id, person])
  return h.id
}

/** Freigaben zwischen Personen enden, sobald die beiden keinen gemeinsamen Haushalt mehr haben. Befristete Hilfe durch einen Admin bleibt. person leer: alle. */
export async function freigabenBeenden(c, person = null) {
  await c.query(`UPDATE freigabe f SET widerrufen_am = now() WHERE widerrufen_am IS NULL AND zweck IN ('sehen', 'eintragen') AND NOT hilfe AND ($1::uuid IS NULL OR geber = $1 OR empfaenger = $1::text)
    AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN haushalt_mitglied y USING (haushalt_id) WHERE x.benutzer_id = f.geber AND y.benutzer_id::text = f.empfaenger)`, [person])
}

/** Der älteste verbliebene Haushalt wird Vorgabe, wenn die Person keine mehr hat. */
export async function vorgabeSichern(c, person) {
  // Eine ruhende nur, wenn die Person keine andere hat: Neues landete sonst, wo sie es nicht sieht
  await c.query('UPDATE haushalt_mitglied SET vorgabe = false WHERE benutzer_id = $1 AND vorgabe AND ruht AND EXISTS (SELECT 1 FROM haushalt_mitglied WHERE benutzer_id = $1 AND NOT ruht)', [person])
  await c.query(`UPDATE haushalt_mitglied SET vorgabe = true WHERE benutzer_id = $1 AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied WHERE benutzer_id = $1 AND vorgabe)
    AND haushalt_id = (SELECT haushalt_id FROM haushalt_mitglied WHERE benutzer_id = $1 ORDER BY ruht, seit, haushalt_id LIMIT 1)`, [person])
}

/** Hat ein Haushalt keinen Verwalter mit aktivem Konto mehr, rückt das am längsten zugehörige aktive Mitglied nach, und alle erfahren es. */
export async function verwalterSichern(c, haushalt) {
  const { rows: m } = await c.query(`SELECT m.benutzer_id AS id, m.rolle, m.ruht, b.aktiv, b.anzeigename AS name FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1 ORDER BY b.aktiv DESC, m.ruht, m.seit, m.benutzer_id`, [haushalt])
  if (!m.length || m.some(x => x.rolle === 'verwalter' && x.aktiv)) return
  // Niemand Besseres da: Der deaktivierte Verwalter bleibt es
  if (m.some(x => x.rolle === 'verwalter') && !(m[0].aktiv && !m[0].ruht)) return
  await verwalterMachen(c, haushalt, m[0].id)
}
/** Macht ein Mitglied zum Verwalter und sagt es allen im Haushalt, außer der Person, die die Rolle selbst vergeben hat (durch). */
export async function verwalterMachen(c, haushalt, person, durch = null) {
  const { rows: [w] } = await c.query(`UPDATE haushalt_mitglied m SET rolle = 'verwalter' FROM benutzer b, haushalt h WHERE m.haushalt_id = $1 AND m.benutzer_id = $2 AND b.id = m.benutzer_id AND h.id = m.haushalt_id RETURNING b.anzeigename AS name, h.name AS haushalt`, [haushalt, person])
  await hinweisen(c, (await mitgliederIds(c, haushalt)).filter(id => id !== durch), 'haushalt.verwalter', { haushalt, haushalt_name: w.haushalt, person, name: w.name })
}
export const mitgliederIds = async (c, haushalt) => (await c.query('SELECT benutzer_id AS id FROM haushalt_mitglied WHERE haushalt_id = $1', [haushalt])).rows.map(z => z.id)

/**
 * Eine Person verlässt einen Haushalt (Austritt, entfernt, Konto gelöscht). Gemeinsames bleibt. Geht der letzte Verwalter, rückt jemand nach; geht das
 * letzte Mitglied, gilt der Haushalt als aufgelöst.
 * @param {import('./fach.js').Fach|null} [fach]
 */
export async function mitgliedschaftBeenden(c, haushalt, person, fach = null) {
  await fach?.beimAustritt(c, { haushalt, person })
  await c.query('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person])
  await freigabenBeenden(c, person)
  await c.query('DELETE FROM abgleich_konflikt WHERE strom = $1 AND benutzer_id = $2', [stromVon('h', haushalt), person])
  await c.query('DELETE FROM haushalt_einladung WHERE haushalt_id = $1 AND erstellt_von = $2', [haushalt, person])
  await c.query('DELETE FROM haushalt_antrag WHERE haushalt_id = $1 AND benutzer_id = $2', [haushalt, person])
  await c.query(`UPDATE haushalt SET aufgeloest_am = now(), aufgeloest_von = $2 WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1)`, [haushalt, person])
  await verwalterSichern(c, haushalt)
  await vorgabeSichern(c, person)
}

/** Zählt gegen die Grenze je Person: ihre Mitgliedschaften und aufgelöste Haushalte, die sie als Letzte verließ. */
export async function anzahlPruefen(c, person) {
  const { rows: [{ n }] } = await c.query('SELECT (SELECT count(*) FROM haushalt_mitglied WHERE benutzer_id = $1)::int + (SELECT count(*) FROM haushalt WHERE aufgeloest_von = $1 AND aufgeloest_am IS NOT NULL)::int AS n', [person])
  if (n > HAUSHALT.haushalte) throw new Fehler(409, 'haushalt.zu_viele')
}

/** Der älteste Haushalt, in dem die Person allein ist, außer dem genannten. */
const allein = async (c, person, ausser) => (await c.query(`SELECT m.haushalt_id AS id FROM haushalt_mitglied m WHERE benutzer_id = $1 AND haushalt_id <> $2 AND NOT ruht
  AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied x WHERE x.haushalt_id = m.haushalt_id AND x.benutzer_id <> $1) ORDER BY seit, haushalt_id LIMIT 1`, [person, ausser])).rows[0]?.id ?? null
const istAllein = async (c, person, haushalt) => !(await c.query('SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id <> $2 LIMIT 1', [haushalt, person])).rowCount

/**
 * Verlässt den Haushalt und nimmt auf Wunsch selbst Angelegtes mit: in den ältesten Haushalt, in dem die Person allein ist, sonst in einen neuen eigenen,
 * nie ungefragt in einen geteilten. Bleibt sie ohne Haushalt, bekommt sie einen neuen eigenen.
 * @param {any} c
 * @param {import('./fach.js').Fach} fach
 * @param {{haushalt: string, person: string, kopieren: boolean, kuerzen?: boolean, neu: string, vorher?: () => Promise<any>}} angaben neu: Kennung, die ein neuer
 *   Haushalt bekäme; vorher: läuft nach dem Kopieren und vor dem Verlassen
 * @returns {Promise<{kopiert: number, ausgelassen: number, ziel: string|null}>} ziel: der Haushalt mit den Kopien, leer, wenn es nichts zu kopieren gab
 */
export async function verlassen(c, fach, { haushalt, person, kopieren, kuerzen = false, neu, vorher = async () => {} }) {
  let ergebnis = { kopiert: 0, ausgelassen: 0, ziel: null }
  if (kopieren && await etwasMitzunehmen(c, fach, haushalt, person)) {
    const nach = await allein(c, person, haushalt) ?? await haushaltAnlegen(c, person, null, neu)
    ergebnis = { ...await mitnehmen(c, fach, { von: haushalt, nach, person, kuerzen }), ziel: nach }
  }
  await vorher()
  await mitgliedschaftBeenden(c, haushalt, person, fach)
  if (!(await c.query('SELECT 1 FROM haushalt_mitglied WHERE benutzer_id = $1 AND NOT ruht LIMIT 1', [person])).rowCount) { await haushaltAnlegen(c, person, null, neu); await vorgabeSichern(c, person) }
  return ergebnis
}

/**
 * Austritt auf eigenen Wunsch. nachfolge: wird Verwalter, wenn sonst keiner bliebe, noch vor dem Austritt und in derselben Transaktion: Scheitert er,
 * hat niemand die Rolle bekommen. Bleibt einer, zählt die Angabe nicht, ebenso von einfachen Mitgliedern und Ruhenden, sie vergeben keine Rollen.
 * uebergeben: ob sie Verwalter wurde.
 */
export async function austreten(c, fach, { haushalt, person, kopieren, nachfolge = null, neu }) {
  const { rows: m } = await c.query('SELECT m.benutzer_id AS id, m.rolle, m.ruht, b.aktiv, b.loeschen_seit IS NOT NULL AS weg FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1', [haushalt])
  const andere = m.filter(x => x.id !== person), ich = m.find(x => x.id === person), bleibtKeiner = ich.rolle === 'verwalter' && !andere.some(x => x.rolle === 'verwalter' && x.aktiv && !x.ruht)
  const uebergeben = bleibtKeiner && !ich.ruht && !!nachfolge
  if (uebergeben) {
    // Auch wenn niemand mehr da ist: Wer an jemanden übergeben will, der inzwischen gegangen ist, löste den Haushalt sonst ungewollt auf
    const folgt = andere.find(x => x.id === nachfolge && !x.weg)
    if (!folgt) throw new Fehler(404, 'person.unbekannt')
    if (!folgt.aktiv) throw new Fehler(409, 'haushalt.letzter_verwalter')
    await rolleSetzen(c, haushalt, nachfolge, 'verwalter', person)
  }
  if (!andere.length && (await c.query('SELECT count(*)::int AS n FROM haushalt_mitglied WHERE benutzer_id = $1', [person])).rows[0].n === 1) throw new Fehler(409, 'haushalt.allein')
  // Allein nur dann mit Kopie, wenn es dafür schon einen Ort gibt: Sonst entstünde derselbe Haushalt neu, beliebig oft, und der alte läge noch 30 Tage da
  if (!andere.length && kopieren && !await allein(c, person, haushalt)) throw new Fehler(409, 'haushalt.allein')
  if (andere.length && bleibtKeiner && !uebergeben) throw new Fehler(409, 'haushalt.letzter_verwalter')
  return { ...await verlassen(c, fach, { haushalt, person, kopieren, neu }), uebergeben }
}

/** Ein Verwalter entfernt jemanden. Selbst Angelegtes bekommt die Person immer als Kopie; wo sie liegt und was nicht passt, nennt ein Hinweis. */
export async function entfernen(c, fach, { haushalt, person, durch, angelegtesLoeschen, neu }) {
  const nameVon = async (id) => (await c.query('SELECT name FROM haushalt WHERE id = $1', [id])).rows[0]?.name ?? null, name = await nameVon(haushalt)
  const r = await verlassen(c, fach, { haushalt, person, kopieren: true, kuerzen: true, neu, vorher: async () => { if (angelegtesLoeschen) await angelegtesEntfernen(c, fach, haushalt, person, durch) } })
  await hinweisen(c, person, 'haushalt.entfernt', { haushalt, haushalt_name: name, ziel: r.ziel, ziel_name: await nameVon(r.ziel), kopiert: r.kopiert, ausgelassen: r.ausgelassen })
  return r
}
/** Macht alles, was die Person im Haushalt angelegt hat, zu Grabsteinen: Die Geräte der anderen erfahren so davon. */
async function angelegtesEntfernen(c, fach, haushalt, person, durch) {
  const folgen = []
  for (const d of fach.abgleich.tabellen.values()) {
    if (d.besitz !== 'haushalt') continue
    const { rows: vorher } = await c.query(`SELECT * FROM ${d.name} WHERE haushalt_id = $1 AND erstellt_von = $2 AND geloescht_am IS NULL`, [haushalt, person])
    if (!vorher.length) continue
    const je = new Map((await c.query(`UPDATE ${d.name} SET geloescht_am = now(), herkunft = 'server', geaendert_von = $2 WHERE id = ANY($1) RETURNING *`, [vorher.map(z => z.id), durch])).rows.map(z => [z.id, z]))
    folgen.push(...vorher.map(alt => ({ d, besitzer: haushalt, alt, neu: je.get(alt.id) })))
  }
  if (folgen.length) await fach.abgleich.folgen(c, folgen, { herkunft: 'server', jetzt: folgen[0].neu.geaendert_am })
}

// ---- Einladungen ----

// 32 Zeichen ohne I, L, O und U: 10 davon sind 50 Bit
const ZEICHEN = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const neuerCode = () => [...randomBytes(10)].map(b => ZEICHEN[b % 32]).join('').replace(/^(.{5})/, '$1-')
/** Eingetippter Code in der gespeicherten Form: Verwechselbares und Trennzeichen zählen nicht. */
const codeHash = (code) => tokenHash(code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, ''))

/**
 * Einladungen, deren Code gilt: nicht benutzt, nicht abgelaufen, und wer ihn schrieb, verwaltet hier noch mit aktivem Konto. Beim Eingeben, in der Liste und
 * beim Zählen dieselbe Bedingung: Sonst stünde ein Code als offen da, den niemand mehr annimmt.
 */
const OFFENE = `FROM haushalt_einladung e JOIN haushalt h ON h.id = e.haushalt_id
    JOIN haushalt_mitglied m ON m.haushalt_id = e.haushalt_id AND m.benutzer_id = e.erstellt_von AND m.rolle = 'verwalter' AND NOT m.ruht JOIN benutzer b ON b.id = m.benutzer_id AND b.aktiv
    WHERE e.benutzt_am IS NULL AND e.laeuft_ab > now() AND h.aufgeloest_am IS NULL`
/** Offene Einladung zu einem Code: {id, haushalt} oder null. */
export const einladungFinden = async (c, code) => (await c.query(`SELECT e.id, e.haushalt_id AS haushalt ${OFFENE} AND e.code_hash = $1`, [codeHash(code)])).rows[0] ?? null
/** Offene Einladungen eines Haushalts, die neuesten zuerst, ohne den Code. */
export const offeneEinladungen = async (c, haushalt) => (await c.query(`SELECT e.id, b.anzeigename AS von, e.erstellt_am, e.laeuft_ab ${OFFENE} AND e.haushalt_id = $1 ORDER BY e.erstellt_am DESC`, [haushalt])).rows
export async function einladen(c, haushalt, person) {
  if ((await offeneEinladungen(c, haushalt)).length >= HAUSHALT.einladungen) throw new Fehler(429, 'fehler.zu_viele')
  const code = neuerCode()
  const { rows: [z] } = await c.query(`INSERT INTO haushalt_einladung (code_hash, haushalt_id, erstellt_von, laeuft_ab) VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id, laeuft_ab`, [codeHash(code), haushalt, person, HAUSHALT.einladungTage])
  return { id: z.id, code, laeuft_ab: z.laeuft_ab }
}

/** Gehört die Person schon dazu, oder ist noch Platz? Beim Prüfen eines Codes und beim Beitreten gleich: Sonst beantwortete sie alle Fragen umsonst. */
export async function platzPruefen(c, haushalt, person) {
  const andere = await mitgliederIds(c, haushalt), dabei = andere.includes(person)
  if (!dabei && andere.length >= HAUSHALT.mitglieder) throw new Fehler(409, 'haushalt.voll')
  return { dabei, andere }
}

/** Mit einem Code beitreten. Der neue Haushalt wird Vorgabe. */
export async function beitreten(c, fach, { person, einladung, kopieren, behalten }) {
  const { haushalt } = einladung, { dabei, andere } = await platzPruefen(c, haushalt, person)
  if (dabei) return haushalt // der Code bleibt für jemand anderen
  const vorgabe = (await c.query('SELECT haushalt_id AS id, ruht FROM haushalt_mitglied WHERE benutzer_id = $1 AND vorgabe', [person])).rows[0], bisher = vorgabe?.id
  await c.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [haushalt, person])
  // Wer dort ruht, sieht den Haushalt nicht und nimmt auch nichts mit
  if (bisher && kopieren && !vorgabe.ruht) await mitnehmen(c, fach, { von: bisher, nach: haushalt, person })
  if (bisher && !behalten && await istAllein(c, person, bisher)) await mitgliedschaftBeenden(c, bisher, person, fach)
  await c.query('UPDATE haushalt_mitglied SET vorgabe = false WHERE benutzer_id = $1 AND vorgabe', [person])
  await c.query('UPDATE haushalt_mitglied SET vorgabe = true WHERE benutzer_id = $1 AND haushalt_id = $2', [person, haushalt])
  await anzahlPruefen(c, person)
  await c.query('UPDATE haushalt_einladung SET benutzt_am = now() WHERE id = $1', [einladung.id])
  const { rows: [b] } = await c.query('SELECT b.anzeigename AS name, h.name AS haushalt FROM benutzer b, haushalt h WHERE b.id = $1 AND h.id = $2', [person, haushalt])
  // Wer ihr das Eintragen schon erlaubt hat (aus einem anderen gemeinsamen Haushalt), wird nicht noch einmal gefragt
  const erlaubt = (await c.query(`SELECT DISTINCT geber AS id FROM freigabe WHERE geber = ANY($1) AND empfaenger = $2 AND zweck = 'eintragen' AND widerrufen_am IS NULL AND NOT ruht AND (bis IS NULL OR bis > now())`, [andere, person])).rows.map(z => z.id)
  const neu = { haushalt, haushalt_name: b.haushalt, person, name: b.name }
  await hinweisen(c, andere.filter(id => !erlaubt.includes(id)), 'haushalt.neu', neu)
  await hinweisen(c, erlaubt, 'haushalt.neu', { ...neu, erlaubt: true })
  // Wieder dabei: Endet es noch einmal, soll nicht auch der alte Hinweis wieder dastehen
  await beantwortet(c, 'haushalt.entfernt', { haushalt }, person)
  return haushalt
}

/** Rolle eines Mitglieds setzen. Einer mit aktivem Konto bleibt immer Verwalter. durch: wer sie vergibt. */
export async function rolleSetzen(c, haushalt, person, rolle, durch) {
  const { rows: m } = await c.query('SELECT m.benutzer_id AS id, m.rolle, m.ruht, b.aktiv FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1', [haushalt]), wer = m.find(x => x.id === person)
  if (!wer) throw new Fehler(404, 'person.unbekannt')
  if (wer.ruht) throw new Fehler(409, 'haushalt.ruht')
  if (wer.rolle === rolle) return
  if (rolle === 'verwalter') { await c.query('DELETE FROM haushalt_antrag WHERE haushalt_id = $1', [haushalt]); return verwalterMachen(c, haushalt, person, durch) }
  if (!m.some(x => x.id !== person && x.rolle === 'verwalter' && x.aktiv && !x.ruht)) throw new Fehler(409, 'haushalt.letzter_verwalter')
  await c.query(`UPDATE haushalt_mitglied SET rolle = 'mitglied' WHERE haushalt_id = $1 AND benutzer_id = $2`, [haushalt, person])
  await c.query('DELETE FROM haushalt_einladung WHERE haushalt_id = $1 AND erstellt_von = $2', [haushalt, person])
}

// ---- Antrag auf die Verwalterrolle ----

/** Hat ein Verwalter die App in der letzten Zeit benutzt? jetzt: SQL-Ausdruck. */
const verwalterDa = async (c, haushalt, jetzt = 'now()') => !!(await c.query(`SELECT 1 FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1 AND m.rolle = 'verwalter' AND b.zuletzt_am > ${jetzt} - make_interval(days => $2) LIMIT 1`, [haushalt, HAUSHALT.antragTage])).rowCount
export async function antragStellen(c, haushalt, person) {
  if (await verwalterDa(c, haushalt) || (await c.query('SELECT 1 FROM haushalt_antrag WHERE haushalt_id = $1 AND widerspruch_am IS NULL', [haushalt])).rowCount) throw new Fehler(409, 'haushalt.verwalter_da')
  await c.query('INSERT INTO haushalt_antrag (haushalt_id, benutzer_id) VALUES ($1, $2) ON CONFLICT (haushalt_id) DO UPDATE SET benutzer_id = EXCLUDED.benutzer_id, am = now(), widerspruch_am = NULL', [haushalt, person])
  const { rows } = await c.query(`SELECT m.benutzer_id AS id FROM haushalt_mitglied m WHERE haushalt_id = $1 AND rolle = 'verwalter'`, [haushalt])
  const { rows: [b] } = await c.query('SELECT b.anzeigename AS name, h.name AS haushalt FROM benutzer b, haushalt h WHERE b.id = $1 AND h.id = $2', [person, haushalt])
  await hinweisen(c, rows.map(z => z.id), 'haushalt.antrag', { haushalt, haushalt_name: b.haushalt, person, name: b.name })
}
/** Nachtlauf: Ein Antrag verfällt, sobald ein Verwalter die App benutzt oder widerspricht; sonst gilt er nach der Frist. */
export async function antragPruefen(c, haushalt, jetzt = 'now()') {
  const { rows: [a] } = await c.query(`SELECT a.benutzer_id AS person, a.widerspruch_am IS NOT NULL AS widersprochen, a.am < ${jetzt} - make_interval(days => $2) AS faellig,
      EXISTS (SELECT 1 FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1 AND m.rolle = 'verwalter' AND b.zuletzt_am > a.am) AS benutzt,
      EXISTS (SELECT 1 FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = $1 AND m.benutzer_id = a.benutzer_id AND m.rolle = 'mitglied' AND NOT m.ruht AND b.aktiv) AS darf
    FROM haushalt_antrag a WHERE a.haushalt_id = $1`, [haushalt, HAUSHALT.antragTage])
  if (!a || (!a.faellig && !a.benutzt && !a.widersprochen && a.darf)) return
  await c.query('DELETE FROM haushalt_antrag WHERE haushalt_id = $1', [haushalt])
  if (a.faellig && !a.benutzt && !a.widersprochen && a.darf && !await verwalterDa(c, haushalt, jetzt)) await verwalterMachen(c, haushalt, a.person)
}

// ---- Papierkorb ----

/** Endgültig leeren: alle Grabsteine des Haushalts samt Fassungen. Andere Geräte laden den Strom neu. */
export async function papierkorbLeeren(c, fach, haushalt) {
  let n = 0, hoechste = 0
  for (const d of fach.abgleich.tabellen.values()) {
    if (d.besitz !== 'haushalt') continue
    const { rows } = await c.query(`DELETE FROM ${d.name} WHERE haushalt_id = $1 AND geloescht_am IS NOT NULL RETURNING id, aenderung_nr`, [haushalt])
    if (!rows.length) continue
    n += rows.length
    hoechste = Math.max(hoechste, ...rows.map(z => Number(z.aenderung_nr)))
    await c.query('DELETE FROM verlauf WHERE haushalt_id = $1 AND tabelle = $2 AND zeile_id = ANY($3)', [haushalt, d.name, rows.map(z => z.id)])
  }
  if (n) await c.query('INSERT INTO abgleich_bereinigt (strom, bis_nr) VALUES ($1, $2) ON CONFLICT (strom) DO UPDATE SET bis_nr = GREATEST(abgleich_bereinigt.bis_nr, EXCLUDED.bis_nr)', [stromVon('h', haushalt), hoechste])
  return n
}

// ---- Befehle im Container ----

/** Gibt einen aufgelösten Haushalt der Person zurück, die ihn als Letzte verließ. */
export async function zurueckgeben(c, haushalt) {
  const { rows: [h] } = await c.query('SELECT h.aufgeloest_von AS person, h.name, b.aktiv FROM haushalt h LEFT JOIN benutzer b ON b.id = h.aufgeloest_von WHERE h.id = $1 AND h.aufgeloest_am IS NOT NULL', [haushalt])
  if (!h?.person) throw new Error('Diesen aufgelösten Haushalt gibt es nicht')
  await c.query('UPDATE haushalt SET aufgeloest_am = NULL, aufgeloest_von = NULL WHERE id = $1', [haushalt])
  await c.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'verwalter')`, [haushalt, h.person])
  await vorgabeSichern(c, h.person)
  await ereignis(c, h.person, 'haushalt.zurueckgegeben', 'Befehl im Container')
  return h.name
}
