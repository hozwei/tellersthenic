// Profil: Angaben für die Rechnungen und was die App sich zur Anzeige merkt. Alle Angaben sind freiwillig; leer bleibt leer.
const leer = (s) => ({ ...s, type: [s.type, 'null'] })

export const profil = {
  spalten: {
    geburtsjahr: ['int', leer({ type: 'integer', minimum: 1900, maximum: 2100 })],
    volljaehrig: ['bool', leer({ type: 'boolean' })],
    groesse_cm: ['int', leer({ type: 'integer', minimum: 50, maximum: 250 })],
    // nur für die Formel zum Energiebedarf
    geschlecht: ['text', { type: ['string', 'null'], enum: ['m', 'w', null] }],
    // Name der Zeitzone; das erste Gerät setzt sie
    zone: ['text', leer({ type: 'string', maxLength: 60, pattern: '^[A-Za-z0-9_+/-]+$' })],
    // start_fertig: Der erste Start ist durch oder übersprungen
    anzeige: ['json', { type: 'object', additionalProperties: false, properties: { start_fertig: { type: 'boolean' } } }],
    // wann welche Angabe zuletzt geändert wurde: {Spalte: Zeit}
    gesetzt: ['json', { type: 'object', additionalProperties: { type: 'string', format: 'date-time', maxLength: 40 } }]
  },
  pruefen(daten, alt, { vereinigt }) {
    if (!daten) return
    // Er endet einmal und beginnt nie wieder, gleich welches Gerät es noch nicht weiß
    if (alt?.anzeige.start_fertig || vereinigt?.geraet.anzeige.start_fertig) daten.anzeige.start_fertig = true
    // Die Antwort auf „Bist du schon 18?“ gilt nur zu dem Jahr, zu dem sie gegeben wurde
    if (vereinigt && daten.volljaehrig !== null && !Object.values(vereinigt).some(f => f.volljaehrig === daten.volljaehrig && f.geburtsjahr === daten.geburtsjahr)) daten.volljaehrig = null
  },
  grenze: { zeilen: 1, byte: 10 * 1024 }
}
