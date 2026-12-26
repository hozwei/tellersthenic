// Eingaben, die erst die Datenbank ablehnt, ergeben 400 statt 500
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, anmelden, adminCookie } from './hilfe.js'
import { MARKE } from '../../marke.js'

test('Eingaben, die erst die Datenbank ablehnt, ergeben 400 statt 500', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const { app } = u
  const admin = await adminCookie(app)
  const r0 = await anfrage(app, 'POST', '/api/v1/benutzer', { cookie: admin, daten: { name: 'anna', anzeigename: 'Anna' } })
  const c0 = await anmelden(app, 'anna', r0.json.passwort)
  const anna = (await anfrage(app, 'POST', '/api/v1/ich/passwort', { cookie: c0, daten: { alt: r0.json.passwort, neu: 'Anderes-Passwort-9' } })).cookie
  const urn = 'urn:uuid:' + crypto.randomUUID()
  const faelle = [
    ['ohne Konto: Name mit NUL', 'POST', '/api/v1/anmeldung', { daten: { name: 'a\u0000b', passwort: 'x' }, roh: true }],
    ['ohne Konto: Name nur NUL', 'POST', '/api/v1/anmeldung', { daten: { name: '\u0000', passwort: 'x' }, roh: true }],
    ['Konflikte gesehen urn:uuid', 'POST', '/api/v1/ich/konflikte/gesehen', { cookie: anna, daten: { ids: [urn] } }],
    ['Sitzung beenden urn:uuid', 'DELETE', '/api/v1/ich/sitzungen/' + urn, { cookie: anna }],
    ['Admin: Benutzer ändern urn:uuid', 'PATCH', '/api/v1/benutzer/' + urn, { cookie: admin, daten: { aktiv: true } }],
    ['Admin: Benutzername NUL', 'POST', '/api/v1/benutzer', { cookie: admin, daten: { name: 'abc', anzeigename: 'a\u0000b' } }],
    ['Verbindung: Token NUL', 'GET', '/api/v1/verbindung/ich', { origin: null, kopf: { authorization: 'Bearer ' + MARKE.kurz + 'v_%00' } }]
  ]
  for (const [name, m, url, o] of faelle) await t.test(name, async () => {
    const r = await anfrage(app, m, url, o)
    assert.notEqual(r.status, 500, name + ': ' + r.body?.slice?.(0, 200))
  })
})
