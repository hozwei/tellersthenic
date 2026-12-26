// Schreibanfragen einer Person warten an ihrer Sperre, ohne die Verbindungen zur Datenbank für alle zu belegen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { umgebung, anfrage, adminCookie, konto, korb, neueId } from './hilfe.js'

const frist = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r({ status: 'keine Antwort in ' + ms + ' ms' }), ms).unref())])

test('Sperre je Person: andere kommen weiter dran', async (t) => {
  const u = await umgebung()
  const halter = new pg.Client({ ...u.e.db, database: u.db.name })
  t.after(async () => { await halter.end(); await u.ende() })
  const { app } = u, admin = await adminCookie(app), anna = await konto(app, admin, 'anna'), bert = await konto(app, admin, 'bert')
  const vb = await anfrage(app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'App', richtung: 'beide', benutzer: [anna.id] } })
  await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + vb.json.verbindung.id, { cookie: admin, daten: { aktiv: true } })
  const token = { authorization: 'Bearer ' + vb.json.token }
  const wege = {
    'POST /abgleich': () => anfrage(app, 'POST', '/api/v1/abgleich', { cookie: anna.cookie, daten: korb([], [{ tabelle: 'kasten', id: neueId(), geloescht: true }]) }),
    'GET /verbindung/…/aenderungen': () => anfrage(app, 'GET', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, { origin: null, kopf: token }),
    'POST /verbindung/…/aenderungen': () => anfrage(app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, { origin: null, kopf: token, daten: { aenderungen: [{ tabelle: 'tagblatt', id: neueId(), geloescht: true }] } })
  }
  // Eine lange Schreibanfrage derselben Person: Sperre der Person von außen gehalten
  await halter.connect()
  for (const [name, los] of Object.entries(wege)) await t.test(name, async () => {
    await halter.query(`SELECT pg_advisory_lock(hashtextextended('abgleich:' || $1::text, 0))`, [anna.id])
    let gesund, ich, laeufe
    try {
      laeufe = Array.from({ length: 20 }, los)
      await new Promise(r => setTimeout(r, 500))
      ;[gesund, ich] = await Promise.all([frist(anfrage(app, 'GET', '/api/v1/gesundheit'), 3000), frist(anfrage(app, 'GET', '/api/v1/ich', { cookie: bert.cookie }), 3000)])
    } finally { await halter.query(`SELECT pg_advisory_unlock(hashtextextended('abgleich:' || $1::text, 0))`, [anna.id]) }
    const zahl = Object.fromEntries(Object.entries(Object.groupBy((await Promise.all(laeufe)).map(r => r.status), s => s)).map(([s, l]) => [s, l.length]))
    assert.equal(gesund.status, 200, 'Gesundheit antwortet')
    assert.equal(ich.status, 200, 'andere Person bekommt eine Antwort')
    assert.ok((zahl[200] || 0) >= 6 && Object.keys(zahl).every(s => ['200', '429'].includes(s)), JSON.stringify(zahl))
  })
})
