// Tabellen des Fachs, wie sie App und Server gleich kennen müssen: Reihenfolge, Besitz, Strom, Tag, Schlüssel, Bezug (kern/server/beschreibung.js,
// EIGENSCHAFTEN). Typen, Schemas und Regeln stehen in server/tabellen/.
export const TABELLEN = {
  // Angaben zur Person und ihre Anzeige; genau eine Zeile, ihre Kennung ist die der Person. Jede Angabe steht für sich: Ändern zwei Geräte verschiedene,
  // gelten beide
  profil: { besitz: 'person', strom: 'ich', tag: null, festeId: true, einzeln: 'gesetzt' }
}
