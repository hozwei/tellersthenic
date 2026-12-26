// Probe-Fach: Tabellen, wie sie App und Server gleich kennen müssen. Es gibt sie nur für die Tests des Kerns; zusammen üben sie jede
// Eigenschaft einer Tabelle (kern/server/beschreibung.js). Die Reihenfolge ist die, in der geschrieben und gesendet wird.
export const TABELLEN = {
  zettel: {
    besitz: 'haushalt', strom: 'h', tag: null, schluessel: ['kuerzel'], schluesselWo: { kuerzel: 'gesetzt' },
    // inhalt.siehe nennt einen anderen Zettel, den dieser braucht
    mitnehmen: { braucht: (d) => (d.inhalt?.siehe ? [{ tabelle: 'zettel', id: d.inhalt.siehe }] : []), umschreiben: (d, neu) => { if (d.inhalt?.siehe) d.inhalt.siehe = neu('zettel', d.inhalt.siehe) } }
  },
  randnotiz: { besitz: 'haushalt', strom: 'h', tag: null, bezug: { zettel_id: { ziel: 'zettel', art: 'fest' } }, mitnehmen: true },
  korbzeile: { besitz: 'haushalt', strom: 'h', fenster: 10, schluessel: ['artikel'], schluesselWo: { abschluss_id: 'leer' } },
  notizbuch: { besitz: 'person', strom: 'ich' },
  kasten: { besitz: 'person', strom: 'ich', tag: null },
  ding: { besitz: 'person', strom: 'ich', tag: null, bezug: { kasten_id: { ziel: 'kasten', art: 'fest' } } },
  vorliebe: { besitz: 'person', strom: 'ich', tag: null, festeId: true, einzeln: 'gesetzt' },
  tagblatt: { besitz: 'person', strom: 'ich', schluessel: ['datum'] },
  tagebuch: { besitz: 'person', strom: 'ich', fenster: 10, bezug: { zettel_id: { ziel: 'zettel', art: 'weich' } } },
  gabe: { besitz: 'person', strom: 'ich', fenster: 10, spiegelt: { ziel: 'tagebuch', person: 'an_benutzer_id', felder: ['datum', 'text'] } },
  geheimnis: { besitz: 'person', strom: 'empfindlich', schluessel: ['datum'] },
  summe: { besitz: 'person', strom: 'ich', schluessel: ['datum'], nurLesen: true }
}
