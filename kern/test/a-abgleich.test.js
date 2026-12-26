// Gewinner bei gleicher Gerätezeit und dieselbe Kennung auf zwei Geräten.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, adminCookie, abgleichen, neueId, INHALT } from './hilfe.js'

test('Gleichzeitige Änderung: Der Server nennt den Gewinner', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const cookie = await adminCookie(u.app), zeit = (s) => new Date(Date.UTC(2026, 11, 21, 10, 0, s)).toISOString()
  const n = (id, zahl, s, v) => abgleichen(u.app, cookie, [{ tabelle: 'notizbuch', id, ...(v ? { version_basis: v } : {}), daten: INHALT.notizbuch({ zahl }), geaendert_geraet: zeit(s) }]).then(r => r.ergebnisse[0])

  await t.test('gleiche Millisekunde: der Server', async () => {
    const id = neueId(), v = (await n(id, 70, 20)).zeile.version
    await n(id, 71, 30, v)
    // Ein zweites Gerät kennt nur die erste Fassung und hat dieselbe Gerätezeit (gleiche Millisekunde) wie der Stand des Servers.
    let r = await n(id, 72, 30, v)
    assert.deepEqual([r.status, r.gewinner, r.zeile.daten.zahl], ['konflikt', 'server', 71])
    assert.equal(r.zeile.geaendert_geraet, zeit(30), 'dieselbe Gerätezeit: ohne gewinner hielte die App sich für den Gewinner')
    r = await n(id, 73, 31, v)
    assert.deepEqual([r.status, r.gewinner, r.zeile.daten.zahl], ['konflikt', 'geraet', 73])
    assert.equal((await n(id, 74, 32, r.zeile.version)).gewinner, undefined, 'ohne Konflikt kein Gewinner')
  })

  await t.test('dieselbe Kennung auf zwei Geräten angelegt: eine Zeile, die andere Fassung als Konflikt; gleicher Inhalt ist keiner', async () => {
    const id = neueId(), a = await n(id, 6, 40), b = await n(id, 5, 41)
    assert.equal(a.status, 'ok'); assert.deepEqual([b.status, b.gewinner], ['konflikt', 'geraet'])
    assert.equal((await u.pool.query('SELECT count(*)::int AS n FROM notizbuch WHERE id = $1', [id])).rows[0].n, 1)
    assert.equal((await n(id, 5, 41)).status, 'ok')
  })
})
