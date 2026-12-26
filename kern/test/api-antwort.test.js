// Eine Antwort mit 2xx, die kein JSON ist (Prüf- oder Wartungsseite eines Proxys), stammt nicht vom Server und gilt wie fehlendes Netz.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

test('api(): 2xx ohne JSON ist kein Erfolg (sonst gilt z. B. eine Abmeldung als erledigt, obwohl die Sitzung weiterläuft)', async (t) => {
  const r = await build({ entryPoints: [fileURLToPath(new URL('../web/api.js', import.meta.url))], bundle: true, write: false, format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'sprache', setup(b) { b.onResolve({ filter: /sprache\.js$/ }, () => ({ path: 'sprache', namespace: 'x' })); b.onLoad({ filter: /.*/, namespace: 'x' }, () => ({ contents: 'export const t = (s) => s' })) } }] })
  const { api, sitzung } = await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'))
  const vorher = globalThis.fetch; t.after(() => { globalThis.fetch = vorher })
  const antwort = (status, typ, text) => { globalThis.fetch = async () => new Response(text, { status, headers: typ ? { 'content-type': typ } : {} }) }
  antwort(200, 'text/html', '<title>Bitte warten</title>'); await assert.rejects(api('/abmeldung', { methode: 'POST' }), (e) => e.status === 0)
  antwort(200, 'application/json; charset=utf-8', '{"ok":true}'); assert.deepEqual(await api('/abmeldung', { methode: 'POST' }), { ok: true })
  antwort(204, null, null); assert.equal(await api('/x'), null)
  antwort(401, 'application/json', '{"fehler":"fehler.nicht_angemeldet","meldung":"Bitte anmelden."}'); await assert.rejects(api('/ich'), (e) => e.status === 401 && e.schluessel === 'fehler.nicht_angemeldet')
  // Nur dieser Fehler heißt, dass die Sitzung weg ist; das Prüfen des Kontos selbst meldet ihn nicht, sonst prüfte es ohne Ende
  let weg = 0; sitzung.addEventListener('weg', () => { weg++ })
  await assert.rejects(api('/ich/sitzungen')); assert.equal(weg, 1); await assert.rejects(api('/ich', { trotzWechsel: true })); assert.equal(weg, 1)
  antwort(401, 'application/json', '{"fehler":"anmeldung.falsch","meldung":"Name oder Passwort stimmt nicht."}'); await assert.rejects(api('/anmeldung', { methode: 'POST' })); assert.equal(weg, 1)
  antwort(401, 'text/html', '<h1>401</h1>'); await assert.rejects(api('/ich/sitzungen')); assert.equal(weg, 1, 'eine Sperrseite sagt nichts über die Sitzung')
})
