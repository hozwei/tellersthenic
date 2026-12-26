// Meldet jede Zeile, die der Server schreibt, ohne dass ihr Besitzer gerade gesperrt ist (Tabelle last_ohne_sperre).
import { MARKE } from '../../../marke.js'

/** Auslöser: Welcher Besitzer müsste gesperrt sein? Spalten mit Kennungen oder ein Strom; es genügt einer. */
const AUSLOESER = `
CREATE TABLE last_ohne_sperre (tabelle text, was text);
CREATE FUNCTION last_pruefen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE z jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END); s text; id text;
BEGIN
  -- Nur der Server zählt, nicht, was der Test selbst einrichtet
  IF current_setting('application_name') <> '${MARKE.technisch}' THEN RETURN NULL; END IF;
  FOREACH s IN ARRAY TG_ARGV LOOP
    id := CASE WHEN s = 'strom' THEN split_part(z ->> 'strom', ':', 2) ELSE z ->> s END;
    IF id IS NOT NULL AND EXISTS (SELECT 1 FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'advisory' AND granted AND objsubid = 1
      AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('abgleich:' || id, 0)) THEN RETURN NULL; END IF;
  END LOOP;
  INSERT INTO last_ohne_sperre VALUES (TG_TABLE_NAME, TG_OP || ' ' || z::text);
  RETURN NULL;
END $$;`

/** Hängt den Auslöser an jede Tabelle des Abgleichs und an alles, was dieselben Sperren braucht. */
export async function sperrenUeberwachen(pool, fach) {
  await pool.query(AUSLOESER)
  const tabellen = [...fach.abgleich.tabellen.values()].map(t => [t.name, t.besitzer]).concat([['abgleich_anfrage', 'benutzer_id'], ['abgleich_konflikt', 'benutzer_id', 'strom'], ['abgleich_bereinigt', 'strom'], ['verlauf', 'haushalt_id'], ['freigabe', 'geber', 'empfaenger'], ['haushalt_mitglied', 'benutzer_id', 'haushalt_id']])
  for (const [t, ...spalten] of tabellen) await pool.query(`CREATE TRIGGER last_${t} AFTER INSERT OR UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION last_pruefen(${spalten.map(s => `'${s}'`).join(', ')})`)
}
/** Was ohne Sperre geschrieben wurde: ['tabelle: …']. */
export const ohneSperre = async (pool) => (await pool.query('SELECT DISTINCT tabelle, left(was, 200) AS was FROM last_ohne_sperre')).rows.map(z => `${z.tabelle}: ${z.was}`)
