# Sicherheit

[Übersicht](README.md) · English below

## Lücken melden

Bitte melde Sicherheitslücken **vertraulich** über „Report a vulnerability“ im Reiter **Security** dieses Repos. Issues und Pull Requests sind geschlossen, öffentliche Meldungen anderswo bitte erst nach einer Lösung. Hilfreich sind die betroffene Version, Schritte zum Nachstellen und die Auswirkung. Unterstützt wird jeweils die neueste Version. Wer einen Fork betreibt, ist für dessen Sicherheit selbst verantwortlich.

## Wie Tellersthenic geschützt ist

- **Anmeldung:** Passwörter mit scrypt, Abgleich mit 10.000 häufigen, wachsende Sperre nach Fehlversuchen, zweiter Faktor für jedes Konto mit eigenem Passwort. Sitzungen als zufälliges Cookie `__Host-ts` (`HttpOnly`, `Secure`, `SameSite=Lax`), in der Datenbank nur als SHA-256. OpenID Connect mit PKCE, `state`, `nonce` und Gruppenprüfung.
- **Rechte:** Jede Route nennt ihr Recht, sonst startet der Server nicht. Was jemand anderes sieht, entscheidet allein die Freigabe der Person, je Bereich und auf Zeit. Admins verwalten Konten und sehen keine Inhalte. Wer den Server betreibt, kommt trotzdem an die Datenbank, das sagt die App den Personen.
- **Eingaben:** Prüfung jeder Anfrage gegen ein festes Schema, Datenbankzugriffe nur mit Parametern. Von hochgeladenen Fotos bleiben nur die Bilddaten, Ort und Gerät fallen weg.
- **Ausgehende Verbindungen:** eine einzige Stelle im Code, eine Liste erlaubter Dienste. Adressen im eigenen Netz sind gesperrt, geprüft wird die Adresse, mit der die Verbindung wirklich entsteht.
- **Browser:** strenge Content-Security-Policy ohne Inline-Skripte, HSTS, Prüfung der Herkunft bei jeder schreibenden Anfrage.
- **Protokolle:** nennen Muster von Routen, nie Adressen, Bereiche oder Inhalte.
- **Container:** schreibgeschützt, Benutzer ohne Rechte, keine Capabilities, Grenzen für Speicher und Prozesse. Datenbank im internen Netz, die App arbeitet mit einer Rolle ohne Superuser-Rechte. Geheimnisse als Docker-Secrets.
- **Lieferkette:** wenige Pakete mit festen Versionen, Basis-Image, Bauwerkzeuge und Actions über Digest oder Commit festgehalten. Die Datenbank folgt der Linie `postgres:18-alpine`, damit ihre Behebungen mit jedem `docker compose pull` ankommen. Ein Image bekommt erst nach Tests, Scan, Probestart und Signatur einen Tag und hat Stückliste und Herkunftsnachweis.

---

# Security (English)

Please report vulnerabilities **privately** via “Report a vulnerability” in the **Security** tab of this repository. Issues and pull requests are closed. Include the affected version, steps to reproduce and the impact. Only the latest version is supported.
