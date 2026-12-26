-- Profil: genau eine Zeile je Person, ihre Kennung ist die der Person. Grenzen der Werte prüft das Schema (server/tabellen/profil.js).
CREATE TABLE profil (
  id          uuid PRIMARY KEY,
  geburtsjahr int,
  volljaehrig boolean,
  groesse_cm  int,
  geschlecht  text CHECK (geschlecht IN ('m', 'w')),
  zone        text,
  anzeige     jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(anzeige) = 'object'),
  -- wann welche Angabe zuletzt geändert wurde
  gesetzt     jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(gesetzt) = 'object')
);
SELECT abgleich_anhaengen('profil', ARRAY['zone', 'anzeige', 'gesetzt']);
ALTER TABLE profil ADD CHECK (id = benutzer_id);
