// Freigaben geben, ändern, widerrufen. Sie gelten sofort und nur mit Netz: Ein alter Ausgangskorb könnte sonst eine widerrufene wieder einschalten.
// Der Aufrufer hält die Sperre der gebenden Person und, wenn der Empfänger eine Person ist, auch seine (sperren.js): Ein gleichzeitiger Austritt
// übersähe die neue Freigabe sonst, und sie lebte beim Wiederbeitritt auf.
import { OHNE_NOTIZEN, freieFelder } from '../gemeinsam/bereiche.js'
import { beantwortet, ereignis, frischPruefen, hinweisen } from './ereignis.js'
import { freigabenBeenden } from './haushalt.js'
import { Fehler } from './hilfen.js'
import { BESTEHT, bereichAn } from './rechte.js'

/** Zwecke, bei denen Daten zu jemand anderem gelangen: Länger als 7 Tage gibt es sie nur mit frischer Anmeldung, und die übrigen Geräte erfahren es. */
const HEIKEL = ['sehen', 'anbieter', 'haus', 'trainingsapp', 'chat', 'app']
export const ZWISCHEN_PERSONEN = ['sehen', 'eintragen']
const TAG = 86400_000, WOCHE = 7 * TAG
/** So lange nach dem Beenden lässt sich eine Freigabe zurückholen: „Rückgängig“ steht acht Sekunden da, dazu kommt die Anfrage. */
const ZURUECK_S = 60

/** Darf dieser Empfänger etwas bekommen? Wirft freigabe.empfaenger. Ergebnis: Ist er ein Admin ohne gemeinsamen Haushalt (nur mit Frist)? */
async function empfaengerPruefen(c, geber, { zweck, empfaenger, hilfe }) {
  const falsch = () => new Fehler(400, 'freigabe.empfaenger')
  if (hilfe && zweck !== 'sehen') throw falsch()
  if (zweck === 'coach' || zweck === 'trainingsapp') { if (empfaenger !== 'selbst') throw falsch(); return }
  if (ZWISCHEN_PERSONEN.includes(zweck)) {
    if (empfaenger === geber) throw falsch()
    const { rows: [p] } = await c.query(`SELECT rolle, EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN haushalt_mitglied y USING (haushalt_id) WHERE x.benutzer_id = $1 AND y.benutzer_id = b.id AND NOT x.ruht AND NOT y.ruht) AS gemeinsam
      FROM benutzer b WHERE b.id::text = $2 AND b.aktiv AND b.loeschen_seit IS NULL`, [geber, empfaenger])
    if (!p || (hilfe ? p.rolle !== 'admin' : !p.gemeinsam)) throw falsch()
    return
  }
  if (!['haus', 'app', 'chat'].includes(zweck)) throw falsch()
  if (!(await c.query(`SELECT 1 FROM verbindung v WHERE v.id::text = $2 AND v.art = $3 AND v.aktiv AND (v.laeuft_ab IS NULL OR v.laeuft_ab > now()) AND (v.besitzer_id = $1 OR EXISTS (SELECT 1 FROM verbindung_benutzer vb WHERE vb.verbindung_id = v.id AND vb.benutzer_id = $1))`, [geber, empfaenger, zweck])).rowCount) throw falsch()
}

/**
 * Freigabe geben oder ändern.
 * @param {import('./fach.js').Fach} fach
 * @param {string} geber
 * @param {{id?: string, bereich: string, zweck: string, empfaenger: string, felder?: string[]|null, mit_notizen?: boolean, bis?: string|null, tage?: number, hilfe?: boolean, textfassung: number}} w
 *   id: die Freigabe, die sich ändert; ohne sie entsteht eine neue, oder die laufende für denselben Empfänger bekommt diese Angaben
 *   tage: Ende in so vielen Tagen, nach der Uhr des Servers. Geht die des Geräts vor, wären 7 Tage sonst mehr als 7
 * @param {Buffer} sitzung Hash der Sitzung, für die frische Anmeldung und den Hinweis
 * @returns {Promise<string>} Kennung der Freigabe
 */
export async function freigabeGeben(c, fach, geber, w, sitzung) {
  const { bereiche, fassung } = fach.abgleich, b = Object.hasOwn(bereiche, w.bereich) ? bereiche[w.bereich] : null
  const { zweck, empfaenger, mit_notizen: notizen = false, hilfe = false, textfassung } = w, felder = w.felder?.length ? [...new Set(w.felder)].sort() : null, jetzt = Date.now()
  if (!b || !Object.hasOwn(b.zwecke, zweck) || (notizen && OHNE_NOTIZEN.includes(zweck))) throw new Fehler(400, 'fehler.eingabe')
  if (textfassung > fassung) throw new Fehler(400, 'freigabe.fassung')
  const moeglich = freieFelder(b, zweck, { felder: null, mit_notizen: true, textfassung: fassung })
  if (felder?.some(f => { const [t, s] = f.split('.'); return !Object.hasOwn(moeglich, t) || !moeglich[t].includes(s) })) throw new Fehler(400, 'fehler.eingabe')
  const { rows: [alt] } = await c.query('SELECT * FROM freigabe WHERE geber = $1 AND bereich = $2 AND zweck = $3 AND empfaenger = $4 AND widerrufen_am IS NULL', [geber, w.bereich, zweck, empfaenger])
  const laeuft = !!alt && (!alt.bis || alt.bis.getTime() > jetzt), gilt = laeuft && !alt.ruht
  // Ändern belebt nichts: Steht ihr Blatt noch offen, während sie an einem anderen Gerät endet, gälte sie danach sonst wieder
  if (w.id && !(laeuft && alt.id === w.id)) throw new Fehler(404, 'freigabe.beendet')
  await empfaengerPruefen(c, geber, { zweck, empfaenger, hilfe })
  const bis = w.bis ? Date.parse(w.bis) : w.tage ? jetzt + w.tage * TAG : hilfe ? jetzt + TAG : null
  if (Number.isNaN(bis)) throw new Fehler(400, 'fehler.eingabe')
  if ((bis !== null && bis <= jetzt) || (hilfe && bis > jetzt + WOCHE)) throw new Fehler(400, 'freigabe.frist')

  const erweitert = (!w.id && !gilt) || (alt.bis && (bis === null || bis > alt.bis.getTime())) || (alt.felder && (!felder || felder.some(f => !alt.felder.includes(f)))) || (notizen && !alt.mit_notizen) || textfassung > alt.textfassung
  const lange = bis === null || bis > jetzt + WOCHE, melden = HEIKEL.includes(zweck) && erweitert && lange
  if (melden) await frischPruefen(c, sitzung)

  // Ist der Bereich gerade aus, ruht sie wie alle übrigen, bis die Person nach dem Einschalten bestätigt. Eine ruhende bleibt es, auch wenn sie sich ändert
  const wegen = w.id && alt.ruht ? alt.ruht_wegen : await bereichAn(c, bereiche, geber, w.bereich) ? null : 'bereich', werte = [felder && JSON.stringify(felder), notizen, bis === null ? null : new Date(bis), hilfe, textfassung, wegen]
  let f
  // Galt sie nicht mehr, beginnt sie neu: Sonst stünde da „seit März“, obwohl dazwischen niemand etwas sah
  if (alt) f = (await c.query('UPDATE freigabe SET felder = $2, mit_notizen = $3, bis = $4, hilfe = $5, textfassung = $6, ruht_wegen = $7, ab = CASE WHEN $8 THEN now() ELSE ab END WHERE id = $1 RETURNING id, ab', [alt.id, ...werte, hilfe || !gilt])).rows[0]
  else {
    // Von früher Widerrufenem bleibt je Empfänger nur das Letzte
    await c.query('DELETE FROM freigabe WHERE geber = $1 AND bereich = $2 AND zweck = $3 AND empfaenger = $4 AND widerrufen_am IS NOT NULL', [geber, w.bereich, zweck, empfaenger])
    f = (await c.query('INSERT INTO freigabe (geber, bereich, zweck, empfaenger, felder, mit_notizen, bis, hilfe, textfassung, ruht_wegen) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, ab', [geber, w.bereich, zweck, empfaenger, ...werte])).rows[0]
  }
  if (zweck === 'eintragen') await beantwortet(c, 'haushalt.neu', { person: empfaenger }, geber)
  if (melden) {
    // Viele hintereinander zählen als eines: Sonst verdrängten sie, was sonst noch geschah
    if (!(await c.query(`SELECT 1 FROM kontoereignis WHERE benutzer_id = $1 AND art = 'freigabe.neu' AND am > now() - interval '10 minutes'`, [geber])).rowCount) await ereignis(c, geber, 'freigabe.neu')
    // Der Name, wie ihn die Person beim Freigeben sah: Später gelesen verriete er Neues über jemanden, mit dem sie nichts mehr teilt
    const { rows: [{ name }] } = await c.query('SELECT coalesce((SELECT anzeigename FROM benutzer WHERE id::text = $1), (SELECT name FROM verbindung WHERE id::text = $1)) AS name', [empfaenger])
    await hinweisen(c, geber, 'freigabe.neu', { freigabe: f.id, bereich: w.bereich, zweck, empfaenger, empfaenger_name: name, ab: f.ab }, sitzung)
  }
  return f.id
}

/**
 * „Rückgängig“ gleich nach dem Beenden: dieselbe Freigabe mit ihrem Beginn, ihrem Ende und ihrem Umfang. Gilt sie noch länger als 7 Tage, verlangt auch
 * das eine frische Anmeldung: Sonst holte eine fremde Sitzung zurück, was die Person gerade beendet hat. Ist der Bereich inzwischen aus, ruht sie mit den übrigen.
 */
export async function freigabeZurueckholen(c, fach, geber, id, sitzung) {
  const { bereiche } = fach.abgleich, vorbei = () => new Fehler(404, 'freigabe.vorbei')
  const { rows: [f] } = await c.query(`SELECT f.* FROM freigabe f WHERE f.id = $1 AND f.geber = $2 AND f.widerrufen_am > now() - make_interval(secs => $3)
    AND NOT EXISTS (SELECT 1 FROM freigabe n WHERE n.widerrufen_am IS NULL AND (n.geber, n.bereich, n.zweck, n.empfaenger) = (f.geber, f.bereich, f.zweck, f.empfaenger))`, [id, geber, ZURUECK_S])
  if (!f || !Object.hasOwn(bereiche, f.bereich)) throw vorbei()
  if (HEIKEL.includes(f.zweck) && (!f.bis || f.bis.getTime() > Date.now() + WOCHE)) await frischPruefen(c, sitzung)
  await c.query('UPDATE freigabe SET widerrufen_am = NULL, ruht_wegen = $2 WHERE id = $1', [id, f.ruht_wegen ?? (await bereichAn(c, bereiche, geber, f.bereich) ? null : 'bereich')])
  // Wer inzwischen ausgetreten, gelöscht oder abgelaufen ist, kommt so nicht zurück
  await freigabenBeenden(c, geber)
  if (!(await c.query(`SELECT 1 FROM freigabe f WHERE f.id = $1 AND ${BESTEHT}`, [id])).rowCount) throw vorbei()
}

/** Personen, die als Empfänger überhaupt in Frage kommen: Nur sie werden mitgesperrt, nicht jede genannte Kennung. */
export const moeglicheEmpfaenger = async (c, geber, liste) => (await c.query(`SELECT b.id FROM benutzer b WHERE b.id = ANY($2::uuid[]) AND (b.rolle = 'admin' OR EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN haushalt_mitglied y USING (haushalt_id) WHERE x.benutzer_id = $1 AND y.benutzer_id = b.id))`, [geber, liste])).rows.map(z => z.id)

/**
 * Ruhende Freigaben bestätigen. Was zu einem ausgeschalteten Bereich gehört, ruht weiter. Sie beginnen neu: Dazwischen sah niemand etwas. Hilfe bleibt dabei
 * auf 7 Tage ab dem Geben begrenzt, sonst verlängerte jedes Aus und An die Frist.
 */
export async function freigabenBestaetigen(c, fach, geber, ids) {
  const { rows } = await c.query(`SELECT f.id, f.bereich FROM freigabe f WHERE f.geber = $1 AND f.id = ANY($2) AND f.ruht AND ${BESTEHT}`, [geber, ids]), gut = []
  for (const f of rows) if (Object.hasOwn(fach.abgleich.bereiche, f.bereich) && await bereichAn(c, fach.abgleich.bereiche, geber, f.bereich)) gut.push(f.id)
  await c.query(`UPDATE freigabe SET ruht_wegen = NULL, ab = now(), bis = CASE WHEN hilfe THEN least(bis, ab + interval '7 days') ELSE bis END WHERE id = ANY($1)`, [gut])
  return gut.length
}
