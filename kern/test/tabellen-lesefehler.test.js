// Gezeigte Tabellen (kern/web/tabellen.js), wenn das Lesen scheitert oder die Datenbank darunter wechselt: „nicht lesbar“ ist nie „leer“.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MARKE } from '../../marke.js'
import { geraet, fensterEreignis, ruhe, s, t } from './geraete.js'
const { abonnieren } = t
const A = await geraet('a').wechseln(), idb = A.idb
/** Wie eine Seite: merkt sich jede gemeldete Liste (Kennungen). */
const seite = (tabelle) => { const gezeigt = []; const weg = abonnieren(tabelle, (l) => gezeigt.push(l.map(z => z.id))); return { gezeigt, weg } }
const rueckkehr = () => { fensterEreignis('blur'); fensterEreignis('focus') }

test('Reißt die Verbindung beim Lesen, bleibt die Liste stehen, und kurz darauf liest die Seite von selbst neu', async () => {
  await s.speichern('notizbuch', 'e1', { name: 'läuft' })
  const p = seite('notizbuch'); await ruhe()
  assert.deepEqual(p.gezeigt, [['e1']])
  idb.stoere = true; rueckkehr(); await ruhe()
  assert.deepEqual(p.gezeigt, [['e1']], 'nicht „leer“')
  // Ein anderes Fenster hat geschrieben (hier ohne Ereignis), dann ist die Datenbank wieder lesbar.
  idb.stoere = false; idb.lager.get(MARKE.technisch + '-a').get('zeilen').zeilen.set('["notizbuch","e2"]', { tabelle: 'notizbuch', id: 'e2', daten: {}, version: 1, geloescht: false })
  await ruhe(300)
  assert.deepEqual(p.gezeigt.at(-1), ['e1', 'e2'])
  p.weg()
})

test('Ohne frühere Liste gibt es bis zum geglückten Lesen gar keine; die Versuche werden seltener, hören aber nicht auf', async () => {
  await s.oeffnen('a'); idb.stoere = true
  let gelesen = 0; const echt = idb.lager.get(MARKE.technisch + '-a').get
  idb.lager.get(MARKE.technisch + '-a').get = function (n) { if (n === 'zeilen') gelesen++; return echt.call(this, n) }
  const p = seite('kasten'), q = seite('ding'); await ruhe(1600)
  assert.deepEqual([p.gezeigt, q.gezeigt], [[], []])
  const bisher = gelesen; assert.ok(bisher >= 6 && bisher <= 40, 'Zugriffe: ' + bisher)
  idb.lager.get(MARKE.technisch + '-a').get = echt; idb.stoere = false; rueckkehr(); await ruhe()
  assert.deepEqual([p.gezeigt, q.gezeigt], [[[]], [[]]])
  p.weg(); q.weg()
})

test('Wechselt die Datenbank unter einer gezeigten Seite, zeigt sie danach deren Zeilen', async () => {
  await s.oeffnen('leer')
  const p = seite('kasten'); await ruhe(); assert.deepEqual(p.gezeigt, [[]])
  s.schliessen(); rueckkehr(); await ruhe() // zwischen zwei Konten: nichts lesbar
  await s.oeffnen('b'); await s.speichern('kasten', 'z1', { name: 'x' })
  await ruhe(300)
  assert.deepEqual(p.gezeigt.at(-1), ['z1'])
  p.weg()
})
