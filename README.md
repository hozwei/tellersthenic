# Tellersthenic

**Offene Plattform für Ernährung und Gesundheit.** · [English version](README.en.md)

Tellersthenic ist eine Webapp für Haushalte: festhalten, was man isst, gemeinsam kochen und einkaufen, die eigene Gesundheit im Blick behalten. Du installierst sie selbst mit einer Compose-Datei, alle Daten bleiben auf deinem Server.

> **Stand: Vorabfassung.** Es steht das Grundgerüst: Konten, Haushalte, Freigaben und die Benutzung ohne Netz. Tagebuch, Lebensmittel, Küche und Gesundheit entstehen gerade. Für echte Daten ist es noch zu früh.

## Was es schon gibt

- **Mehrere Personen:** Konten mit zweitem Faktor oder Anmeldung über Nextcloud und jeden anderen OpenID-Connect-Anbieter. Konten legt der Admin an.
- **Haushalte:** einladen, beitreten, austreten, mit Rollen. Eine Person kann in mehreren sein.
- **Freigaben je Bereich:** Jede Person entscheidet einzeln, wer was sieht und wie lange. Ab Werk sieht niemand etwas, auch kein Admin, und jeder Blick steht in einem Protokoll.
- **Ohne Netz:** Eintragen geht immer. Abgeglichen wird, sobald wieder Netz da ist. Empfindliches liegt ab Werk nicht auf dem Gerät.

Die Oberfläche ist auf Deutsch.

## Schnellstart

Voraussetzung: ein Rechner mit Docker und Docker Compose (ab 2.23.1), eine eigene Adresse ohne Unterordner (z. B. `essen.example.org`) und ein Reverse Proxy mit HTTPS davor.

```sh
mkdir tellersthenic && cd tellersthenic
curl -fsSLO https://raw.githubusercontent.com/hozwei/tellersthenic/main/compose.yaml
openssl rand -base64 32 > db_passwort.txt
openssl rand -base64 32 > geheim_schluessel.txt
chmod 400 db_passwort.txt geheim_schluessel.txt
sudo chown 1000:1000 db_passwort.txt geheim_schluessel.txt   # der Dienst liest sie als UID 1000
# In compose.yaml APP_URL, APP_ADMIN_NAME und APP_PROXY anpassen, dann:
docker compose up -d --wait
docker compose logs tellersthenic | grep -i passwort   # einmaliges Passwort des ersten Admins, gilt 72 Stunden
```

Danach `https://essen.example.org` öffnen, anmelden, ein eigenes Passwort und den zweiten Faktor einrichten. Das Passwort steht nur im Log dieses einen Containers. Ist es weg, etwa nach einer Änderung an `compose.yaml`, gibt `docker compose exec tellersthenic tellersthenic admin-passwort <name>` ein neues.

**`geheim_schluessel.txt` gut aufheben,** getrennt von den Sicherungen, etwa im Passwortmanager. Er verschlüsselt die zweiten Faktoren und Zugänge in der Datenbank. Ist er verloren, setzt der Befehl `totp-zuruecksetzen <name>` jeden zweiten Faktor einzeln zurück, danach richtet ihn die Person neu ein.

### Reverse Proxy

Alle Anfragen an `http://<rechner>:8080` weiterleiten, mit `Host`, `X-Forwarded-For` und `X-Forwarded-Proto`. Mit Caddy genügt:

```
essen.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Antworten nicht zwischenspeichern, Anfragen bis 4 MB zulassen und keine eigenen Kopfzeilen für `Content-Security-Policy` oder `Permissions-Policy` setzen, die App bringt ihre mit. Läuft der Proxy direkt auf demselben Rechner, bleibt der Port wie vorgegeben, und `APP_PROXY` nennt das Netz, aus dem Docker ihn sieht. Vorgegeben ist `172.16.0.0/12`. Auf einem Rechner mit vielen Docker-Netzen kann es ein anderes sein. Dann steht im Log „Anfrage von … abgelehnt“ mit der richtigen Adresse. Läuft der Proxy auf einem anderen Rechner, gilt in `compose.yaml` der Port `"8080:8080"`, in `APP_PROXY` steht seine Adresse, und eine Firewall lässt nur ihn an den Port.

### Proxy als Container

Läuft der Proxy als Container auf demselben Rechner, verbindet beide ein gemeinsames Netz statt eines Ports:

```sh
docker network create --subnet 172.30.0.0/24 proxy
```

In `compose.yaml` beim Dienst `tellersthenic` den Abschnitt `ports:` löschen, `APP_PROXY: 172.30.0.0/24` setzen und das Netz `proxy` unter `networks:` des Dienstes ergänzen, unten in der Datei mit `external: true`. Der Proxy leitet an `http://tellersthenic:8080` weiter. An diesem Netz hängt sonst nichts: Was dort angeschlossen ist, gilt als Proxy.

## Umgebungsvariablen

Werte mit Geheimnissen gibt es zusätzlich als `…_DATEI`, dann liest der Container sie aus dieser Datei (Docker-Secret). Ein Fehler bricht den Start mit einer klaren Meldung im Log ab.

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `APP_URL` | Pflicht | Öffentliche Adresse ohne Pfad, genau wie im Browser |
| `APP_ADMIN_NAME` | Pflicht beim ersten Start | Name des ersten Admins, nicht `admin` oder `root`. Er lässt sich nie herabstufen oder löschen |
| `APP_ADMIN_PASSWORT` | erzeugt | Startpasswort. Ohne Angabe steht eines einmal im Log |
| `APP_GEHEIM_SCHLUESSEL` | Pflicht | Hauptschlüssel für alles Verschlüsselte in der Datenbank, mindestens 32 Zeichen. Nicht nachträglich ändern |
| `APP_DB_PASSWORT` | – | Passwort der Datenbank |
| `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_NAME`, `APP_DB_BENUTZER` | `db`, `5432`, `tellersthenic`, `tellersthenic` | Verbindung zur Datenbank |
| `APP_PROXY` | – | Adressen des Reverse Proxys (IP oder Netz, mehrere mit Komma). Die App nimmt dann nur Anfragen von dort an. Hinter einem Proxy immer setzen: Sonst gelten alle Personen als eine Adresse |
| `APP_PORT` | `8080` | Port im Container |
| `TZ` | `Europe/Berlin` | Zeitzone. Sie bestimmt, wann nächtliche Läufe beginnen und wann im Server ein Tag endet, auch in der Datenbank. Auf deine Zeitzone setzen |
| `APP_SICHERUNG_UHRZEIT` | `03:15` | Uhrzeit der nächtlichen Sicherung |
| `APP_SICHERUNG_ANZAHL` | `14` | So viele nächtliche Sicherungen bleiben |
| `APP_KONTAKT` | Adresse dieses Repos | E-Mail oder https-Adresse, die fremde Dienste als Kontakt sehen, etwa die Dienste für Meldungen aufs Handy |
| `APP_AUSGANG_GESPERRT` | – | Weitere Netze, die die App nie anspricht (mit Komma), etwa dein öffentlicher IPv6-Bereich. Private Netze sind immer gesperrt |
| `APP_OIDC_AUSSTELLER` | – | Adresse des Anmeldedienstes. Ohne sie ist die Anmeldung über OpenID Connect aus |
| `APP_OIDC_CLIENT_ID`, `APP_OIDC_CLIENT_SECRET`, `APP_OIDC_GRUPPE` | Pflicht mit OIDC | Zugang beim Anmeldedienst und die Gruppe, deren Mitglieder sich anmelden dürfen |
| `APP_OIDC_NAME` | `Nextcloud` | Name auf dem Knopf „Mit … anmelden“ |
| `APP_OIDC_SITZUNG_TAGE` | `14` | Danach geht es wieder zum Anmeldedienst (1 bis 90) |
| `APP_OIDC_GRUPPEN_CLAIM`, `APP_OIDC_SCOPE`, `APP_OIDC_ALG` | `groups`, `openid profile email groups`, `RS256` | Nur ändern, wenn der Anmeldedienst es verlangt |

Beim Anmeldedienst trägst du als Rücksprungadresse `https://essen.example.org/api/v1/oidc/rueckruf` ein. Nur für Entwicklung und Tests: `APP_SICHERUNG_ORDNER`, `APP_PG_BIN`, `APP_OIDC_UNSICHER_HTTP`.

## Betrieb

**Sicherung:** Jede Nacht schreibt der Container eine Sicherung in das Volume `sicherung`. Dazu kommen eine vor jeder Anpassung der Datenbank durch ein Update, eine vor jedem Zurückspielen und die von Hand. Von diesen dreien bleiben je drei, nach 90 Tagen nur die jüngste. Kopiere das Volume regelmäßig auf einen zweiten Rechner. Herunterladen kann man Sicherungen in der App nicht: Sie enthalten die Daten aller.

**Gelöschtes** steht noch so lange in den Sicherungen, wie sie aufbewahrt werden.

**Befehle,** mit `docker compose exec tellersthenic tellersthenic <befehl>`:

| Befehl | Wirkung |
|---|---|
| `sicherungen`, `sichern` | auflisten; jetzt sichern |
| `wiederherstellen <name>` | Sicherung zurückspielen, siehe unten |
| `admin-passwort <name>` | neues Einmalpasswort für ein lokales Konto |
| `totp-zuruecksetzen <name>` | zweiten Faktor zurücksetzen (Handy verloren) |
| `haushalt-zurueckgeben [<haushalt>]` | aufgelösten Haushalt zurückgeben, ohne Angabe eine Liste |
| `haushalt-verwalter <haushalt> <name>` | ein Mitglied zum Verwalter machen |
| `migrieren` | Datenbank anpassen, macht auch der Start |

**Zurückspielen:** Dienst stoppen, zurückspielen, wieder starten.

```sh
docker compose stop tellersthenic
docker compose run --rm tellersthenic tellersthenic wiederherstellen <name aus der Liste>
docker compose up -d tellersthenic
```

Inhalte kommen aus der Sicherung, Konten, Passwörter, Haushalte und Freigaben bleiben auf dem jetzigen Stand. So lebt nichts wieder auf, was seitdem widerrufen oder gelöscht wurde. `--rechte-der-sicherung` nimmt auch die Rechte von damals, etwa nach der Übernahme eines Kontos. Bricht es ab, macht `wiederherstellen --fortsetzen` weiter. Danach melden sich alle neu an.

**Umzug auf einen neuen Server:** dort mit demselben `geheim_schluessel.txt` einrichten und starten, die Sicherung mit `docker compose cp <datei> tellersthenic:/sicherung/` hineinkopieren und wie oben zurückspielen. Was seit der Sicherung gesperrt wurde, kann der neue Server nicht wissen. Deshalb ist danach nur der erste Admin aktiv und schaltet die übrigen Konten auf der Seite „Benutzer“ frei, Freigaben bestätigt jede Person selbst. Mit `--rechte-der-sicherung` gelten Konten und Mitgliedschaften gleich.

**Update:** `docker compose pull && docker compose up -d`. Für einen ruhigen Betrieb statt `latest` einen festen Tag eintragen. Der Rückweg ist der alte Tag zusammen mit der Sicherung `vor-update-…`.

**Zustand:** `GET /api/v1/gesundheit` antwortet mit 200, wenn Server und Datenbank laufen.

**Ausgehende Verbindungen:** Die App spricht nur Dienste an, die sie für eine Funktion braucht, und zurzeit nur den Anmeldedienst, wenn du einen einrichtest, und die Push-Dienste der Browser, wenn jemand Meldungen einschaltet. Deren Inhalt ist verschlüsselt.

## Entwickeln

Node 26, PostgreSQL 18, wenige Pakete, kein Framework im Server außer Fastify. `kern/` enthält alles, was keine Ernährung kennt (Konten, Abgleich, Haushalte, Freigaben, Betrieb), und läuft in den Tests mit einem eigenen kleinen Fach.

```sh
# nötig sind auch pg_dump, pg_restore und psql 18, im Pfad oder im Ordner aus APP_PG_BIN
npm ci
APP_TEST_DB_HOST=127.0.0.1 APP_TEST_DB_PORT=5432 APP_TEST_DB_PASSWORT=… npm test   # braucht ein PostgreSQL 18, in dem es Datenbanken anlegen darf
npm run typen
```

Die Schnittstelle steht in [docs/openapi.json](docs/openapi.json), der laufende Server liefert sie unter `/api/v1/openapi.json`. Woher der Kern stammt, steht in [kern/HERKUNFT.md](kern/HERKUNFT.md).

**Keine Issues und keine Pull Requests:** Dieses Repo ist eine Quelle zum Nutzen und Forken. Sicherheitslücken meldest du vertraulich, wie in [SICHERHEIT.md](SICHERHEIT.md) beschrieben.

## Hinweis zur Gesundheit

Tellersthenic ist kein Medizinprodukt und ersetzt keine ärztliche oder ernährungsfachliche Beratung.

## Lizenz

Code und Texte stehen unter der [MIT-Lizenz](LICENSE). Fremde Teile behalten ihre eigene, alle Nennungen stehen in [NENNUNGEN.md](NENNUNGEN.md).
