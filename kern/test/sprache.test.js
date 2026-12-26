import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MARKE } from '../../marke.js'

const wurzel = fileURLToPath(new URL('../', import.meta.url)) // kern/
function dateien(ordner, endung) {
  return readdirSync(ordner).flatMap(n => { const p = join(ordner, n); return statSync(p).isDirectory() ? dateien(p, endung) : endung.test(n) ? [p] : [] })
}
// Schlüssel als Zeichenkette im Code: t('a.b'), Fehler(…, 'a.b'), auch in Bedingungen (t(x ? 'a.b' : 'a.c')).
// Im Server nur Fehlermeldungen und t(…): Protokollaktionen (z. B. 'benutzer.angelegt') sind keine Texte.
const ALLE = /'([a-z_]+(?:\.[a-z0-9_]*)+)'/g
const SERVER = /(?:Fehler\(\d+,\s*|\bt\(|fehler=)'?([a-z_]+(?:\.[a-z0-9_]*)+)'/g
function schluessel(text, bekannt, muster) { return [...text.matchAll(muster)].map(m => m[1]).filter(k => bekannt(k)) }

const SERVERTEXTE = JSON.parse(readFileSync(join(wurzel, 'server/sprachen/de.json'), 'utf8'))

test('Jeder benutzte Sprachschlüssel steht in de.json', () => {
  for (const [code, json, muster, praefixe] of [
    ['web', 'web/sprachen/de.json', ALLE, null],
    ['server', 'server/sprachen/de.json', SERVER, ['fehler', 'anmeldung', 'passwort', 'benutzer', 'sicherung', 'sitzung', 'oidc', 'totp', 'abgleich', 'verbindung', 'haushalt', 'einladung', 'freigabe', 'person', 'hinweis']]
  ]) {
    const d = JSON.parse(readFileSync(join(wurzel, json), 'utf8'))
    const vorne = new Set(praefixe || Object.keys(d).map(k => k.split('.')[0]))
    const istSchluessel = (k) => vorne.has(k.split('.')[0]) && !/\.(js|jsx|json|sql|mjs)$/.test(k)
    const fehlt = new Set()
    for (const datei of dateien(join(wurzel, code), /\.(js|jsx)$/)) {
      for (const k of schluessel(readFileSync(datei, 'utf8'), istSchluessel, muster)) {
        // Einzahl und Mehrzahl: anzahl('x', n) nimmt x_1 oder x_n
        if (k in d || (k + '_1' in d && k + '_n' in d)) continue
        // Präfix für zusammengesetzte Schlüssel (t('status.' + s)): mindestens ein Eintrag beginnt damit
        if (Object.keys(d).some(x => x.startsWith(/[._]$/.test(k) ? k : k + '.'))) continue
        // Fehler des Servers, auf die die App eigens reagiert (e.schluessel === '…'), stehen in dessen Texten
        if (code === 'web' && k in SERVERTEXTE) continue
        fehlt.add(k)
      }
    }
    assert.deepEqual([...fehlt], [], `${json}: fehlende Schlüssel`)
  }
})

test('Jeder Satz, den der Kern vom Fach erwartet, steht auch in den Texten des Probe-Fachs', () => {
  const d = JSON.parse(readFileSync(join(wurzel, 'test/probe/web/sprachen/de.json'), 'utf8')), benutzt = dateien(join(wurzel, 'web'), /\.(js|jsx)$/).flatMap(p => [...readFileSync(p, 'utf8').matchAll(ALLE)].map(m => m[1])).filter(k => k.startsWith('fach.') && !/\.jsx?$/.test(k))
  assert.ok(benutzt.length >= 4); assert.deepEqual(benutzt.filter(k => !(k in d) && !(k + '_1' in d && k + '_n' in d) && !Object.keys(d).some(x => /[._]$/.test(k) && x.startsWith(k))), [])
})

test('Texte mit Platzhaltern bekommen ihre Werte', () => {
  // Aufruf mit nur einem Argument, t('a.b'): Der Platzhalter stünde sonst als „{name}“ auf der Seite.
  const d = JSON.parse(readFileSync(join(wurzel, 'web/sprachen/de.json'), 'utf8')), ohne = []
  for (const datei of dateien(join(wurzel, 'web'), /\.(js|jsx)$/)) for (const [, arg] of readFileSync(datei, 'utf8').matchAll(/\bt\(((?:[^()',]|'[^']*')*)\)/g)) {
    for (const [, k] of arg.matchAll(/'([a-z_0-9]+(?:\.[a-z0-9_]+)+)'/g)) if (/\{(?!app\})\w+\}/.test(d[k] || "")) ohne.push(k)
  }
  assert.deepEqual(ohne, [])
})

test('Tag und Zahl im Satz: „heute“ ohne „am“, eins in der Einzahl', async () => {
  // „app:sprachen“ erzeugt sonst kern/web/bau.mjs beim Bündeln
  registerHooks({
    resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: 'app:sprachen', shortCircuit: true } : weiter(n, k)),
    load: (u, k, weiter) => (u === 'app:sprachen' ? { format: 'module', source: `export default { de: ${readFileSync(join(wurzel, 'web/sprachen/de.json'), 'utf8')} }`, shortCircuit: true } : weiter(u, k))
  })
  const { t } = await import('../web/sprache.js'), { amTag, amTagWort, anzahl, datumText, heuteDatum, tagLang, tagWort, zeitText } = await import('../web/worte.js')
  assert.equal(amTag(heuteDatum()), 'heute'); assert.equal(amTag('2025-12-01'), 'am 1. Dezember 2025')
  // Ein Tag aus einem anderen Jahr nennt es, einer aus diesem nicht
  const vorjahr = Number(heuteDatum().slice(0, 4)) - 1, tag = vorjahr + '-12-02', zeit = new Date(tag + 'T12:19:00').toISOString()
  for (const [text, muster] of [[datumText(tag), /^\w\w\., 02\.12\.\d{4}$/], [tagLang(tag), /^\w\w\., 2\. Dezember \d{4}$/], [tagWort(tag), /^\w+, 02\.12\.\d{4}$/], [amTagWort(tag), /^am \w+, 02\.12\.\d{4}$/], [zeitText(zeit), /^\w\w\., 02\.12\.\d{4}, 12:19$/]]) { assert.match(text, muster); assert.ok(text.includes(String(vorjahr)), text) }
  for (const text of [datumText(heuteDatum()), tagLang(heuteDatum()), zeitText(Date.now())]) assert.doesNotMatch(text, /\d{4}/)
  assert.equal(t('app.titel'), MARKE.name, '{app} ist immer der Name der App')
  assert.match(anzahl('abgleich.abmelden_frage', 1), /^1 Änderung ist /)
  assert.match(anzahl('totp.eingerichtet_seit', 1, { datum: '1.12.2026' }), /Noch 1 Wiederherstellungscode\.$/)
})

test('Kern und Fach: Texte kommen zusammen, ein doppelter Schlüssel bricht Start und Bau ab', async () => {
  const { sprachenErgaenzen, t } = await import('../server/sprache.js'), { sprachenLesen, KERNSPRACHEN } = await import('../web/bau.mjs')
  const ordner = (texte) => { const o = mkdtempSync(join(tmpdir(), 'app-sprachen-')); writeFileSync(join(o, 'de.json'), JSON.stringify(texte)); return o }
  sprachenErgaenzen(ordner({ 'fach.eins': 'Eins aus {app}.' })); assert.equal(t('fach.eins'), `Eins aus ${MARKE.name}.`)
  assert.throws(() => sprachenErgaenzen(ordner({ 'fach.zwei': 'x', 'fehler.intern': 'y' })), /doppelt.*fehler\.intern/); assert.equal(t('fach.zwei'), 'fach.zwei', 'nichts halb übernommen')
  const { de } = await sprachenLesen([KERNSPRACHEN, ordner({ 'fach.drei': 'Drei' })]); assert.ok(de['fach.drei'] && de['anmelden.los'])
  await assert.rejects(sprachenLesen([KERNSPRACHEN, ordner({ 'anmelden.los': 'x' })]), /doppelt.*anmelden\.los/)
})

test('Sprache der Meldungen aus Accept-Language, sonst Deutsch', async () => {
  const { spracheAus, SPRACHEN } = await import('../server/sprache.js')
  assert.equal(spracheAus(undefined), 'de')
  assert.equal(spracheAus('de-AT,de;q=0.9'), 'de')
  assert.equal(spracheAus('xx-YY, de;q=0.5'), 'de')
  if (!SPRACHEN.fr) assert.equal(spracheAus('fr-FR'), 'de', 'ohne Datei Deutsch')
})

test('Ein Tag im Satz: „heute“ steht nie hinter „am“, „vom“ oder „zum“', async () => {
  const de = JSON.parse(readFileSync(join(wurzel, 'web/sprachen/de.json'), 'utf8'))
  registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: n, shortCircuit: true } : weiter(n, k)),
    load: (u, k, weiter) => (u === 'app:sprachen' ? { format: 'module', source: `export default ${JSON.stringify({ de })}`, shortCircuit: true } : weiter(u, k)) })
  const { amTag, heuteDatum, tagMonat } = await import('../web/worte.js')
  assert.equal(amTag(heuteDatum()), 'heute'); assert.equal(amTag('2020-03-03'), 'am ' + tagMonat('2020-03-03'))
  // Diese Angaben können „heute“ oder „gestern“ heißen. Nie heute: amTag selbst.
  const falsch = [], NIE_HEUTE = ['zeit.am']
  for (const datei of dateien(join(wurzel, 'web'), /\.(js|jsx)$/)) for (const [, aufruf, werte] of readFileSync(datei, 'utf8').matchAll(/\bt\(([^{}]*?), \{([^{}]*)\}/g))
    for (const [, name] of werte.matchAll(/(\w+): (?:tagMonat|tagKurz|tagWort)\(/g)) for (const [, k] of aufruf.matchAll(/'([a-z0-9_.]+)'/g))
      if (new RegExp(`\\b(am|vom|zum) \\{${name}\\}`).test(de[k] || '') && !NIE_HEUTE.includes(k)) falsch.push(k)
  assert.deepEqual(falsch, [])
})

test('Jede Ablehnung eines Eintrags hat in der App einen Satz: Die Seite zeigt ihn beim sofortigen Speichern und unter „Nicht übernommen“', () => {
  const d = JSON.parse(readFileSync(join(wurzel, 'web/sprachen/de.json'), 'utf8')), k = new Set([...readFileSync(join(wurzel, 'server/abgleich.js'), 'utf8').matchAll(/(?:Abgelehnt\(|fehler: )'((?:abgleich|haushalt)\.[a-z_]+)'/g)].map(m => m[1]))
  assert.ok(k.size >= 9, [...k].join()); assert.deepEqual([...k].filter(x => !d[x]), [])
})
