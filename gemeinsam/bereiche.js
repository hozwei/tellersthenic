// Bereiche: was eine Person einzeln führen, freigeben und löschen kann. Aus dieser Liste entstehen der Text der Freigabe und der Datenfluss
// (kern/gemeinsam/bereiche.js). Was hier nicht steht, geht nicht hinaus. Jede neue Tabelle trägt ihre Spalten hier ein oder nennt sie in OHNE_BEREICH.
export const BEREICHE = {
  essen: { name: 'Essen', tabellen: {}, zwecke: { sehen: true, eintragen: {}, coach: true, anbieter: true, chat: true, app: true }, abWerk: true }
}

/** Bereiche, die noch nicht gebaut sind: Die Seite nennt sie, einschalten und freigeben lassen sie sich nicht. Beim Bauen wandert der Eintrag nach BEREICHE. */
export const SPAETER = [
  { id: 'ziele', name: 'Ziele' }, { id: 'gewicht', name: 'Gewicht' }, { id: 'masse', name: 'Körpermaße' }, { id: 'bewegung', name: 'Bewegung und Puls' }, { id: 'schlaf', name: 'Schlaf' },
  { id: 'sport', name: 'Sport' }, { id: 'stimmung', name: 'Stimmung', empfindlich: true }, { id: 'beschwerden', name: 'Schmerzen und Beschwerden', empfindlich: true },
  { id: 'zyklus', name: 'Zyklus', empfindlich: true }, { id: 'vertraeglichkeit', name: 'Verträglichkeit', empfindlich: true }, { id: 'genussmittel', name: 'Genussmittel', empfindlich: true }
]

/** Tabellen und Spalten ohne Bereich: nie für andere sichtbar. */
export const OHNE_BEREICH = ['profil']
