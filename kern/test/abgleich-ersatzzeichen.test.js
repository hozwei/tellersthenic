// Halbe Ersatzzeichen (ein beim Kürzen zerschnittenes Emoji) und die Schaltsekunde 23:59:60 besteht das Schema, PostgreSQL nimmt sie aber nicht als
// JSON bzw. Zeit an. Beides darf den Abgleich nicht abbrechen, auch nicht in der unterlegenen Fassung eines Konflikts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, abgleichen, neueId, INHALT } from './hilfe.js'

const HALB = 'x'.repeat(20) + '\ud83d', GANZ = 'x'.repeat(20) + '\ufffd', SCHALTSEKUNDE = '2016-12-31T23:59:60Z'

test('Halbe Ersatzzeichen und Schaltsekunde brechen den Abgleich nicht ab', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app } = u, anna = await konto(app, await adminCookie(app), 'anna')
  const ab = (l) => abgleichen(app, anna.cookie, l), notiz = (d, o = {}) => ({ tabelle: 'notizbuch', id: neueId(), daten: INHALT.notizbuch(d), ...o })
  const vorliebe = (worte, o = {}) => ({ tabelle: 'vorliebe', id: anna.id, daten: INHALT.vorliebe({ worte }), ...o })

  await t.test('geschrieben mit U+FFFD, in Text und JSON; Schaltsekunde gilt als keine Gerätezeit', async () => {
    const v = (await ab([])).aenderungen[0].version
    const r = await ab([notiz({ titel: HALB }), vorliebe([HALB], { version_basis: v }), notiz({}, { geaendert_geraet: SCHALTSEKUNDE }), notiz({})])
    assert.equal(r.status, 200, r.body); assert.ok(r.ergebnisse.every(e => e.status === 'ok'), r.body)
    assert.deepEqual([r.ergebnisse[0].zeile.daten.titel, r.ergebnisse[1].zeile.daten.worte, r.ergebnisse[2].zeile.geaendert_geraet], [GANZ, [GANZ], null])
  })
  for (const [name, e] of [['Text', { daten: INHALT.notizbuch({ text: HALB }) }], ['Gerätezeit mit Schaltsekunde', { daten: INHALT.notizbuch({ text: GANZ }), geaendert_geraet: SCHALTSEKUNDE }]]) {
    await t.test(`unterlegene Fassung: ${name}`, async () => {
      const id = neueId(); await ab([{ tabelle: 'notizbuch', id, daten: INHALT.notizbuch(), geaendert_geraet: '2026-12-20T08:00:00.000Z' }])
      const r = await ab([{ tabelle: 'notizbuch', id, ...e }, notiz({})])
      assert.equal(r.status, 200, r.body); assert.deepEqual(r.ergebnisse.map(x => [x.status, x.gewinner]), [['konflikt', 'server'], ['ok', undefined]])
      const k = (await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json.filter(x => x.zeile_id === id)
      assert.deepEqual(k.map(x => x.unterlegen.text), [GANZ])
    })
  }
})
