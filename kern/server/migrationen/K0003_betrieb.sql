-- Betrieb: Aufträge im Hintergrund mit ihren Dateien und Abos für Web-Push. Nichts davon kommt in eine Sicherung: Nach dem Zurückspielen soll kein alter
-- Auftrag loslaufen und kein abgemeldetes Gerät wieder Meldungen bekommen.

-- stand: offen → laeuft → fertig oder gescheitert; verfallen: war fertig, das Ergebnis ist abgeholt oder abgelaufen.
CREATE TABLE auftrag (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  art           text NOT NULL CHECK (art ~ '^[a-z][a-z0-9_.]{0,59}$'),
  -- leer: ein Auftrag des Servers. Mit dem Konto verschwindet er
  benutzer_id   uuid REFERENCES benutzer (id) ON DELETE CASCADE,
  -- Eingaben; leer, sobald der Auftrag beendet ist
  daten         jsonb,
  stand         text NOT NULL DEFAULT 'offen' CHECK (stand IN ('offen', 'laeuft', 'fertig', 'gescheitert', 'verfallen')),
  faellig_am    timestamptz NOT NULL DEFAULT now(),
  -- versuche: gescheiterte Läufe; abbrueche: Läufe, die mit dem Server endeten
  versuche      int NOT NULL DEFAULT 0,
  abbrueche     int NOT NULL DEFAULT 0,
  -- Wer ihn gerade ausführt und bis wann das gilt. Ein Lauf, dem die Sperre abhandenkam, schreibt nichts mehr
  lauf          uuid,
  gesperrt_bis  timestamptz,
  -- von einer Art mit demselben Schlüssel ist höchstens einer offen: Ein neuer ersetzt ihn
  schluessel    text CHECK (length(schluessel) BETWEEN 1 AND 200),
  -- davon ist höchstens einer unerledigt, ein weiterer wird abgelehnt
  einzeln       text CHECK (length(einzeln) BETWEEN 1 AND 200),
  ergebnis      jsonb,
  fehler        text CHECK (length(fehler) <= 80),
  erstellt_am   timestamptz NOT NULL DEFAULT now(),
  beendet_am    timestamptz,
  -- Ab dann ist das Ergebnis weg. Leer: Es gibt keines
  verfaellt_am  timestamptz,
  CONSTRAINT auftrag_beendet CHECK ((stand IN ('offen', 'laeuft')) = (beendet_am IS NULL)),
  CONSTRAINT auftrag_ohne_eingaben CHECK (beendet_am IS NULL OR daten IS NULL),
  CONSTRAINT auftrag_laeuft CHECK ((stand = 'laeuft') = (lauf IS NOT NULL) AND (lauf IS NULL) = (gesperrt_bis IS NULL))
);
CREATE INDEX auftrag_faellig ON auftrag (faellig_am) WHERE stand IN ('offen', 'laeuft');
CREATE INDEX auftrag_benutzer ON auftrag (benutzer_id) WHERE benutzer_id IS NOT NULL;
CREATE INDEX auftrag_verfaellt ON auftrag (verfaellt_am) WHERE verfaellt_am IS NOT NULL;
CREATE UNIQUE INDEX auftrag_schluessel ON auftrag (art, schluessel) WHERE stand = 'offen';
CREATE UNIQUE INDEX auftrag_einzeln ON auftrag (einzeln) WHERE stand IN ('offen', 'laeuft');

-- Dateien: eingang (etwa ein Foto) höchstens 15 Minuten, ergebnis bis zum Abholen
CREATE TABLE auftrag_anhang (
  auftrag_id    uuid NOT NULL REFERENCES auftrag (id) ON DELETE CASCADE,
  rolle         text NOT NULL CHECK (rolle IN ('eingang', 'ergebnis')),
  typ           text NOT NULL CHECK (typ IN ('image/jpeg', 'application/pdf', 'text/csv', 'application/json')),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  daten         bytea NOT NULL CHECK (octet_length(daten) <= 20971520),
  verfaellt_am  timestamptz NOT NULL,
  PRIMARY KEY (auftrag_id, rolle)
);
CREATE INDEX auftrag_anhang_verfaellt ON auftrag_anhang (verfaellt_am);

-- Weckt den Arbeiter (auftrag.js) mit dem Festschreiben, auch in einem anderen Prozess
CREATE FUNCTION auftrag_wecken() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_notify('auftrag', ''); RETURN NULL; END $$;
CREATE TRIGGER auftrag_wecken AFTER INSERT OR UPDATE OF faellig_am ON auftrag FOR EACH STATEMENT EXECUTE FUNCTION auftrag_wecken();

-- Ein Abo je Sitzung: Endet die Anmeldung, endet es mit, und ein abgemeldetes Gerät bekommt nichts mehr.
CREATE TABLE push_abo (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  sitzung      bytea NOT NULL UNIQUE REFERENCES sitzung (token_hash) ON DELETE CASCADE,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id) ON DELETE CASCADE,
  adresse      text NOT NULL UNIQUE CHECK (length(adresse) <= 1000),
  p256dh       bytea NOT NULL CHECK (octet_length(p256dh) = 65),
  auth         bytea NOT NULL CHECK (octet_length(auth) = 16),
  anlaesse     jsonb NOT NULL CHECK (jsonb_typeof(anlaesse) = 'array'),
  erneuert_am  timestamptz NOT NULL DEFAULT now(),
  -- so oft in Folge hat der Push-Dienst abgelehnt
  abgelehnt    int NOT NULL DEFAULT 0
);
CREATE INDEX push_abo_benutzer ON push_abo (benutzer_id);
