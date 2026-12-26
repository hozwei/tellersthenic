// Kleiner Leser für die Nennungen (kern/web/nennungen.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bloecke } from '../web/nennungen.js'

test('Leser: Trennzeile, Absätze über mehrere Zeilen, Überschriften, \\r\\n', () => {
  const b = bloecke('# T\r\n\r\n[Nav](README.md)\r\n\r\nEins\r\nzwei\r\n\r\n## A\r\n| x | y |\r\n|---|:---:|\r\n| 1 | 2 |\r\n<!-- k -->\r\n### B\r\nText')
  assert.deepEqual(b, [{ art: 'h1', text: 'T' }, { art: 'p', text: 'Eins zwei' }, { art: 'h2', text: 'A' },
    { art: 'tabelle', kopf: ['x', 'y'], zeilen: [['1', '2']] }, { art: 'h3', text: 'B' }, { art: 'p', text: 'Text' }])
})
