// Sperren und Schlangen (server/sperren.js): Reihenfolge, Frist, neu bestimmte Besitzer, und unter Last mit zwei Serverprozessen.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung } from './hilfe.js'
import { SPERREN, Schlange, alsAndereAnfrage, besitzerSperre, haushalt, imSchnappschuss, mitSperren, person } from '../server/sperren.js'
import { lastlauf } from './modell/last.js'

let u
const A = person('019b0000-0000-7000-8000-00000000000a'), B = person('019b0000-0000-7000-8000-00000000000b'), H = haushalt('019b0000-0000-7000-8000-000000000001')
const schlaf = (ms) => new Promise(r => setTimeout(r, ms))
const status = (s) => (e) => e.status === s
before(async () => { u = await umgebung() })
after(async () => { await u?.ende() })
/** Hält Sperren von außen, wie ein anderer Serverprozess. */
async function halten(besitzer, fn) {
  const c = await u.pool.connect()
  try { await c.query('BEGIN'); for (const b of besitzer) await besitzerSperre(c, b.slice(2)); return await fn(async () => { await c.query('COMMIT') }) } finally { await c.query('ROLLBACK'); c.release() }
}

test('Schlange: so viele zugleich, begrenzt viele wartend; wer die Frist überschreitet, gibt seinen Platz frei', async () => {
  const s = new Schlange(() => 1, () => 2), bald = () => performance.now() + 5000, frei = await s.nimm('x', bald())
  const zweite = s.nimm('x', performance.now() + 30), dritte = s.nimm('x', bald())
  await assert.rejects(s.nimm('x', bald()), status(429)); await s.nimm('y', bald())
  await assert.rejects(zweite, status(503)); const vierte = s.nimm('x', bald())
  frei(); frei() // zweimal freigeben zählt einmal
  const f3 = await dritte; let da = false; vierte.then(() => { da = true }); await schlaf(10); assert.equal(da, false); f3(); await vierte
})

test('Zwei Besitzer in verschiedener Reihenfolge genannt: Alle sperren in derselben, niemand wartet gegenseitig', async () => {
  const lauf = (l) => alsAndereAnfrage(() => mitSperren(u.pool, { besitzer: () => l }, async (c, g) => { await schlaf(3); return g.size }))
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 40 }, (_, i) => lauf(i % 2 ? [A, B, H] : [H, B, A, A])))), new Set([3]))
})

test('Frist: Eine gehaltene Sperre ergibt 503, andere Besitzer sind nicht betroffen, danach geht es weiter', async () => {
  const vorher = SPERREN.frist; SPERREN.frist = 300
  try {
    await halten([A], async () => {
      const t0 = performance.now(), wartet = mitSperren(u.pool, { person: 'a', besitzer: () => [A] }, async () => 1)
      assert.equal(await alsAndereAnfrage(() => mitSperren(u.pool, { person: 'b', besitzer: () => [B] }, async () => 2)), 2)
      await assert.rejects(wartet, status(503)); assert.ok(performance.now() - t0 < 1500)
      assert.equal(await imSchnappschuss(u.pool, 'a', async (c) => (await c.query('SELECT 3 AS x')).rows[0].x), 3, 'Lesen wartet nie auf eine Sperre')
    })
  } finally { SPERREN.frist = vorher }
  assert.equal(await mitSperren(u.pool, { person: 'a', besitzer: () => [A] }, async () => 1), 1)
})

test('Kommt nach dem Sperren ein Besitzer dazu, beginnt alles mit der größeren Menge von vorn; höchstens dreimal', async () => {
  let n = 0; const gelaufen = []
  assert.deepEqual(await mitSperren(u.pool, { besitzer: () => (++n > 1 ? [A, H] : [A]) }, async (c, g) => { gelaufen.push(g.size); return [...g].sort() }), [H, A]); assert.deepEqual(gelaufen, [2])
  let k = 0
  await assert.rejects(mitSperren(u.pool, { besitzer: () => [person('019b0000-0000-7000-8000-' + String(++k).padStart(12, '0'))] }, async () => assert.fail('läuft nie')), status(503))
})

test('Verklemmung in der Datenbank: von vorn; mitSperren in mitSperren ist ein Fehler; ein Fehler gibt alles frei', async () => {
  let n = 0
  assert.equal(await mitSperren(u.pool, { besitzer: () => [A] }, async () => { if (++n < 3) throw Object.assign(new Error('deadlock'), { code: '40P01' }); return n }), 3)
  await assert.rejects(mitSperren(u.pool, { besitzer: () => [A] }, async () => { throw Object.assign(new Error('deadlock'), { code: '40P01' }) }), status(503))
  await assert.rejects(mitSperren(u.pool, { besitzer: () => [A] }, () => mitSperren(u.pool, { besitzer: () => [B] }, async () => 1)), /mitSperren in mitSperren/)
  await assert.rejects(mitSperren(u.pool, { person: 'a', besitzer: () => [A] }, async () => { throw new Error('kaputt') }), /kaputt/)
  assert.equal(await mitSperren(u.pool, { person: 'a', besitzer: () => [A] }, async () => 1), 1)
})

test('Unter Last mit zwei Serverprozessen: Kein Gerät überspringt eine Zeile, nichts wird ohne Sperre geschrieben', { timeout: 120_000 }, async () => {
  const r = await lastlauf({ sekunden: Number(process.env.APP_LAST_S || 6), prozesse: 2 })
  assert.deepEqual(r.fehler, []); assert.deepEqual(r.ohneSperre, []); assert.deepEqual(r.luecken, [])
  assert.ok(r.geschrieben > 200 && r.geprueft > 200, JSON.stringify(r))
})
