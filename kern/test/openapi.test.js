// Beschreibung der Schnittstelle: aus den Schemas der Routen, öffentlich unter /api/v1/openapi.json. Jede Route nennt ihr Recht.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage } from './hilfe.js'
import { RECHTE, bauen } from '../server/app.js'
import { fach as probe } from './probe/server/fach.js'

/** Plugin ohne eigenen Bereich (wie fastify-plugin). */
const fp = (fn) => Object.assign(fn, { [Symbol.for('skip-override')]: true })

test('OpenAPI: vollständig, eindeutig, öffentlich', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const r = await anfrage(u.app, 'GET', '/api/v1/openapi.json', { origin: null })
  assert.equal(r.status, 200)
  const d = r.json
  assert.equal(d.openapi, '3.1.1')
  const ops = Object.entries(d.paths).flatMap(([p, o]) => Object.entries(o).map(([m, x]) => ({ p, m, ...x })))
  assert.ok(ops.length > 30, 'alle Routen')
  assert.equal(new Set(ops.map(o => o.operationId)).size, ops.length, 'operationId eindeutig')
  // Jede Route der API steht drin
  for (const rt of u.app.routen.filter(x => x.url.startsWith('/api/v1/'))) {
    for (const m of [].concat(rt.method).filter(x => x !== 'HEAD')) assert.ok(d.paths[rt.url.slice(7).replace(/:(\w+)/g, '{$1}')]?.[m.toLowerCase()], m + ' ' + rt.url)
  }
  // Rechte und Sicherheit
  const v = d.paths['/verbindung/benutzer/{id}/aenderungen']
  assert.deepEqual(v.get.security, [{ token: [] }]); assert.ok(v.post.summary && v.post.requestBody)
  assert.deepEqual(d.paths['/verbindungen'].get.security, [{ sitzung: [] }]); assert.equal(d.paths['/verbindungen'].get['x-recht'], 'admin')
  assert.deepEqual(d.paths['/gesundheit'].get.security, [])
  // Alle Verweise lösen sich auf
  const refs = [...JSON.stringify(d).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map(m => m[1])
  for (const n of refs) assert.ok(d.components.schemas[n], n)
  assert.ok(d.components.schemas.notizbuch.properties.fertig_am)
  assert.ok(d.paths['/probe'], 'auch die Routen des Fachs')
})

test('Eine Route ohne oder mit unbekanntem Recht lässt den Server nicht starten, auch außerhalb von /api/', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const start = (fn) => bauen(u.e, u.pool, { ...probe, module: [fn] }, { logger: false })
  await assert.rejects(start(async (app) => { app.get('/ohne', async () => 1) }), /config\.recht fehlt/)
  await assert.rejects(start(async (app) => { app.get('/falsch', { config: { recht: 'jeder' } }, async () => 1) }), /unbekannt \(jeder\)/)
  await assert.rejects(start(fp(async (app) => { app.get('/mcp', async () => 1) })), /\/mcp: config\.recht fehlt/)
  assert.ok(u.app.routen.length > 30 && u.app.routen.every(r => RECHTE.includes(r.config.recht)))
  // Routen mit Pflicht zur Anmeldung antworten ohne sie nie mit Inhalt
  for (const r of u.app.routen.filter(r => ['angemeldet', 'admin'].includes(r.config.recht))) for (const m of [].concat(r.method)) {
    const a = await u.app.inject({ method: m, url: r.url.replace(/:\w+/g, '019b0000-0000-7000-8000-000000000001'), headers: { origin: u.e.url }, ...(['GET', 'HEAD'].includes(m) ? {} : { payload: {} }) })
    assert.equal(a.statusCode, 401, m + ' ' + r.url)
  }
})
