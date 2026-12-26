// App-Dateien sind öffentlich: Sie fragen die Datenbank nicht und kommen auch, wenn sie gerade fehlt.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adminCookie, umgebung } from './hilfe.js'

test('Dateien lesen keine Sitzung; die API liest sie weiter bei jeder Anfrage', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const cookie = await adminCookie(u.app)
  const echt = u.pool.query
  t.after(() => { u.pool.query = echt })
  const holen = (url) => u.app.inject({ method: 'GET', url, headers: { cookie } })
  u.pool.query = async () => { throw new Error('Datenbank nicht erreichbar') }
  for (const url of ['/', '/sw.js', '/icon.svg', '/manifest.webmanifest', '/notizen/irgendwas']) {
    const r = await holen(url)
    assert.equal(r.statusCode, 200, url)
    assert.equal(r.headers['set-cookie'], undefined, url)
  }
  assert.equal((await holen('/api/v1/ich')).statusCode, 500)
  let abfragen = 0
  u.pool.query = function (...a) { abfragen++; return echt.apply(this, a) }
  assert.equal((await holen('/api/v1/ich')).statusCode, 200)
  assert.ok(abfragen >= 1)
  assert.equal((await u.app.inject({ method: 'GET', url: '/api/v1/ich' })).statusCode, 401, 'ohne Cookie keine Auskunft')
})
