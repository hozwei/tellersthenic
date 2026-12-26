# Herkunft des Kerns

Stand: 26.12.2026

**Kurzfassung** Der Kern stammt aus Kellersthenic, Tag `v0.15.1`, Commit `7014a0f` (MIT-Lizenz). Diese Datei nennt je Datei die Vorlage und was anders ist. Wer dort eine Lücke schließt, findet hier, wo sie auch hier zu schließen ist. Pfade der Vorlage gelten ab der Wurzel jenes Repos, Pfade hier ab `kern/`.

**Überall gleich geändert:** Name, Kürzel, Salz und verbotene Wörter in Passwörtern kommen aus `marke.js`. Umgebungsvariablen heißen `APP_…` statt `KS_…`. Texte des Fachs, Verweise auf Prüfberichte und Schritte des Vorbilds sind heraus.

## Server

| Datei | Vorlage | Sicherheit | Abweichung |
|---|---|---|---|
| `server/db.js` | `server/db.js` | | keine |
| `server/hilfen.js` | `server/hilfen.js` | ja | Cookie-Namen aus einer Funktion; Kurzkennung einer Sitzung für alle Abfragen gleich |
| `server/packen.js` | `server/packen.js` | ja | keine |
| `server/sprache.js` | `server/sprache.js` | | Texte aus mehreren Ordnern, doppelter Schlüssel bricht ab, `{app}` ist der Name |
| `server/version.js` | `server/version.js` | | keine |
| `server/passwort.js`, `server/daten/` | `server/passwort.js`, `server/daten/` | ja | ein Eintrag der Liste entfällt (Name des Vorbilds) |
| `server/totp.js` | `server/totp.js` | ja | Verschlüsselung herausgelöst nach `geheim.js` |
| `server/geheim.js` | Teil von `server/totp.js` | ja | Schlüssel je Zweck; Zweck **und** Kennung gebunden; kein Ersatzschlüssel in der Datenbank |
| `server/anmeldeschutz.js` | `server/anmeldeschutz.js` | ja | Cookie der Gerätekennung ist `SameSite=Lax` statt `Strict`, sonst fehlte es beim Rückruf des Anmeldedienstes |
| `server/person.js` | neu | | ein Weg, ein Konto anzulegen, mit eigenem Haushalt und `beimAnlegen` des Fachs in derselben Transaktion |
| `server/sperren.js` | neu, statt `personSperre` und `fuerPerson` | ja | Schlangen je Person und Besitzer, eine Frist, Sperren in fester Reihenfolge, Lesen im Schnappschuss |
| `server/rechte.js`, `gemeinsam/bereiche.js` | neu | ja | eine Prüfung für alle Freigaben; Bereiche mit Feldern und Zwecken und `auszug`, die einzige Stelle, durch die Daten hinausgehen |
| `server/haushalt.js`, `server/mitnehmen.js`, `server/konto.js`, `server/bereich.js` | neu | ja | Mitgliedschaften, Einladungen, Antrag, Papierkorb; Kopien beim Wechsel; Konto und Daten eines Bereichs löschen |
| `server/freigabe.js`, `server/ereignis.js`, `server/schluessel.js` | neu | ja | Freigaben geben; Hinweise, Kontoereignisse, frische Anmeldung; Token von Verbindungen (herausgelöst aus `module/verbindung.js`) |
| `server/zurueckspielen.js` | Teil von `server/sicherung.js` | ja | Rechte aus dem jetzigen Stand, drei Schritte, nach einem Abbruch fortsetzbar |
| `server/module/haushalt.js`, `server/module/freigabe.js` | neu | ja | Routen dazu |
| `server/migrationen/K0002_haushalt_freigabe.sql` | neu | | Haushalte, Freigaben, Bereiche, wiederholte Anfragen, Verlauf, Verbindungen je Art |
| `server/ausgang.js` | neu | ja | der einzige Weg nach draußen: Liste der Ziele, Sperre privater Adressen, Umleitungen, Größen, Fristen, Pausen, Anteile |
| `server/auftrag.js`, `server/auftrag-faden.js`, `server/module/auftrag.js` | neu | ja | Warteschlange in der Datenbank mit Plätzen, Wiederholen und Zeitplan; schwere Aufträge im eigenen Faden; Ergebnis nur für die Person |
| `server/push.js`, `server/module/push.js` | neu | ja | Web-Push ohne Bibliothek, Abo an die Sitzung gebunden |
| `server/bild.js` | neu | ja | Aufbau eines JPEG prüfen, Metadaten entfernen |
| `server/migrationen/K0003_betrieb.sql` | neu | | Aufträge mit Dateien, Abos |
| `server/erster-admin.js` | `server/erster-admin.js` | ja | legt über `person.js` an |
| `server/einstellungen.js` | `server/einstellungen.js` | ja | `APP_GEHEIM_SCHLUESSEL` ist Pflicht (dort `KS_TOTP_SCHLUESSEL`, freiwillig); ohne Katalog und Modelle; Tabellen ohne Sicherung; Kontakt, gesperrte Netze und Adressen für den Ausgang |
| `server/migration.js` | `server/migration.js` | | zwei Reihen (`K0001`, `0001`); falscher Name, falsche Reihe und doppelte Nummer brechen ab |
| `server/sicherung.js` | `server/sicherung.js` | ja | Name vor einem Update nennt beide Stände; kein Pfad für den Download; Aufräumen als Übergabe; Zurückspielen in eigener Datei; Sicherungen von Hand, vor einem Update und vor dem Zurückspielen bleiben höchstens 90 Tage, die jüngste je Art immer |
| `server/aufbewahrung.js` | `server/aufbewahrung.js` | | je Besitzer eine Transaktion statt einer für alle, ein Fehler hält die übrigen nicht auf; ohne Sonderregeln für `profil` und `eigene_uebung`; Zeilen ohne ihr festes Bezugsziel werden Grabsteine, danach läuft `danach`; gelöschte Zeilen mit `festeId` bleiben liegen, wie dort `profil`; Schritte des Fachs |
| `server/beschreibung.js` | neu | | Beschreibung der Tabellen, beim Start geprüft |
| `server/fach.js` | neu | | Übergabe des Fachs, beim Start geprüft |
| `server/abgleich.js` | Mechanik aus `server/module/abgleich.js` | ja | siehe unten |
| `server/app.js` | `server/app.js` | ja | Module, App-Dateien und Tabellen vom Fach; **jede Route braucht `config.recht`**, auch außerhalb von `/api/`; das Log nennt nur das Muster der Route; Geheimnis der signierten Cookies aus `geheim.js` statt aus der Datenbank; Kennungen gelten nur in Kleinbuchstaben; `Permissions-Policy`; ohne 3D-Ansicht |
| `server/start.js`, `server/befehl.js` | gleich | | Funktionen `starten(fach)` und `befehl(fach)`, die der Einstieg der App aufruft |
| `server/openapi.js` | `server/openapi.js` | | Schemas der Tabellen vom Fach |
| `server/typen.d.ts`, `server/sprachen/de.json`, `web/sprachen/de.json` | gleich | | nur, was der Kern braucht |
| `server/module/anmeldung.js` | gleich | ja | Verschlüsselung über `geheim.js`; `ich` nennt den Anmeldedienst, wenn das Konto kein Passwort hat; der Schritt zum zweiten Faktor gilt nur, solange das geprüfte Passwort gilt |
| `server/module/oidc.js` | gleich | ja | prüft und setzt die Gerätekennung; legt über `person.js` an; `?frisch=1` bestätigt eine vorhandene Sitzung |
| `server/module/sitzung.js` | gleich | ja | setzt `frisch_am` bei der Anmeldung mit Passwort; alle Sitzungen beenden beendet auch Schlüssel der Art `chat`; merkt sich je Sitzung die Gerätekennung; Kennung, Sitzung, Ereignis und Hinweis entstehen in einer Transaktion, die Cookies erst danach; ein abgemeldetes fremdes Gerät zählt danach wieder als neu |
| `server/module/benutzer.js` | gleich | ja | Konto löschen über `konto.js`, ohne Übertragen von Übungen; Deaktivieren sorgt für einen neuen Verwalter |
| `server/module/system.js` | gleich | ja | ohne Download von Sicherungen |
| `server/module/abgleich.js` | Routen aus `server/module/abgleich.js` | ja | ohne `/messarten` und ohne `/benutzer/:id/daten` (Admins sehen keine Inhalte) |
| `server/module/verbindung.js` | gleich | ja | was hinausgeht und geschrieben werden darf, entscheidet die Freigabe der Person; nur die Arten `haus` und `app`; ohne `messarten` |
| `server/migrationen/K0001_grundgeruest.sql` | `0001`, `0007` bis `0009`, dazu `abgleich_setzen()` aus `0002`, `abgleich_konflikt` aus `0003`, `groesse` aus `0010` | | siehe unten; dazu `sitzung.frisch_am`, `sitzung.kennung` und die Kennung der Installation |

**Abgleich.** Der Ablauf ist seit den Strömen ein eigener: mehrere Ströme je Person und Haushalt mit eigenem Stand, Fenster beim ersten Laden, Kennung je Anfrage, Einträge für andere, Lesen ohne Sperre nach dem Festschreiben. Vom Vorbild bleiben die Prüfung der Werte, die Sicherungspunkte je Eintrag, der Vergleich der Gerätezeit und die Seiten nach Byte. Dazu:

- Tabellen stehen in Beschreibungen. Die Sonderfälle mitten in der Mechanik sind `pruefen` und `danach` des Fachs.
- `kinder` und die Sonderregel für Grabsteine eigener Übungen entfallen. Beim festen Bezug genügt ein gelöschtes Ziel, weil es seine Kinder nicht mehr mitnimmt; ein weicher wird leer, wenn das Ziel einem fremden Haushalt gehört.
- Die **Version** ist die Nummer des letzten inhaltlichen Schreibens (`bigint`) statt eines Zählers je Zeile. Der Auslöser kennt zwei Ausnahmen je Transaktion: `nur_nummer` und `still`.
- Listen, die vereinigt werden, sind JSON statt `text[]`. In einen Grabstein oder eine Löschung wird nichts vereinigt. Passt das Ergebnis nicht zu Schema oder `pruefen`, gilt die Fassung des Gewinners, die andere wird ein Konflikt.
- Zieht `pruefen` eine Schlüsselspalte nach, wird die Zeile neu gesucht. Ein belegter Schlüssel (23505) lehnt nur seinen Eintrag ab (`abgleich.schluessel`) statt den ganzen Korb.
- Spalten vom Typ `zahl` nennen ihre Nachkommastellen. Gerundet wird vor dem Vergleich, sonst wäre dieselbe Änderung beim zweiten Senden ein Konflikt.
- Ein Eintrag hat höchstens 64 KB, in jeder Tabelle (dort 60.000 Byte für zwei Tabellen).
- Eine Ablehnung kommt mit der Zeile des Servers, wenn die Person sie sehen darf. Gelöschte Zeilen gehen ohne Inhalt hinaus.
- Ein leerer Wert ist auch in JSON-Spalten `NULL`, nicht `null` als JSON.
- `schluessel` nennt mehrere Spalten und gilt auch für leere Werte.
- Jede Tabelle nennt ihre Grenze selbst, sonst bricht der Start ab.
- Verweise auf `benutzer` haben in Tabellen des Abgleichs kein `ON DELETE CASCADE`.

## App

| Datei | Vorlage | Abweichung |
|---|---|---|
| `web/start.jsx` | `web/src/main.jsx` | Seiten, Fußleiste und Startseite vom Fach; ohne Katalog und laufende Einheit; Räumen nach dem Ende einer Sitzung wird vorgemerkt, vor dem Löschen beim Abmelden noch einmal gezählt; Streifen „Neue Fassung“ aus `einheit-stand.jsx`. Das Ende einer Sitzung meldet jede Anfrage, nicht nur der Abgleich (`api.js`, `sitzung`), und wird einmal geprüft; danach nennt die Anmeldeseite den Grund, außer wer sich selbst abgemeldet hat. Auf einem neuen Gerät wartet jede Seite, die Daten braucht, bis sie vollständig da sind; klappt der erste Abgleich nicht, zeigt sie einen Satz und „Nochmal“ (im Vorbild nur „Heute“). Neu gezeichnet wird mit jeder Stunde statt mit jedem Tag |
| `web/fach.js` | neu | Übergabe des Fachs an den Kern in der App, darunter ein Eintrag in Worten (`eintragText`, dort `fassungText` in `mehr.jsx`) und Wert für Wert (`eintragWerte`) und was nach dem ersten Abgleich zu tun ist (`sobaldDa`) |
| `web/speicher.js` | Teil von `web/src/speicher.js` | Öffnen, Lesen und eigene Änderungen. Ohne `KINDER` und ohne Grabsteine eigener Übungen; Ablagen `stroeme` und `abgelehnt`; `rev` aus einem Zähler je Gerät; `version` `null` heißt neu; Zeilen außerhalb des Geräts mit übergebener Version; Ändern oder Löschen ohne Zeile ist ein Fehler |
| `web/geraet.js` | Teil von `web/src/speicher.js` und `web/src/abgleich.js` | neu geschrieben für mehrere Ströme: Übernehmen der Antwort, Fenster, Haushalte, Schalter für Empfindliches (einzelne Einträge vorher anhalten und verwerfen), Abgelehntes (auch zurücklegen), halbierte Teile |
| `web/fluechtig.js` | neu | was nicht auf dem Gerät liegt; Seiten schreiben über diese Datei |
| `gemeinsam/tabellen.js` | neu | Tabelle des Kerns, Reihenfolge der Tabellen |
| `web/abgleich.js` | `web/src/abgleich.js` | nur noch die Schleife mit dem Netz: Senden, Fehler, Auslöser. Lässt sich der Korb nicht lesen, ist die Zahl offener Einträge `null` statt 0; gesehene Konflikte zählen sofort nicht mehr. Abgelehntes zählt nach jeder Änderung neu; `nachAbgleich` wartet, bis keiner läuft |
| `web/tabellen.js` | `web/src/tabellen.js` | `useZeilen` mit Person und Zeitraum, Ergebnis `{zeilen, stand}`; setzt Gerät und Server zusammen; `useBestand` sagt, ob die eigenen Daten vollständig auf dem Gerät sind |
| `web/bereiche.js` | neu | welche Bereiche die Person führt, und der Schalter dazu |
| `web/api.js` | `web/src/api.js` | meldet eine beendete Sitzung als Ereignis; Lesen über `POST` zählt nicht als Schreiben |
| `web/farben.js`, `web/fassung.js`, `web/doppeltipp.js`, `web/entwurf.js`, `web/nennungen.js` | gleich in `web/src/` | nur Namen |
| `web/sprache.js` | `web/src/sprache.js` | Modul `app:sprachen`, `{app}` ist der Name |
| `web/worte.js` | `web/src/worte.js` | nur Tage, Uhrzeiten, Zahlen; ein Tag aus einem anderen Jahr nennt es immer, dort nur in einem Teil der Formen |
| `web/seite.jsx` | `web/src/seite.jsx` | Zeichnungen der Bühne und Einheiten vom Fach; Eigenschaft `landschaft` statt `berge`; ohne Tagesband, Zeichen und Stufenpunkte. Den Fokus bekommt jede neue Seite, auch ohne neue Adresse, und ein Feld mit `autoFocus` geht der Überschrift vor (`seiteMelden`). `useVomServer`: Was eine Seite nicht laden konnte, holt sie von selbst nach, und nur die jüngste Antwort gilt. Das Zeichen für den Abgleich ist auf „Mehr“ ein Knopf und ohne Fußleiste nur ein Bild, sein Text steht daneben in einem Meldebereich. Auch Tag und Monatsname trennt kein Umbruch |
| `web/teile.jsx` | `web/src/teile.jsx` | weitere Symbole vom Fach; ein Feld nennt mit `hinweis`, was erlaubt ist |
| `web/blaetter.jsx` | Blätter „Hell oder dunkel“ und „Abgleich“ aus `web/src/mehr.jsx` | Einträge in Worten vom Fach. Lässt sich eine Liste nicht laden, zählen ihre Einträge trotzdem, und das Blatt sagt es; „Gesehen“ zeigt einen Fehler, statt ihn zu schlucken, wartet nicht auf den Abgleich und holt die nächsten. Abgelehnte Einträge stehen nicht hier, sondern auf ihrer Seite (`nichtuebernommen.jsx`) |
| `web/signale.js` | `web/src/signale.js` | ohne Folgen für Halten, Entlasten und Pause |
| `web/kurven.jsx`, `web/reiter.jsx` | gleich in `web/src/` | nur Namen und Texte |
| `web/konto.jsx` | `web/src/konto.jsx` | lädt nach (`useVomServer`); das bisherige Passwort steht erst auf der Pflichtseite, wenn der Server es ablehnt, nicht nach jedem Fehler. Dazu besonders Privates auf diesem Gerät, wer an die Daten kommt und was am Konto geschah; ein abgemeldetes Gerät verschwindet gleich, auch wenn die Liste nicht nachkommt; ohne Netz steht kein alter Stand da |
| `web/zweiterfaktor.jsx` | `web/src/zweiterfaktor.jsx` | lädt nach; die Frage nach dem Wiederherstellungscode ist eine eigene Seite mit dem Fokus im Feld |
| `web/verbindungen.jsx` | `web/src/verbindungen.jsx` | lädt nach; was nicht zu laden war, steht auf der Seite und nicht im Blatt über dem Knopf, fehlende Konten stehen bei ihrer Auswahl. Kommt nur das Nachladen nach einer Änderung nicht, sagt es das Blatt |
| `web/haushalt.jsx`, `web/haushalt-beitreten.jsx`, `web/haushalt-blaetter.jsx`, `web/haushalt-stand.js`, `web/haushalt-regeln.js` | neu | Seiten „Haushalt“ und „Beitreten“ mit ihren Blättern; was sich ohne Seite entscheiden lässt, steht in `haushalt-regeln.js` |
| `web/freigaben.jsx`, `web/freigaben-blaetter.jsx`, `web/teilen.js` | neu | Seite „Was festgehalten und geteilt wird“ mit ihren Blättern; Worte und Entscheidungen dazu stehen ohne Bausteine in `teilen.js` |
| `web/frisch.jsx`, `web/rueckkehr.js` | neu | frische Anmeldung vor Heiklem, mit Passwort oder über den Anmeldedienst, und der Weg zurück an dieselbe Stelle |
| `web/ausschalten.js`, `web/eintrag.js`, `web/nichtuebernommen.jsx` | neu | Empfindliches vom Gerät nehmen, wenn noch etwas nur hier liegt; ein Eintrag in Worten, warum er abgelehnt ist und was dann geht; die Seite „Nicht übernommen“ |
| `web/hinweise.jsx`, `web/hinweistext.js` | neu | Hinweise auf der Startseite: je Art Frage, Text und Antworten; was zu tun ist, bevor einer als erledigt gilt |
| `web/bausteine.jsx` | neu | Knöpfe, Sätze und Abschnitte, die mehrere Seiten gleich brauchen; wer für mich eintragen darf |
| `web/verwaltung.jsx` | `web/src/verwaltung.jsx` | ohne Einblick in Daten anderer, Sicherungen ohne Download; lädt nach, Fehler wie bei den Verbindungen; die Regel für Benutzernamen steht am Feld |
| `web/lizenzen.jsx` | `web/src/lizenzen.jsx` | Texte vom Fach |
| `web/push.js` | neu | Meldungen auf diesem Gerät: einschalten, nach neuer Anmeldung neu anlegen, beim Abmelden lösen |
| `web/sw.js` | `web/sw.js` | zeigt Meldungen; Datenpakete unter Pfaden vom Fach statt Katalog und 3D-Ansicht; Dateien ohne Prüfsumme werden nur beim Einrichten abgelegt |
| `web/bau.mjs` | `web/bau.mjs` | Funktion mit den Ordnern des Fachs, Sprachdateien zusammengeführt |
| `gemeinsam/zeit.js` | `gemeinsam/coach/zeit.js` | keine |
| `gemeinsam/achsen.js` | `achse` und `zahlDe` aus `gemeinsam/auswertung.js` | keine |
| `gemeinsam/uuid.js` | `uuid7` aus `web/src/speicher.js` | keine |

## Betrieb

Pfade ab der Wurzel des Repos, in beiden gleich.

| Datei | Abweichung |
|---|---|
| `Dockerfile`, `.dockerignore` | eigene Ordner, ohne Katalog und Modell-Paket |
| `compose.yaml` | `geheim_schluessel.txt` ist Pflicht; `TZ`, Kontakt und gesperrte Netze erklärt |
| `.github/workflows/` | nur Namen; der Rauchtest meldet sich an, legt Haushalt und Angaben an und prüft sie nach dem Zurückspielen (`werkzeuge/rauchtest.mjs`) |
| `werkzeuge/basis-digests.mjs`, `werkzeuge/ghcr-aufraeumen.mjs` | nur Namen |
| `werkzeuge/openapi.mjs` | nimmt das Fach entgegen, auch als Funktion |
| `werkzeuge/nennungen.mjs` | Teil von `werkzeuge/doku-erzeugen.mjs`, nur die Liste der Pakete |

## Tests

Übernommen und auf das Probe-Fach (`test/probe/`) umgestellt sind die neutralen Tests des Vorbilds unter ihrem Namen. Neu: `grenze`, `geheim`, `abgleich-regeln`, `abgleich-protokoll`, `abgleich-rechte`, `abgleich-modell`, `sperren`, `haushalt`, `haushalt-regeln`, `freigabe`, `teilen`, `rueckkehr`, `bereiche-fuehren`, `hinweis`, `hinweis-text`, `rechte-einzeln`, `routen`, `zurueckspielen`, `zurueckspielen-rechte`, `ausgang`, `auftrag`, `push`, `push-geraet`, `bild`, `geraet-*`, `ausschalten`, `fluechtig*`, `app-raeumen` und der Ordner `modell/`, dazu Fälle in `sicherung`, `sw`, `abgleich`, `abgleich-geraet`, `abgleich-und-betrieb`, `api-antwort`, `log-inhalte`, `migration`, `oidc-abmelden`, `openapi` und `sprache`. `test/browser/` prüft im echten Browser; seine Hilfen (`hilfe.cjs`) nutzen auch die Prüfungen der App. `compose` und `c-betrieb` stehen als `compose` und `betrieb` bei den Tests der App, weil Name und Image zu ihr gehören; `betrieb` baut dazu die Stufen des Dockerfiles ohne Docker nach und spielt den Rauchtest durch.

| Test im Vorbild | Nicht übernommen, weil |
|---|---|
| `abgleich`: Kinder mitlöschen und wiederherstellen; `last-und-grenzen`: große Einheit | keine Tabelle nimmt Kinder mit |
| `abgleich`: Ort löschen, Offline-Dateien; `abgleich-und-betrieb`: Gerätebestand, freigegebene Übungen | gibt es hier nicht |
| `abgleich`, `grenzen`, `konflikt-groesse`: Admin sieht Daten anderer | entfällt mit der Route |
| `a-abgleich`: Fassung der Vorlage, Ziel, Aufbau am Board, Ausblenden | Fachregeln des Trainings |
| `abgleich-und-betrieb`, `grenzen`, `last-und-grenzen`: Export als CSV und PDF, Messreihen | kein Export im Kern |
| `abgleich-ersatzzeichen`: Ablehnung einer freigegebenen Übung | die Regel gibt es nicht; dieselben Werte laufen über gewöhnliche Konflikte |
| `geraetespeicher`: gelöschte eigene Übung bleibt; abgelehnte Bearbeitung bleibt in der Zeile | entfällt; Abgelehntes liegt in einer eigenen Ablage |
| `sicherung-alt`, erster Fall | Sicherungen vor `abgleich_bereinigt` gibt es hier nicht |
| `openapi`: Vergleich mit `docs/openapi.json` | die Datei entsteht erst beim Bauen des Repos, aus demselben Code |
| `c-lizenzen`: `NENNUNGEN.md`, Bündel, `Dockerfile`; `log-inhalte`: `compose.yaml` | stehen in `betrieb` und `compose` bei den Tests der App |
| `sprache`: Sätze zu Messwerten und Training | Texte des Fachs |
| `haltbarkeit`, `c-grabsteine` | nur 3D-Ansicht und eigene Übungen |
