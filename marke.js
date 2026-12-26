// Der Name der App und alles, was sich daraus ableitet. Einzige Datei mit dem Namen; der Kern liest ihn von hier.
export const MARKE = Object.freeze({
  /** Oberfläche, Titel in der Authenticator-App, Beschreibung der Schnittstelle. */
  name: 'Tellersthenic',
  /** Datenbank, Rolle, Befehl im Container, Image, Datenbank im Browser. */
  technisch: 'tellersthenic',
  /** Cookies, Merker im Browser, Caches, Sperren, Anfang der Schlüssel von Verbindungen (<kurz>v_). */
  kurz: 'ts',
  /** Repo mit dem Quelltext. Nennt der Betreiber keinen Kontakt, sehen fremde Dienste diese Adresse (kern/server/ausgang.js). */
  quelle: 'https://github.com/hozwei/tellersthenic',
  /** Umgebungsvariablen. Bleibt auch bei einem anderen Namen, damit die Konfiguration einer Installation weiter gilt. */
  vorsatz: 'APP_',
  /** Schlüsselableitung (kern/server/geheim.js). Nie ändern: Alles Verschlüsselte würde unlesbar. */
  salz: 'ernaehrung-gesundheit-v1',
  /** Wörter, die in keinem Passwort stehen dürfen (kern/server/passwort.js). */
  passwortworte: Object.freeze(['tellersthenic', 'tellersthenics'])
})
