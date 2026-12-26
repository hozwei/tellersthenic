-- Haushalte, Freigaben, Bereiche, wiederholte Anfragen, Verlauf und persönliche Verbindungen.
-- Verweise auf Konten haben hier kein ON DELETE: Ein Konto löscht nur der Weg, der vorher jeden Verweis unter der Sperre seines Besitzers leert.

-- loeschen_seit: Das Konto wird gelöscht; ab da gilt es überall als unbekannt. zuletzt_am: letzte Nutzung, bleibt nach dem Abmelden stehen.
ALTER TABLE benutzer ADD COLUMN loeschen_seit timestamptz, ADD COLUMN zuletzt_am timestamptz;

-- ---- Haushalt ----

-- Jede Person hat immer einen Haushalt, notfalls allein. Aufgelöst: Das letzte Mitglied ist gegangen; nach einer Frist wird er gelöscht.
CREATE TABLE haushalt (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  erstellt_am     timestamptz NOT NULL DEFAULT now(),
  aufgeloest_am   timestamptz,
  aufgeloest_von  uuid REFERENCES benutzer (id)
);
-- vorgabe: Dorthin kommt Neues, genau einer je Person. ruht: nur nach dem Zurückspielen einer Sicherung, bis ein Verwalter bestätigt.
CREATE TABLE haushalt_mitglied (
  haushalt_id  uuid NOT NULL REFERENCES haushalt (id),
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id),
  rolle        text NOT NULL CHECK (rolle IN ('verwalter', 'mitglied')),
  seit         timestamptz NOT NULL DEFAULT now(),
  vorgabe      boolean NOT NULL DEFAULT false,
  ruht         boolean NOT NULL DEFAULT false,
  PRIMARY KEY (haushalt_id, benutzer_id)
);
CREATE INDEX haushalt_mitglied_benutzer ON haushalt_mitglied (benutzer_id);
CREATE UNIQUE INDEX haushalt_mitglied_vorgabe ON haushalt_mitglied (benutzer_id) WHERE vorgabe;

-- Vom Code ist nur der SHA-256 gespeichert.
CREATE TABLE haushalt_einladung (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  code_hash     bytea NOT NULL UNIQUE CHECK (octet_length(code_hash) = 32),
  haushalt_id   uuid NOT NULL REFERENCES haushalt (id),
  erstellt_von  uuid NOT NULL REFERENCES benutzer (id),
  erstellt_am   timestamptz NOT NULL DEFAULT now(),
  laeuft_ab     timestamptz NOT NULL,
  benutzt_am    timestamptz
);
CREATE INDEX haushalt_einladung_haushalt ON haushalt_einladung (haushalt_id);

-- Ein Mitglied möchte Verwalter werden, weil keiner mehr die App benutzt. Höchstens ein Antrag je Haushalt.
CREATE TABLE haushalt_antrag (
  haushalt_id     uuid PRIMARY KEY REFERENCES haushalt (id),
  benutzer_id     uuid NOT NULL REFERENCES benutzer (id),
  am              timestamptz NOT NULL DEFAULT now(),
  widerspruch_am  timestamptz
);

-- ---- Freigaben und was andere sahen ----

-- empfaenger: Kennung einer Person oder Verbindung, Name eines Anbieters, bei coach und trainingsapp immer „selbst“. felder leer: alle des Zwecks.
-- ruht_wegen: nach dem Ausschalten des Bereichs oder dem Zurückspielen einer Sicherung, bis die Person bestätigt; leer: ruht nicht.
CREATE TABLE freigabe (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  geber          uuid NOT NULL REFERENCES benutzer (id),
  bereich        text NOT NULL CHECK (length(bereich) BETWEEN 1 AND 40),
  zweck          text NOT NULL CHECK (zweck IN ('sehen', 'eintragen', 'coach', 'anbieter', 'haus', 'trainingsapp', 'chat', 'app')),
  empfaenger     text NOT NULL CHECK (length(empfaenger) BETWEEN 1 AND 40),
  felder         jsonb CHECK (jsonb_typeof(felder) = 'array'),
  mit_notizen    boolean NOT NULL DEFAULT false,
  ab             timestamptz NOT NULL DEFAULT now(),
  bis            timestamptz,
  hilfe          boolean NOT NULL DEFAULT false,
  widerrufen_am  timestamptz,
  ruht_wegen     text CHECK (ruht_wegen IN ('bereich', 'sicherung')),
  ruht           boolean NOT NULL GENERATED ALWAYS AS (ruht_wegen IS NOT NULL) STORED,
  textfassung    int NOT NULL DEFAULT 1,
  aenderung_nr   bigint NOT NULL,
  CHECK (zweck NOT IN ('coach', 'trainingsapp') OR empfaenger = 'selbst')
);
CREATE UNIQUE INDEX freigabe_gilt ON freigabe (geber, bereich, zweck, empfaenger) WHERE widerrufen_am IS NULL;
CREATE INDEX freigabe_empfaenger ON freigabe (empfaenger) WHERE widerrufen_am IS NULL;
-- Jede Änderung bekommt eine neue Nummer: Eine Verbindung mit älterem Stand lädt dann neu, sonst kämen ältere Zeilen nie bei ihr an.
CREATE FUNCTION freigabe_setzen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.aenderung_nr := nextval('aenderung_nr_folge');
  RETURN NEW;
END $$;
CREATE TRIGGER freigabe_nummer BEFORE INSERT OR UPDATE ON freigabe FOR EACH ROW EXECUTE FUNCTION freigabe_setzen();

-- Wer hat wessen Bereich an welchem Tag angesehen. Der Name steht als Text da und bleibt lesbar, wenn das Konto gelöscht ist; deshalb kein Verweis.
CREATE TABLE zugriff (
  geber            uuid NOT NULL REFERENCES benutzer (id),
  betrachter       uuid NOT NULL,
  bereich          text NOT NULL,
  tag              date NOT NULL,
  betrachter_name  text NOT NULL,
  anzahl           int NOT NULL DEFAULT 1,
  zuletzt          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (geber, betrachter, bereich, tag)
);
CREATE TABLE kontoereignis (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id),
  art          text NOT NULL,
  von_name     text,
  am           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kontoereignis_benutzer ON kontoereignis (benutzer_id, am);
-- sitzung_beginn, kennung: Beginn und Gerätekennung der Sitzung, die den Hinweis auslöste. Nur eine ältere an einem anderen Gerät darf ihn sofort erledigen.
CREATE TABLE hinweis (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  benutzer_id     uuid NOT NULL REFERENCES benutzer (id),
  art             text NOT NULL,
  angaben         jsonb NOT NULL DEFAULT '{}',
  am              timestamptz NOT NULL DEFAULT now(),
  sitzung_beginn  timestamptz,
  kennung         bytea,
  erledigt_am     timestamptz
);
CREATE INDEX hinweis_offen ON hinweis (benutzer_id, am) WHERE erledigt_am IS NULL;

-- ---- Bereiche ----

-- Welche Bereiche jemand führt: die einzige Tabelle des Kerns im Abgleich.
CREATE TABLE bereich_einstellung (id uuid PRIMARY KEY, bereich text NOT NULL CHECK (length(bereich) BETWEEN 1 AND 40), an boolean NOT NULL, seit date);
SELECT abgleich_anhaengen('bereich_einstellung');
ALTER TABLE bereich_einstellung ADD UNIQUE (benutzer_id, bereich);
-- Damit weder eine Lieferung noch eine zurückgespielte Sicherung Gelöschtes zurückbringt.
CREATE TABLE bereich_geloescht (
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id),
  bereich      text NOT NULL,
  am           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (benutzer_id, bereich)
);

-- ---- Abgleich ----

-- Was aus den Einträgen einer Anfrage wurde: Kommt sie noch einmal (Antwort verloren), wird nichts ein zweites Mal ausgeführt.
-- eintraege: „tabelle:kennung“ → {p: Prüfsumme des gesendeten Eintrags, s: Status, g: Gewinner, i: Kennung der Zeile, v: ihre Version}.
-- s 'unbekannt' ohne das Übrige: nicht ausgeführt und aufgegeben. Kommt die erste Sendung verspätet doch noch an, bleibt es dabei.
CREATE TABLE abgleich_anfrage (
  benutzer_id  uuid NOT NULL REFERENCES benutzer (id),
  anfrage      uuid NOT NULL,
  am           timestamptz NOT NULL DEFAULT now(),
  eintraege    jsonb NOT NULL,
  groesse      int NOT NULL GENERATED ALWAYS AS (octet_length(eintraege::text)) STORED,
  PRIMARY KEY (benutzer_id, anfrage)
);
CREATE INDEX abgleich_anfrage_am ON abgleich_anfrage (benutzer_id, am);

-- Die letzten Fassungen einer Haushaltszeile.
CREATE TABLE verlauf (
  tabelle      text NOT NULL,
  zeile_id     uuid NOT NULL,
  version      bigint NOT NULL,
  haushalt_id  uuid NOT NULL REFERENCES haushalt (id),
  von          uuid REFERENCES benutzer (id),
  am           timestamptz NOT NULL DEFAULT now(),
  daten        jsonb NOT NULL,
  groesse      int NOT NULL GENERATED ALWAYS AS (octet_length(daten::text)) STORED,
  PRIMARY KEY (tabelle, zeile_id, version)
);
CREATE INDEX verlauf_haushalt ON verlauf (haushalt_id, version);

-- ---- Verbindungen ----

-- art: haus und app legt ein Admin an (besitzer_id leer), geraet und chat eine Person für sich.
ALTER TABLE verbindung
  ADD COLUMN art               text NOT NULL DEFAULT 'app' CHECK (art IN ('geraet', 'chat', 'haus', 'app')),
  ADD COLUMN besitzer_id       uuid REFERENCES benutzer (id),
  ADD COLUMN rechte            jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN laeuft_ab         timestamptz,
  ADD COLUMN zuletzt_am        timestamptz,
  ADD COLUMN klasse            text CHECK (klasse IN ('uhr', 'handy')),
  ADD COLUMN still_gemeldet_am timestamptz,
  ADD CHECK ((art IN ('geraet', 'chat')) = (besitzer_id IS NOT NULL)),
  DROP CONSTRAINT verbindung_name_key;
ALTER TABLE verbindung ADD CONSTRAINT verbindung_name UNIQUE NULLS NOT DISTINCT (besitzer_id, name);
-- Haushalte, deren Daten ein Verwalter für eine Verbindung einschaltet.
CREATE TABLE verbindung_haushalt (
  verbindung_id  uuid NOT NULL REFERENCES verbindung (id) ON DELETE CASCADE,
  haushalt_id    uuid NOT NULL REFERENCES haushalt (id),
  PRIMARY KEY (verbindung_id, haushalt_id)
);
