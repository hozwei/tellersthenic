// Eine Person kann die anderen nicht ausbremsen, große Antworten sind begrenzt.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import pg from 'pg'
import { umgebung, anfrage, adminCookie, konto, korb, neueId, INHALT, URL_APP } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'

const schlaf = (ms) => new Promise(r => setTimeout(r, ms))
const hoechstens = (p, ms) => Promise.race([p, schlaf(ms).then(() => null)])
let u, admin, nr = 0
const api = (methode, pfad, cookie, daten) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie, daten })
const person = async () => { const name = 'person' + (++nr); return { name, ...(await konto(u.app, admin, name)) } }
/** Ein Korb, der schreiben will und nichts ändert. */
const LEER = () => korb([], [{ tabelle: 'kasten', id: neueId(), geloescht: true }])
/** Eigene Verbindung (außerhalb des Pools der App). */
async function neben(fn) {
  const c = new pg.Client(u.e.db); await c.connect()
  try { return await fn(c) } finally { await c.end() }
}
const sperren = (c, id) => c.query(`SELECT pg_advisory_lock(hashtextextended('abgleich:' || $1::text, 0))`, [id])
before(async () => { u = await umgebung(); admin = await adminCookie(u.app) })
after(async () => { await u?.ende() })

test('viele Anfragen einer Person belegen den Datenbank-Pool nicht', async () => {
  const a = await person(), b = await person()
  await neben(async (c) => {
    await sperren(c, a.id)
    const laeufe = Array.from({ length: 12 }, () => api('POST', '/abgleich', a.cookie, LEER()))
    await schlaf(300)
    const andere = await hoechstens(api('GET', '/ich', b.cookie), 2000)
    await c.query('SELECT pg_advisory_unlock_all()')
    const status = (await Promise.all(laeufe)).map(r => r.status)
    assert.equal(andere?.status, 200, 'eine andere Person bekommt keine Antwort, solange A wartet')
    assert.ok(status.includes(200) && status.every(s => s === 200 || s === 429), String(status))
  })
  assert.equal((await api('POST', '/abgleich', a.cookie, LEER())).status, 200, 'danach geht es weiter')
})

test('höchstens sechs Abgleiche je Person zugleich (laufend, wartend oder noch nicht gelesen)', async () => {
  const a = await person(), zeit = new Date().toISOString()
  await neben(async (c) => {
    await sperren(c, a.id)
    const fertig = []
    const laeufe = Array.from({ length: 9 }, () => api('POST', '/abgleich', a.cookie, korb([], [{ tabelle: 'notizbuch', id: neueId(), geaendert_geraet: zeit, daten: INHALT.notizbuch({ text: 'x'.repeat(400) }) }])).then(r => { fertig.push(r.status); return r }))
    await schlaf(400)
    assert.deepEqual(fertig, [429, 429, 429], 'ab der siebten sofort abgewiesen')
    await c.query('SELECT pg_advisory_unlock_all()')
    assert.deepEqual((await Promise.all(laeufe)).map(r => r.status).sort(), [200, 200, 200, 200, 200, 200, 429, 429, 429])
  })
  await schlaf(20)
  assert.equal((await api('POST', '/abgleich', a.cookie, LEER())).status, 200, 'danach wieder frei')
})

test('wer die Antwort nicht liest, bekommt keine weiteren (echte Verbindung)', async (t) => {
  // Eine Seite über 4 MB passte sonst ganz in die Puffer des Kernels und gälte sofort als abgegeben
  const vorher = GRENZEN.seiteByte; GRENZEN.seiteByte = 20e6; t.after(() => { GRENZEN.seiteByte = vorher })
  const a = await person()
  await u.pool.query(`INSERT INTO kasten (id, benutzer_id, name) SELECT gen_random_uuid(), $1, repeat('ü', 60) FROM generate_series(1, 1000)`, [a.id])
  await u.pool.query('ALTER TABLE kasten DROP CONSTRAINT kasten_name_check')
  await u.pool.query(`UPDATE kasten SET name = repeat('x', 12000) WHERE benutzer_id = $1`, [a.id])
  const adresse = await u.app.listen({ port: 0, host: '127.0.0.1' })
  const hole = () => new Promise((ok, f) => {
    const req = http.request(adresse + '/api/v1/abgleich', { method: 'POST', agent: false, headers: { cookie: a.cookie, origin: URL_APP, 'content-type': 'application/json' } }, res => { res.on('error', () => {}); ok({ status: res.statusCode, zu: () => req.destroy() }) })
    req.on('error', f); req.end(JSON.stringify(korb([{ strom: 'ich:' + a.id, seit: 0 }])))
  })
  const offen = []
  for (let i = 0; i < 8; i++) offen.push(await hole())
  const status = offen.map(x => x.status)
  for (const x of offen) x.zu()
  assert.deepEqual(status, [200, 200, 200, 200, 200, 200, 429, 429])
  await schlaf(200)
  const r = await hole(); r.zu()
  assert.equal(r.status, 200, 'nach dem Trennen wieder frei')
})

test('urn:uuid führt nicht zu 500', async () => {
  const a = await person(), urn = 'urn:uuid:' + neueId()
  assert.equal((await api('PATCH', '/benutzer/' + urn, admin, { aktiv: false })).status, 400)
  assert.equal((await api('POST', '/ich/konflikte/gesehen', a.cookie, { ids: [urn] })).status, 400)
  assert.equal((await api('POST', '/abgleich', a.cookie, korb([], [{ tabelle: 'kasten', id: urn, daten: INHALT.kasten() }]))).status, 400)
})

test('nach dem Löschen einer Person steht ihr Name nicht mehr im Protokoll', async () => {
  const a = await person()
  assert.equal((await api('DELETE', '/benutzer/' + a.id, admin)).status, 204)
  const { rows: [p] } = await u.pool.query(`SELECT ziel, angaben FROM protokoll WHERE aktion = 'benutzer.geloescht' ORDER BY id DESC LIMIT 1`)
  assert.equal(p.ziel, a.id)
  const { rows: [n] } = await u.pool.query(`SELECT count(*)::int AS n FROM protokoll WHERE angaben::text LIKE '%' || $1 || '%'`, [a.name])
  assert.equal(n.n, 0)
})
