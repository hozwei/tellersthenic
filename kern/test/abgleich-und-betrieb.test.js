// Abgleich, Sicherung und Betrieb zusammen: Zurückspielen, abgerissene Verbindung, Aufbewahrung, Konto löschen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { INHALT, abgleichen, adminCookie, anfrage, anmelden, konto, neueId, umgebung, verbindungFreigeben } from './hilfe.js'
import { MARKE } from '../../marke.js'
import { pool as neuerPool } from '../server/db.js'
import { bauen } from '../server/app.js'
import { wiederherstellen } from '../server/zurueckspielen.js'
import * as sicherung from '../server/sicherung.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { besitzerSperre } from '../server/sperren.js'
import { totpZuruecksetzen } from '../server/module/benutzer.js'

const jetzt = (ms = 0) => new Date(Date.now() + ms).toISOString()
const senden = async (app, cookie, seit, aenderungen, bereinigt = 0) => { const r = await abgleichen(app, cookie, aenderungen, { seit, bereinigt }); assert.equal(r.status, 200, r.body); return r }
const notiz = (zahl, o = {}) => ({ tabelle: 'notizbuch', id: neueId(), daten: INHALT.notizbuch({ zahl }), geaendert_geraet: jetzt(), ...o })

test('Nach dem Zurückspielen sehen alle Geräte wieder denselben Stand', async (t) => {
  const u = await umgebung(); let { app, pool } = u
  t.after(async () => { await app.close(); await pool.end(); await u.db.loeschen() })
  let c = await adminCookie(app)
  const geraet = () => ({ zeilen: new Map(), stand: 0, bereinigt: 0, voll: 0 })
  const lauf = async (g, aenderungen = []) => {
    const r = await senden(app, c, g.stand, aenderungen, g.bereinigt)
    if (r.voll) { g.voll++; g.zeilen.clear(); g.stand = 0; g.bereinigt = r.bereinigt; return lauf(g) }
    for (const x of r.aenderungen) x.geloescht ? g.zeilen.delete(x.id) : g.zeilen.set(x.id, x)
    g.stand = r.stand
  }
  const a = geraet(), b = geraet()
  await lauf(a, [notiz(80)]); await lauf(b)
  const kennung = (await pool.query(`SELECT wert FROM einstellung WHERE schluessel = 'installation'`)).rows[0].wert
  await pool.query(`INSERT INTO merker (benutzer_id, wort) SELECT id, 'nicht sichern' FROM benutzer`)
  const datei = await sicherung.sichern(u.e, 'hand')
  for (let i = 0; i < 12; i++) await lauf(a, [notiz(81 + i)])
  await app.close(); await pool.end()
  const befehl = neuerPool(u.e.db, 'app-befehl'); await wiederherstellen(u.e, befehl, u.fach, { datei: join(u.e.sicherung.ordner, datei) }); await befehl.end()
  pool = neuerPool(u.e.db); app = await bauen(u.e, pool, u.fach, { logger: false }); await app.ready()
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM merker')).rows[0].n, 0, 'sicherungOhne: Tabelle ist da, Inhalt nicht')
  assert.equal((await pool.query(`SELECT wert FROM einstellung WHERE schluessel = 'installation'`)).rows[0].wert, kennung)
  // Sitzungen aus der Sicherung gelten nicht weiter: neu anmelden (zweiten Faktor neu einrichten, der Schlüssel des Tests hängt an der App)
  await totpZuruecksetzen(pool, (await pool.query(`SELECT id FROM benutzer WHERE name = 'chef'`)).rows[0].id)
  c = await anmelden(app, 'chef', 'Eigenes-Passwort-2')
  const neu = notiz(70)
  await lauf(b, [neu]); await lauf(a)
  const server = (await pool.query('SELECT id FROM notizbuch ORDER BY id')).rows.map(x => x.id)
  assert.equal(server.length, 2); assert.ok(a.zeilen.has(neu.id), 'A bekommt den neuen Eintrag von B')
  const nurNotizen = (g) => [...g.zeilen.values()].filter(x => x.tabelle === 'notizbuch').map(x => x.id).sort()
  assert.deepEqual(nurNotizen(a), server); assert.deepEqual(nurNotizen(b), server)
  const voll = a.voll + b.voll
  await lauf(a); await lauf(b)
  assert.equal(a.voll + b.voll, voll, '„voll“ kommt je Gerät nur einmal')
})

test('Ergänzt der Server im Konflikt ein Wort, verliert die nächste Fassung des alten Formulars es nicht', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const c = await adminCookie(u.app), { id, version: v0 } = (await abgleichen(u.app, c)).aenderungen[0]
  const vorliebe = async (daten, v, g) => (await senden(u.app, c, 0, [{ tabelle: 'vorliebe', id, version_basis: v, daten: INHALT.vorliebe(daten), geaendert_geraet: g }])).ergebnisse[0]
  await vorliebe({ worte: ['Nuss'] }, v0, jetzt(-40000)) // anderes Gerät
  const r = await vorliebe({ worte: ['Milch'] }, v0, jetzt(-30000))
  assert.equal(r.status, 'konflikt'); assert.deepEqual(r.zeile.daten.worte, ['Milch', 'Nuss'])
  // Regel der App (kern/web/speicher.js): Gewinnt das Gerät, baut das offene Formular auf der neuen Version auf, sonst auf der alten
  const n = await vorliebe({ worte: ['Milch'], farbe: 'weiter' }, r.gewinner === 'geraet' ? r.zeile.version : v0, jetzt(-20000))
  assert.deepEqual([n.zeile.daten.worte, n.zeile.daten.farbe], [['Milch', 'Nuss'], 'weiter'])
})

test('Bricht die Datenbankverbindung in einer Transaktion ab, läuft der Server weiter', { timeout: 60000 }, async () => {
  const kind = `
    import { umgebung } from ${JSON.stringify(new URL('./hilfe.js', import.meta.url).href)}
    import { transaktion } from ${JSON.stringify(new URL('../server/db.js', import.meta.url).href)}
    const u = await umgebung()
    await transaktion(u.pool, async (c) => {
      const { rows: [{ pid }] } = await c.query('SELECT pg_backend_pid() AS pid')
      await u.pool.query('SELECT pg_terminate_backend($1)', [pid])
      await new Promise(r => setTimeout(r, 300))
      await c.query('SELECT 1')
    }).then(() => console.log('kein Fehler'), () => console.log('Fehler gefangen'))
    console.log('lebt', (await u.pool.query('SELECT 1 AS x')).rows[0].x)
    await u.ende(); process.exit(0)`
  const p = spawn(process.execPath, ['--input-type=module', '-e', kind], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
  let aus = ''; p.stdout.on('data', d => { aus += d }); p.stderr.on('data', d => { aus += d })
  const code = await new Promise(ok => p.on('close', ok))
  assert.equal(code, 0, aus.slice(0, 600))
  assert.match(aus, /Fehler gefangen\s+lebt 1/)
})

test('Verbindung: „voll“ kommt nach dem Neuladen nicht wieder', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, c = await adminCookie(app), ich = (await anfrage(app, 'GET', '/api/v1/ich', { cookie: c })).json.id
  const v = await anfrage(app, 'POST', '/api/v1/verbindungen', { cookie: c, daten: { name: 'Andere App', richtung: 'beide', benutzer: [ich] } })
  assert.ok(v.json.token.startsWith(MARKE.kurz + 'v_'))
  await anfrage(app, 'PATCH', '/api/v1/verbindungen/' + v.json.verbindung.id, { cookie: c, daten: { aktiv: true } })
  await verbindungFreigeben(pool, ich, v.json.verbindung.id)
  const lesen = async (q) => { const r = await app.inject({ url: `/api/v1/verbindung/benutzer/${ich}/aenderungen?${q}`, headers: { authorization: 'Bearer ' + v.json.token } }); assert.equal(r.statusCode, 200, r.body); return r.json() }
  // Entfernt wird eine Zeile einer Tabelle, die die Verbindung gar nicht liest: Der Stand gilt trotzdem für alle
  const K = { tabelle: 'kasten', id: neueId(), daten: INHALT.kasten() }
  const r = await senden(app, c, 0, [notiz(80), K])
  let stand = (await lesen('seit=0')).stand
  await senden(app, c, 0, [{ ...K, daten: null, geloescht: true, version_basis: r.ergebnisse[1].zeile.version, geaendert_geraet: jetzt() }])
  await pool.query(`UPDATE kasten SET geloescht_am = now() - interval '31 days' WHERE id = $1`, [K.id])
  await aufraeumen(pool, u.fach)
  const erste = await lesen('seit=' + stand)
  assert.equal(erste.voll, true, 'einmal neu laden')
  stand = (await lesen('seit=0&bereinigt=' + erste.bereinigt)).stand
  assert.ok(!(await lesen('seit=' + stand)).voll, 'danach kein weiteres Neuladen')
  const m = notiz(82, { daten: INHALT.notizbuch({ datum: '2026-12-09', zahl: 82 }) }); await senden(app, c, 0, [m])
  assert.deepEqual((await lesen('seit=' + stand)).aenderungen.map(x => x.tabelle), ['notizbuch', 'summe'])
})

test('Die Aufbewahrung wartet auf einen laufenden Abgleich dieser Person', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { pool, app } = u, c = await adminCookie(app), ich = (await anfrage(app, 'GET', '/api/v1/ich', { cookie: c })).json.id
  await pool.query(`INSERT INTO kasten (id, benutzer_id, name, geloescht_am) VALUES ($1, $2, 'Alt', now() - interval '40 days')`, [neueId(), ich])
  const s = await pool.connect()
  try {
    await s.query('BEGIN'); await besitzerSperre(s, ich)
    let fertig = false
    const a = aufraeumen(pool, u.fach).then((r) => { fertig = true; return r })
    await new Promise(r => setTimeout(r, 700))
    const waehrend = fertig
    await s.query('COMMIT')
    assert.equal((await a).grabsteine, 1); assert.equal(waehrend, false, 'erst nach dem Abgleich fertig')
  } finally { s.release() }
})

test('Aufbewahrung: Verschwindet das Ziel eines festen Bezugs, wird die Zeile zum Grabstein; Schritte des Fachs laufen mit', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { pool, app } = u, c = await adminCookie(app), kasten = neueId(), ding = neueId(), frei = neueId(), halt = neueId()
  const r = await senden(app, c, 0, [{ tabelle: 'kasten', id: kasten, daten: INHALT.kasten() }, { tabelle: 'kasten', id: halt, daten: INHALT.kasten() }, { tabelle: 'ding', id: ding, daten: INHALT.ding(kasten) }, { tabelle: 'ding', id: frei, daten: INHALT.ding(halt) }])
  const g = await senden(app, c, 0, [{ tabelle: 'kasten', id: kasten, geloescht: true, version_basis: r.ergebnisse[0].zeile.version, geaendert_geraet: jetzt() }])
  assert.equal(g.aenderungen.find(x => x.id === ding).geloescht, false, 'solange der Kasten im Papierkorb liegt, bleibt die Zeile')
  await pool.query(`INSERT INTO merker (benutzer_id, wort, am) SELECT id, 'alt', now() - interval '8 days' FROM benutzer UNION ALL SELECT id, 'neu', now() FROM benutzer`)
  assert.deepEqual(await aufraeumen(pool, u.fach, `now() + interval '31 days'`).then(x => [x.grabsteine, x.verwaist]), [1, 1])
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM merker')).rows[0].n, 0)
  const n = await senden(app, c, g.stand, [], 1e12)
  assert.deepEqual(n.aenderungen.map(x => [x.id, x.geloescht]), [[ding, true]], 'das Gerät erfährt davon')
  assert.deepEqual((await pool.query('SELECT id FROM ding WHERE geloescht_am IS NULL')).rows, [{ id: frei }])
})

test('Konto löschen: alle Zeilen der Person weg, die der anderen unberührt; ein Abgleich, der gerade wartet, legt nichts mehr an', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, chef = await adminCookie(app), x = await konto(app, chef, 'xaver'), y = await konto(app, chef, 'yvonne')
  const alles = () => { const k = neueId(); return [{ tabelle: 'kasten', id: k, daten: INHALT.kasten() }, { tabelle: 'ding', id: neueId(), daten: INHALT.ding(k) }, notiz(1), { tabelle: 'tagblatt', id: neueId(), daten: INHALT.tagblatt() }] }
  await senden(app, x.cookie, 0, alles()); await senden(app, y.cookie, 0, alles())
  await pool.query(`INSERT INTO merker (benutzer_id, wort) VALUES ($1, 'x')`, [x.id]); await pool.query('INSERT INTO abgleich_bereinigt VALUES ($1, 1)', ['ich:' + x.id])
  const zahl = async (id) => { let n = 0; for (const s of [...[...u.fach.abgleich.tabellen.values()].filter(d => d.besitz === 'person').map(d => d.name), 'abgleich_konflikt', 'abgleich_anfrage', 'haushalt_mitglied', 'merker']) n += (await pool.query(`SELECT count(*)::int AS n FROM ${s} WHERE benutzer_id = $1`, [id])).rows[0].n; return n }
  const vorher = await zahl(y.id); assert.ok(await zahl(x.id) >= 6)
  const [weg, spaet] = await Promise.all([anfrage(app, 'DELETE', '/api/v1/benutzer/' + x.id, { cookie: chef }), abgleichen(app, x.cookie, alles())])
  assert.equal(weg.status, 204, weg.body); assert.ok([200, 401].includes(spaet.status), spaet.body)
  assert.equal(await zahl(x.id), 0); assert.equal(await zahl(y.id), vorher)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM abgleich_bereinigt')).rows[0].n, 0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM haushalt')).rows[0].n, 2, 'ihr eigener Haushalt ist mit weg')
})
