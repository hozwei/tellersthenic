// Das Fach auf dem Gerät: Jede Tabelle hat einen Namen und lässt sich in Worte fassen, und die Zeitzone setzt nur, wer keine vorfindet.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { KERNSPRACHEN, sprachenLesen } from '../kern/web/bau.mjs'
import { TABELLEN } from '../gemeinsam/tabellen.js'
import { BEREICHE } from '../gemeinsam/bereiche.js'

const { de } = await sprachenLesen([KERNSPRACHEN, fileURLToPath(new URL('../web/sprachen', import.meta.url))])
// „app:sprachen“ mit den echten Texten; der Nachbau des Geräts (geraete.js) hätte leere
registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: 'app:texte', shortCircuit: true } : weiter(n, k)), load: (u, k, weiter) => (u === 'app:texte' ? { format: 'module', source: `export default ${JSON.stringify({ de })}`, shortCircuit: true } : weiter(u, k)) })
const { eintragText, eintragWerte, zoneSetzen } = await import('../web/src/profil.js'), { geraet, s } = await import('../kern/test/geraete.js'), { fachSetzen } = await import('../kern/web/fach.js')
fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE, eintragText })
const LEER = { geburtsjahr: null, volljaehrig: null, groesse_cm: null, geschlecht: null, zone: null, anzeige: {} }

/** Je Tabelle Zeilen, wie sie im Blatt „Abgleich“ stehen können, mit ihrem Text; eine neue Tabelle braucht hier und in profil.js einen Eintrag. */
const BEISPIELE = {
  profil: [
    [{ ...LEER, geburtsjahr: 1980, volljaehrig: true, groesse_cm: 181, geschlecht: 'm', zone: 'Europe/Berlin' }, 'Geburtsjahr 1980, volljährig, Größe 181 cm, männlich, Zeitzone Europe/Berlin'],
    [{ ...LEER, volljaehrig: false, geschlecht: 'w' }, 'noch nicht volljährig, weiblich'], [{ ...LEER, anzeige: { start_fertig: true } }, 'nichts eingetragen'], [LEER, 'nichts eingetragen']
  ]
}

test('Jede Tabelle des Fachs: Name im Blatt „Abgleich“ und ein nicht leerer Text für jeden Eintrag', () => {
  assert.deepEqual(Object.keys(BEISPIELE), Object.keys(TABELLEN))
  for (const [tabelle, zeilen] of Object.entries(BEISPIELE)) { assert.ok(de['tabelle.' + tabelle], tabelle); for (const [daten, text] of zeilen) assert.equal(eintragText(tabelle, daten), text) }
  const main = readFileSync(new URL('../web/src/main.jsx', import.meta.url), 'utf8'); for (const n of ['eintragText', 'eintragWerte']) assert.match(main, new RegExp(`^\\s*${n},$`, 'm'), n + ' an den Kern übergeben')
})

test('Wert für Wert: jede Angabe mit ihrem Namen, leere bleiben weg', () => {
  const [[alles]] = BEISPIELE.profil
  assert.deepEqual(eintragWerte('profil', alles), [['Geburtsjahr', '1980'], ['Volljährig', 'Ja'], ['Größe', '181 cm'], ['Geschlecht für die Formel', 'männlich'], ['Zeitzone', 'Europe/Berlin']])
  assert.deepEqual([eintragWerte('profil', { ...LEER, volljaehrig: false }), eintragWerte('profil', LEER), eintragWerte('andere', {})], [[['Volljährig', 'Nein']], [], []])
})

test('Zeitzone: einmal gesetzt, nie überschrieben, ohne Profil geschieht nichts', async () => {
  const x = await geraet('zone').wechseln(), ich = { id: 'zone' }, zone = Intl.DateTimeFormat().resolvedOptions().timeZone, daten = async () => { const { gesetzt, ...d } = (await s.holen('profil', 'zone'))?.daten ?? {}; return gesetzt && d }
  const fehler = []; s.ereignisse.addEventListener('fehler', (e) => fehler.push(e.detail))
  await zoneSetzen(ich); assert.equal(await daten(), undefined); assert.equal(x.ablage('korb').length, 0)
  await s.speichern('profil', 'zone', { ...LEER, groesse_cm: 181 }); await zoneSetzen(ich); assert.deepEqual(await daten(), { ...LEER, groesse_cm: 181, zone }, 'die übrigen Angaben bleiben')
  const { rev } = await s.holen('profil', 'zone'); await zoneSetzen(ich); assert.equal((await s.holen('profil', 'zone')).rev, rev, 'beim nächsten Öffnen geschieht nichts')
  await s.aendern('profil', 'zone', { zone: 'Pacific/Auckland' }); await zoneSetzen(ich); assert.equal((await daten()).zone, 'Pacific/Auckland'); assert.deepEqual(fehler, [])
})
