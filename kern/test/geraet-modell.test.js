// Das Gerät gegen das Modell des Protokolls (test/modell/): dieselben zufälligen Abläufe mit fünf Geräten, wechselnden Haushalten, verlorenen Antworten,
// falschen Uhren, Abstürzen und dem Schalter für Empfindliches. Nach jedem Vorgang stimmen Anfrage und ganzer Bestand in IndexedDB überein. Mehr
// Abläufe: APP_ABLAEUFE=1000, oder in mehreren Prozessen mit modell/geraet-lauf.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Abweichung, spurAufzeichnen, vergleichen } from './modell/geraet-vergleich.js'
import { schritteMitVerworfenem } from './modell/lauf.js'

test('Zufällige Abläufe: Das Gerät verhält sich wie das Modell', async () => {
  const anzahl = Number(process.env.APP_ABLAEUFE || 150), start = Number(process.env.APP_SAAT || 9000)
  let vorgaenge = 0
  for (let s = start; s < start + anzahl; s++) {
    const { spuren, verletzt } = spurAufzeichnen(s, 120)
    assert.equal(verletzt, null, `Saat ${s}: Das Modell selbst verletzt eine Bedingung`)
    vorgaenge += await vergleichen(s, spuren)
  }
  assert.ok(vorgaenge > anzahl * 50, 'Vorgänge: ' + vorgaenge)
})

test('Reißt eine Transaktion ab, ist nichts davon da, und der nächste Versuch gelingt wie der erste', async () => {
  for (let s = 9500; s < 9540; s++) await vergleichen(s, spurAufzeichnen(s, 120).spuren, { abbruch: true })
})

// Eigene Abläufe für das, was die Seiten „Nicht übernommen“ und „Konto“ tun: Verworfenes zurücklegen, einzelne Einträge vor dem Ausschalten anhalten
test('Verwerfen mit „Rückgängig“ und einzeln vor dem Ausschalten: Das Gerät verhält sich wie das Modell, auch wenn eine Transaktion abreißt', async () => {
  const je = {}
  for (let s = 1; s <= Number(process.env.APP_ABLAEUFE || 150); s++) {
    const { spuren, verletzt } = spurAufzeichnen(s, 0, {}, schritteMitVerworfenem(s, 100)); assert.equal(verletzt, null, `Saat ${s}: Das Modell selbst verletzt eine Bedingung`)
    await vergleichen(s, spuren, { abbruch: s % 5 === 0 })
    for (const { art, a } of spuren.flatMap(x => x.vorgaenge)) { const k = art + (a.ergebnis ?? '') + (a.verwerfen?.offen ? ' einzeln' : ''); je[k] = (je[k] || 0) + 1 }
    // Angehaltenes, nach dem das Gerät nur fragt: Der Server hat es schon oder hat es nicht
    for (const { art, a } of spuren.flatMap(x => x.vorgaenge)) if (art === 'empfang' && !a.voll) for (const [i, e] of (a.req?.aend || []).entries()) if (e.nachsehen) { const k = 'nachgesehen ' + (a.resp.ergebnisse[i].status === 'unbekannt' ? 'nicht da' : 'da'); je[k] = (je[k] || 0) + 1 }
  }
  for (const k of ['anhalten', 'nachgesehen da', 'nachgesehen nicht da', 'loslassen', 'zuruecklegentrue', 'zuruecklegenfalse', 'ausschaltentrue einzeln', 'ausschaltenfalse einzeln']) assert.ok(je[k] >= 10, k + ': ' + je[k])
})

// Je Regel ein Ablauf, der sie braucht: Das Modell läuft ohne sie, das Gerät hat sie, und der Vergleich bemerkt den Unterschied. Gefunden mit
// modell/geraet-gegenprobe.js. Für die übrigen (kleinere Nummer, Warten in der Zukunft, Strom anlegen, Hängendes) stehen feste Abläufe in
// geraetespeicher.test.js und abgleich-geraet.test.js.
const REGELN = {
  g_ergebnis_nr: 139, g_hinaus_bleibt: 1, g_abgelehnt_eine: 2, g_fenster_vor: 5, g_fenster_nie_leeren: 6, g_ruhende_senden: 47, g_bekannte_zuerst: 8, g_erst_unterwegs: 9, w_fenster_vom_ersten: 9,
  g_403_weg: 1, g_haelften_neu: 8, g_bereinigt_nicht_mit: 2, g_schalter_unterwegs: 72, g_korb_ueberschreiben: 1, g_antwort_ueberschreibt_korb: 15, g_ohne_rev: 1, g_ruht_abgelehnt: 47, g_rueckgaengig: 9,
  g_basis_0: 4, g_entfernt_geaendert: 138, g_version_nicht: 1, g_version_immer: 4, g_austritt_verwirft: 5, g_unterwegs_bleibt: 35, g_austritt_behalten: 5, w_nur_stroeme: 556, g_rev_je_zeile: 1, g_abgelehnt_bleibt: 314,
  g_unterwegs_weg: 8, g_rev_beginnt_neu: 8, g_teil_weg: 509985, g_ohne_zeiten: 1, g_zeit_zurueck: 19
}
test('Gegenprobe: Fehlt dem Modell eine Regel, die das Gerät hat, fällt es auf', async () => {
  const unbemerkt = []
  for (const [regel, saat] of Object.entries(REGELN)) {
    const { spuren } = spurAufzeichnen(saat, 120, { [regel]: 1, o_weiter: 1, o_ohne_z6: 1 })
    await vergleichen(saat, spuren).then(() => unbemerkt.push(regel), (e) => { if (!(e instanceof Abweichung)) throw e })
  }
  for (const [regel, saat] of Object.entries({ g_zurueck_ohne_schalter: 10, g_zurueck_tot: 81, g_auswahl_ohne_rev: 18, g_halt_sendet: 1, g_antwort_loest: 6, g_halt_bleibt: 6, g_loslassen_vergisst: 555, g_anhalten_zweimal: 8 })) {
    const { spuren } = spurAufzeichnen(saat, 0, { [regel]: 1, o_weiter: 1, o_ohne_z6: 1 }, schritteMitVerworfenem(saat, 100))
    await vergleichen(saat, spuren).then(() => unbemerkt.push(regel), (e) => { if (!(e instanceof Abweichung)) throw e })
  }
  assert.deepEqual(unbemerkt, [])
})
