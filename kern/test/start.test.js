// Start und Ende des Servers als eigener Prozess: Arbeiter läuft, Laufendes wird frei, nichts hängt, und kein Einmalpasswort geht verloren.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { befehlsUmgebung, einstellungen, frischeDb, schnellesKonto, umgebung } from './hilfe.js'
import { pool as neuerPool } from '../server/db.js'

const START = fileURLToPath(new URL('./probe/server/start.js', import.meta.url)), warte = (ms) => new Promise(ok => setTimeout(ok, ms))
const bis = async (fn, was) => { for (let i = 0; i < 800; i++) { const r = await fn(); if (r) return r; await warte(25) } throw new Error('Zeit um: ' + was) }
function server(e, args = [START], mehr = {}) {
  const s = spawn(process.execPath, args, { env: { ...process.env, ...befehlsUmgebung(e), APP_URL: 'http://localhost:18717', APP_PORT: '18717', APP_ADMIN_NAME: 'vorname', ...mehr }, stdio: ['ignore', 'pipe', 'pipe'] }), x = { s, aus: '', ende: new Promise(ok => s.once('exit', ok)) }
  for (const r of [s.stdout, s.stderr]) r.on('data', d => { x.aus += d }); return x
}

test('Der Server startet den Arbeiter und gibt beim Beenden frei, was läuft', async (t) => {
  const u = await umgebung(); t.after(() => u.ende()); const a = await schnellesKonto(u, 'anna'), neu = (x) => u.app.auftraege.einreihen({ person: a.id, ...x }), zeile = async (id) => (await u.pool.query('SELECT * FROM auftrag WHERE id = $1', [id])).rows[0], x = server(u.e); t.after(() => x.s.kill('SIGKILL'))
  const id = await neu({ art: 'probe.leicht' }), lang = await neu({ art: 'probe.schwer', daten: { was: 'endlos' } }); await bis(async () => (await zeile(id)).stand === 'fertig', 'Arbeiter im Server ' + x.aus); await bis(async () => (await zeile(lang)).stand === 'laeuft', 'schwerer Auftrag'); x.s.kill('SIGTERM'); assert.equal(await x.ende, 0, x.aus); const z = await zeile(lang); assert.deepEqual([z.stand, z.abbrueche, z.lauf], ['offen', 0, null])
})

test('Hängt eine Abfrage, endet der Server trotzdem, bevor Docker ihn abbricht', async (t) => {
  const u = await umgebung(); t.after(() => u.ende()); const x = server(u.e); t.after(() => x.s.kill('SIGKILL')); await bis(() => x.aus.includes('Server listening'), 'Start ' + x.aus); await warte(300); const c = await u.pool.connect()
  try { await c.query('BEGIN'); await c.query('LOCK TABLE auftrag'); u.app.auftraege.einreihen({ art: 'probe.leicht' }).catch(() => {}); await c.query('SELECT pg_notify($1, $2)', ['auftrag', '']); await warte(100); await c.query('COMMIT; BEGIN; LOCK TABLE auftrag'); await c.query('COMMIT; BEGIN; LOCK TABLE auftrag'); const t0 = Date.now(); x.s.kill('SIGTERM'); await x.ende; assert.ok(Date.now() - t0 < 9500) } finally { await c.query('ROLLBACK'); c.release() }
})

test('Scheitert der Start, bevor der Server steht, ist noch kein Admin angelegt: Sein Einmalpasswort wäre sonst verloren', async (t) => {
  const db = await frischeDb(), e = await einstellungen(db.name), p = neuerPool(e.db); t.after(async () => { await p.end(); await db.loeschen() }); const url = (n) => JSON.stringify(new URL(n, import.meta.url).href)
  const kaputt = ['--input-type=module', '-e', `import { starten } from ${url('../server/start.js')}; import { fach } from ${url('./probe/server/fach.js')}; await starten({ ...fach, module: [async (app) => { app.get('/x', async () => 1) }] })`], x = server(e, kaputt); assert.equal(await x.ende, 1); assert.match(x.aus, /config\.recht fehlt/); assert.doesNotMatch(x.aus, /Einmaliges Passwort/); assert.deepEqual((await p.query('SELECT 1 FROM benutzer')).rows, [])
  const y = server(e); t.after(() => y.s.kill('SIGKILL')); await bis(() => y.aus.includes('Server listening'), y.aus); assert.match(y.aus, /Einmaliges Passwort: \S+/); y.s.kill('SIGTERM'); assert.equal(await y.ende, 0)
})
