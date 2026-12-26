// Eine Sicherung zurückspielen: Inhalte aus der Sicherung, Rechte aus dem jetzigen Stand. Sonst lebte wieder auf, was seitdem widerrufen, gesperrt oder
// gelöscht wurde. Drei Schritte, der Dienst steht dabei:
//   1 in einer Transaktion (psql): den jetzigen Stand der Rechte ins Schema zurueckspielen kopieren, public leeren, die Sicherung einspielen
//   2 Migrationen bis zum Stand dieses Images
//   3 in einer Transaktion: Rechte übernehmen, was es nicht mehr gibt entfernen, das Schema löschen
// Solange es das Schema gibt, startet der Server nicht. Bricht etwas ab, macht „fortsetzen“ bei Schritt 2 weiter; die gemerkten Rechte bleiben die von
// vorher, denn nach Schritt 1 stehen in public schon die der Sicherung.
import { execFile, spawn } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { bereichLoeschen } from './bereich.js'
import { transaktion } from './db.js'
import { OHNE_SICHERUNG } from './einstellungen.js'
import { freigabenBeenden, haushaltAnlegen, verwalterSichern, vorgabeSichern } from './haushalt.js'
import { ereignis } from './ereignis.js'
import { besitzerMitVerweis, haushaltLoeschen, verweiseLeeren, zeilenDerPersonLoeschen } from './konto.js'
import { dateien, migrieren } from './migration.js'
import { meldung, pgUmgebung, sichern, werkzeug } from './sicherung.js'
import { MARKE } from '../../marke.js'

const ausfuehren = promisify(execFile)
export const SCHEMA = 'zurueckspielen'
/**
 * Die Folge der Nummern beginnt danach hinter jeder, die ein Gerät kennen kann: Millisekunden seit 1970, so schnell schreibt niemand. Ein fester Sprung
 * genügte nicht. Kommt dieselbe Sicherung zweimal in eine leere Datenbank, bekäme sie beide Male dieselbe Nummer, und Geräte des ersten Laufs lüden nicht neu.
 */
const NUMMER = `(extract(epoch FROM clock_timestamp()) * 1000)::bigint`

/**
 * Jede Tabelle gehört zu genau einer Gruppe (Test). rechte: aus dem jetzigen Stand, Ziele von Verweisen zuerst; leer: danach ohne Inhalt; inhalt: aus der
 * Sicherung. bereich_einstellung zählt als Recht, weil „aus“ die Weitergabe beendet.
 * @param {import('./fach.js').Fach} fach
 */
export const gruppen = (fach) => ({
  rechte: ['benutzer', 'haushalt', 'oidc_identitaet', 'totp_wiederherstellung', 'anmeldegeraet', 'haushalt_mitglied', 'haushalt_einladung', 'haushalt_antrag', 'verbindung', 'verbindung_benutzer', 'verbindung_haushalt',
    'freigabe', 'bereich_einstellung', 'bereich_geloescht', 'zugriff', 'kontoereignis', 'hinweis', 'protokoll', ...fach.rechteTabellen],
  leer: [...OHNE_SICHERUNG, 'sitzung', 'anmeldeschritt', ...fach.sicherungOhne],
  inhalt: ['schema_migration', 'einstellung', 'abgleich_anfrage', 'abgleich_konflikt', 'abgleich_bereinigt', 'verlauf', ...[...fach.abgleich.tabellen.keys()].filter(t => t !== 'bereich_einstellung'), ...fach.inhaltTabellen]
})

/** Ist ein Zurückspielen abgebrochen? Dann startet der Server nicht. */
export const abgebrochen = async (db) => (await db.query('SELECT to_regnamespace($1) IS NOT NULL AS da', [SCHEMA])).rows[0].da

const text = (w) => (w === null || w === undefined ? 'NULL' : `'${String(w).replaceAll("'", "''")}'`)

/** Zeilen einer Tabelle aus der Sicherung, ohne sie einzuspielen. Ergebnis: Objekte mit Texten oder null. */
async function ausSicherung(e, datei, tabelle) {
  const { stdout } = await ausfuehren(werkzeug(e, 'pg_restore'), ['--data-only', '--schema=public', `--table=${tabelle}`, '--file', '-', datei], { env: pgUmgebung(e.db), maxBuffer: 1 << 28 })
  const zeilen = stdout.split('\n'), i = zeilen.findIndex(z => z.startsWith(`COPY public.${tabelle} (`))
  if (i < 0) return []
  const namen = zeilen[i].slice(zeilen[i].indexOf('(') + 1, zeilen[i].indexOf(')')).split(', ').map(n => n.replaceAll('"', ''))
  const entziffern = (s) => (s === '\\N' ? null : s.replace(/\\(.)/g, (_, x) => ({ t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', v: '\v' })[x] ?? x))
  return zeilen.slice(i + 1, zeilen.indexOf('\\.', i)).map(z => Object.fromEntries(z.split('\t').map((w, j) => [namen[j], entziffern(w)])))
}

/**
 * Spielt vorher, die Sicherung und nachher in einer Transaktion ein. Die Sicherung läuft als Strom durch, sie kann größer sein als der Speicher. COMMIT
 * kommt erst, wenn alles angekommen ist: Mit --single-transaction schriebe psql auch dann fest, wenn die Eingabe nur endet, weil dieser Prozess starb.
 */
const strom = (e, datei, vorher, nachher) => new Promise((/** @type {(v?: unknown) => void} */ ok, fehler) => {
  const env = pgUmgebung(e.db), ziel = spawn(werkzeug(e, 'psql'), ['--no-psqlrc', '--quiet', '-v', 'ON_ERROR_STOP=1', '--file', '-'], { env, stdio: ['pipe', 'ignore', 'pipe'] })
  const quelle = spawn(werkzeug(e, 'pg_restore'), ['--no-owner', '--no-privileges', '--file', '-', datei], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let err = '', vollstaendig = false
  for (const p of [ziel, quelle]) { p.stderr.on('data', d => { err += d }); p.on('error', (x) => { err += x.message; ziel.kill(); quelle.kill() }) }
  ziel.stdin.on('error', () => {})
  ziel.stdin.write('BEGIN;\n' + vorher)
  quelle.stdout.pipe(ziel.stdin, { end: false })
  quelle.on('close', code => { vollstaendig = code === 0; ziel.stdin.end(vollstaendig ? nachher + '\nCOMMIT;\n' : '\nROLLBACK;\n') })
  ziel.on('close', code => { quelle.kill(); if (code === 0 && vollstaendig) ok(); else fehler(new Error(`Zurückspielen fehlgeschlagen, Datenbank unverändert: ${err.trim().split('\n').slice(-3).join(' ')}`)) })
})

/** Schritt 1. neu: die Rechte erst jetzt merken; sonst bleiben die schon gemerkten. */
async function einspielen(e, fach, datei, { neu, schalter }) {
  const { rechte, leer } = gruppen(fach)
  // Nach dem Einspielen ist search_path leer: alles mit Schema nennen
  const vorher = !neu ? `UPDATE ${SCHEMA}.lauf SET sicherung = ${text(basename(datei))};
DO $$ BEGIN IF to_regclass('public.aenderung_nr_folge') IS NOT NULL THEN UPDATE ${SCHEMA}.lauf SET alte_nr = GREATEST(alte_nr, (SELECT last_value FROM public.aenderung_nr_folge)); END IF; END $$;\n`
    : `CREATE SCHEMA ${SCHEMA};
CREATE TABLE ${SCHEMA}.stand (tabelle text NOT NULL, id uuid NOT NULL, geaendert_am timestamptz NOT NULL, PRIMARY KEY (tabelle, id));
CREATE TABLE ${SCHEMA}.lauf (sicherung text NOT NULL, rechte_der_sicherung boolean NOT NULL, auch_geloeschte boolean NOT NULL, alte_nr bigint NOT NULL DEFAULT 0, installation text, ohne_stand boolean);
INSERT INTO ${SCHEMA}.lauf (sicherung, rechte_der_sicherung, auch_geloeschte) VALUES (${text(basename(datei))}, ${!!schalter.rechteDerSicherung}, ${!!schalter.auchGeloeschte});
DO $$ DECLARE t text; BEGIN
  IF to_regclass('public.aenderung_nr_folge') IS NOT NULL THEN UPDATE ${SCHEMA}.lauf SET alte_nr = (SELECT last_value FROM public.aenderung_nr_folge); END IF;
  IF to_regclass('public.einstellung') IS NOT NULL THEN UPDATE ${SCHEMA}.lauf SET installation = (SELECT wert #>> '{}' FROM public.einstellung WHERE schluessel = 'installation'); END IF;
  FOREACH t IN ARRAY ARRAY[${rechte.map(text).join(', ')}] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('CREATE TABLE ${SCHEMA}.%I AS TABLE public.%I', t, t); END IF;
  END LOOP;
END $$;\n`
  // Sitzungen und angefangene Anmeldungen gelten nie weiter: Sonst öffnete ein Cookie wieder, das seitdem abgemeldet wurde. Jeder Strom lädt danach neu,
  // auch einer, den es in der Sicherung noch nicht gab: Sonst holten Geräte mit neuerem Stand das Zurückgespielte nie ab
  const nachher = `
UPDATE ${SCHEMA}.lauf SET ohne_stand = installation IS NULL OR installation IS DISTINCT FROM (SELECT wert #>> '{}' FROM public.einstellung WHERE schluessel = 'installation');
TRUNCATE ${SCHEMA}.stand;
DO $$ DECLARE t text; n bigint; BEGIN
  -- Wann die Zeilen zuletzt geändert wurden, bevor eine Migration sie anfasst: Danach entscheidet sich, was zu einem gelöschten Bereich gehört
  FOREACH t IN ARRAY ARRAY[${[...fach.abgleich.tabellen.values()].filter(d => d.besitz === 'person').map(d => text(d.name)).join(', ')}] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('INSERT INTO ${SCHEMA}.stand SELECT %L, id, geaendert_am FROM public.%I', t, t); END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY[${leer.map(text).join(', ')}] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('DELETE FROM public.%I', t); END IF;
  END LOOP;
  SELECT setval('public.aenderung_nr_folge', GREATEST(last_value + 1, (SELECT alte_nr + 1 FROM ${SCHEMA}.lauf), ${NUMMER})) INTO n FROM public.aenderung_nr_folge;
  INSERT INTO public.einstellung (schluessel, wert) VALUES ('abgleich_neu_ab', to_jsonb(n)) ON CONFLICT (schluessel) DO UPDATE SET wert = EXCLUDED.wert, geaendert_am = now();
END $$;\n`
  await strom(e, datei, vorher + 'DROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n', nachher)
}

// ---- Schritt 3 ----

const ids = async (c, sql, werte = []) => (await c.query(sql, werte)).rows.map(z => z.id)
const da = async (c, name) => (await c.query('SELECT to_regclass($1) IS NOT NULL AS da', [name])).rows[0].da

/** Spalten, die beide Stände kennen, ohne berechnete und fortlaufende. */
async function spalten(c, quelle, tabelle) {
  return (await c.query(`SELECT p.column_name AS id FROM information_schema.columns p JOIN information_schema.columns z ON z.table_schema = $1 AND z.table_name = $2 AND z.column_name = p.column_name
    WHERE p.table_schema = 'public' AND p.table_name = $3 AND p.is_generated = 'NEVER' AND p.is_identity = 'NO' ORDER BY p.ordinal_position`, [SCHEMA, quelle, tabelle])).rows.map(z => z.id)
}
/** Zeilen aus einer gemerkten Tabelle (Alias x) in die von public. setzen: Spalte → SQL statt des gemerkten Werts. */
async function uebernehmen(c, tabelle, { quelle = tabelle, wo = 'true', setzen = {} } = {}) {
  if (!await da(c, `${SCHEMA}.${quelle}`)) return
  const s = await spalten(c, quelle, tabelle), folge = (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_identity = 'YES'`, [tabelle])).rowCount
  await c.query(`INSERT INTO ${tabelle} (${s.join(', ')}) SELECT ${s.map(n => setzen[n] ?? 'x.' + n).join(', ')} FROM ${SCHEMA}.${quelle} x WHERE ${wo}${folge ? ' ORDER BY x.id' : ''}`)
}
/** Vorhandene Zeilen (Konten, Haushalte) nach Kennung ändern, nie leeren: Inhalte hängen daran. */
async function angleichen(c, tabelle) {
  const s = (await spalten(c, tabelle, tabelle)).filter(n => n !== 'id')
  await c.query(`UPDATE ${tabelle} t SET ${s.map(n => `${n} = x.${n}`).join(', ')} FROM ${SCHEMA}.${tabelle} x WHERE x.id = t.id`)
}

/** Konten samt ihren Inhalten entfernen, Verweise auf sie leeren. */
async function kontenEntfernen(c, fach, liste) {
  for (const id of liste) {
    for (const b of await besitzerMitVerweis(c, fach, id)) await verweiseLeeren(c, fach, b, id)
    await zeilenDerPersonLoeschen(c, fach, id)
    await c.query('UPDATE haushalt SET aufgeloest_von = NULL WHERE aufgeloest_von = $1', [id])
    await c.query('DELETE FROM benutzer WHERE id = $1', [id])
  }
}
/** Bereiche, deren Daten seitdem gelöscht wurden: ihre Zeilen verschwinden wieder. */
async function geloeschteBereiche(c, fach) {
  for (const { benutzer_id: p, bereich, am } of (await c.query('SELECT benutzer_id, bereich, am FROM bereich_geloescht')).rows)
    if (Object.hasOwn(fach.abgleich.bereiche, bereich)) await bereichLoeschen(c, fach, p, bereich, { bis: am, stand: `${SCHEMA}.stand` })
}

/** Der gewöhnliche Fall: Rechte wie im jetzigen Stand. */
async function mitJetzigemStand(c, fach) {
  const { rechte } = gruppen(fach), rest = rechte.filter(t => t !== 'benutzer' && t !== 'haushalt')
  const neu = await ids(c, `SELECT id FROM ${SCHEMA}.benutzer x WHERE NOT EXISTS (SELECT 1 FROM benutzer WHERE id = x.id)`)
  // Wer seit der Sicherung ausgetreten ist, tut es noch einmal
  for (const m of (await c.query(`SELECT haushalt_id AS haushalt, benutzer_id AS person FROM haushalt_mitglied m WHERE EXISTS (SELECT 1 FROM ${SCHEMA}.haushalt WHERE id = m.haushalt_id) AND EXISTS (SELECT 1 FROM ${SCHEMA}.benutzer WHERE id = m.benutzer_id)
    AND NOT EXISTS (SELECT 1 FROM ${SCHEMA}.haushalt_mitglied j WHERE (j.haushalt_id, j.benutzer_id) = (m.haushalt_id, m.benutzer_id))`)).rows) await fach.beimAustritt(c, m)
  for (const t of rest.toReversed()) await c.query(`DELETE FROM ${t}`)
  for (const id of await ids(c, `SELECT id FROM haushalt x WHERE NOT EXISTS (SELECT 1 FROM ${SCHEMA}.haushalt WHERE id = x.id)`)) await haushaltLoeschen(c, fach, id)
  await kontenEntfernen(c, fach, await ids(c, `SELECT id FROM benutzer x WHERE NOT EXISTS (SELECT 1 FROM ${SCHEMA}.benutzer WHERE id = x.id)`))
  // Namen können inzwischen getauscht sein: erst alle freigeben
  await c.query(`UPDATE benutzer SET name = 'z' || md5(id::text)`)
  await angleichen(c, 'benutzer')
  await uebernehmen(c, 'benutzer', { wo: 'NOT EXISTS (SELECT 1 FROM benutzer WHERE id = x.id)' })
  await angleichen(c, 'haushalt')
  await uebernehmen(c, 'haushalt', { wo: 'NOT EXISTS (SELECT 1 FROM haushalt WHERE id = x.id)' })
  for (const t of rest) await uebernehmen(c, t)
  await c.query(`DELETE FROM abgleich_konflikt k WHERE strom LIKE 'h:%' AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied m WHERE m.benutzer_id = k.benutzer_id AND 'h:' || m.haushalt_id = k.strom)`)
  await geloeschteBereiche(c, fach)
  for (const id of neu) await fach.beimAnlegen(c, id)
}

const vorgabenOrdnen = async (c) => { for (const id of await ids(c, 'SELECT id FROM benutzer')) await vorgabeSichern(c, id) }

/** Neuer Server: Was seit der Sicherung gesperrt wurde, ist unbekannt. Alles gilt erst wieder, wenn ein Mensch es bestätigt. */
async function ohneStand(c, { rechte_der_sicherung: alles }) {
  await c.query('DELETE FROM haushalt_einladung')
  await c.query('DELETE FROM haushalt_antrag')
  await c.query('DELETE FROM anmeldegeraet')
  await c.query('UPDATE verbindung SET aktiv = false')
  // Auch, was schon wegen des Bereichs ruhte: Ob es seitdem widerrufen wurde, weiß hier niemand
  await c.query(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE widerrufen_am IS NULL`)
  if (alles) return
  await c.query('UPDATE benutzer SET aktiv = false WHERE NOT erster_admin')
  await c.query(`UPDATE haushalt_mitglied SET ruht = true WHERE rolle <> 'verwalter'`)
  await vorgabenOrdnen(c)
}

/** --rechte-der-sicherung: nach der Übernahme eines Kontos, oder wenn die Rechte versehentlich geändert wurden. */
async function rechteDerSicherung(c, fach, { auch_geloeschte: auch }) {
  const { rechte } = gruppen(fach), J = SCHEMA
  // Die Rechte der Sicherung danebenlegen (s_…), dann public neu füllen
  for (const t of rechte) await c.query(`CREATE TABLE ${J}.s_${t} AS TABLE public.${t}`)
  const nurJetzt = await ids(c, `SELECT id FROM ${J}.benutzer x WHERE NOT EXISTS (SELECT 1 FROM benutzer WHERE id = x.id)`)
  for (const t of rechte.filter(t => t !== 'benutzer' && t !== 'haushalt').toReversed()) await c.query(`DELETE FROM ${t}`)
  if (!auch) {
    for (const id of await ids(c, `SELECT id FROM haushalt x WHERE NOT EXISTS (SELECT 1 FROM ${J}.haushalt WHERE id = x.id)`)) await haushaltLoeschen(c, fach, id)
    await kontenEntfernen(c, fach, await ids(c, `SELECT id FROM benutzer x WHERE NOT EXISTS (SELECT 1 FROM ${J}.benutzer WHERE id = x.id)`))
  }
  // Konten: wie in der Sicherung, aber was jetzt gesperrt ist, bleibt gesperrt
  await c.query(`UPDATE benutzer b SET aktiv = b.erster_admin OR (b.aktiv AND x.aktiv), loeschen_seit = ${auch ? 'NULL' : 'x.loeschen_seit'} FROM ${J}.benutzer x WHERE x.id = b.id`)
  // Nur jetzt vorhandene Konten: inaktiv; Name und Identität behält im Zweifel das Konto der Sicherung
  for (const id of nurJetzt) {
    const { rows: [{ name }] } = await c.query(`SELECT name FROM ${J}.benutzer WHERE id = $1`, [id])
    let frei = name
    for (let i = 2; (await c.query('SELECT 1 FROM benutzer WHERE name = $1', [frei])).rowCount; i++) frei = `${name.slice(0, 34)}-${i}`
    await uebernehmen(c, 'benutzer', { wo: `x.id = ${text(id)}`, setzen: { name: text(frei), aktiv: 'x.erster_admin' } })
  }
  // Haushalte, die es nur jetzt gibt, sind danach leer und damit aufgelöst; Tabellen des Fachs können auf sie verweisen
  await uebernehmen(c, 'haushalt', { wo: 'NOT EXISTS (SELECT 1 FROM haushalt h WHERE h.id = x.id)', setzen: { aufgeloest_am: 'now()', aufgeloest_von: 'NULL' } })
  const lebt = (s) => `EXISTS (SELECT 1 FROM benutzer b WHERE b.id = x.${s})`, haushalt = 'EXISTS (SELECT 1 FROM haushalt h WHERE h.id = x.haushalt_id)', neues = `x.benutzer_id = ANY(ARRAY[${nurJetzt.map(text).join(', ')}]::uuid[])`
  await uebernehmen(c, 'oidc_identitaet', { quelle: 's_oidc_identitaet', wo: lebt('benutzer_id') })
  await uebernehmen(c, 'oidc_identitaet', { wo: `${neues} AND NOT EXISTS (SELECT 1 FROM oidc_identitaet o WHERE (o.aussteller, o.subjekt) = (x.aussteller, x.subjekt))` })
  await uebernehmen(c, 'totp_wiederherstellung', { quelle: 's_totp_wiederherstellung', wo: lebt('benutzer_id') })
  await uebernehmen(c, 'totp_wiederherstellung', { wo: neues })
  // Mitgliedschaften: Wer es nur in der Sicherung ist, ruht, außer der Haushalt hätte sonst keinen aktiven Verwalter
  const jetzt = `FROM ${J}.haushalt_mitglied j WHERE j.haushalt_id = x.haushalt_id AND j.benutzer_id = x.benutzer_id`
  await uebernehmen(c, 'haushalt_mitglied', { quelle: 's_haushalt_mitglied', wo: `${lebt('benutzer_id')} AND ${haushalt}`, setzen: { ruht: `x.ruht OR coalesce((SELECT j.ruht ${jetzt}), true)` } })
  await c.query(`UPDATE haushalt_mitglied m SET ruht = false FROM benutzer b, ${J}.s_haushalt_mitglied s WHERE m.ruht AND NOT s.ruht AND (s.haushalt_id, s.benutzer_id) = (m.haushalt_id, m.benutzer_id) AND b.id = m.benutzer_id AND b.aktiv AND m.rolle = 'verwalter'
    AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied x JOIN benutzer y ON y.id = x.benutzer_id WHERE x.haushalt_id = m.haushalt_id AND x.rolle = 'verwalter' AND NOT x.ruht AND y.aktiv)`)
  // Verbindungen und Schlüssel: Seither Gelöschtes bleibt weg; an ist nur, was in beiden Ständen unverändert an war. Das Token ist immer das jetzige
  const erstellt = { erstellt_von: `CASE WHEN ${lebt('erstellt_von')} THEN x.erstellt_von END` }
  await uebernehmen(c, 'verbindung', { wo: `(x.besitzer_id IS NULL OR ${lebt('besitzer_id')})`, setzen: { ...erstellt, aktiv: `x.aktiv AND EXISTS (SELECT 1 FROM ${J}.s_verbindung s WHERE s.id = x.id AND s.aktiv AND (s.token_hash, s.art, s.richtung) = (x.token_hash, x.art, x.richtung) AND s.besitzer_id IS NOT DISTINCT FROM x.besitzer_id AND s.rechte = x.rechte)` } })
  await uebernehmen(c, 'verbindung_benutzer', { wo: `${lebt('benutzer_id')} AND EXISTS (SELECT 1 FROM ${J}.s_verbindung_benutzer s WHERE (s.verbindung_id, s.benutzer_id) = (x.verbindung_id, x.benutzer_id))` })
  await uebernehmen(c, 'verbindung_haushalt', { wo: `${haushalt} AND EXISTS (SELECT 1 FROM ${J}.s_verbindung_haushalt s WHERE (s.verbindung_id, s.haushalt_id) = (x.verbindung_id, x.haushalt_id))` })
  // Freigaben: nur, was in beiden Ständen gilt, und davon der engere Umfang. Mit der jetzigen Kennung: Hinweise nennen sie
  const gilt = (a) => `${a}.widerrufen_am IS NULL AND NOT ${a}.ruht AND (${a}.bis IS NULL OR ${a}.bis > now())`
  await c.query(`INSERT INTO freigabe (id, geber, bereich, zweck, empfaenger, felder, mit_notizen, ab, bis, hilfe, textfassung)
    SELECT x.id, x.geber, x.bereich, x.zweck, x.empfaenger, CASE WHEN x.felder IS NULL THEN s.felder WHEN s.felder IS NULL THEN x.felder ELSE (SELECT coalesce(jsonb_agg(f), '[]') FROM jsonb_array_elements(x.felder) f WHERE s.felder @> jsonb_build_array(f)) END,
      x.mit_notizen AND s.mit_notizen, LEAST(x.ab, s.ab), LEAST(x.bis, s.bis), x.hilfe, LEAST(x.textfassung, s.textfassung)
    FROM ${J}.freigabe x JOIN ${J}.s_freigabe s ON (s.geber, s.bereich, s.zweck, s.empfaenger, s.hilfe) = (x.geber, x.bereich, x.zweck, x.empfaenger, x.hilfe) WHERE ${gilt('x')} AND ${gilt('s')} AND ${lebt('geber')}`)
  await c.query(`DELETE FROM freigabe WHERE felder = '[]'`)
  // Bereiche: an nur, was in beiden Ständen an ist
  const abWerk = Object.entries(fach.abgleich.bereiche).filter(([, b]) => b.abWerk).map(([n]) => text(n)).join(', ')
  await c.query(`INSERT INTO bereich_einstellung (id, benutzer_id, bereich, an, seit, geaendert_geraet, herkunft)
    SELECT coalesce(x.id, s.id), benutzer_id, bereich, coalesce(x.an, bereich = ANY(ARRAY[${abWerk}]::text[])) AND coalesce(s.an, bereich = ANY(ARRAY[${abWerk}]::text[])), coalesce(x.seit, s.seit), coalesce(x.geaendert_geraet, s.geaendert_geraet), 'server'
    FROM (SELECT * FROM ${J}.bereich_einstellung WHERE geloescht_am IS NULL) x FULL JOIN (SELECT * FROM ${J}.s_bereich_einstellung WHERE geloescht_am IS NULL) s USING (benutzer_id, bereich) WHERE benutzer_id IN (SELECT id FROM benutzer)`)
  await c.query(`UPDATE freigabe f SET ruht_wegen = 'bereich' WHERE EXISTS (SELECT 1 FROM bereich_einstellung b WHERE b.benutzer_id = f.geber AND b.bereich = f.bereich AND NOT b.an)`)
  await uebernehmen(c, 'bereich_geloescht', { quelle: 's_bereich_geloescht', wo: lebt('benutzer_id') })
  if (!auch) await c.query(`INSERT INTO bereich_geloescht (benutzer_id, bereich, am) SELECT benutzer_id, bereich, am FROM ${J}.bereich_geloescht ON CONFLICT (benutzer_id, bereich) DO UPDATE SET am = GREATEST(bereich_geloescht.am, EXCLUDED.am)`)
  // Was war, bleibt lesbar
  for (const t of ['zugriff', 'kontoereignis', 'hinweis', 'protokoll', ...fach.rechteTabellen]) await uebernehmen(c, t)

  // Danach gelten wieder die Regeln: Jede Person hat einen Haushalt und genau eine Vorgabe, aufgelöst ist genau, wer keine Mitglieder hat
  await c.query('UPDATE haushalt h SET aufgeloest_am = NULL, aufgeloest_von = NULL WHERE EXISTS (SELECT 1 FROM haushalt_mitglied m WHERE m.haushalt_id = h.id)')
  // War er im jetzigen Stand nicht aufgelöst, beginnt die Frist bis zum Löschen neu
  await c.query(`UPDATE haushalt h SET aufgeloest_am = CASE WHEN EXISTS (SELECT 1 FROM ${J}.haushalt x WHERE x.id = h.id AND x.aufgeloest_am IS NULL) THEN now() ELSE coalesce(aufgeloest_am, now()) END WHERE NOT EXISTS (SELECT 1 FROM haushalt_mitglied m WHERE m.haushalt_id = h.id)`)
  for (const id of await ids(c, 'SELECT id FROM benutzer')) {
    if (!(await c.query('SELECT 1 FROM haushalt_mitglied WHERE benutzer_id = $1 LIMIT 1', [id])).rowCount) await haushaltAnlegen(c, id)
  }
  await vorgabenOrdnen(c)
  for (const id of await ids(c, 'SELECT id FROM haushalt')) await verwalterSichern(c, id)
  await freigabenBeenden(c)
  await c.query(`DELETE FROM abgleich_konflikt k WHERE strom LIKE 'h:%' AND NOT EXISTS (SELECT 1 FROM haushalt_mitglied m WHERE m.benutzer_id = k.benutzer_id AND 'h:' || m.haushalt_id = k.strom)`)
  await geloeschteBereiche(c, fach)
  for (const id of nurJetzt) await fach.beimAnlegen(c, id)
  // Passwort, zweiter Faktor und Mitgliedschaften sind andere als eben noch: Das geschieht nie unbemerkt
  for (const id of await ids(c, `SELECT id FROM ${J}.s_benutzer x WHERE EXISTS (SELECT 1 FROM benutzer WHERE id = x.id)`)) await ereignis(c, id, 'konto.aus_sicherung', 'Befehl im Container')
}

/** Schritte 2 und 3. */
async function abschliessen(pool, fach, log) {
  await migrieren(pool, { ordner: fach.migrationen, log })
  const { rows: [lauf] } = await pool.query(`SELECT * FROM ${SCHEMA}.lauf`)
  if (lauf.ohne_stand === null) throw new Error('Das Einspielen ist unvollständig. Mit wiederherstellen --fortsetzen <datei> neu einspielen')
  await transaktion(pool, async (c) => {
    if (lauf.ohne_stand) await ohneStand(c, lauf)
    else if (lauf.rechte_der_sicherung) await rechteDerSicherung(c, fach, lauf)
    else await mitJetzigemStand(c, fach)
    await fach.beimZurueckspielen(c)
    await c.query(`INSERT INTO protokoll (aktion, angaben) VALUES ('sicherung.zurueckgespielt', $1)`, [{ name: lauf.sicherung, ohne_stand: lauf.ohne_stand, rechte_der_sicherung: lauf.rechte_der_sicherung }])
    await c.query(`DROP SCHEMA ${SCHEMA} CASCADE`)
  })
  return lauf
}

/** Sagt vor --rechte-der-sicherung, wer zurückkommt, ruht oder inaktiv wird. */
async function vorschau(e, pool, datei, { auchGeloeschte }, log) {
  const S = { konten: await ausSicherung(e, datei, 'benutzer'), mitglieder: await ausSicherung(e, datei, 'haushalt_mitglied'), haushalte: await ausSicherung(e, datei, 'haushalt') }
  const { rows: konten } = await pool.query('SELECT id, name, aktiv, erster_admin FROM benutzer'), { rows: mitglieder } = await pool.query('SELECT haushalt_id, benutzer_id FROM haushalt_mitglied')
  const jetzt = new Map(konten.map(k => [k.id, k])), damals = new Map(S.konten.map(k => [k.id, k])), nenne = (was, l) => { if (l.length) log(`  ${was}: ${l.join(', ')}`) }
  nenne(auchGeloeschte ? 'Konten, die zurückkommen' : 'Konten, die gelöscht bleiben', S.konten.filter(k => !jetzt.has(k.id)).map(k => k.name))
  nenne('Konten, die inaktiv werden (nur im jetzigen Stand)', konten.filter(k => !damals.has(k.id)).map(k => k.name))
  nenne('Konten, die inaktiv sind', konten.filter(k => damals.has(k.id) && !k.erster_admin && (!k.aktiv || damals.get(k.id).aktiv !== 't')).map(k => k.name))
  const istJetzt = new Set(mitglieder.map(m => m.haushalt_id + m.benutzer_id)), haushalt = new Map(S.haushalte.map(h => [h.id, h.name]))
  nenne('Mitgliedschaften, die auf Bestätigung warten', S.mitglieder.filter(m => (auchGeloeschte || jetzt.has(m.benutzer_id)) && !istJetzt.has(m.haushalt_id + m.benutzer_id)).map(m => `${damals.get(m.benutzer_id)?.name} in „${haushalt.get(m.haushalt_id)}“`))
}

/**
 * @param {import('./einstellungen.js').Einstellungen} e
 * @param {import('pg').Pool} pool
 * @param {import('./fach.js').Fach} fach
 * @param {{datei?: string|null, fortsetzen?: boolean, rechteDerSicherung?: boolean, auchGeloeschte?: boolean, log?: (s: string) => void, warten?: number}} angaben
 *   fortsetzen: nach einem Abbruch; mit datei wird stattdessen diese Sicherung eingespielt, die gemerkten Rechte bleiben. warten: ms, bis eine noch
 *   verbundene App als laufend gilt
 * @returns {Promise<{vorher: string|null, ohne_stand: boolean}>} vorher: Sicherung des jetzigen Stands
 */
export async function wiederherstellen(e, pool, fach, { datei = null, fortsetzen = false, rechteDerSicherung: alteRechte = false, auchGeloeschte = false, log = () => {}, warten = 5000 }) {
  // PostgreSQL führt eine gerade beendete Verbindung noch einen Augenblick; deshalb kurz warten statt sofort abzulehnen
  const verbunden = async () => (await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1 AND pid <> pg_backend_pid()`, [MARKE.technisch])).rows[0].n
  for (const bis = Date.now() + warten; await verbunden(); await new Promise(r => setTimeout(r, 100))) if (Date.now() >= bis) throw new Error(`Der Server läuft noch. Erst den Dienst stoppen: docker compose stop ${MARKE.technisch}`)
  const offen = await abgebrochen(pool)
  if (offen && !fortsetzen) throw new Error('Ein Zurückspielen ist abgebrochen. Mit wiederherstellen --fortsetzen beenden, sonst gälten alte Rechte als die jetzigen')
  if (!offen && fortsetzen) throw new Error('Es gibt kein abgebrochenes Zurückspielen')
  if (fortsetzen && (alteRechte || auchGeloeschte)) throw new Error('--fortsetzen behält die Schalter des ersten Versuchs; andere gehen dabei nicht')
  if (!datei && !fortsetzen) throw new Error('Datei angeben: wiederherstellen <name oder pfad>')
  if (auchGeloeschte && !alteRechte) throw new Error('--auch-geloeschte gibt es nur zusammen mit --rechte-der-sicherung')
  let vorher = null
  if (datei) {
    let wann, kennung
    try {
      wann = /Archive created at (.+)/.exec((await ausfuehren(werkzeug(e, 'pg_restore'), ['--list', datei], { env: pgUmgebung(e.db), maxBuffer: 1 << 26 })).stdout)?.[1]
      kennung = (await ausSicherung(e, datei, 'einstellung')).find(z => z.schluessel === 'installation')?.wert
    } catch (err) { throw new Error(`Keine gültige Sicherung: ${meldung(err)}`) }
    const hier = offen ? (await pool.query(`SELECT to_json(installation)::text AS k FROM ${SCHEMA}.lauf WHERE NOT ohne_stand`)).rows[0]?.k
      : await da(pool, 'public.einstellung') ? (await pool.query(`SELECT wert::text AS k FROM einstellung WHERE schluessel = 'installation'`)).rows[0]?.k : null
    if (offen && hier && hier !== kennung) throw new Error('Diese Sicherung stammt von einem anderen Server. Die gemerkten Rechte passen nicht zu ihr')
    const imImage = new Map((await dateien(fach.migrationen)).map(m => [m.name, m.pruefsumme])), fremd = (await ausSicherung(e, datei, 'schema_migration')).filter(m => imImage.get(m.name) !== m.pruefsumme).map(m => m.name)
    if (fremd.length) throw new Error(`Die Sicherung ist neuer als dieses Image oder stammt aus einer anderen App (unbekannt: ${fremd.join(', ')}). Neueres Image verwenden`)
    log(`Sicherung vom ${wann ?? '(unbekannt)'}`)
    if (!offen) {
      if (alteRechte && hier === kennung) { log('Rechte der Sicherung:'); await vorschau(e, pool, datei, { auchGeloeschte }, log) }
      vorher = await sichern(e, 'vor-wiederherstellen', '', basename(datei))
      log(`Jetziger Stand gesichert: ${vorher}`)
    }
    await einspielen(e, fach, datei, { neu: !offen, schalter: { rechteDerSicherung: alteRechte, auchGeloeschte } })
  }
  const lauf = await abschliessen(pool, fach, log)
  if (lauf.ohne_stand) log(lauf.rechte_der_sicherung ? 'Anderer Server: Verbindungen sind aus, Freigaben warten auf Bestätigung durch die Person.'
    : 'Anderer Server: Verbindungen sind aus, alle Konten außer dem ersten Admin inaktiv (Seite „Benutzer“), einfache Mitglieder und Freigaben warten auf Bestätigung.')
  else if (!lauf.rechte_der_sicherung) log('Wer seit der Sicherung einen Haushalt gewechselt hat, findet dorthin Mitgenommenes nicht mehr: Es entstand erst danach. Die Originale liegen im alten Haushalt.')
  return { vorher, ohne_stand: lauf.ohne_stand }
}
