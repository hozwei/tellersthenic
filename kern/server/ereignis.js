// Was eine Person über ihr Konto und ihre Haushalte erfährt. Hinweise erscheinen beim nächsten Öffnen, bis sie erledigt sind (höchstens 30 Tage).
// Kontoereignisse stehen 365 Tage in einer eigenen Liste: Wer ein Passwort zurücksetzt oder einen Schlüssel anlegt, tut es nie unbemerkt.
import { Fehler, SITZUNG_KURZ } from './hilfen.js'
import { BESTEHT } from './rechte.js'

export const HINWEIS_TAGE = 30
/**
 * Hinweise, die um etwas gehen, das man beenden kann. Es steht erst beim Lesen in angaben unter dem Namen feld und ist leer, wenn es nichts mehr zu
 * beenden gibt. sql: der Gegenstand als jsonb oder NULL, h ist der Hinweis. Genannt wird nur, was die Person auf ihren Seiten ohnehin findet.
 *
 * Eine Anmeldung gilt dem Gerät, nicht der einen Sitzung: Wer sich dort neu anmeldet oder das Passwort ändert, bekommt eine neue, und für ein bekanntes
 * Gerät entsteht kein zweiter Hinweis.
 */
const GEGENSTAND = {
  'anmeldung.neu': { feld: 'sitzung', sql: `to_jsonb((SELECT ${SITZUNG_KURZ} FROM sitzung x WHERE x.benutzer_id = h.benutzer_id AND x.kennung = h.kennung AND x.laeuft_ab > now() ORDER BY x.erstellt_am DESC LIMIT 1))` },
  'schluessel.neu': { feld: 'schluessel', sql: `to_jsonb((SELECT v.id FROM verbindung v WHERE v.besitzer_id = h.benutzer_id AND v.id = (h.angaben ->> 'schluessel')::uuid))` },
  'freigabe.neu': { feld: 'freigabe', sql: `to_jsonb((SELECT f.id FROM freigabe f WHERE f.geber = h.benutzer_id AND f.id = (h.angaben ->> 'freigabe')::uuid AND ${BESTEHT}))` },
  'schluessel.laeuft_weiter': { feld: 'schluessel', sql: `(SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) ORDER BY v.name, v.id) FROM verbindung v WHERE v.besitzer_id = h.benutzer_id AND h.angaben -> 'schluessel' ? v.id::text)` }
}
/** Ist jemand (SQL) in dem Haushalt dabei, um den es im Hinweis h geht? dazu: was für die Mitgliedschaft m und das Konto b noch gelten muss. */
const dabei = (wer, dazu = 'NOT m.ruht') => `EXISTS (SELECT 1 FROM haushalt_mitglied m JOIN benutzer b ON b.id = m.benutzer_id WHERE m.haushalt_id = (h.angaben ->> 'haushalt')::uuid AND m.benutzer_id = ${wer} AND ${dazu})`
const ICH = 'h.benutzer_id', GENANNT = `(h.angaben ->> 'person')::uuid`
/**
 * Hinweise zu einem Haushalt gelten, solange stimmt, was sie sagen: Wer gleich wieder austritt, eine Rolle verliert oder zurückkommt, macht sie
 * gegenstandslos, und eine Frage dazu ließe sich nicht mehr beantworten. Geprüft wird beim Lesen: So muss kein Weg, auf dem eine Mitgliedschaft endet,
 * daran denken.
 */
const STIMMT = {
  'haushalt.neu': `${dabei(ICH)} AND ${dabei(GENANNT, 'NOT m.ruht AND b.aktiv AND b.loeschen_seit IS NULL')}`,
  'haushalt.antrag': `${dabei(ICH, `NOT m.ruht AND m.rolle = 'verwalter'`)} AND ${dabei(GENANNT, `NOT m.ruht AND m.rolle = 'mitglied' AND b.aktiv`)}`,
  'haushalt.verwalter': `${dabei(ICH)} AND ${dabei(GENANNT, `m.rolle = 'verwalter'`)}`,
  'haushalt.entfernt': `NOT ${dabei(ICH, 'true')}`,
  'haushalt.bestaetigt': dabei(ICH)
}
const jeArt = (wert) => Object.entries(wert).map(([art, sql]) => `WHEN '${art}' THEN ${sql}`).join(' ')
const sqlListe = (l) => l.map(a => `'${a}'`).join(', ')
/** Hinweise, die der Auslöser nicht selbst wegtippen darf: Sonst täte es der Eindringling. */
const GESCHUETZT = `h.art IN (${sqlListe(['anmeldung.neu', 'schluessel.neu', 'freigabe.neu'])})`
/** Seit wann die Person am Gerät der Sitzung s ist: Es zählt das Gerät, nicht die eine Sitzung. Sitzungen laufen ab, und wer sich an seinem alten Gerät neu anmeldet, ist dort nicht neu. */
const SEIT = `least(s.erstellt_am, (SELECT g.erstellt_am FROM anmeldegeraet g WHERE g.token_hash = s.kennung AND g.benutzer_id = s.benutzer_id))`
/** Diese darf nach 7 Tagen auch ein jüngeres Gerät erledigen. */
const NACH_FRIST = `h.art IN (${sqlListe(['schluessel.neu', 'freigabe.neu'])}) AND h.am < now() - interval '7 days'`
/** Hat die Sitzung s diesen Hinweis ausgelöst, sie selbst oder eine andere am selben Gerät? */
const ausgeloest = (h) => `(s.erstellt_am = ${h}.sitzung_beginn OR s.kennung = ${h}.kennung) IS TRUE`
/** Hinweis o auf eine neue Anmeldung, zu der noch niemand gesagt hat, dass er es war. */
const UNBESTAETIGT = `o.art = 'anmeldung.neu' AND o.erledigt_am IS NULL AND o.am > now() - make_interval(days => ${HINWEIS_TAGE})`
/** Gehört die Sitzung s selbst zu so einer Anmeldung? */
const FRAGLICH = `EXISTS (SELECT 1 FROM hinweis o WHERE o.benutzer_id = s.benutzer_id AND ${UNBESTAETIGT} AND ${ausgeloest('o')})`
/**
 * Darf die Sitzung s den Hinweis h erledigen? Die einzige Regel dafür, für die Anzeige und für das Erledigen: Sonst verspräche die App, was der Server
 * ablehnt. Wer selbst noch fraglich ist, erledigt keinen geschützten, auch nicht nach der Frist: Mit zwei Anmeldungen räumte ein Eindringling sonst
 * auf, was die zweite anrichtet.
 */
const DARF = `(NOT ${GESCHUETZT} OR h.sitzung_beginn IS NULL OR (NOT ${ausgeloest('h')} AND NOT ${FRAGLICH} AND (${SEIT} < h.sitzung_beginn OR (${NACH_FRIST}))))`
/**
 * Kann vom Gerät einer neuen Anmeldung h jemand zurückkommen, ohne dass ein neuer Hinweis entsteht? So lange bleibt dieser: Wer sich selbst abmeldet,
 * nähme ihn sonst mit. Meldet die Person das Gerät ab, vergisst es der Server (geraeteVergessen).
 */
const RUECKKEHR = `(h.art = 'anmeldung.neu' AND EXISTS (SELECT 1 FROM anmeldegeraet g WHERE g.token_hash = h.kennung AND g.benutzer_id = h.benutzer_id))`

/** Hinweis an eine oder mehrere Personen. sitzung: Hash der Sitzung, die ihn auslöst. */
export async function hinweisen(c, personen, art, angaben = {}, sitzung = null) {
  // Derselbe noch einmal ersetzt den offenen, auch einer zu demselben Gegenstand: Sonst ließe sich ein anderer damit verdrängen
  await c.query(`DELETE FROM hinweis WHERE benutzer_id = ANY($1::uuid[]) AND art = $2 AND (angaben = $3 OR angaben -> $5::text = $3::jsonb -> $5::text) AND erledigt_am IS NULL AND sitzung_beginn IS NOT DISTINCT FROM (SELECT erstellt_am FROM sitzung WHERE token_hash = $4)`, [[].concat(personen), art, angaben, sitzung, GEGENSTAND[art]?.feld ?? null])
  await c.query(`INSERT INTO hinweis (benutzer_id, art, angaben, sitzung_beginn, kennung) SELECT p, $2, $3, s.erstellt_am, s.kennung FROM unnest($1::uuid[]) p LEFT JOIN sitzung s ON s.token_hash = $4`, [[].concat(personen), art, angaben, sitzung])
}

/** Kontoereignis. von: Name dessen, der es auslöste, als Text; leer: die Person selbst. */
export async function ereignis(c, person, art, von = null) {
  await c.query('INSERT INTO kontoereignis (benutzer_id, art, von_name) VALUES ($1, $2, $3)', [person, art, von])
}

/**
 * Offene Hinweise einer Person für eine ihrer Sitzungen, ohne die, die sie selbst ausgelöst hat. darf: Sie kann ihn erledigen. Gibt es den Gegenstand
 * nicht mehr, erscheint ein geschützter nur noch, wo er sich erledigen lässt, jeder andere gar nicht. Ausnahme ist eine neue Anmeldung, die nicht die
 * Person beendet hat (RUECKKEHR): Der Eindringling ginge sonst, ohne dass sie es erfährt.
 *
 * Was beendet ist, steht hinter allem anderen, gleich welcher Art: Es sind nur 50, und viele beendete verdrängten es sonst. Was nicht mehr stimmt
 * (STIMMT), kommt gar nicht vor.
 */
export async function hinweiseLesen(c, person, sitzung) {
  const { rows } = await c.query(`SELECT id, art, angaben, am, darf, gegenstand FROM (
      SELECT h.id, h.art, h.angaben, h.am, ${GESCHUETZT} AS geschuetzt, ${ausgeloest('h')} AS eigener, ${DARF} AS darf, h.art IN (${sqlListe(Object.keys(GEGENSTAND))}) AS mit, ${RUECKKEHR} AS rueckkehr,
        CASE h.art ${jeArt(Object.fromEntries(Object.entries(GEGENSTAND).map(([art, { sql }]) => [art, sql])))} END AS gegenstand, CASE h.art ${jeArt(STIMMT)} ELSE true END AS stimmt
      FROM hinweis h JOIN sitzung s ON s.token_hash = $2 WHERE h.benutzer_id = $1 AND h.erledigt_am IS NULL AND h.am > now() - make_interval(days => $3)) x,
      LATERAL (SELECT NOT mit OR gegenstand IS NOT NULL OR rueckkehr AS offen) y
    WHERE stimmt AND NOT (geschuetzt AND eigener) AND (offen OR (geschuetzt AND darf)) ORDER BY offen DESC, geschuetzt DESC, gegenstand IS NOT NULL DESC, am DESC, id DESC LIMIT 50`, [person, sitzung, HINWEIS_TAGE])
  return rows.map(({ gegenstand, ...h }) => (Object.hasOwn(GEGENSTAND, h.art) ? { ...h, angaben: { ...h.angaben, [GEGENSTAND[h.art].feld]: gegenstand } } : h))
}

/**
 * Hinweis erledigen. Bei neuer Anmeldung, neuem Schlüssel und neuer Freigabe darf das sofort nur ein Gerät, das vor der auslösenden Sitzung da war, bei
 * Schlüssel und Freigabe nach 7 Tagen jedes andere, nie das auslösende und nie eines, zu dem selbst noch einer offen ist (DARF).
 */
export async function hinweisErledigen(c, person, id, sitzung) {
  const { rows: [h] } = await c.query(`SELECT ${DARF} AS darf FROM hinweis h, sitzung s WHERE h.id = $1 AND h.benutzer_id = $2 AND h.erledigt_am IS NULL AND s.token_hash = $3`, [id, person, sitzung])
  if (!h) throw new Fehler(404, 'fehler.unbekannt')
  if (!h.darf) throw new Fehler(409, 'hinweis.noch_nicht')
  await c.query('UPDATE hinweis SET erledigt_am = now() WHERE id = $1', [id])
}

/**
 * Eine Frage, die ein Hinweis stellt, ist anderswo entschieden, etwa auf der Seite des Haushalts: Sie kommt nicht noch einmal. angaben: woran er zu erkennen
 * ist; wem: nur bei dieser Person, sonst bei allen, die sie gestellt bekamen.
 */
export async function beantwortet(c, art, angaben, wem = null) {
  await c.query('UPDATE hinweis SET erledigt_am = now() WHERE art = $1 AND angaben @> $2 AND ($3::uuid IS NULL OR benutzer_id = $3) AND erledigt_am IS NULL', [art, angaben, wem])
}

/**
 * Geräte, von denen die Person gerade jemanden abgemeldet hat, kennt der Server danach nicht mehr: Die nächste Anmeldung von dort ist wieder eine neue, mit
 * Ereignis und Hinweis. Das gilt für fragliche, zu denen noch niemand gesagt hat, dass er es war, und nie für das eigene. Solange von einem noch jemand
 * angemeldet ist, bleibt es bekannt: Meldete der sich danach selbst ab, verschwände mit ihm der Hinweis.
 * @param {any} c Transaktion, die das Konto sperrt
 * @param {string} person
 * @param {{eigenes: Buffer|null, kennungen?: Buffer[]|null, durch?: Buffer|null}} was eigenes: Kennung des Geräts, das abmeldet; kennungen: die
 *   abgemeldeten, leer: alle, auch die, die sich vorher selbst abgemeldet haben; durch: Sitzung, die eines ausdrücklich abmeldet. Ist sie nicht selbst
 *   fraglich, vergisst der Server auch ein bestätigtes.
 *   Sonst machte ein Eindringling die Geräte der Person zu fremden
 */
export async function geraeteVergessen(c, person, { eigenes, kennungen = null, durch = null }) {
  await c.query(`DELETE FROM anmeldegeraet g WHERE benutzer_id = $1 AND token_hash IS DISTINCT FROM $2 AND ($3::bytea[] IS NULL OR token_hash = ANY($3))
    AND NOT EXISTS (SELECT 1 FROM sitzung x WHERE x.kennung = g.token_hash AND x.laeuft_ab > now())
    AND (EXISTS (SELECT 1 FROM hinweis o WHERE o.benutzer_id = $1 AND ${UNBESTAETIGT} AND o.kennung = g.token_hash) OR EXISTS (SELECT 1 FROM sitzung s WHERE s.token_hash = $4 AND NOT ${FRAGLICH}))`, [person, eigenes, kennungen, durch])
}

/** Heikles (neue persönliche Schlüssel, neue oder erweiterte Freigaben) verlangt, dass gerade erst das Passwort eingegeben wurde. */
export const FRISCH_MIN = 10
// FOR SHARE: Beendet gerade jemand diese Sitzung (Passwort zurückgesetzt), wartet einer auf den anderen, und kein Schlüssel rutscht dazwischen durch
export async function frischPruefen(c, sitzung) {
  if (!(await c.query('SELECT 1 FROM sitzung WHERE token_hash = $1 AND frisch_am > now() - make_interval(mins => $2) FOR SHARE', [sitzung, FRISCH_MIN])).rowCount) throw new Fehler(403, 'anmeldung.nicht_frisch')
}
