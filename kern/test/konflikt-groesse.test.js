// Unterlegene Fassungen bleiben begrenzt: in der Zahl je Person und in der Größe je Antwort.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, abgleichen, neueId, INHALT } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'

test('Unterlegene Fassungen bleiben begrenzt', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, anna = await konto(app, await adminCookie(app), 'anna'), id = neueId()
  const n = (text, zeit) => abgleichen(app, anna.cookie, [{ tabelle: 'notizbuch', id, daten: INHALT.notizbuch({ text }), geaendert_geraet: zeit }]).then(r => r.ergebnisse[0])
  assert.equal((await n('klein', '2026-12-20T08:00:00.000Z')).status, 'ok')
  const alt = (text) => n(text, '2026-12-01T08:00:00.000Z')

  await t.test('eine übergroße Fassung wird abgelehnt statt gespeichert', async () => {
    assert.equal((await alt('a'.repeat(1_000_000))).fehler, 'abgleich.schema')
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM abgleich_konflikt')).rows[0].n, 0)
  })
  await t.test('je Person höchstens so viele, die ältesten fallen weg', async () => {
    const vorher = GRENZEN.konflikte; GRENZEN.konflikte = 3
    try { for (let i = 0; i < 5; i++) assert.equal((await alt('alt ' + i)).status, 'konflikt') } finally { GRENZEN.konflikte = vorher }
    const k = (await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json
    assert.deepEqual(k.map(x => x.unterlegen.text), ['alt 4', 'alt 3', 'alt 2'])
  })
  await t.test('die Anzeige ist nach Byte begrenzt; nach „gesehen“ folgen die nächsten, keine geht verloren', async () => {
    await pool.query('DELETE FROM abgleich_konflikt')
    await pool.query(`INSERT INTO abgleich_konflikt (benutzer_id, strom, tabelle, zeile_id, gewinner, unterlegen)
      SELECT $1::uuid, 'ich:' || $1::uuid, 'notizbuch', gen_random_uuid(), 'server', jsonb_build_object('t', repeat('x', 60000)) FROM generate_series(1, 100)`, [anna.id])
    const gesehen = new Set()
    for (let runde = 0; runde < 30; runde++) {
      const r = await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })
      assert.equal(r.status, 200)
      if (!r.json.length) break
      assert.ok(r.body.length < 1.3e6, `Antwort ${(r.body.length / 1e6).toFixed(1)} MB`)
      for (const k of r.json) { assert.ok(!gesehen.has(k.id)); gesehen.add(k.id) }
      assert.equal((await anfrage(app, 'POST', '/api/v1/ich/konflikte/gesehen', { cookie: anna.cookie, daten: { ids: r.json.map(k => k.id) } })).status, 200)
    }
    assert.equal(gesehen.size, 100, 'alle kommen nacheinander')
  })
})
