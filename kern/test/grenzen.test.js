// Grenzen je Person nach Zeilen und Byte, Seiten des Abgleichs nach Byte.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, adminCookie, konto, abgleichen, neueId, INHALT } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'

/** Notiz mit rund 4 KB Text (Umlaute zählen doppelt: Gemessen wird in Byte). */
const gross = (titel, zeichen = 2000) => INHALT.notizbuch({ titel, text: 'ü'.repeat(zeichen) })
const kurz = (r) => r.ergebnisse.map(e => e.fehler ?? e.status)

test('Grenzen je Person, Seiten nach Byte', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, admin = await adminCookie(app), grenze = u.fach.abgleich.tabellen.get('notizbuch').grenze
  const anna = await konto(app, admin, 'anna'), bert = await konto(app, admin, 'bert'), carl = await konto(app, admin, 'carl')
  const ab = (wer, aenderungen, seit = 0) => abgleichen(app, wer.cookie, aenderungen, { seit }), notiz = (id, daten, o = {}) => ({ tabelle: 'notizbuch', id, daten, ...o })

  await t.test('Zeilen: genau bis zur Grenze, auch innerhalb einer Anfrage; vorhandene bleiben änderbar', async () => {
    const ids = []
    const korb = (n) => Array.from({ length: n }, () => { const id = neueId(); ids.push(id); return notiz(id, INHALT.notizbuch()) })
    const erste = await ab(anna, korb(grenze.zeilen - 1)); assert.ok(erste.ergebnisse.every(e => e.status === 'ok'))
    const r = await ab(anna, korb(2))
    assert.deepEqual(r.ergebnisse.map(e => [e.id, e.fehler ?? e.status]), [[ids.at(-2), 'ok'], [ids.at(-1), 'abgleich.grenze']])
    const w = await ab(anna, [notiz(ids[0], INHALT.notizbuch({ titel: 'geändert' }), { version_basis: erste.ergebnisse[0].zeile.version })])
    assert.equal(w.ergebnisse[0].status, 'ok')
    // Grabsteine zählen mit: Löschen und neu anlegen füllt die Datenbank nicht
    assert.deepEqual(kurz(await ab(anna, [{ tabelle: 'notizbuch', id: ids[1], geloescht: true, version_basis: erste.ergebnisse[1].zeile.version }, notiz(neueId(), INHALT.notizbuch())])), ['ok', 'abgleich.grenze'])
    assert.equal(kurz(await ab(bert, [notiz(neueId(), INHALT.notizbuch({ datum: '2026-01-01' }))]))[0], 'ok', 'je Person')
  })

  await t.test('Byte: neue Zeilen und Wachstum über der Grenze abgelehnt, Kürzen geht immer', async () => {
    const [a, b, c, d] = [neueId(), neueId(), neueId(), neueId()], alt = grenze.byte
    const va = (await ab(bert, [notiz(a, gross('A'))])).ergebnisse[0].zeile.version
    const { rows: [{ groesse: g }] } = await pool.query('SELECT groesse FROM notizbuch WHERE id = $1', [a])
    assert.equal(g, 4001, 'Größe der Textfelder in Byte')
    grenze.byte = Math.floor(g * 3.5)
    try {
      const r = await ab(bert, [notiz(b, gross('B', 1500)), notiz(c, gross('C')), notiz(d, gross('D'))])
      assert.deepEqual(kurz(r), ['ok', 'ok', 'abgleich.grenze'])
      assert.equal(kurz(await ab(bert, [notiz(a, INHALT.notizbuch({ titel: 'A kurz' }), { version_basis: va })]))[0], 'ok', 'kürzen')
      assert.equal(kurz(await ab(bert, [notiz(d, gross('D'))]))[0], 'ok', 'danach ist wieder Platz')
      grenze.byte = g * 2 + 3100
      assert.equal(kurz(await ab(bert, [notiz(b, gross('B lang'), { version_basis: r.ergebnisse[0].zeile.version })]))[0], 'abgleich.grenze', 'vorhandene Zeile wächst nicht darüber')
      assert.equal(kurz(await ab(bert, [{ tabelle: 'notizbuch', id: c, geloescht: true, version_basis: r.ergebnisse[1].zeile.version }]))[0], 'ok', 'löschen geht immer')
    } finally { grenze.byte = alt }
  })

  await t.test('Seiten nach Byte: große Zeilen kommen in mehreren Seiten, jede genau einmal', async () => {
    const ids = Array.from({ length: 5 }, neueId), stand0 = (await ab(carl, [])).stand
    assert.ok((await ab(carl, ids.map((id, i) => notiz(id, gross('E' + i))))).ergebnisse.every(e => e.status === 'ok'))
    const alt = GRENZEN.seiteByte
    GRENZEN.seiteByte = 10_000
    try {
      let r = await ab(carl, [], stand0)
      assert.deepEqual([r.mehr, r.aenderungen.length], [true, 2], 'zwei Zeilen zu 4 KB passen in 10 KB')
      const gesehen = r.aenderungen.map(z => z.id)
      for (let i = 0; r.mehr && i < 10; i++) { r = await ab(carl, [], r.stand); gesehen.push(...r.aenderungen.filter(z => z.tabelle === 'notizbuch').map(z => z.id)) }
      assert.deepEqual(gesehen, ids)
      GRENZEN.seiteByte = 1
      r = await ab(carl, [], stand0)
      assert.deepEqual([r.aenderungen.length, r.mehr], [1, true], 'mindestens eine Zeile je Seite, auch wenn sie allein größer ist')
    } finally { GRENZEN.seiteByte = alt }
  })
})
