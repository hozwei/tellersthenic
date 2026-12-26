// Verbindungen: Verwaltung durch Admins, Token nur einmal, ab Werk aus, Rechte je Richtung und Person,
// Lesen und Schreiben über Änderungsnummern, Herkunft verbindung:<id>, Konflikte wie im Abgleich, Protokoll, Ratenbegrenzung.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, neueId as uuid, INHALT, abgleichen, verbindungFreigeben} from './hilfe.js'
import { besitzerSperre } from '../server/sperren.js'
import { MARKE } from '../../marke.js'

const bearer = (token) => ({ authorization: 'Bearer ' + token })
/** Anfrage der anderen App: ohne Origin, ohne Cookie. */
const von = (app, methode, url, token, daten) => anfrage(app, methode, url, { origin: null, kopf: token ? bearer(token) : {}, daten })
/** Eine Notiz: Die Verbindung darf laut Probe-Fach datum, titel und zahl lesen, text und fertig_am nie. */
const notiz = (zahl, extra = {}) => INHALT.notizbuch({ zahl, ...extra })

test('Verbindungen: Verwaltung, Rechte, Lesen und Schreiben, Protokoll', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const admin = await adminCookie(u.app)
  const anna = await konto(u.app, admin, 'anna'), bert = await konto(u.app, admin, 'bert')
  const abgleich = async (wer, seit, aenderungen) => { const a = await abgleichen(u.app, wer.cookie, aenderungen, { seit }); return { status: a.status, body: a.body, json: a } }

  // Ab Werk: keine Verbindung; nur Admins verwalten
  assert.deepEqual((await anfrage(u.app, 'GET', '/api/v1/verbindungen', { cookie: admin })).json, [])
  assert.equal((await anfrage(u.app, 'GET', '/api/v1/verbindungen', { cookie: anna.cookie })).status, 403)
  assert.equal((await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: anna.cookie, daten: { name: 'x' } })).status, 403)

  // Anlegen: Token genau einmal, ausgeschaltet, nur der Anfang ist später sichtbar
  let r = await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'Andere App', richtung: 'beide', benutzer: [anna.id] } })
  assert.equal(r.status, 201, r.body)
  const token = r.json.token, vid = r.json.verbindung.id
  assert.match(token, new RegExp(`^${MARKE.kurz}v_[A-Za-z0-9_-]{43}$`))
  assert.equal(r.json.verbindung.aktiv, false, 'ab Werk aus')
  assert.ok(token.startsWith(r.json.verbindung.token_anfang))
  assert.deepEqual(r.json.verbindung.benutzer.map(b => b.name), ['anna'])
  const liste = await anfrage(u.app, 'GET', '/api/v1/verbindungen', { cookie: admin })
  assert.ok(!liste.body.includes(token), 'Token nie wieder sichtbar')
  const { rows: [gespeichert] } = await u.pool.query('SELECT token_hash FROM verbindung WHERE id = $1', [vid])
  assert.equal(gespeichert.token_hash.length, 32, 'nur SHA-256 gespeichert')
  assert.equal((await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'Andere App' } })).status, 409, 'Name eindeutig')
  assert.equal((await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'Y', benutzer: [uuid()] } })).status, 400, 'unbekannte Person')

  // Ausgeschaltet: Token gilt nicht
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', token)).status, 401)
  r = await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { aktiv: true } })
  assert.equal(r.status, 200); assert.equal(r.json.aktiv, true)
  // Zugeordnet und eingeschaltet genügt nicht: Ohne Freigabe der Person geht nichts hinaus und nichts hinein
  r = await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token); assert.deepEqual([r.status, r.json.aenderungen], [200, []])
  assert.equal((await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [{ tabelle: 'tagblatt', id: uuid(), daten: INHALT.tagblatt() }] })).json.ergebnisse[0].fehler, 'abgleich.fremd')
  await verbindungFreigeben(u.pool, anna.id, vid)

  // Anmeldung nur mit gültigem Token; Cookie zählt nicht; keine Herkunftsprüfung nötig
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', null)).status, 401)
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', MARKE.kurz + 'v_' + 'A'.repeat(43))).status, 401)
  assert.equal((await anfrage(u.app, 'GET', '/api/v1/verbindung/ich', { cookie: admin })).status, 401, 'Sitzung reicht nicht')
  r = await von(u.app, 'GET', '/api/v1/verbindung/ich', token)
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.benutzer.map(b => b.name), ['anna'])
  assert.deepEqual([r.json.lesen, r.json.schreiben], [['notizbuch', 'tagblatt', 'summe'], ['notizbuch', 'tagblatt']])

  // Die Person sieht im Profil, welche Verbindungen ihre Daten haben
  assert.deepEqual((await anfrage(u.app, 'GET', '/api/v1/ich/verbindungen', { cookie: anna.cookie })).json, [{ id: vid, name: 'Andere App', art: 'app', richtung: 'beide' }])
  assert.deepEqual((await anfrage(u.app, 'GET', '/api/v1/ich/verbindungen', { cookie: bert.cookie })).json, [])

  // Daten der App: Anna trägt eine Notiz mit Text und einen Kasten ein (beides darf die Verbindung nicht sehen)
  const app1 = uuid()
  r = await abgleich(anna, 0, [
    { tabelle: 'notizbuch', id: app1, version_basis: null, daten: notiz(80, { text: 'privat' }), geaendert_geraet: '2026-12-20T07:00:00.000Z' },
    { tabelle: 'kasten', id: uuid(), version_basis: null, daten: { name: 'GEHEIM' }, geaendert_geraet: '2026-12-20T07:00:00.000Z' }
  ])
  assert.equal(r.status, 200, r.body)
  assert.ok(r.json.ergebnisse.every(e => e.status === 'ok'), r.body)
  assert.equal(r.json.aenderungen[0].herkunft, 'server')

  // Lesen: nur zugeordnete Personen, nur freigegebene Tabellen und Felder, mit Herkunft
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${bert.id}/aenderungen`, token)).status, 404, 'Bert nicht zugeordnet')
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${uuid()}/aenderungen`, token)).status, 404)
  r = await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen?seit=0`, token)
  assert.equal(r.status, 200, r.body)
  assert.deepEqual([...new Set(r.json.aenderungen.map(z => z.tabelle))].sort(), ['notizbuch', 'summe'], 'weder Kasten noch Vorliebe')
  assert.ok(!r.body.includes('GEHEIM') && !r.body.includes('privat') && !r.body.includes('intern'))
  const mw = r.json.aenderungen.find(z => z.id === app1)
  assert.equal(mw.herkunft, 'app'); assert.deepEqual(mw.daten, { datum: '2026-12-01', titel: 'Notiz', zahl: 80, merkmale: null }, 'nur die freien Felder')
  const stand = r.json.stand
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen?seit=${stand}`, token)).json.aenderungen.length, 0)

  // Schreiben: Notiz und Tagblatt mit Herkunft verbindung:<id>; idempotent; andere Tabellen nicht
  const v1 = uuid(), s1 = uuid()
  const korb = { seit: stand, aenderungen: [
    { tabelle: 'notizbuch', id: v1, version_basis: null, daten: notiz(79.5, { datum: '2026-12-21' }), geaendert_geraet: '2026-12-21T07:00:00.000Z' },
    { tabelle: 'tagblatt', id: s1, version_basis: null, daten: INHALT.tagblatt(), geaendert_geraet: '2026-12-19T17:05:00.000Z' }
  ] }
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, korb)
  assert.equal(r.status, 200, r.body)
  assert.deepEqual(r.json.ergebnisse.map(e => e.status), ['ok', 'ok'])
  assert.equal(r.json.ergebnisse[0].zeile.herkunft, 'verbindung:' + vid)
  assert.deepEqual(r.json.aenderungen.map(z => z.tabelle).sort(), ['notizbuch', 'summe', 'tagblatt'], 'eigene Änderungen und ihre Folgen kommen zurück')
  const { rows: [h] } = await u.pool.query('SELECT herkunft FROM notizbuch WHERE id = $1', [v1])
  assert.equal(h.herkunft, 'verbindung:' + vid)
  const nr = (await u.pool.query('SELECT aenderung_nr FROM notizbuch WHERE id = $1', [v1])).rows[0].aenderung_nr
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, korb)
  assert.deepEqual(r.json.ergebnisse.map(e => e.status), ['ok', 'ok'])
  assert.equal((await u.pool.query('SELECT aenderung_nr FROM notizbuch WHERE id = $1', [v1])).rows[0].aenderung_nr, nr, 'gleiche Änderung zweimal: keine neue Nummer')
  assert.equal((await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [
    { tabelle: 'kasten', id: uuid(), daten: { name: 'x' } }] })).status, 400, 'Kasten nicht schreibbar')
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [
    { tabelle: 'notizbuch', id: uuid(), version_basis: null, daten: notiz(80, { titel: ' ' }) }] })
  assert.equal(r.json.ergebnisse[0].status, 'abgelehnt', 'Regel des Fachs gilt auch hier')
  // Fremde Zeile (Bert) überschreibt die Verbindung nicht
  const bertWert = uuid()
  await abgleich(bert, 0, [{ tabelle: 'notizbuch', id: bertWert, version_basis: null, daten: notiz(90) }])
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [
    { tabelle: 'notizbuch', id: bertWert, version_basis: 1, daten: notiz(1) }] })
  assert.equal(r.json.ergebnisse[0].fehler, 'abgleich.fremd')
  assert.equal((await u.pool.query('SELECT zahl FROM notizbuch WHERE id = $1', [bertWert])).rows[0].zahl, '90.000')

  // Die App sieht die Notiz der Verbindung; gleichzeitige Änderung: spätere Gerätezeit gewinnt, Konflikt für Anna sichtbar
  r = await abgleich(anna, stand, [])
  assert.ok(r.json.aenderungen.some(z => z.id === v1 && z.daten.zahl === 79.5))
  const vv = r.json.aenderungen.find(z => z.id === v1).version
  await abgleich(anna, 0, [
    { tabelle: 'notizbuch', id: v1, version_basis: vv, daten: notiz(79, { datum: '2026-12-21' }), geaendert_geraet: '2026-12-21T08:00:00.000Z' }])
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [
    { tabelle: 'notizbuch', id: v1, version_basis: vv, daten: notiz(78, { datum: '2026-12-21' }), geaendert_geraet: '2026-12-21T07:30:00.000Z' }] })
  assert.equal(r.json.ergebnisse[0].status, 'konflikt')
  assert.equal(r.json.ergebnisse[0].zeile.daten.zahl, 79, 'Fassung der App bleibt (spätere Gerätezeit)')
  assert.equal(r.json.ergebnisse[0].zeile.herkunft, 'app')
  assert.equal((await anfrage(u.app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json.length, 1, 'unterlegene Fassung erhalten')

  // Gerätezeit weit in der Zukunft gilt als jetzt (sonst gewönne die Verbindung jeden späteren Konflikt)
  const zukunft = uuid()
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [
    { tabelle: 'notizbuch', id: zukunft, version_basis: null, daten: notiz(77), geaendert_geraet: '2999-01-01T00:00:00.000Z' }] })
  assert.equal(r.json.ergebnisse[0].status, 'ok')
  assert.ok(new Date(r.json.ergebnisse[0].zeile.geaendert_geraet).getTime() < Date.now() + 60_000, 'auf jetzt begrenzt')

  // Lesen über POST steht im Protokoll, auch dort nur die freien Felder
  const vorher = (await u.pool.query(`SELECT count(*)::int AS n FROM protokoll WHERE aktion = 'verbindung.gelesen'`)).rows[0].n
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { seit: 0, aenderungen: [] })
  assert.ok(r.json.aenderungen.length >= 3 && !r.body.includes('privat') && !r.body.includes('GEHEIM'))
  assert.equal((await u.pool.query(`SELECT count(*)::int AS n FROM protokoll WHERE aktion = 'verbindung.gelesen'`)).rows[0].n, vorher + 1, 'Lesen über POST protokolliert')
  assert.ok((await u.pool.query(`SELECT count(*)::int AS n FROM protokoll WHERE aktion = 'verbindung.personen'`)).rows[0].n >= 1, 'Abfrage der Personen protokolliert')

  // Richtung: nur lesen darf nicht schreiben, nur schreiben darf nicht lesen
  await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'lesen' } })
  assert.equal((await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { aenderungen: [] })).status, 403)
  await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'schreiben' } })
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token)).status, 403)
  r = await von(u.app, 'POST', `/api/v1/verbindung/benutzer/${anna.id}/aenderungen`, token, { seit: 0, aenderungen: [] })
  assert.equal(r.status, 200); assert.ok(!('aenderungen' in r.json), 'nur schreiben: keine Daten zurück')

  // Person entfernen: kein Zugriff mehr; deaktivierte Person ebenso
  await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + vid, { cookie: admin, daten: { richtung: 'beide', benutzer: [anna.id, bert.id] } })
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${bert.id}/aenderungen`, token)).status, 200)
  await anfrage(u.app, 'PATCH', '/api/v1/benutzer/' + bert.id, { cookie: admin, daten: { aktiv: false } })
  assert.equal((await von(u.app, 'GET', `/api/v1/verbindung/benutzer/${bert.id}/aenderungen`, token)).status, 404)

  // Token erneuern: altes ungültig
  r = await anfrage(u.app, 'POST', `/api/v1/verbindungen/${vid}/token`, { cookie: admin })
  assert.equal(r.status, 200)
  const token2 = r.json.token
  assert.notEqual(token2, token)
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', token)).status, 401)
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', token2)).status, 200)

  // Protokoll: Verwaltung und Datenzugriffe, ohne Inhalte; letzter Abgleich gesetzt
  r = await anfrage(u.app, 'GET', `/api/v1/verbindungen/${vid}/protokoll`, { cookie: admin })
  const aktionen = r.json.map(p => p.aktion)
  for (const a of ['verbindung.angelegt', 'verbindung.geaendert', 'verbindung.token_neu', 'verbindung.gelesen', 'verbindung.geschrieben']) assert.ok(aktionen.includes(a), a)
  assert.ok(!r.body.includes('79.5') && !r.body.includes(token2))
  assert.ok((await anfrage(u.app, 'GET', '/api/v1/verbindungen', { cookie: admin })).json[0].letzter_abgleich)

  // Löschen: Token ungültig, geschriebene Daten bleiben
  assert.equal((await anfrage(u.app, 'DELETE', '/api/v1/verbindungen/' + vid, { cookie: admin })).status, 204)
  assert.equal((await von(u.app, 'GET', '/api/v1/verbindung/ich', token2)).status, 401)
  assert.equal((await u.pool.query('SELECT count(*)::int AS n FROM tagblatt WHERE id = $1', [s1])).rows[0].n, 1)
  assert.equal((await anfrage(u.app, 'DELETE', '/api/v1/verbindungen/' + vid, { cookie: admin })).status, 404)
})

test('Lesen über die Verbindung überspringt keine gleichzeitig geschriebene Änderung', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const admin = await adminCookie(u.app)
  const { id: anna } = await konto(u.app, admin, 'anna')
  const v = await anfrage(u.app, 'POST', '/api/v1/verbindungen', { cookie: admin, daten: { name: 'App', benutzer: [anna] } })
  await anfrage(u.app, 'PATCH', '/api/v1/verbindungen/' + v.json.verbindung.id, { cookie: admin, daten: { aktiv: true } })
  const lesen = (seit) => von(u.app, 'GET', `/api/v1/verbindung/benutzer/${anna}/aenderungen?seit=${seit}`, v.json.token)
  await verbindungFreigeben(u.pool, anna, v.json.verbindung.id)
  const start = (await lesen(0)).json.stand
  // Ein Schreiber wie der Abgleich (Sperre der Person, eine Transaktion) legt eine Notiz und danach ein Tagblatt an
  // (Nummern N und N+1) und hält die Tabelle tagblatt gesperrt, bis die Anfrage wartet. Läse sie jede Tabelle für sich,
  // sähe sie die Notiz vor dem Commit nicht und das Tagblatt danach schon: Stand N+1, die Notiz käme nie mehr.
  const w = await u.pool.connect()
  const mw = uuid(), st = uuid()
  try {
    await w.query('BEGIN')
    await besitzerSperre(w, anna)
    await w.query(`INSERT INTO notizbuch (id, benutzer_id, datum, titel) VALUES ($1, $2, current_date, 'x')`, [mw, anna])
    await w.query(`INSERT INTO tagblatt (id, benutzer_id, datum, stufe) VALUES ($1, $2, current_date, 1)`, [st, anna])
    await w.query('LOCK TABLE tagblatt IN ACCESS EXCLUSIVE MODE')
    const antwort = lesen(start)
    for (let i = 0; i < 250; i++) {
      const { rows: [l] } = await u.pool.query(`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)
      if (l.n) break
      await new Promise(r => setTimeout(r, 20))
    }
    await w.query('COMMIT')
    const r1 = await antwort
    assert.equal(r1.status, 200, r1.body)
    const r2 = await lesen(r1.json.stand)
    const ids = [...r1.json.aenderungen, ...r2.json.aenderungen].map(z => z.id)
    assert.ok(ids.includes(st), 'Tagblatt geliefert')
    assert.ok(ids.includes(mw), 'Notiz nicht übersprungen')
  } finally { w.release() }
})

test('Verbindungen: Ratenbegrenzung', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  let gebremst = false
  for (let i = 0; i < 130 && !gebremst; i++) gebremst = (await von(u.app, 'GET', '/api/v1/verbindung/ich', MARKE.kurz + 'v_' + 'B'.repeat(43))).status === 429
  assert.ok(gebremst, 'nach 120 Anfragen je Minute gebremst')
})
