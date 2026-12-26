// Störungen und Überschneidungen zwischen Gerät und echtem Server: Was am Ende in der Datenbank steht.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { INHALT, neueId, schnellesKonto, umgebung } from './hilfe.js'
import { a, f, g, geraet, ruhe, s, tag } from './geraete.js'
let u, anna, a1, a2, haken = null
before(async () => {
  u = await umgebung(); anna = await schnellesKonto(u, 'anna')
  globalThis.fetch = async (url, o = {}) => {
    const b = o.body ? JSON.parse(o.body) : {}
    const vor = await haken?.(b, false); if (vor) return vor
    const r = await u.app.inject({ method: o.method, url, headers: { origin: 'http://app.test', cookie: anna.cookie, ...o.headers }, payload: o.body })
    await haken?.(b, true)
    return new Response(r.statusCode === 204 ? null : r.rawPayload, { status: r.statusCode, headers: { 'content-type': r.headers['content-type'] || '' } })
  }
  a1 = geraet(anna.id); a2 = geraet(anna.id)
})
after(async () => { a.anhalten(); s.schliessen(); await u.ende() })
afterEach(() => { haken = null })
const ab = async (x) => { if (x) await x.wechseln(); await a.abgleichen(); assert.equal(a.zustand.fehler, null) }
const q = async (sql, w) => (await u.pool.query(sql, w)).rows
const konflikte = async () => (await q('SELECT count(*)::int AS n FROM abgleich_konflikt'))[0].n
const fuenf = () => Response.json({ fehler: 'fehler.intern', meldung: 'x' }, { status: 500 })

test('Schalter aus mit Verwerfen während des dritten 500: Das Verworfene kommt nicht auf den Server', async () => {
  await ab(a1); await g.empfindlichEinschalten(); await ab()
  await f.speichern('geheimnis', neueId(), INHALT.geheimnis({ datum: tag() })); await f.speichern('geheimnis', neueId(), INHALT.geheimnis({ datum: tag(-1) }))
  let n = 0
  haken = async (b, danach) => { if (danach || !b.aenderungen?.length || n >= 3) return null; if (++n === 3) await g.empfindlichAusschalten({ verwerfen: await g.empfindlichOffenes() }); return fuenf() }
  for (let i = 0; i < 4; i++) await a.abgleichen()
  assert.deepEqual([(await q('SELECT * FROM geheimnis')).length, /geheimnis/.test(a1.alles())], [0, false])
})
test('Rückgängig nach verlorenem Löschen: Die Fassung des anderen Geräts bleibt oder steht im Konflikt', async () => {
  const k = neueId(); await ab(a1); await f.speichern('kasten', k, INHALT.kasten({ name: 'eins' })); await ab(); await ab(a2)
  await a1.wechseln(); const weg = await f.loeschen('kasten', k); await ruhe(10)
  await a2.wechseln(); await f.aendern('kasten', k, { name: 'vom Handy' }); await ab()
  await ab(a1); assert.equal((await s.holen('kasten', k)).daten.name, 'vom Handy')
  await q('DELETE FROM abgleich_konflikt'); await f.rueckgaengig(weg); await ab()
  const [z] = await q('SELECT name FROM kasten WHERE id = $1', [k]); assert.ok(z.name === 'vom Handy' || await konflikte() > 0, `Server: ${z.name}, Konflikte: ${await konflikte()}`)
})
test('Formular, während die Zeile anderswo gelöscht, wiederhergestellt und geändert wird', async () => {
  const k = neueId(); await ab(a1); await f.speichern('kasten', k, INHALT.kasten({ name: 'eins' })); await ab(); const basis = s.standVon(await s.holen('kasten', k)); basis.rev = 0
  await ab(a2); const basis2 = s.standVon(await s.holen('kasten', k))
  await a1.wechseln(); const weg = await f.loeschen('kasten', k); await ab(); await ab(a2)
  await a1.wechseln(); await f.rueckgaengig(weg); await f.aendern('kasten', k, { name: 'neu vom ersten' }); await ab(); await ab(a2)
  await q('DELETE FROM abgleich_konflikt'); await f.speichern('kasten', k, INHALT.kasten({ name: 'Formular' }), { basis: basis2 }); await ab()
  assert.equal(await konflikte(), 1, 'still überschrieben')
})
test('Der Server übergeht die gesendete Fassung (ok mit seiner Zeile), inzwischen steht hier etwas Neueres: kein stilles Überschreiben', async () => {
  const k = neueId(), d = tag(); await ab(a1); await f.speichern('notizbuch', k, INHALT.notizbuch({ datum: d, titel: 'eins' })); await ab(); await ab(a2)
  await a1.wechseln(); await f.aendern('notizbuch', k, { titel: 'vom ersten' }); await ab()
  await a2.wechseln(); await q('DELETE FROM abgleich_konflikt'); await f.aendern('notizbuch', k, { titel: 'Übergehen' })
  let einmal = false
  haken = async (b, danach) => { if (danach && b.aenderungen?.length && !einmal) { einmal = true; await f.aendern('notizbuch', k, { titel: 'neuer' }) } }
  await ab(); assert.equal((await q('SELECT titel FROM notizbuch WHERE id = $1', [k]))[0].titel, 'neuer')
  assert.equal(await konflikte(), 1, '„vom ersten“ ist nirgends mehr')
})
test('Datenbank kurz weg: Der Server antwortet 503, und kein Eintrag bekommt die Schuld', async () => {
  const k = neueId(); await ab(a1); await f.speichern('kasten', k, INHALT.kasten({ name: 'x' }))
  const echt = u.pool.connect, echtq = u.pool.query, weg = () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })); let status = []
  const vorher = globalThis.fetch; globalThis.fetch = async (...x) => { const r = await vorher(...x); status.push(r.status); return r }
  u.pool.connect = weg; u.pool.query = weg
  try { for (let i = 0; i < 3; i++) await a.abgleichen() } finally { u.pool.connect = echt; u.pool.query = echtq }
  await a.abgleichen(); globalThis.fetch = vorher
  assert.deepEqual([(await s.korb()).length, status.slice(0, 3)], [0, [503, 503, 503]], `Antworten ${status}, wartet ${JSON.stringify(a1.meta('wartet'))}`)
})
