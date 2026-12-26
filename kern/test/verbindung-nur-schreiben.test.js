// Verbindung nur zum Schreiben bekommt keine Inhalte
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, neueId as uuid, INHALT, abgleichen, verbindungFreigeben } from './hilfe.js'

const notiz = (extra = {}) => INHALT.notizbuch({ zahl: 80, ...extra }), blatt = (stufe = 2) => INHALT.tagblatt({ stufe })

test('Verbindung nur zum Schreiben bekommt keine Inhalte', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const { app } = u
  const admin = await adminCookie(app)
  const { id: anna, cookie } = await konto(app, admin, 'anna')
  const v = await anfrage(app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'Waage', richtung: 'schreiben', benutzer: [anna] } })
  const vid = v.json.verbindung.id
  await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { aktiv: true } })
  await verbindungFreigeben(u.pool, anna, vid)
  const kopf = { authorization: 'Bearer ' + v.json.token }
  const senden = (aenderungen) => anfrage(app, 'POST', `/api/v1/verbindung/benutzer/${anna}/aenderungen`, { origin: null, kopf, daten: { seit: 0, aenderungen } })
  const ab = async (aenderungen) => { const r = await abgleichen(app, cookie, aenderungen); return { body: r.body, json: r } }

  await t.test('Richtung schreiben: Konflikt liefert keine Inhalte der Person', async () => {
    const m = uuid(), s = uuid()
    let r = await senden([{ tabelle: 'notizbuch', id: m, version_basis: null, daten: notiz(), geaendert_geraet: '2026-12-20T07:00:00.000Z' }, { tabelle: 'tagblatt', id: s, version_basis: null, daten: blatt(), geaendert_geraet: '2026-12-19T18:00:00.000Z' }])
    assert.deepEqual(r.json.ergebnisse.map(e => e.status), ['ok', 'ok'], r.body)
    const [v1, v2] = r.json.ergebnisse.map(e => e.zeile.version)
    r = await ab([{ tabelle: 'notizbuch', id: m, version_basis: v1, daten: notiz({ titel: 'GEHEIM-Titel', text: 'GEHEIM-Text', zahl: 77 }), geaendert_geraet: '2026-12-20T08:00:00.000Z' }, { tabelle: 'tagblatt', id: s, version_basis: v2, daten: blatt(4), geaendert_geraet: '2026-12-20T08:00:00.000Z' }])
    assert.deepEqual(r.json.ergebnisse.map(e => e.status), ['ok', 'ok'], r.body)
    const v = r.json.ergebnisse[0].zeile.version
    assert.equal((await anfrage(app, 'GET', `/api/v1/verbindung/benutzer/${anna}/aenderungen`, { origin: null, kopf })).status, 403, 'Lesen gesperrt')
    r = await senden([{ tabelle: 'notizbuch', id: m, version_basis: null, geloescht: true, geaendert_geraet: '2000-01-01T00:00:00Z' }, { tabelle: 'tagblatt', id: s, version_basis: null, geloescht: true, geaendert_geraet: '2000-01-01T00:00:00Z' }])
    assert.equal(r.json.ergebnisse[0].status, 'konflikt'); assert.equal(r.json.ergebnisse[0].gewinner, 'server')
    assert.equal(r.json.ergebnisse[0].zeile.version, v, 'Version bleibt für das nächste Schreiben bekannt')
    assert.ok(!r.body.includes('GEHEIM'), 'keine Inhalte: ' + r.body)
    // auch nach dem Übernehmen
    r = await senden([{ tabelle: 'notizbuch', id: m, version_basis: v, daten: notiz(), geaendert_geraet: '2026-12-21T07:00:00.000Z' }])
    assert.equal(r.json.ergebnisse[0].status, 'ok')
    assert.ok(!r.body.includes('GEHEIM'), 'keine Inhalte: ' + r.body)
  })

  await t.test('nach Umstellen von beide auf schreiben: früher bekannte Zeilen der App', async () => {
    await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'beide' } })
    const m = uuid()
    await ab([{ tabelle: 'notizbuch', id: m, version_basis: null, daten: notiz({ zahl: 90 }), geaendert_geraet: '2026-12-20T08:00:00.000Z' }])
    const bekannt = (await anfrage(app, 'GET', `/api/v1/verbindung/benutzer/${anna}/aenderungen`, { origin: null, kopf })).json.aenderungen.find(z => z.id === m)
    assert.ok(bekannt, 'ID aus der Zeit mit Leserecht')
    await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'schreiben' } })
    await ab([{ tabelle: 'notizbuch', id: m, version_basis: bekannt.version, daten: notiz({ zahl: 91, text: 'GEHEIM-später' }), geaendert_geraet: '2026-12-22T08:00:00.000Z' }])
    const r = await senden([{ tabelle: 'notizbuch', id: m, version_basis: null, geloescht: true, geaendert_geraet: '2000-01-01T00:00:00Z' }])
    assert.ok(!r.body.includes('GEHEIM'), 'keine Inhalte: ' + r.body)
  })

  await t.test('Richtung beide: Konflikt liefert die Zeile mit den freien Feldern', async () => {
    await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'beide' } })
    const m = uuid()
    await ab([{ tabelle: 'notizbuch', id: m, version_basis: null, daten: notiz({ zahl: 90 }), geaendert_geraet: '2026-12-20T08:00:00.000Z' }])
    const r = await senden([{ tabelle: 'notizbuch', id: m, version_basis: null, daten: notiz({ zahl: 70 }), geaendert_geraet: '2000-01-01T00:00:00Z' }])
    assert.equal(r.json.ergebnisse[0].status, 'konflikt'); assert.equal(r.json.ergebnisse[0].zeile.daten.zahl, 90); assert.ok(!('text' in r.json.ergebnisse[0].zeile.daten))
  })
})
