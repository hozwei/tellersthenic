// Prüft ein hochgeladenes Foto und gibt es ohne Metadaten zurück. Angenommen wird nur JPEG, wie es ein Browser schreibt. Der Server zeichnet das Bild nie: Er
// liest den Aufbau Abschnitt für Abschnitt und setzt die Datei aus dem zusammen, was er kennt. Alles andere fällt weg (Ort, Gerät, Vorschaubild,
// Kommentare, Angehängtes) oder führt zur Ablehnung.
import { Fehler } from './hilfen.js'

export const BILD = { byte: 3 * 1024 * 1024, seite: 4096, durchgaenge: 64, tabellen: 8 }
// tabellen: je Art, bei den Huffman-Tabellen vor jedem Durchgang neu. Mehr braucht kein Bild, sie wären nur Platz für Fremdes

/** Eigener JFIF-Kopf (1.01, Seitenverhältnis 1:1, ohne Vorschau) statt des mitgelieferten. */
const JFIF = Buffer.from('ffe000104a46494600010100000100010000', 'hex')
const kaputt = () => new Fehler(400, 'bild.ungueltig')
const sicher = (ok) => { if (!ok) throw kaputt() }

/** Quantisierungstabellen: Genauigkeit 8 oder 16 Bit, 64 Werte, keiner 0. */
function dqt(s, tabellen) {
  let i = 0, anzahl = 0
  while (i < s.length) {
    const breit = s[i] >> 4, nr = s[i] & 15, n = 64 * (breit + 1)
    sicher(breit <= 1 && nr <= 3 && i + 1 + n <= s.length)
    for (let k = 0; k < 64; k++) sicher(breit ? s.readUInt16BE(i + 1 + 2 * k) : s[i + 1 + k])
    tabellen.add(nr)
    anzahl++
    i += 1 + n
  }
  sicher(i > 0)
  return anzahl
}
/** Huffman-Tabellen: höchstens 256 Werte, und die Längen ergeben einen möglichen Code. */
function dht(s) {
  let i = 0, anzahl = 0
  while (i < s.length) {
    sicher(s[i] >> 4 <= 1 && (s[i] & 15) <= 3 && i + 17 <= s.length)
    let n = 0, frei = 1
    for (let k = 1; k <= 16; k++) { n += s[i + k]; frei = frei * 2 - s[i + k]; sicher(frei >= 0) }
    sicher(n > 0 && n <= 256 && i + 17 + n <= s.length)
    anzahl++
    i += 17 + n
  }
  sicher(i > 0)
  return anzahl
}
/** Rahmen: Maße und Farben. */
function sof(s) {
  sicher(s.length >= 6 && s[0] === 8)
  const hoehe = s.readUInt16BE(1), breite = s.readUInt16BE(3), n = s[5], teile = []
  sicher((n === 1 || n === 3) && s.length === 6 + 3 * n && hoehe > 0 && breite > 0)
  for (let k = 0; k < n; k++) {
    const [id, faktor, tabelle] = s.subarray(6 + 3 * k, 9 + 3 * k)
    sicher((faktor >> 4) >= 1 && (faktor >> 4) <= 4 && (faktor & 15) >= 1 && (faktor & 15) <= 4 && tabelle <= 3 && !teile.some(t => t.id === id))
    teile.push({ id, tabelle })
  }
  if (hoehe > BILD.seite || breite > BILD.seite) throw new Fehler(400, 'bild.zu_gross')
  return { hoehe, breite, teile }
}

/**
 * @param {Buffer} datei
 * @returns {{daten: Buffer, breite: number, hoehe: number}} die Datei ohne Metadaten
 * @throws {Fehler} 400 bild.ungueltig oder bild.zu_gross
 */
export function bildPruefen(datei, { byte = BILD.byte } = {}) {
  if (datei.length > byte) throw new Fehler(400, 'bild.zu_gross')
  sicher(datei.length > 4 && datei[0] === 0xff && datei[1] === 0xd8)
  const aus = [datei.subarray(0, 2), JFIF], tabellen = new Set()
  let i = 2, rahmen = null, huffman = 0, quantisierung = 0, durchgaenge = 0, progressiv = false
  for (;;) {
    // Marke, davor erlaubt die Norm Füllbytes
    sicher(datei[i] === 0xff)
    while (datei[i] === 0xff) i++
    const marke = datei[i++]
    if (marke === 0xd9) break
    sicher(i + 2 <= datei.length)
    const laenge = datei.readUInt16BE(i), s = datei.subarray(i + 2, i + laenge)
    sicher(laenge >= 2 && i + laenge <= datei.length)
    const abschnitt = () => aus.push(Buffer.from([0xff, marke]), datei.subarray(i, i + laenge))
    if (marke === 0xdb) { sicher((quantisierung += dqt(s, tabellen)) <= BILD.tabellen); abschnitt() } else if (marke === 0xc4) { sicher((huffman += dht(s)) <= BILD.tabellen * (durchgaenge + 1)); abschnitt() } else if (marke === 0xdd) { sicher(s.length === 2); abschnitt() } else if ([0xc0, 0xc1, 0xc2].includes(marke)) {
      sicher(!rahmen)
      rahmen = sof(s); progressiv = marke === 0xc2
      abschnitt()
    } else if (marke === 0xee) {
      // Adobe nennt hier andere Farben als üblich (RGB, CMYK). Ohne den Abschnitt sähe das Bild falsch aus
      sicher(!(s.length >= 12 && s.toString('latin1', 0, 5) === 'Adobe' && s[11] !== 1))
    } else if (marke === 0xda) {
      sicher(rahmen && huffman && ++durchgaenge <= BILD.durchgaenge && (progressiv || durchgaenge <= 3))
      sicher(s.length >= 1 && s[0] >= 1 && s[0] <= rahmen.teile.length && s.length === 4 + 2 * s[0])
      for (let k = 0; k < s[0]; k++) sicher(rahmen.teile.some(t => t.id === s[1 + 2 * k] && tabellen.has(t.tabelle)) && (s[2 + 2 * k] >> 4) <= 3 && (s[2 + 2 * k] & 15) <= 3)
      abschnitt()
      // Bilddaten bis zur nächsten Marke; FF 00 und FF D0 bis D7 gehören dazu
      const von = i + laenge
      let e = von
      for (;;) {
        e = datei.indexOf(0xff, e)
        sicher(e >= 0 && e + 1 < datei.length)
        if (datei[e + 1] === 0 || (datei[e + 1] >= 0xd0 && datei[e + 1] <= 0xd7)) e += 2; else break
      }
      sicher(e > von)
      aus.push(datei.subarray(von, e))
      i = e
      continue
    } else sicher((marke >= 0xe0 && marke <= 0xef) || marke === 0xfe) // Metadaten und Kommentare fallen weg, alles andere kennt kein Browserbild
    i += laenge
  }
  sicher(durchgaenge > 0)
  aus.push(Buffer.from([0xff, 0xd9]))
  return { daten: Buffer.concat(aus), breite: rahmen.breite, hoehe: rahmen.hoehe }
}
