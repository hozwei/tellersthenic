// Befehle im Container (server/befehl.js) als eigener Prozess wie im Image.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { befehlsUmgebung, umgebung } from './hilfe.js'

const ausfuehren = promisify(execFile)
const BEFEHL = fileURLToPath(new URL('./probe/server/befehl.js', import.meta.url))

test('sichern schreibt eine Handsicherung, die keine nächtliche verdrängt', async (t) => {
  const u = await umgebung({ APP_SICHERUNG_ANZAHL: '1' })
  t.after(() => u.ende())
  const { stdout } = await ausfuehren(process.execPath, [BEFEHL, 'sichern'], { env: { ...process.env, ...befehlsUmgebung(u.e) } })
  const name = stdout.trim()
  assert.match(name, /^hand-\d{8}-\d{6}-\d{3}[0-9a-f]{4}\.dump$/, 'Art hand wie „Jetzt sichern“ in der App')
  // Aufbewahrung je Art: die Handsicherung zählt nicht zu den nächtlichen (hier nur 1)
  const nachts = (await readdir(u.e.sicherung.ordner)).filter(n => n.startsWith('sicherung-'))
  assert.deepEqual(nachts, [])
  await ausfuehren(process.execPath, [BEFEHL, 'sichern'], { env: { ...process.env, ...befehlsUmgebung(u.e) } })
  assert.equal((await readdir(u.e.sicherung.ordner)).filter(n => n.startsWith('hand-')).length, 2)
})
