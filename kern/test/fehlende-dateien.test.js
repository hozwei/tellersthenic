// Eine fehlende Datei ist ein Fehler (404) und nie die Startseite der App; Seiten der App behalten den Rückfall.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung } from './hilfe.js'

test('Fehlende Dateien (alte Namen nach einem Update) kommen als Fehler, Seiten als Startseite', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const holen = async (url) => { const r = await u.app.inject({ method: 'GET', url }); return [r.statusCode, String(r.headers['content-type']).split(';')[0]] }
  for (const p of ['/', '/anmelden', '/anmelden?fehler=oidc.fehler', '/irgendwas']) assert.deepEqual(await holen(p), [200, 'text/html'], p)
  for (const p of ['/app.000000000000.js', '/stil.000000000000.css?x=1', '/favicon.ico']) assert.equal((await holen(p))[0], 404, p)
})
