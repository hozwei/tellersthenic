// Das Fach im Server: Es lässt sich übergeben, jedes Konto hat auf jedem Weg von Anfang an sein Profil, auch nach dem Zurückspielen einer Sicherung, und
// das Schema hält die Grenzen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, schnellesKonto, abgleichen, neueId } from '../kern/test/hilfe.js'
import { anbieter, anbieterEnv, anmeldungUeber } from '../kern/test/anbieter.js'
import { mitBefehl } from '../kern/test/modell/zurueck.js'
import { kontoLoeschen } from '../kern/server/konto.js'
import { sichern } from '../kern/server/sicherung.js'
import { gruppen } from '../kern/server/zurueckspielen.js'
import { fach as probe } from '../kern/test/probe/server/fach.js'
import { fachLesen } from '../kern/server/fach.js'
import { fach } from '../server/fach.js'
import { BEREICHE, SPAETER } from '../gemeinsam/bereiche.js'

// Die Testhilfe geht vom Probe-Fach aus: Was dieses Fach nicht nennt, bekommt die Vorgabe
const FACH = { ...Object.fromEntries(Object.keys(probe).map(k => [k, undefined])), ...fach }
const mitFach = (extra = {}) => umgebung(extra, { fach: FACH })
const LEER = { geburtsjahr: null, volljaehrig: null, groesse_cm: null, geschlecht: null, zone: null, anzeige: {}, gesetzt: {} }

test('Profil: mit jedem Konto da, Grenzen, genau eines, fremdes bleibt fremd', async (t) => {
  const u = await mitFach()
  t.after(() => u.ende())
  const { app, pool } = u, admin = await adminCookie(app), anna = await konto(app, admin, 'anna'), bert = await schnellesKonto(u, 'bert')
  const profil = async (wer) => (await abgleichen(app, wer.cookie)).aenderungen.find(z => z.tabelle === 'profil')
  for (const wer of [anna, bert]) { const z = await profil(wer); assert.equal(z?.id, wer.id); assert.deepEqual(z.daten, LEER) }
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM profil')).rows[0].n, 3, 'auch der erste Admin')

  let { version } = await profil(anna)
  const setze = async (daten, id = anna.id) => { const r = await abgleichen(app, anna.cookie, [{ tabelle: 'profil', id, version_basis: version, daten: { ...LEER, ...daten }, geaendert_geraet: new Date().toISOString(), geloescht: false }]); const [e] = r.ergebnisse || [{ fehler: r.status }]; if (e.zeile?.id === anna.id) version = e.zeile.version; return e.fehler ?? e.status }
  const gut = [{ geburtsjahr: 1900 }, { geburtsjahr: 2100 }, { groesse_cm: 50 }, { groesse_cm: 250 }, { geschlecht: 'm' }, { geschlecht: 'w' }, { volljaehrig: false }, { zone: 'Europe/Berlin' }, { zone: 'Etc/GMT+5' }, {}, { anzeige: { start_fertig: true } }]
  for (const d of gut) { assert.equal(await setze(d), 'ok', JSON.stringify(d)); assert.deepEqual((await profil(anna)).daten, { ...LEER, ...d }) }
  const schlecht = [{ geburtsjahr: 1899 }, { geburtsjahr: 2101 }, { geburtsjahr: 1990.5 }, { groesse_cm: 49 }, { groesse_cm: 251 }, { groesse_cm: '170' }, { geschlecht: 'x' }, { geschlecht: '' }, { zone: 'Europa Berlin' }, { zone: 'x'.repeat(61) }, { anzeige: null }, { anzeige: { start_fertig: 'ja' } }, { anzeige: { anderes: 1 } }, { gesetzt: null }, { gesetzt: { zone: 'gestern' } }]
  for (const d of schlecht) assert.equal(await setze(d), 'abgleich.schema', JSON.stringify(d))
  assert.equal(await setze({}, bert.id), 'abgleich.fremd', 'das Profil einer anderen Person'); assert.equal(await setze({}, neueId()), 'abgleich.fremd', 'ein zweites Profil')
  await assert.rejects(pool.query(`INSERT INTO profil (id, benutzer_id) VALUES ($1, $2)`, [neueId(), anna.id]), { code: '23514' }, 'auch an der Schnittstelle vorbei nicht')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM profil')).rows[0].n, 3)

  assert.equal((await anfrage(app, 'DELETE', '/api/v1/benutzer/' + anna.id, { cookie: admin })).status, 204)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM profil WHERE id = $1', [anna.id])).rows[0].n, 0, 'geht mit dem Konto')
})

test('Anmeldung über den Anmeldedienst: Das neue Konto hat sein Profil, eine zweite Anmeldung legt keines dazu', async (t) => {
  const a = await anbieter(), u = await mitFach(anbieterEnv(a, 'sport'))
  t.after(async () => { await u.ende(); await a.ende() })
  for (let i = 0; i < 2; i++) {
    const { cookie } = await anmeldungUeber(u.app), ich = (await anfrage(u.app, 'GET', '/api/v1/ich', { cookie })).json
    assert.deepEqual((await abgleichen(u.app, cookie)).aenderungen.filter(z => z.tabelle === 'profil').map(z => [z.id, z.daten]), [[ich.id, LEER]])
  }
  assert.deepEqual((await u.pool.query('SELECT herkunft, count(*)::int AS n FROM profil GROUP BY 1')).rows, [{ herkunft: 'server', n: 2 }], 'das Konto und der erste Admin')
})

test('Zurückspielen: Angaben aus der Sicherung, und jedes Konto hat danach genau ein Profil, mit jedem Schalter', async (t) => {
  const x = await mitBefehl(t, { fach: FACH }), k = (n) => schnellesKonto({ pool: x.pool, fach: x.fach }, n), anna = await k('anna'), bert = await k('bert')
  assert.deepEqual(Object.values(gruppen(x.fach)).flat().sort(), (await x.q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`)).map(z => z.t).sort(), 'jede Tabelle in genau einer Gruppe')
  const setze = async (wer, daten) => { const { aenderungen } = await abgleichen(x.app, wer.cookie), z = aenderungen.find(y => y.tabelle === 'profil'); const r = await abgleichen(x.app, wer.cookie, [{ tabelle: 'profil', id: wer.id, version_basis: z.version, daten: { ...LEER, ...daten }, geaendert_geraet: new Date().toISOString(), geloescht: false }]); assert.equal(r.ergebnisse[0].status, 'ok') }
  const DAMALS = { geburtsjahr: 1980, volljaehrig: true, groesse_cm: 181, geschlecht: 'm', zone: 'Europe/Berlin', anzeige: { start_fertig: true }, gesetzt: { groesse_cm: '2026-12-01T10:00:00.000Z' } }
  await setze(anna, DAMALS); await setze(bert, { groesse_cm: 170 }); const datei = await sichern(x.e, 'hand')
  // Seither: Anna hat geändert, Bert ist weg, Carla kam dazu
  await setze(anna, { groesse_cm: 99 }); await kontoLoeschen(x.pool, x.fach, bert.id); const carla = await k('carla')
  for (const [schalter, soll] of [[{}, ['anna', 'carla', 'chef']], [{ rechteDerSicherung: true }, ['anna', 'carla', 'chef']], [{ rechteDerSicherung: true, auchGeloeschte: true }, ['anna', 'bert', 'carla', 'chef']]]) {
    await x.zurueck(datei, schalter); const da = await x.q('SELECT b.name, p.* FROM benutzer b LEFT JOIN profil p ON p.benutzer_id = b.id ORDER BY b.name'), wer = JSON.stringify(schalter)
    assert.deepEqual(da.map(z => z.name), soll, wer); assert.ok(da.every(z => z.id && z.id === z.benutzer_id && !z.geloescht_am), wer); assert.equal(new Set(da.map(z => z.id)).size, da.length)
    const inhalt = (id) => { const z = da.find(y => y.id === id); return z && Object.fromEntries(Object.keys(LEER).map(n => [n, z[n]])) }
    assert.deepEqual(inhalt(anna.id), DAMALS, wer); assert.deepEqual(inhalt(carla.id), LEER, wer); if (schalter.auchGeloeschte) assert.deepEqual(inhalt(bert.id), { ...LEER, groesse_cm: 170 })
  }
})

test('Bereiche: Essen gilt ab Werk, Späteres nimmt der Server nicht an', async (t) => {
  const u = await mitFach()
  t.after(() => u.ende())
  const a = await schnellesKonto(u, 'anna'), setze = async (bereich, an) => { const r = await abgleichen(u.app, a.cookie, [{ tabelle: 'bereich_einstellung', id: neueId(), version_basis: null, daten: { bereich, an, seit: null }, geaendert_geraet: new Date().toISOString(), geloescht: false }]); return r.ergebnisse[0].fehler ?? r.ergebnisse[0].status }
  assert.deepEqual(Object.entries(fachLesen(fach).abgleich.bereiche).filter(([, b]) => b.abWerk).map(([k]) => k), ['essen'])
  assert.equal(await setze('essen', false), 'ok')
  for (const { id } of SPAETER) { assert.ok(!Object.hasOwn(BEREICHE, id), id); assert.equal(await setze(id, true), 'abgleich.schema', id) }
})

test('„Darf für mich eintragen“ gilt, sobald ein Bereich es erlaubt, auch wenn noch keine Tabelle dorthin spiegelt', async (t) => {
  const u = await mitFach()
  t.after(() => u.ende())
  const a = await schnellesKonto(u, 'anna'), b = await schnellesKonto(u, 'bert'), api = async (wer, m, p, daten) => { const r = await anfrage(u.app, m, '/api/v1' + p, { cookie: wer.cookie, daten }); assert.ok(r.status < 300, `${m} ${p}: ${r.status} ${r.body}`); return r.json }
  const [h] = await api(a, 'GET', '/haushalte'), { code } = await api(a, 'POST', `/haushalte/${h.id}/einladungen`); await api(b, 'POST', '/haushalte/beitreten', { code, eintragen: [a.id] })
  const darf = async (wer, wen) => { const kurz = (l) => l.find(x => x.id === h.id).mitglieder.find(m => m.id === wen.id).darf_ich_eintragen, eins = kurz(await api(wer, 'GET', '/haushalte')); assert.equal(kurz((await abgleichen(u.app, wer.cookie)).haushalte), eins, 'Seite und Gerät hören dasselbe'); return eins }
  assert.deepEqual([await darf(a, b), await darf(b, a)], [true, false])
  const f = (await api(b, 'GET', '/freigaben')).freigaben; assert.deepEqual(f.map(x => [x.bereich, x.zweck, x.empfaenger]), [['essen', 'eintragen', a.id]]); await api(b, 'DELETE', '/freigaben/' + f[0].id); assert.equal(await darf(a, b), false)
  assert.deepEqual(await api(b, 'POST', '/bereiche/daten/zaehlen', { bereich: 'essen' }), { eintraege: 0, seit: null, sicherungen: 14 })
})
