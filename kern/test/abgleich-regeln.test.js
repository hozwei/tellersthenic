// Zusammenspiel der Eigenschaften einer Tabelle: vereinigen mit pruefen und Schema, schluessel mit pruefen, gerundete Zahlen, danach beim Aufräumen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, abgleichen, neueId, INHALT, uhrVor } from './hilfe.js'
import { fach as probe } from './probe/server/fach.js'
import { aufraeumen } from '../server/aufbewahrung.js'

const z = (s) => new Date(Date.parse('2026-12-20T10:00:00Z') + s * 1000).toISOString()
const T = probe.tabellen
/** Umgebung, in der einzelne Tabellen der Probe weitere Eigenschaften haben. */
async function mit(t, mehr) {
  const u = await umgebung({}, { fach: { tabellen: Object.fromEntries(Object.entries(T).map(([n, d]) => [n, { ...d, ...mehr[n] }])) } })
  t.after(() => u.ende())
  const cookie = await adminCookie(u.app), id = (await anfrage(u.app, 'GET', '/api/v1/ich', { cookie })).json.id
  const konflikte = async () => (await anfrage(u.app, 'GET', '/api/v1/ich/konflikte', { cookie })).json
  return { ...u, cookie, id, konflikte, ab: (l, o) => abgleichen(u.app, cookie, l, o) }
}
const kurz = (e) => [e.fehler ?? e.status, e.gewinner]

test('Vereinigen: Passt das Ergebnis nicht zu Schema oder Regeln, gilt die Fassung des Gewinners, die andere ist ein Konflikt', async (t) => {
  const { ab, id, konflikte, pool } = await mit(t, { vorliebe: { pruefen: (d) => (d.worte.includes('A') && d.worte.includes('B') ? { ablehnen: 'abgleich.schema' } : d.worte.includes('C') && d.worte.includes('D') ? { uebergehen: true } : undefined) } })
  const v0 = (await ab([])).aenderungen.find(x => x.tabelle === 'vorliebe').version, viele = (x) => Array.from({ length: 40 }, (_, i) => x + String(i).padStart(2, '0'))
  let v = v0, zeit = 0
  const senden = async (worte, basis, s) => (await ab([{ tabelle: 'vorliebe', id, version_basis: basis, daten: INHALT.vorliebe({ worte }), geaendert_geraet: z(s) }])).ergebnisse[0]
  for (const [was, x, y] of [['Liste zu lang', viele('x'), viele('y')], ['ablehnen', ['A'], ['B']], ['übergehen', ['C'], ['D']]]) for (const geraetGewinnt of [true, false]) {
    await pool.query('DELETE FROM abgleich_konflikt')
    zeit += 100
    const erste = await senden(x, v, zeit); assert.equal(erste.status, 'ok', was)
    const r = await senden(y, v0, zeit + (geraetGewinnt ? 1 : -1)), name = `${was}, ${geraetGewinnt ? 'Gerät' : 'Server'} gewinnt`
    assert.deepEqual(kurz(r), ['konflikt', geraetGewinnt ? 'geraet' : 'server'], name)
    assert.deepEqual(r.zeile.daten.worte, geraetGewinnt ? y : x, name)
    assert.deepEqual((await konflikte()).map(k => k.unterlegen.worte), [geraetGewinnt ? x : y], name + ': die andere bleibt erhalten')
    v = r.zeile.version
    const weiter = await senden(r.zeile.daten.worte.slice(1), v, zeit + 2); assert.equal(weiter.status, 'ok', name + ': weiter änderbar'); v = weiter.zeile.version
  }
})

test('Vereinigen läuft durch pruefen: Nachgezogene Felder gelten auch in der vereinigten Fassung, gleich wer gewinnt', async (t) => {
  const { ab, id } = await mit(t, { vorliebe: { pruefen: (d) => { d.farbe = d.worte.length + ' Worte' } } })
  const v0 = (await ab([])).aenderungen.find(x => x.tabelle === 'vorliebe').version
  const senden = async (worte, basis, s) => (await ab([{ tabelle: 'vorliebe', id, version_basis: basis, daten: INHALT.vorliebe({ worte }), geaendert_geraet: z(s) }])).ergebnisse[0].zeile.daten
  assert.equal((await senden(['a'], v0, 100)).farbe, '1 Worte')
  assert.equal((await senden(['b'], v0, 200)).farbe, '2 Worte'); assert.equal((await senden(['c'], v0, 50)).farbe, '3 Worte')
})

test('Vereinigt der Server in seine eigene Fassung, zählt der Zuwachs gegen die Grenze und danach läuft', async (t) => {
  const gerufen = []
  const { ab, id, fach } = await mit(t, { vorliebe: { danach: async (c, l) => { gerufen.push(l.map(x => [x.alt?.worte.length ?? null, x.neu.worte.length])) } } })
  const v0 = (await ab([])).aenderungen.find(x => x.tabelle === 'vorliebe').version, senden = async (worte, s) => (await ab([{ tabelle: 'vorliebe', id, version_basis: v0, daten: INHALT.vorliebe({ worte }), geaendert_geraet: z(s) }])).ergebnisse[0]
  await senden(['a'], 100); gerufen.length = 0
  await senden(['b'], 50); assert.deepEqual(gerufen, [[[1, 2]]])
  fach.abgleich.tabellen.get('vorliebe').grenze.byte = 30
  assert.equal((await senden(['c'.repeat(50)], 40)).fehler, 'abgleich.grenze')
})

test('Zieht pruefen den Schlüssel nach, trifft der Eintrag die Zeile dazu; ein belegter Schlüssel betrifft nur seinen Eintrag', async (t) => {
  const { ab, pool, id } = await mit(t, { tagblatt: { pruefen: (d) => { if (d.datum === '2026-12-06') d.datum = '2026-12-05'; if (d.stufe === 4) d.datum = d.datum === '2026-12-10' ? '2026-12-11' : '2026-12-10' } } })
  const blatt = (datum, stufe, s) => ({ tabelle: 'tagblatt', id: neueId(), daten: INHALT.tagblatt({ datum, stufe }), geaendert_geraet: z(s) })
  const a = (await ab([blatt('2026-12-05', 1, 0)])).ergebnisse[0].zeile
  let r = await ab([blatt('2026-12-06', 3, 10), { tabelle: 'kasten', id: neueId(), daten: INHALT.kasten() }])
  assert.equal(r.status, 200, r.body); assert.deepEqual(r.ergebnisse.map(e => e.status), ['konflikt', 'ok'])
  assert.deepEqual([r.ergebnisse[0].zeile.id, r.ergebnisse[0].zeile.daten], [a.id, { datum: '2026-12-05', stufe: 3 }])
  assert.equal((await ab([blatt('2026-12-06', 2, 0)])).ergebnisse[0].zeile.id, a.id)
  // Greift die Suche nicht (hier: ein Eindeutigkeitsindex, von dem die Beschreibung nichts weiß), wird nur der Eintrag abgelehnt
  await pool.query('CREATE UNIQUE INDEX probe_name ON kasten (benutzer_id, name)')
  r = await ab([{ tabelle: 'kasten', id: neueId(), daten: INHALT.kasten() }, { tabelle: 'kasten', id: neueId(), daten: INHALT.kasten({ name: 'anders' }) }])
  assert.deepEqual([r.status, r.ergebnisse.map(e => e.fehler ?? e.status)], [200, ['abgleich.schluessel', 'ok']])
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tagblatt WHERE benutzer_id = $1', [id])).rows[0].n, 1)
})

test('Gerundete Zahlen: Zweimal gesendet ist kein Konflikt; Kennungen nur in Kleinbuchstaben; ein Eintrag ist begrenzt', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const c = await adminCookie(u.app)
  for (const zahl of [1.23456, 0.0005, -2.0005, 1.005, 0.1 + 0.2]) {
    const e = [{ tabelle: 'notizbuch', id: neueId(), daten: INHALT.notizbuch({ zahl }), geaendert_geraet: z(0) }], a = (await abgleichen(u.app, c, e)).ergebnisse[0], r = await abgleichen(u.app, c, e)
    assert.deepEqual([a.status, r.ergebnisse[0].status, r.konflikte, r.ergebnisse[0].zeile.version], ['ok', 'ok', 0, a.zeile.version], String(zahl))
  }
  const kasten = '019b0000-0000-7000-8000-00000000abcd'
  const r = await abgleichen(u.app, c, [{ tabelle: 'kasten', id: kasten, daten: INHALT.kasten() }, { tabelle: 'ding', id: neueId(), daten: INHALT.ding(kasten.toUpperCase()) }])
  assert.deepEqual(r.ergebnisse.map(e => e.fehler ?? e.status), ['ok', 'abgleich.schema'])
  assert.equal((await abgleichen(u.app, c, [{ tabelle: 'kasten', id: kasten.toUpperCase(), daten: INHALT.kasten() }])).status, 400)
})

test('Aufräumen: danach läuft für verwaiste Zeilen; eine gelöschte Zeile mit fester Kennung bleibt', async (t) => {
  const gerufen = []
  const { ab, id, pool, fach } = await mit(t, { ding: { danach: async (c, l, k) => { gerufen.push([k.person, k.herkunft, l.map(x => [!!x.alt?.geloescht_am, !!x.neu.geloescht_am])]) } } })
  const kasten = neueId(), r = await ab([{ tabelle: 'kasten', id: kasten, daten: INHALT.kasten() }, { tabelle: 'ding', id: neueId(), daten: INHALT.ding(kasten) }])
  const v = r.aenderungen.find(x => x.tabelle === 'vorliebe').version
  await ab([{ tabelle: 'kasten', id: kasten, geloescht: true, version_basis: r.ergebnisse[0].zeile.version }, { tabelle: 'vorliebe', id, geloescht: true, version_basis: v }])
  gerufen.length = 0
  assert.equal((await aufraeumen(pool, fach, `now() + interval '31 days'`)).verwaist, 1)
  assert.deepEqual(gerufen, [[id, 'server', [[false, true]]]])
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM vorliebe WHERE id = $1 AND geloescht_am IS NOT NULL', [id])).rows[0].n, 1)
})

test('Konto löschen wartet auf einen laufenden Abgleich der Person; ein danach wartender legt nichts mehr an', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, chef = await adminCookie(app), x = await konto(app, chef, 'xaver'), s = await pool.connect()
  try {
    await s.query('BEGIN'); await s.query(`SELECT pg_advisory_xact_lock(hashtextextended('abgleich:' || $1::text, 0))`, [x.id])
    let weg = false
    const loeschen = anfrage(app, 'DELETE', '/api/v1/benutzer/' + x.id, { cookie: chef }).then(r => { weg = true; return r })
    await new Promise(r => setTimeout(r, 300))
    const spaet = abgleichen(app, x.cookie, [{ tabelle: 'kasten', id: neueId(), daten: INHALT.kasten() }])
    await new Promise(r => setTimeout(r, 300))
    assert.equal(weg, false, 'wartet auf die Sperre')
    await s.query('COMMIT')
    assert.equal((await loeschen).status, 204); const r = await spaet
    assert.ok(r.status === 401 || r.ergebnisse.every(e => e.status === 'abgelehnt'), r.body)
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM kasten')).rows[0].n, 0)
  } finally { s.release() }
})

test('Anmeldung mit Passwort macht die Sitzung frisch', async (t) => {
  const u = await umgebung(); t.after(() => u.ende()); uhrVor()
  await adminCookie(u.app)
  assert.deepEqual((await u.pool.query(`SELECT DISTINCT art, frisch_am > now() - interval '1 minute' AS frisch FROM sitzung`)).rows, [{ art: 'lokal', frisch: true }])
})
