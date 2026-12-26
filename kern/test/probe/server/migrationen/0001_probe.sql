-- Tabellen des Probe-Fachs (kern/test/probe/gemeinsam/tabellen.js). Grenzen der Werte prüft das Schema; hier steht, was immer gelten muss.
CREATE TABLE notizbuch (
  id               uuid PRIMARY KEY,
  datum            date NOT NULL,
  titel            text NOT NULL CHECK (length(titel) BETWEEN 1 AND 120),
  text             text CHECK (length(text) <= 2000),
  zahl             numeric(12, 3),
  fertig_am        timestamptz,
  zuerst_fertig_am timestamptz,
  merkmale         jsonb
);
SELECT abgleich_anhaengen('notizbuch', ARRAY['titel', 'text', 'merkmale']);

CREATE TABLE kasten (id uuid PRIMARY KEY, name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60));
SELECT abgleich_anhaengen('kasten', ARRAY['name']);

-- Ohne Fremdschlüssel: Verschwindet der Kasten endgültig, macht das Aufräumen die Zeile zum Grabstein.
CREATE TABLE ding (id uuid PRIMARY KEY, kasten_id uuid NOT NULL, menge int NOT NULL CHECK (menge >= 0));
SELECT abgleich_anhaengen('ding');

CREATE TABLE vorliebe (id uuid PRIMARY KEY, worte jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(worte) = 'array'), farbe text, form text, gesetzt jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(gesetzt) = 'object'));
SELECT abgleich_anhaengen('vorliebe', ARRAY['worte', 'farbe', 'form', 'gesetzt']);
ALTER TABLE vorliebe ADD CHECK (id = benutzer_id);

CREATE TABLE tagblatt (id uuid PRIMARY KEY, datum date NOT NULL, stufe int NOT NULL CHECK (stufe BETWEEN 1 AND 4));
SELECT abgleich_anhaengen('tagblatt');
ALTER TABLE tagblatt ADD UNIQUE NULLS NOT DISTINCT (benutzer_id, datum);

CREATE TABLE summe (id uuid PRIMARY KEY, datum date NOT NULL, anzahl int NOT NULL, zahl numeric(16, 3), intern text);
SELECT abgleich_anhaengen('summe');
ALTER TABLE summe ADD UNIQUE NULLS NOT DISTINCT (benutzer_id, datum);

-- Nicht im Abgleich, nicht in der Sicherung.
CREATE TABLE merker (benutzer_id uuid NOT NULL REFERENCES benutzer (id), am timestamptz NOT NULL DEFAULT now(), wort text NOT NULL);

-- ---- Haushalt ----

CREATE TABLE zettel (id uuid PRIMARY KEY, titel text NOT NULL, kuerzel text, inhalt jsonb, bild_id uuid);
SELECT abgleich_anhaengen('zettel', ARRAY['titel', 'inhalt'], 'haushalt');
CREATE UNIQUE INDEX zettel_kuerzel ON zettel (haushalt_id, kuerzel) WHERE kuerzel IS NOT NULL AND geloescht_am IS NULL;

CREATE TABLE randnotiz (id uuid PRIMARY KEY, zettel_id uuid NOT NULL, text text NOT NULL);
SELECT abgleich_anhaengen('randnotiz', ARRAY['text'], 'haushalt');

-- Offene Liste: abschluss_id ist leer. Abgeschlossen wird in einem Schritt auf dem Server.
CREATE TABLE korbzeile (id uuid PRIMARY KEY, artikel text NOT NULL, text text, anteile jsonb NOT NULL, erledigt_am timestamptz, erledigt_von uuid REFERENCES benutzer (id), abschluss_id uuid, datum date);
SELECT abgleich_anhaengen('korbzeile', ARRAY['artikel', 'text', 'anteile'], 'haushalt');
CREATE UNIQUE INDEX korbzeile_offen ON korbzeile (haushalt_id, artikel) WHERE abschluss_id IS NULL AND geloescht_am IS NULL;

-- ---- Für andere eintragen und Empfindliches ----

CREATE TABLE tagebuch (id uuid PRIMARY KEY, datum date NOT NULL, text text NOT NULL, zettel_id uuid, angelegt_von uuid REFERENCES benutzer (id));
SELECT abgleich_anhaengen('tagebuch', ARRAY['text']);

-- Gelöschte Zeilen bleiben ohne Inhalt liegen.
CREATE TABLE gabe (id uuid PRIMARY KEY, an_benutzer_id uuid REFERENCES benutzer (id), datum date, text text, stand text, ziel_id uuid, ziel_version bigint);
SELECT abgleich_anhaengen('gabe', ARRAY['text']);
ALTER TABLE gabe ADD CHECK (geloescht_am IS NOT NULL OR (datum IS NOT NULL AND text IS NOT NULL));

CREATE TABLE geheimnis (id uuid PRIMARY KEY, datum date NOT NULL, stufe int NOT NULL, notiz text);
SELECT abgleich_anhaengen('geheimnis', ARRAY['notiz']);
ALTER TABLE geheimnis ADD UNIQUE NULLS NOT DISTINCT (benutzer_id, datum);

-- ---- Außerhalb des Abgleichs ----

-- Ein Recht: Beim Zurückspielen gilt der jetzige Stand. Und Inhalt: Er kommt aus der Sicherung.
CREATE TABLE stempel (benutzer_id uuid NOT NULL REFERENCES benutzer (id), wort text NOT NULL, PRIMARY KEY (benutzer_id, wort));
CREATE TABLE ablage (id uuid PRIMARY KEY DEFAULT uuidv7(), benutzer_id uuid NOT NULL REFERENCES benutzer (id), haushalt_id uuid REFERENCES haushalt (id), wort text NOT NULL, am timestamptz NOT NULL DEFAULT now());
