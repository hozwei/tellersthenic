// Probe-Fach: Bereiche, wie sie App und Server gleich kennen. Zusammen üben sie jede Angabe (kern/gemeinsam/bereiche.js): Notizen, spätere Fassungen,
// Namen in JSON, eine Tabelle in zwei Bereichen nach Zeile (tagblatt) und nach Feld (summe).
const TAG = { name: 'Tag', immer: true }
export const BEREICHE = {
  blaetter: {
    name: 'Blätter',
    tabellen: {
      notizbuch: { felder: { datum: TAG, titel: { name: 'Titel' }, text: { name: 'Text', notiz: true }, zahl: { name: 'Zahl' }, fertig_am: { name: 'Fertig am' }, zuerst_fertig_am: { name: 'Zuerst fertig am', seit: 2 }, merkmale: { name: 'Merkmale', schluessel: ['farbe', 'teile'] } } },
      tagblatt: { wo: { stufe: [1, 2, 3] }, felder: { datum: TAG, stufe: { name: 'Stufe' } } },
      summe: { felder: { datum: TAG, anzahl: { name: 'Anzahl' } } }
    },
    zwecke: { sehen: true, coach: true, haus: { summe: ['datum', 'anzahl'] }, app: { notizbuch: ['datum', 'titel', 'zahl', 'merkmale'], tagblatt: ['datum', 'stufe'], summe: ['datum', 'anzahl'] } }
  },
  spitzen: {
    name: 'Spitzen',
    tabellen: { tagblatt: { wo: { stufe: [4] }, felder: { datum: TAG, stufe: { name: 'Stufe' } } }, summe: { felder: { datum: TAG, zahl: { name: 'Summe der Zahlen' } }, loeschen: false } },
    zwecke: { sehen: true, app: true }
  },
  tagebuch: { name: 'Tagebuch', tabellen: { tagebuch: { felder: { datum: TAG, text: { name: 'Text' }, zettel_id: { name: 'Zettel' } } } }, zwecke: { sehen: true, eintragen: {} }, abWerk: true },
  geheim: { name: 'Geheimes', tabellen: { geheimnis: { felder: { datum: TAG, stufe: { name: 'Stufe' }, notiz: { name: 'Notiz', notiz: true } } } }, zwecke: { sehen: true, chat: { geheimnis: ['datum', 'stufe'] } }, empfindlich: true }
}
export const OHNE_BEREICH = ['kasten', 'ding', 'vorliebe', 'gabe', 'tagebuch.angelegt_von']
