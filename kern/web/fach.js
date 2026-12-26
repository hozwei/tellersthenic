// Übergabe des Fachs an den Kern in der App. Der Kern importiert nichts aus dem Fach; start.jsx setzt die Angaben, bevor etwas gezeichnet wird.
//   tabellen:   gemeinsame Beschreibung der Tabellen (Reihenfolge, bezug …), dieselbe Datei wie im Server
//   bereiche:   Bereiche der Daten (kern/gemeinsam/bereiche.js), dieselbe Datei wie im Server
//   spaeter:    [{id, name, empfindlich}] Bereiche, die es noch nicht gibt: Die Seite der Freigaben nennt sie, einschalten lassen sie sich nicht
//   motiv:      Zeichnungen der App: Zeichen (Kopfzeile), Landschaft (Bühne der Startseite und der Anmeldung), Panorama (Bühne am Rechner),
//               Rand (Übergang der Bühne in die Seite); fehlt eine, bleibt die Stelle leer
//   einheiten:  Wörter und Einheiten, die beim Umbruch bei ihrer Zahl bleiben (seite.jsx, fest)
//   symbole:    weitere Zeichen für <Symbol>
//   leiste:     Einträge der Fußleiste: [Adresse, Sprachschlüssel]
//   wege:       (teile, ich) → {name, bereich, leiste, inhalt, ohneDaten} oder null für Adressen, die das Fach nicht kennt. ohneDaten: Die Seite hat auch
//               etwas zu sagen, solange auf einem neuen Gerät noch keine Daten sind; jede andere wartet darauf (start.jsx, MitDaten)
//   startseite: (ich, teile) → wie wege; für alles Unbekannte
//   lizenzen:   {nennungen, lizenz, texte: [[Name, Text]]} für die Seite „Lizenzen und Nennungen“
//   Streifen:   Bausteine über der Fußleiste, je mit {name} der Seite
//   eintragText: (tabelle, daten) → ein Eintrag dieser Tabelle in wenigen Worten, nie leer (Blatt „Abgleich“: überstimmte und aufgehaltene Fassungen)
//   eintragWerte: (tabelle, daten) → [[was, wert]]: derselbe Eintrag Wert für Wert, wo ein Blatt ihn ganz zeigt („Nicht übernommen“); leer: der Text
//   Texte:      In der Sprachdatei des Fachs stehen die Sätze, die von ihm handeln und die der Kern unter „fach.…“ benutzt (test/oberflaeche.test.js verlangt
//               jeden). Dazu je Tabelle eines Haushalts „fach.zahl_<tabelle>_1“ und „…_n“ („{n} Rezepte“) und je Bereich „fach.bereich_<id>_…“ (teilen.js, BEREICHSTEXTE)
//   sobaldDa:   (ich) → Promise; läuft still nach dem ersten Abgleich nach dem Öffnen, wenn die eigenen Daten vollständig auf dem Gerät sind
import { mitKern } from '../gemeinsam/tabellen.js'

const LEER = { tabellen: {}, bereiche: {}, spaeter: [], motiv: {}, einheiten: [], symbole: {}, leiste: [], wege: () => null, startseite: null, lizenzen: null, Streifen: [], eintragText: () => '', eintragWerte: () => [], sobaldDa: async () => {} }

export const fach = { ...LEER }
export function fachSetzen(angaben) {
  for (const k of Object.keys(angaben)) if (!Object.hasOwn(LEER, k)) throw new Error(`Fach: unbekanntes Feld „${k}“`)
  Object.assign(fach, LEER, angaben, { tabellen: mitKern(angaben.tabellen || {}) })
}
