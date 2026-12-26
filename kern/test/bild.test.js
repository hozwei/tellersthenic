// Prüfung hochgeladener Fotos (kern/server/bild.js): Metadaten fallen weg, die Bilddaten bleiben Byte für Byte, alles Getarnte und Kaputte wird abgelehnt.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BILD, bildPruefen } from '../server/bild.js'

// 8 × 8 Pixel grau, aus einem Browser
const abschnitt = (marke, inhalt) => { const b = Buffer.from(inhalt), k = Buffer.alloc(4); k.writeUInt16BE(0xff00 | marke); k.writeUInt16BE(b.length + 2, 2); return Buffer.concat([k, b]) }
const SOI = Buffer.from([0xff, 0xd8]), EOI = Buffer.from([0xff, 0xd9]), DQT = abschnitt(0xdb, [0, ...Array(64).fill(16)])
const sof = (hoehe = 8, breite = 8, { genau = 8, teile = [[1, 0x11, 0]], art = 0xc0 } = {}) => abschnitt(art, [genau, hoehe >> 8, hoehe & 255, breite >> 8, breite & 255, teile.length, ...teile.flat()])
const dht = (art, laengen = [0, 1], werte = [0]) => abschnitt(0xc4, [art, ...laengen, ...Array(16 - laengen.length).fill(0), ...werte]), DHT = Buffer.concat([dht(0), dht(0x10)])
const SOS = abschnitt(0xda, [1, 1, 0, 0, 63, 0]), DATEN = Buffer.from([0x3f, 0xff, 0x00, 0x12, 0xff, 0xd0, 0x34])
const bild = (...teile) => Buffer.concat([SOI, ...teile, EOI]), GUT = bild(DQT, sof(), DHT, SOS, DATEN)
const nein = (b, schluessel = 'bild.ungueltig', was = '') => assert.throws(() => bildPruefen(b), (e) => e.status === 400 && e.schluessel === schluessel, was)

test('Ein gewöhnliches Bild geht durch, Maße stimmen; mit eigenem Kopf, sonst unverändert; ein zweites Mal ergibt dasselbe', () => {
  assert.ok(bildPruefen(bild(DQT, sof(), DHT, abschnitt(0xdd, [0, 4]), SOS, DATEN)).daten.length > GUT.length, 'Restart-Marker'); const r = bildPruefen(GUT); assert.deepEqual([r.breite, r.hoehe], [8, 8]); assert.ok(r.daten.subarray(0, 4).equals(Buffer.from('ffd8ffe0', 'hex')) && r.daten.toString('latin1', 6, 10) === 'JFIF')
  // Progressiv mit neuen Tabellen vor jedem Durchgang
  assert.equal(bildPruefen(bild(DQT, sof(8, 8, { art: 0xc2 }), ...Array(10).fill([DHT, SOS, DATEN]).flat())).breite, 8); nein(bild(DQT, sof(8, 8, { art: 0xc2 }), ...Array(17).fill(DHT), SOS, DATEN))
  assert.ok(r.daten.subarray(20).equals(GUT.subarray(2))); assert.ok(bildPruefen(r.daten).daten.equals(r.daten)); const p = bildPruefen(bild(DQT, sof(4096, 4096, { art: 0xc2, teile: [[1, 0x22, 0], [2, 0x11, 0], [3, 0x11, 0]] }), DHT, ...Array(10).fill([SOS, DATEN]).flat())); assert.deepEqual([p.breite, p.hoehe], [4096, 4096])
})

test('Metadaten, Kommentare, Vorschaubild und Angehängtes fallen weg', () => {
  const geheim = [abschnitt(0xe1, 'Exif\0\0GPS 48.5'), abschnitt(0xe0, 'JFIF mit GPS'), abschnitt(0xe2, 'ICC_PROFILE GPS'), abschnitt(0xed, 'Photoshop GPS'), abschnitt(0xfe, 'GPS'), abschnitt(0xe1, Buffer.concat([Buffer.from('GPS'), GUT]))]
  const b = Buffer.concat([bild(...geheim, DQT, Buffer.from([0xff, 0xff]), sof(), DHT, abschnitt(0xfe, 'GPS'), SOS, DATEN, abschnitt(0xfe, 'GPS')), Buffer.from('<script>GPS</script>PK\x03\x04')]), r = bildPruefen(b)
  assert.ok(!r.daten.includes('GPS') && !r.daten.includes('script')); assert.ok(r.daten.equals(bildPruefen(GUT).daten))
})

test('Getarnte Dateien und Unbekanntes', () => {
  for (const [was, b] of Object.entries({ leer: Buffer.alloc(0), PNG: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), GIF: Buffer.from('GIF89a' + 'x'.repeat(50)), WebP: Buffer.from('RIFF0000WEBPVP8 '), HTML: Buffer.from('<html><script>alert(1)</script>'), SVG: Buffer.from('<svg onload="x"/>'), 'nur der Anfang': SOI, 'Anfang, dann HTML': Buffer.concat([SOI, Buffer.from('<html>')]), 'nur Kommentar': bild(abschnitt(0xfe, '<script>')), 'ohne Bilddaten': bild(DQT, sof(), DHT), 'arithmetisch codiert': bild(DQT, sof(8, 8, { art: 0xc9 }), DHT, SOS, DATEN), verlustfrei: bild(DQT, sof(8, 8, { art: 0xc3 }), DHT, SOS, DATEN), 'zwei Bilder': bild(DQT, sof(), DHT, SOS, DATEN, SOI, DQT), 'zwei Rahmen': bild(DQT, sof(), sof(), DHT, SOS, DATEN), CMYK: bild(DQT, sof(8, 8, { teile: [[1, 17, 0], [2, 17, 0], [3, 17, 0], [4, 17, 0]] }), DHT, SOS, DATEN), 'Adobe RGB': bild(abschnitt(0xee, [...Buffer.from('Adobe'), 0, 100, 0, 0, 0, 0, 0]), DQT, sof(), DHT, SOS, DATEN), 'Höhe später': bild(DQT, sof(0, 8), DHT, SOS, DATEN), '12 Bit': bild(DQT, sof(8, 8, { genau: 12 }), DHT, SOS, DATEN) })) nein(b, undefined, was)
})

test('Kaputter Aufbau: Längen, Tabellen, Verweise; und an jeder Stelle abgeschnitten', () => {
  for (const [was, b] of Object.entries({ 'Tabelle zu kurz': bild(abschnitt(0xdb, [0, 1, 2]), sof(), DHT, SOS, DATEN), 'Tabelle mit 0': bild(abschnitt(0xdb, [0, ...Array(63).fill(1), 0]), sof(), DHT, SOS, DATEN), 'zu viele kurze Codes': bild(DQT, sof(), dht(0, [3], [0, 1, 2]), SOS, DATEN), 'Werte fehlen': bild(DQT, sof(), dht(0, [0, 3], [0]), SOS, DATEN), 'Tabelle nicht da': bild(sof(), DHT, SOS, DATEN), 'Durchgang vor dem Rahmen': bild(DQT, DHT, SOS, DATEN, sof()), 'unbekannter Teil': bild(DQT, sof(), DHT, abschnitt(0xda, [1, 9, 0, 0, 63, 0]), DATEN), 'ohne Huffman': bild(DQT, sof(), SOS, DATEN), 'Durchgang ohne Daten': bild(DQT, sof(), DHT, SOS), 'Faktor 0': bild(DQT, sof(8, 8, { teile: [[1, 0x01, 0]] }), DHT, SOS, DATEN), 'Länge 0': bild(DQT, Buffer.from([0xff, 0xfe, 0, 0])), 'DRI mit Fremdem': bild(DQT, sof(), DHT, abschnitt(0xdd, 'xxGPS 48.5'), SOS, DATEN), 'SOS mit Fremdem': bild(DQT, sof(), DHT, abschnitt(0xda, [1, 1, 0, 0, 63, 0, 71, 80, 83]), DATEN), 'Rahmen mit Fremdem': bild(DQT, abschnitt(0xc0, [8, 0, 8, 0, 8, 1, 1, 17, 0, 71, 80, 83]), DHT, SOS, DATEN), 'leere Quantisierung': bild(DQT, abschnitt(0xdb, []), sof(), DHT, SOS, DATEN), 'leere Huffman-Tabelle': bild(DQT, sof(), DHT, abschnitt(0xc4, []), SOS, DATEN), 'Teil doppelt': bild(DQT, sof(8, 8, { teile: [[1, 17, 0], [1, 17, 0], [3, 17, 0]] }), DHT, SOS, DATEN), 'Tabellennummer 4 im Durchgang': bild(DQT, sof(), DHT, abschnitt(0xda, [1, 1, 0x40, 0, 63, 0]), DATEN), 'vier Durchgänge ohne progressiv': bild(DQT, sof(), DHT, ...Array(4).fill([SOS, DATEN]).flat()), '257 Werte': bild(DQT, sof(), DHT, dht(0, [0, 0, 0, 0, 0, 0, 0, 0, 128, 129], Array(257).fill(0)), SOS, DATEN), 'neun Quantisierungstabellen': bild(...Array(9).fill(DQT), sof(), DHT, SOS, DATEN), 'neun Huffman-Tabellen': bild(DQT, sof(), ...Array(9).fill(dht(0)), SOS, DATEN),
    'zu viele Durchgänge': bild(DQT, sof(8, 8, { art: 0xc2 }), DHT, ...Array(BILD.durchgaenge + 1).fill([SOS, DATEN]).flat()) })) nein(b, undefined, was)
  for (let i = 0; i < GUT.length; i++) nein(GUT.subarray(0, i), undefined, 'bis ' + i)
  // Beliebig veränderte Dateien: entweder abgelehnt oder ein Ergebnis, das selbst wieder besteht
  let x = 7; const zufall = (n) => (x = (x * 48271) % 2147483647) % n
  for (let i = 0; i < 20000; i++) { const b = Buffer.from(GUT); for (let k = 0; k <= zufall(4); k++) b[zufall(b.length)] = zufall(256); let r; try { r = bildPruefen(b) } catch (e) { assert.equal(e.status, 400, e.stack); continue } assert.ok(bildPruefen(r.daten).daten.equals(r.daten)) }
})

test('Zu groß: Datei und Maße', () => {
  nein(bild(DQT, sof(4097, 8), DHT, SOS, DATEN), 'bild.zu_gross'); nein(bild(DQT, sof(8, 4097), DHT, SOS, DATEN), 'bild.zu_gross'); nein(Buffer.concat([GUT, Buffer.alloc(BILD.byte)]), 'bild.zu_gross'); assert.throws(() => bildPruefen(GUT, { byte: 10 }), /bild.zu_gross/)
})
