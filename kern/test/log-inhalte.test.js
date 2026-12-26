// Was im Log steht: Datenbankfehler ohne Inhalt der Zeile, von einer Anfrage nur das Muster der Route (eigene Testroute).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage } from './hilfe.js'

/** App, deren Log in zeilen landet. */
async function mitLog(t) {
  const zeilen = []
  const u = await umgebung({}, { logger: { stream: { write: (z) => zeilen.push(z) } }, fach: { module: [async (app) => {
    app.get('/nur-im-test', { config: { recht: 'oeffentlich' } }, async () => app.pool.query(`UPDATE benutzer SET anzeigename = '' WHERE name = 'chef'`))
    app.get('/tag/:tag', { config: { recht: 'oeffentlich' } }, async () => ({ ok: true }))
  }] } })
  t.after(() => u.ende())
  return { ...u, zeilen }
}

test('Datenbankfehler im Log ohne „Failing row contains (…)“, Code und Regel bleiben', async (t) => {
  const { app, zeilen } = await mitLog(t)
  const r = await anfrage(app, 'GET', '/api/v1/nur-im-test', { roh: true })
  assert.equal(r.status, 500)
  const fehler = zeilen.filter(z => z.includes('23514'))
  assert.equal(fehler.length, 1, 'Fehler steht im Log')
  assert.ok(fehler[0].includes('benutzer_anzeigename_check'), 'Name der Regel bleibt lesbar')
  assert.ok(!fehler[0].includes('Failing row') && !fehler[0].includes('scrypt$'), 'Zeileninhalt im Log')
})

test('Im Log steht das Muster der Route, nie die Adresse: weder Angaben im Pfad noch die Abfrage, auch nicht bei 404 und 403', async (t) => {
  const { app, zeilen } = await mitLog(t)
  assert.equal((await anfrage(app, 'GET', '/api/v1/tag/2026-12-24?bereich=zyklus', { roh: true })).status, 200)
  assert.equal((await anfrage(app, 'GET', '/api/v1/gibtsnicht/2026-12-24?bereich=zyklus', { roh: true })).status, 404)
  assert.equal((await anfrage(app, 'POST', '/api/v1/tag/2026-12-24?bereich=zyklus', { origin: 'https://fremd.example', roh: true })).status, 403)
  assert.equal((await anfrage(app, 'GET', '/api/v1/oidc/rueckruf?code=2026-12-24&state=zyklus', { roh: true })).status, 404)
  await anfrage(app, 'GET', '/2026-12-24/zyklus', { roh: true })
  assert.ok(zeilen.some(z => z.includes('/api/v1/tag/:tag')), 'Muster steht da')
  assert.deepEqual(zeilen.filter(z => /2026-12-24|zyklus/.test(z)), [])
})
