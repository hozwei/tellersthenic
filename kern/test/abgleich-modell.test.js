// Der Server gegen das Modell des Protokolls (test/modell/): dieselben zufälligen Abläufe mit fünf Geräten, drei Personen, wechselnden Haushalten,
// verlorenen Antworten und falschen Uhren. Nach jedem Vorgang stimmen Antwort und Bestand überein. Mehr Abläufe: APP_ABLAEUFE=1000, oder in mehreren
// Prozessen mit modell/lauf-vergleich.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Abweichung, nachholen, spurAufzeichnen, umgebungBauen } from './modell/vergleich.js'
import { schritteMitVerworfenem } from './modell/lauf.js'

let u
before(async () => { u = await umgebungBauen() })
after(async () => { await u?.ende() })

test('Zufällige Abläufe: Der Server verhält sich wie das Modell', async () => {
  const anzahl = Number(process.env.APP_ABLAEUFE || 60), start = Number(process.env.APP_SAAT || 7000)
  let vorgaenge = 0
  for (let s = start; s < start + anzahl; s++) {
    const { spur, verletzt } = spurAufzeichnen(s, 120)
    assert.equal(verletzt, null, `Saat ${s}: Das Modell selbst verletzt eine Bedingung`)
    vorgaenge += await nachholen(u, s, spur)
  }
  assert.ok(vorgaenge > anzahl * 20, 'Vorgänge: ' + vorgaenge)
})

test('Was die Person verwerfen will, danach fragt das Gerät nur: Der Server antwortet wie das Modell und führt nichts davon aus', async () => {
  const je = {}
  for (let s = 1; s <= Number(process.env.APP_ABLAEUFE || 15); s++) {
    const { spur, verletzt } = spurAufzeichnen(s, 0, {}, schritteMitVerworfenem(s, 100)); assert.equal(verletzt, null, `Saat ${s}: Das Modell selbst verletzt eine Bedingung`)
    await nachholen(u, 'v' + s, spur)
    for (const x of spur) if (x.art === 'schreiben') x.aend.forEach((e, i) => { if (e.nachsehen) { const k = x.ergebnisse[i].status === 'unbekannt' ? 'nicht da' : 'da'; je[k] = (je[k] || 0) + 1 } })
  }
  assert.ok(je.da >= 3 && je['nicht da'] >= 3, JSON.stringify(je))
})

// Je Regel ein Ablauf, der sie braucht: Das Modell läuft ohne sie, der Server hat sie, und der Vergleich bemerkt den Unterschied. Gefunden mit
// modell/gegenprobe.js. Für die Regeln, die der Zufall nicht trifft, stehen feste Abläufe in abgleich-protokoll.test.js.
const REGELN = {
  g_unpassend_schreiben: 1, g_ohne_am: 8, g_ohne_konflikt: 1, g_nicht_oeffnen: 21, g_ohne_erlaubnis_loeschen: 28, g_ohne_erlaubnis: 8, g_spiegel_ohne_version: 66, g_am_nicht_kappen: 21,
  g_ohne_mitglied: 7, g_ohne_entfernt: 2, g_position_offen: 8, g_ohne_schluessel: 4, g_korb_reihenfolge: 15, g_konflikt_an_A: 15, g_von_a_still: 89, g_ohne_grabstein: 12, g_ohne_vereinigen: 4,
  g_ohne_zweiten_konflikt: 8, g_ohne_ruhen: 4, g_ohne_anfrage: 4, g_ohne_voll: 2, g_ohne_tag_weg: 6, g_ohne_laden_bis: 1, g_stand_zu_hoch: 1, g_stand_ohne_bereinigt: 5, g_ergebnis_schnappschuss: 15,
  g_fa_entfernen: 71, g_fa_an_leer: 71, g_weg_ohne_nummer: 14, g_weg_mit_version: 14, g_anfrage_kurz: 75, g_uebergangen_ok: 8, g_ganze_zeile: 10, g_konflikt_immer: 4
}
test('Gegenprobe: Fehlt dem Modell eine Regel, die der Server hat, fällt es auf', async () => {
  const unbemerkt = []
  for (const [regel, saat] of Object.entries(REGELN)) {
    const { spur } = spurAufzeichnen(saat, 120, { [regel]: 1, o_weiter: 1 })
    await nachholen(u, `${saat}/${regel}`, spur).then(() => unbemerkt.push(regel), (e) => { if (!(e instanceof Abweichung)) throw e })
  }
  assert.deepEqual(unbemerkt, [])
})
