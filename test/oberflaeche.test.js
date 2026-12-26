// Was sich an der Oberfläche ohne Browser prüfen lässt: Name, Texte, Klassen, Farben, Tag in der Adresse, Rechnen am Weg.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MARKE } from '../marke.js'
import { sprachenLesen, KERNSPRACHEN } from '../kern/web/bau.mjs'
import { TABELLEN } from '../gemeinsam/tabellen.js'
import { BEREICHE } from '../gemeinsam/bereiche.js'
import { ohneSprachen } from '../kern/test/idb.js'
import { grussZeit, tagAus } from '../web/src/tag.js'
import { TAGESWEG, ZIEL, bahn, bisAnteil, linie, punktBei, stelle } from '../web/src/weg.js'

ohneSprachen()
const { BEREICHSTEXTE } = await import('../kern/web/teilen.js')
const pfad = (p) => fileURLToPath(new URL('../' + p, import.meta.url)), lesen = (p) => readFileSync(pfad(p), 'utf8')
const dateien = (ordner, muster) => readdirSync(pfad(ordner), { recursive: true }).filter(n => muster.test(n) && !/^(dist|sprachen)\//.test(n)).map(n => ordner + '/' + n)
const { de } = await sprachenLesen([KERNSPRACHEN, pfad('web/sprachen')]), eigene = JSON.parse(lesen('web/sprachen/de.json'))
const code = [...dateien('web/src', /\.jsx?$/), ...dateien('kern/web', /\.jsx?$/)].map(p => [p, lesen(p)])

test('Seite und Manifest tragen den Namen und die Farbe der App', () => {
  const html = lesen('web/index.html'), m = JSON.parse(lesen('web/manifest.webmanifest'))
  assert.match(html, new RegExp(`<title>${MARKE.name}</title>`)); assert.match(html, new RegExp(`apple-mobile-web-app-title" content="${MARKE.name}"`)); assert.match(html, new RegExp(`<noscript>${MARKE.name} `))
  assert.deepEqual([m.name, m.short_name], [MARKE.name, MARKE.name])
  const grund = lesen('web/icon.svg').match(/<rect[^>]*fill="(#\w+)"/)[1]; assert.deepEqual([m.theme_color, m.background_color], [grund, grund])
  const css = lesen('web/stil.css'); assert.ok(html.includes(`theme-color" content="${css.match(/data-bereich=heute\] \{[^}]*--held1: (#\w+)/)[1]}"`), 'Statusleiste wie die Kopfzeile von „Heute“')
  for (const i of m.icons) assert.ok(existsSync(pfad('web' + i.src)), i.src)
})

test('Das Zeichen in der Kopfzeile ist dasselbe wie im Symbol der App', () => {
  const teile = (s) => [...s.matchAll(/<path fill="(#\w+)" d="([^"]+)"/g)].map(m => m.slice(1)), kopf = lesen('web/src/motiv.jsx').match(/export const Zeichen = .*/)[0]
  assert.equal(teile(kopf).length, 2); assert.deepEqual(teile(kopf), teile(lesen('web/icon.svg')))
})

test('Texte: jeder benutzte Schlüssel ist da, kein eigener liegt brach, kein Wort des Vorbilds', () => {
  const alles = code.map(([, s]) => s).join('\n'), fehlt = new Set()
  const vorne = new Set(Object.keys(de).map(k => k.split('.')[0])), da = (k) => k in de || (k + '_1' in de && k + '_n' in de) || Object.keys(de).some(x => x.startsWith(/[._]$/.test(k) ? k : k + '.'))
  // Aus dem Kern nur, was er vom Fach erwartet (kern/web/fach.js, Texte); seine eigenen prüft kern/test/sprache.test.js
  for (const [p, s] of code) for (const [, k] of s.matchAll(/'([a-z_]+(?:\.[a-z0-9_]*)+)'/g)) if ((p.startsWith('web/') ? vorne.has(k.split('.')[0]) : k.startsWith('fach.')) && !/\.jsx?$/.test(k) && !da(k)) fehlt.add(p + ': ' + k)
  // Je Haushaltstabelle ihre Zahl in Worten (kern/web/fach.js, Texte); solange es keine solche Tabelle gibt, fehlt der erste zu Recht
  const zahlen = Object.entries(TABELLEN).filter(([, d]) => d.besitz === 'haushalt').flatMap(([n]) => [`fach.zahl_${n}_1`, `fach.zahl_${n}_n`]); if (!zahlen.length) fehlt.delete('kern/web/haushalt-regeln.js: fach.zahl_')
  assert.deepEqual(zahlen.filter(k => !(k in de)), [])
  assert.deepEqual([...fehlt], [])
  // Zusammengesetzt: t('nav.' + name), t(name + '.frage'), t('tabelle.' + tabelle)
  const teile = [...alles.matchAll(/'([a-z_]+\.[a-z_]*)' \+/g)].map(m => m[1]), enden = [...alles.matchAll(/\+ '(\.[a-z_]+)'/g)].map(m => m[1])
  assert.deepEqual(Object.keys(eigene).filter(k => !alles.includes(`'${k}'`) && !teile.some(x => k.startsWith(x)) && !enden.some(x => k.endsWith(x))), [])
  for (const [k, w] of Object.entries(de)) assert.doesNotMatch(w, /\b(Einheit|Training|Trainings|Übung|Übungen|Kellersthenic)\b/, k)
})

test('Freigaben: Jeder Bereich hat jeden Satz, den seine Seite braucht', () => {
  assert.deepEqual(Object.keys(BEREICHE).flatMap(id => BEREICHSTEXTE.map(x => `fach.bereich_${id}_${x}`)).filter(k => !eigene[k]), [])
})

test('Jede Klasse, die ein Baustein benutzt, steht im Stylesheet', () => {
  const css = lesen('web/stil.css').replace(/\/\*[\s\S]*?\*\//g, ''), stil = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)/g)].map(m => m[1]))
  // Nur zum Wiederfinden oder als Zusatz ohne eigenes Aussehen
  const OHNE = new Set(['schluessel', 'weiteres-reiter', 'reiter-inhalt', 'kurve-tabelle', 'blatt-frage', 'r'])
  const benutzt = new Map()
  for (const [p, s] of code) for (const [, a, b] of s.matchAll(/\b(?:class|klasse)=(?:"([^"]+)"|\{'([^']+)'[^}]*\})/g)) for (const k of (a ?? b).trim().split(/\s+/)) if (/^[a-z]/.test(k)) benutzt.set(k, p)
  assert.ok(benutzt.size > 60, 'gefunden: ' + benutzt.size)
  assert.deepEqual([...benutzt].filter(([k]) => !stil.has(k) && !OHNE.has(k)).map(([k, p]) => `${k} (${p})`), [])
  assert.deepEqual(['buehne-landschaft', 'kante', 'landschaft', 'panorama', 'vorn'].filter(k => !stil.has(k)), [], 'Klassen des Motivs')
})

test('Farben: der Block ist der erzeugte, dunkel wird es nur über die eine Bedingung', (t) => {
  const css = lesen('web/stil.css'), ohne = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const s of ohne.match(/prefers-color-scheme[^)]*\)/g)) assert.match(s, /^prefers-color-scheme:\s*dark\)$/)
  assert.doesNotMatch(ohne, /light-dark\(|0\.01px|99999px/)
  let block
  try { block = execFileSync('python3', [pfad('werkzeuge/bereichsfarben.py')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch (e) { if (e.code === 'ENOENT') return t.skip('python3 fehlt'); throw e }
  assert.ok(css.includes(block), 'werkzeuge/bereichsfarben.py erzeugt etwas anderes, als in stil.css steht')
  for (const b of ['heute', 'kueche', 'eintragen', 'verlauf', 'profil']) assert.equal(css.split(`[data-bereich=${b}]`).length, 3, b + ' hell und dunkel')
})

test('Tag in der Adresse: nur ein möglicher Tag bis heute, sonst heute', () => {
  const heute = '2026-12-25', f = (x) => tagAus(x, heute)
  for (const gut of ['2026-12-25', '2026-12-24', '2024-02-29', '1900-01-01']) assert.equal(f(gut), gut)
  for (const schlecht of [undefined, '', 'gestern', '2026-12-26', '2026-02-29', '2026-13-01', '2026-12-32', '2026-1-1', '1899-12-31', '2026-12-24x', '-2026-12-24', '../../etc']) assert.equal(f(schlecht), heute, String(schlecht))
  assert.deepEqual([0, 3, 4, 10, 11, 17, 18, 23].map(grussZeit), ['abend', 'abend', 'morgen', 'morgen', 'tag', 'tag', 'abend', 'abend'])
})

test('Tagesweg: gleichmäßig, von links herein, der Standort läuft nur vorwärts und erreicht beim Ziel den Wegweiser', () => {
  const l = TAGESWEG.slice(1).map((p, i) => Math.hypot(p[0] - TAGESWEG[i][0], p[1] - TAGESWEG[i][1])), mitte = l.reduce((a, b) => a + b) / l.length
  assert.ok(l.every(x => Math.abs(x - mitte) < mitte * .1), 'gleiche Abstände'); assert.ok(TAGESWEG[0][0] <= -970 && TAGESWEG.at(-1)[0] > 530, 'reicht über beide Ränder')
  const s = [-1, 0, .1, .5, .99, 1, 1.05, 1.25, 9].map(stelle)
  assert.equal(s[0], s[1]); assert.ok(s.slice(1, 8).every((x, i) => !i || x > s[i]), s.join()); assert.equal(s[7], s[8]); assert.ok(s[8] < 1); assert.ok(Math.abs(stelle(1) - ZIEL) < 1e-9)
  const [x, y] = punktBei(TAGESWEG, stelle(0)); assert.ok(x > 10 && x < 60 && y > 190, 'am Anfang links im Bild: ' + [x, y])
  assert.deepEqual(punktBei(TAGESWEG, 0), TAGESWEG[0]); assert.deepEqual(punktBei(TAGESWEG, 2), TAGESWEG.at(-1)); assert.equal(bisAnteil(TAGESWEG, 1).length, TAGESWEG.length); assert.equal(bisAnteil(TAGESWEG, 0).length, 1)
  assert.match(linie(bahn(['ab', 0, 0], ['bis', 10, 5])), /^M0 0L[\d. L]+10 5$/)
})
