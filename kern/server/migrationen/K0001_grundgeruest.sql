-- Grundgerüst des Kerns: Konten, Anmeldung mit zweitem Faktor, Sitzungen, Protokoll, Verbindungen und der Abgleich.
-- uuidv7() ist ab PostgreSQL 18 eingebaut.

CREATE TABLE einstellung (
  schluessel   text PRIMARY KEY,
  wert         jsonb NOT NULL,
  geaendert_am timestamptz NOT NULL DEFAULT now()
);
-- Kennung der Installation: Beim Zurückspielen zeigt sie, ob die Sicherung von diesem Server stammt.
INSERT INTO einstellung (schluessel, wert) VALUES ('installation', to_jsonb(gen_random_uuid()::text));

-- ---- Konten ----

CREATE TABLE benutzer (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  name              text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9._-]{1,39}$'),
  anzeigename       text NOT NULL CHECK (length(anzeigename) BETWEEN 1 AND 80),
  email             text CHECK (email IS NULL OR length(email) <= 254),
  rolle             text NOT NULL DEFAULT 'benutzer' CHECK (rolle IN ('admin', 'benutzer')),
  erster_admin      boolean NOT NULL DEFAULT false,
  aktiv             boolean NOT NULL DEFAULT true,
  passwort_hash     text,
  passwort_aendern  boolean NOT NULL DEFAULT false,
  -- Einmalpasswort (vom System erzeugt) gilt bis zu dieser Zeit; leer: kein Einmalpasswort
  einmal_bis        timestamptz,
  erstellt_am       timestamptz NOT NULL DEFAULT now(),
  letzte_anmeldung  timestamptz,
  -- Zweiter Faktor (TOTP, RFC 6238), Pflicht für jedes Konto mit lokalem Passwort. Schlüssel verschlüsselt (geheim.js).
  -- totp_schritt: zuletzt angenommener Zeitschritt (ein Code gilt nur einmal). totp_neu: Schlüssel während der Einrichtung.
  -- totp_fehler: falsche Codes seit der letzten vollständigen Anmeldung; ab 50 gelten nur noch Wiederherstellungscodes.
  totp_schluessel   bytea,
  totp_seit         timestamptz,
  totp_schritt      bigint,
  totp_fehler       int NOT NULL DEFAULT 0,
  totp_neu          bytea,
  totp_neu_bis      timestamptz,
  CONSTRAINT erster_admin_bleibt_admin CHECK (NOT erster_admin OR (rolle = 'admin' AND aktiv)),
  CONSTRAINT totp_vollstaendig CHECK ((totp_seit IS NULL) = (totp_schluessel IS NULL))
);
CREATE UNIQUE INDEX benutzer_name ON benutzer (name);
CREATE UNIQUE INDEX benutzer_nur_ein_erster ON benutzer (erster_admin) WHERE erster_admin;

-- Der erste Admin lässt sich weder löschen noch die Markierung entfernen.
CREATE FUNCTION erster_admin_schuetzen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.erster_admin THEN
    RAISE EXCEPTION 'Der erste Admin kann nicht gelöscht werden' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.erster_admin AND NOT NEW.erster_admin THEN
    RAISE EXCEPTION 'Der erste Admin bleibt der erste Admin' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER erster_admin_schutz BEFORE UPDATE OR DELETE ON benutzer
  FOR EACH ROW EXECUTE FUNCTION erster_admin_schuetzen();

CREATE TABLE oidc_identitaet (
  aussteller   text NOT NULL,
  subjekt      text NOT NULL,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (aussteller, subjekt)
);
CREATE INDEX oidc_identitaet_benutzer ON oidc_identitaet (benutzer_id);

-- Wiederherstellungscodes: 125 Bit Zufall je Code, gespeichert nur als SHA-256, jeder gilt einmal.
CREATE TABLE totp_wiederherstellung (
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  hash         bytea NOT NULL,
  PRIMARY KEY (benutzer_id, hash)
);

-- ---- Anmeldung ----

CREATE TABLE sitzung (
  token_hash   bytea PRIMARY KEY,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  art          text NOT NULL DEFAULT 'lokal' CHECK (art IN ('lokal', 'oidc')),
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  zuletzt_am   timestamptz NOT NULL DEFAULT now(),
  laeuft_ab    timestamptz NOT NULL,
  hart_bis     timestamptz NOT NULL,
  -- zuletzt mit Passwort bestätigt: Heikles verlangt eine frische Anmeldung. Leer bei stiller Anmeldung über OIDC.
  frisch_am    timestamptz,
  geraet       text CHECK (geraet IS NULL OR length(geraet) <= 200),
  -- Gerätekennung (anmeldegeraet.token_hash), auch nach Passwortwechsel oder neuer Anmeldung am selben Gerät dieselbe: Daran erkennt ein Hinweis,
  -- ob von dort noch jemand angemeldet ist
  kennung      bytea
);
CREATE INDEX sitzung_benutzer ON sitzung (benutzer_id);
CREATE INDEX sitzung_ablauf ON sitzung (laeuft_ab);

-- Gerätekennung: Fehlversuche von außen sperren bekannte Geräte nicht (anmeldeschutz.js).
CREATE TABLE anmeldegeraet (
  token_hash   bytea PRIMARY KEY,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  laeuft_ab    timestamptz NOT NULL
);
CREATE INDEX anmeldegeraet_benutzer ON anmeldegeraet (benutzer_id);

CREATE TABLE anmeldeversuch (
  name     text NOT NULL,
  adresse  text NOT NULL,
  zeit     timestamptz NOT NULL DEFAULT now(),
  geraet   bytea
);
CREATE INDEX anmeldeversuch_name ON anmeldeversuch (name, zeit);
CREATE INDEX anmeldeversuch_zeit ON anmeldeversuch (zeit);
CREATE INDEX anmeldeversuch_geraet ON anmeldeversuch (geraet, zeit) WHERE geraet IS NOT NULL;

-- Zwischenschritt der Anmeldung: Passwort war richtig, der Code fehlt noch. Gilt 5 Minuten, endet nach dem Erfolg oder nach 5 falschen Codes.
CREATE TABLE anmeldeschritt (
  token_hash   bytea PRIMARY KEY,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  geraet       bytea,
  fehler       int NOT NULL DEFAULT 0,
  laeuft_ab    timestamptz NOT NULL
);
CREATE INDEX anmeldeschritt_ablauf ON anmeldeschritt (laeuft_ab);

CREATE TABLE protokoll (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zeit     timestamptz NOT NULL DEFAULT now(),
  wer      uuid REFERENCES benutzer (id) ON DELETE SET NULL,
  aktion   text NOT NULL,
  ziel     uuid,
  angaben  jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX protokoll_zeit ON protokoll (zeit);

-- ---- Verbindungen zu anderen Apps ----

-- Ab Werk aus: Es gibt keine Verbindung, und eine neue ist zuerst ausgeschaltet. Gespeichert ist vom Token nur der SHA-256.
CREATE TABLE verbindung (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  name              text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 80),
  token_hash        bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  token_anfang      text NOT NULL CHECK (length(token_anfang) BETWEEN 4 AND 16),
  aktiv             boolean NOT NULL DEFAULT false,
  richtung          text NOT NULL DEFAULT 'beide' CHECK (richtung IN ('lesen', 'schreiben', 'beide')),
  erstellt_am       timestamptz NOT NULL DEFAULT now(),
  erstellt_von      uuid REFERENCES benutzer (id) ON DELETE SET NULL,
  letzter_abgleich  timestamptz
);
-- Personen, deren Daten die Verbindung sieht. Fehlt die Zeile, gibt es für diese Person nichts.
CREATE TABLE verbindung_benutzer (
  verbindung_id  uuid NOT NULL REFERENCES verbindung (id) ON DELETE CASCADE,
  benutzer_id    uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  PRIMARY KEY (verbindung_id, benutzer_id)
);
CREATE INDEX verbindung_benutzer_benutzer ON verbindung_benutzer (benutzer_id);
CREATE INDEX protokoll_verbindung ON protokoll ((angaben ->> 'verbindung')) WHERE angaben ? 'verbindung';

-- ---- Abgleich ----

-- Eine Folge für die ganze Installation. CACHE 1: Mit einem Vorrat je Verbindung wären Nummern nicht in der Reihenfolge, in der sie vergeben werden.
CREATE SEQUENCE aenderung_nr_folge AS bigint CACHE 1;

-- Auslöser jeder Tabelle im Abgleich: neue Nummer, Zeit des Servers und Version bei jedem Schreiben. Die Version ist die Nummer des letzten
-- inhaltlichen Schreibens und damit in der ganzen Installation eindeutig; ein Zähler je Zeile begänne nach dem Aufräumen oder Zurückspielen von
-- vorn und passte zufällig zu einer fremden Fassung.
-- Zwei Ausnahmen, je Transaktion gesetzt mit set_config('abgleich.schreiben', …, true), nur beim Ändern:
--   'nur_nummer'  neue Nummer, alte Version: Der Server ergänzt etwas, das zu den Geräten soll, aber mit keiner Eingabe zusammenstoßen darf.
--   'still'       weder Nummer noch Version: Verweise auf ein gelöschtes Konto werden geleert.
CREATE FUNCTION abgleich_setzen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE art text := coalesce(current_setting('abgleich.schreiben', true), '');
BEGIN
  IF art NOT IN ('', 'nur_nummer', 'still') THEN
    RAISE EXCEPTION 'abgleich.schreiben: %', art;
  END IF;
  IF TG_OP = 'UPDATE' AND art = 'still' THEN
    NEW.aenderung_nr := OLD.aenderung_nr;
    NEW.version := OLD.version;
    NEW.geaendert_am := OLD.geaendert_am;
    RETURN NEW;
  END IF;
  NEW.aenderung_nr := nextval('aenderung_nr_folge');
  NEW.geaendert_am := now();
  NEW.version := CASE WHEN TG_OP = 'UPDATE' AND art = 'nur_nummer' THEN OLD.version ELSE NEW.aenderung_nr END;
  RETURN NEW;
END $$;

-- Macht aus einer Tabelle eine Tabelle im Abgleich: Spalten, Index und Auslöser. Vorher angelegt sind id (uuid, Primärschlüssel) und die
-- Fachspalten. gezaehlt: Text- und JSON-Spalten, deren Byte gegen die Grenze je Besitzer zählen (Spalte groesse, beim Schreiben berechnet).
-- besitz: person oder haushalt (K0002). Der Besitzer einer Zeile ändert sich nie. Haushaltszeilen nennen dazu, wer sie anlegte und zuletzt änderte.
CREATE FUNCTION abgleich_anhaengen(tabelle text, gezaehlt text[] DEFAULT '{}', besitz text DEFAULT 'person') RETURNS void LANGUAGE plpgsql AS $$
DECLARE ausdruck text; besitzer text := CASE besitz WHEN 'person' THEN 'benutzer_id' WHEN 'haushalt' THEN 'haushalt_id' END;
BEGIN
  IF besitzer IS NULL THEN RAISE EXCEPTION 'abgleich_anhaengen: besitz %', besitz; END IF;
  SELECT coalesce(string_agg(format('coalesce(octet_length(%I::text), 0)', s), ' + '), '0') INTO ausdruck FROM unnest(gezaehlt) s;
  EXECUTE format($sql$
    ALTER TABLE %1$I
      -- ohne ON DELETE: Ein Konto löscht nur der Weg, der vorher seine Zeilen löscht; die Datenbank tut es nie von selbst
      ADD COLUMN %3$I             uuid NOT NULL REFERENCES %4$I (id),
      ADD COLUMN geaendert_am     timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN geaendert_geraet timestamptz,
      ADD COLUMN herkunft         text NOT NULL DEFAULT 'app' CHECK (herkunft ~ '^(app|import|server|(verbindung|person):[0-9a-f-]{36})$'),
      ADD COLUMN aenderung_nr     bigint NOT NULL,
      ADD COLUMN geloescht_am     timestamptz,
      ADD COLUMN version          bigint NOT NULL,
      ADD COLUMN groesse          int NOT NULL GENERATED ALWAYS AS (%2$s) STORED
  $sql$, tabelle, ausdruck, besitzer, CASE besitz WHEN 'person' THEN 'benutzer' ELSE 'haushalt' END);
  IF besitz = 'haushalt' THEN
    EXECUTE format('ALTER TABLE %I ADD COLUMN erstellt_von uuid REFERENCES benutzer (id), ADD COLUMN geaendert_von uuid REFERENCES benutzer (id)', tabelle);
  END IF;
  EXECUTE format('CREATE INDEX %I ON %I (%I, aenderung_nr)', tabelle || '_aenderung', tabelle, besitzer);
  EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION abgleich_setzen()', tabelle || '_abgleich', tabelle);
END $$;

-- Unterlegene Fassung bei gleichzeitiger Änderung: Nichts geht verloren, die App zeigt sie der Person, von der die Fassung stammt.
CREATE TABLE abgleich_konflikt (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  benutzer_id          uuid NOT NULL REFERENCES benutzer (id),
  strom                text NOT NULL CHECK (strom ~ '^(ich|empfindlich|h):[0-9a-f-]{36}$'),
  tabelle              text NOT NULL,
  zeile_id             uuid NOT NULL,
  gewinner             text NOT NULL CHECK (gewinner IN ('server', 'geraet')),
  unterlegen           jsonb NOT NULL,
  unterlegen_geloescht boolean NOT NULL DEFAULT false,
  unterlegen_geraet    timestamptz,
  erstellt_am          timestamptz NOT NULL DEFAULT now(),
  gesehen_am           timestamptz
);
CREATE INDEX abgleich_konflikt_offen ON abgleich_konflikt (benutzer_id, erstellt_am) WHERE gesehen_am IS NULL;

-- Gelöschte Zeilen (Grabsteine) verschwinden nach einer Frist (aufbewahrung.js). Bis zu dieser Nummer können sie in einem Strom fehlen:
-- Ein Gerät mit älterem Stand lädt ihn neu.
CREATE TABLE abgleich_bereinigt (
  strom   text PRIMARY KEY CHECK (strom ~ '^(ich|empfindlich|h):[0-9a-f-]{36}$'),
  bis_nr  bigint NOT NULL
);
