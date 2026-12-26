// Verschlüsseln je Zweck und Kennung (server/geheim.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { geheim } from '../server/geheim.js'

const A = geheim('a'.repeat(44)), klar = Buffer.from('Schlüssel für etwas')

test('Hin und zurück; jeder Aufruf ergibt einen anderen Wert', () => {
  const x = A.verschluesseln('totp', 'eins', klar), y = A.verschluesseln('totp', 'eins', klar)
  assert.notDeepEqual(x, y); assert.ok(!x.includes(klar))
  assert.deepEqual(A.entschluesseln('totp', 'eins', x), klar); assert.deepEqual(geheim('a'.repeat(44)).entschluesseln('totp', 'eins', y), klar)
  assert.equal(A.entschluesseln('totp', 'leer', A.verschluesseln('totp', 'leer', Buffer.alloc(0))).length, 0)
})
test('Anderer Zweck, andere Kennung, anderer Hauptschlüssel, veränderter oder gekürzter Wert: nicht lesbar', () => {
  const x = A.verschluesseln('totp', 'eins', klar)
  assert.throws(() => A.entschluesseln('push', 'eins', x)); assert.throws(() => A.entschluesseln('totp', 'zwei', x)); assert.throws(() => geheim('b'.repeat(44)).entschluesseln('totp', 'eins', x))
  for (let i = 0; i < x.length; i++) { const k = Buffer.from(x); k[i] ^= 1; assert.throws(() => A.entschluesseln('totp', 'eins', k), undefined, 'Byte ' + i) }
  for (const n of [0, 1, 13, 28, x.length - 1]) assert.throws(() => A.entschluesseln('totp', 'eins', x.subarray(0, n)))
  assert.throws(() => A.entschluesseln('totp', 'eins', null))
})
test('Je Zweck ein eigener Schlüssel; Zweck und Kennung lassen sich nicht ineinander verschieben', () => {
  assert.notDeepEqual(A.ableiten('totp'), A.ableiten('cookie')); assert.equal(A.ableiten('totp').length, 32)
  for (const z of ['', 'T', 'a\0b', 'x'.repeat(41)]) assert.throws(() => A.ableiten(z), /Zweck/)
})
test('Ohne Hauptschlüssel oder mit einem zu kurzen geht nichts', () => {
  for (const s of [undefined, null, '', 'x'.repeat(31)]) assert.throws(() => geheim(s), /APP_GEHEIM_SCHLUESSEL/)
})
