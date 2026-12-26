// Die Grenze zwischen Kern und Fach: Der Kern importiert nichts aus dem Fach, kennt weder den Namen der App noch eine Tabelle, und das Probe-Fach
// übt alles, was ein Fach übergeben kann.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MARKE } from '../../marke.js'
import { EIGENSCHAFTEN, beschreibungenLesen, zusammenfuehren } from '../server/beschreibung.js'
import { BEREICHSFELDER, FELDANGABEN, TABELLENFELDER, ZWECKE } from '../gemeinsam/bereiche.js'
import { FELDER, fachLesen } from '../server/fach.js'
import { fach } from './probe/server/fach.js'

const APP = fileURLToPath(new URL('../../', import.meta.url)), KERN = join(APP, 'kern')
const dateien = readdirSync(KERN, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => join(d.parentPath, d.name))
  .filter(p => !/\/(node_modules|dist|ergebnis)\//.test(p)).map(p => ({ pfad: relative(KERN, p), voll: p }))
const text = (d) => readFileSync(d.voll, 'utf8')
const code = dateien.filter(d => /\.(m?js|cjs|jsx|ts)$/.test(d.pfad)), ohneTests = code.filter(d => !d.pfad.startsWith('test/'))
const pakete = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'))

test('Importe des Kerns bleiben im Kern, außer marke.js und Paketen', () => {
  assert.ok(code.length > 80, 'Dateien gefunden: ' + code.length)
  const falsch = [], erlaubt = new Set(Object.keys(pakete.dependencies)), auchInTests = new Set(Object.keys(pakete.devDependencies))
  for (const d of code) for (const [, a, b, c] of text(d).matchAll(/(?:^|[\s;}])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {
    const ziel = a ?? b ?? c
    if (ziel.startsWith('.')) {
      const voll = resolve(dirname(d.voll), ziel)
      if (voll !== join(APP, 'marke.js') && !voll.startsWith(KERN + '/')) falsch.push(d.pfad + ' → ' + ziel)
      // Was ausgeliefert wird, hängt nie an den Tests
      if (!d.pfad.startsWith('test/') && voll.startsWith(join(KERN, 'test'))) falsch.push(d.pfad + ' → ' + ziel)
    } else if (!isBuiltin(ziel) && ziel !== 'app:sprachen' && !ziel.startsWith('data:')) {
      const paket = ziel.split('/').slice(0, ziel.startsWith('@') ? 2 : 1).join('/')
      if (!erlaubt.has(paket) && !(auchInTests.has(paket) && (d.pfad.startsWith('test/') || d.pfad === 'web/bau.mjs'))) falsch.push(d.pfad + ' → ' + ziel)
    }
  }
  assert.deepEqual(falsch, [])
  // Als Datei gelesen wird außerhalb nur package.json (Version) und package-lock.json (Test der Pakete)
  const gelesen = code.flatMap(d => [...text(d).matchAll(/new URL\(\s*['"](\.[^'"]*)['"]\s*,\s*import\.meta\.url/g)].map(m => [d.pfad, resolve(dirname(d.voll), m[1])]))
    .filter(([, p]) => p !== KERN && !p.startsWith(KERN + '/')).map(([d, p]) => d + ' → ' + relative(APP, p))
  assert.deepEqual(gelesen.filter(x => !/ → (package\.json)?$/.test(x)), [])
  assert.deepEqual(gelesen.filter(x => !x.startsWith('test/')), ['server/version.js → package.json'])
})

test('Der Name der App steht im Kern nirgends, der des Vorbilds nur in HERKUNFT.md; Umgebungsvariablen tragen den Vorsatz', () => {
  const lesbar = dateien.filter(d => !/\.(woff2|png)$/.test(d.pfad))
  const nennt = (wort) => lesbar.filter(d => (d.pfad + text(d)).toLowerCase().includes(wort)).map(d => d.pfad)
  for (const wort of [MARKE.technisch, MARKE.name.toLowerCase()]) assert.deepEqual(nennt(wort), [])
  assert.deepEqual(nennt('kellersthenic').filter(p => p !== 'test/grenze.test.js'), ['HERKUNFT.md'])
  const fremd = ohneTests.filter(d => d.pfad.startsWith('server/')).flatMap(d => [...text(d).matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)].map(m => m[1])).filter(n => !n.startsWith(MARKE.vorsatz))
  assert.deepEqual([...new Set(fremd)].sort(), ['LD_LIBRARY_PATH', 'NODE_ENV', 'PATH', 'PGPASSWORD', 'TZ'])
})

test('Der Kern nennt keine Tabelle des Fachs in SQL oder als Tabelle in einem Aufruf', async () => {
  const eigene = join(APP, 'gemeinsam/tabellen.js')
  const namen = [...Object.keys(fach.tabellen), 'merker', ...(existsSync(eigene) ? Object.keys((await import(pathToFileURL(eigene).href)).TABELLEN) : [])]
  const l = namen.join('|'), muster = new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\\s+(?:public\\.)?(?:${l})\\b|tabelle:\\s*['"\`](?:${l})['"\`]|(?:useZeilen|speichern|alle|holen|aendern|anlegen)\\(\\s*['"\`](?:${l})['"\`]`, 'i')
  const quellen = dateien.filter(d => !d.pfad.startsWith('test/') && /\.(m?js|jsx|sql)$/.test(d.pfad))
  assert.deepEqual(quellen.filter(d => muster.test(text(d))).map(d => d.pfad), [])
  assert.ok(muster.test(`SELECT 1 FROM notizbuch`) && muster.test(`useZeilen('kasten')`), 'das Muster greift')
})

test('Das Probe-Fach übt jede Eigenschaft einer Tabelle und jedes Feld der Übergabe', () => {
  const benutzt = new Set(Object.values(fach.tabellen).flatMap(d => Object.keys(d)))
  assert.deepEqual(Object.keys(EIGENSCHAFTEN).filter(k => !benutzt.has(k)), [])
  assert.deepEqual(Object.keys(FELDER).filter(k => !(k in fach)), [])
})

test('Der Start bricht bei einer falschen Beschreibung ab', () => {
  const T = { type: 'string' }, gut = { besitz: 'person', strom: 'ich', tag: null, spalten: { a: ['text', T], l: ['json', { type: 'array' }] }, grenze: { zeilen: 1, byte: 1 } }
  assert.equal(beschreibungenLesen({ gut }).get('gut').schema.required.length, 2); assert.deepEqual(beschreibungenLesen({ gut: { ...gut, einzeln: 'l' } }).get('gut').schema.required, ['a'], 'die Zeiten darf eine ältere App weglassen')
  const faelle = {
    'unbekannte Eigenschaft „kinder“': { kinder: [] }, 'grenze': { grenze: undefined }, 'besitz': { besitz: 'alle' }, 'strom': { strom: 'x' }, 'keine Spalte vom Typ datum': { tag: undefined },
    'unbekannter Typ': { spalten: { a: ['liste', T] } }, 'Nachkommastellen fehlen': { spalten: { a: ['zahl', T] } }, 'Schema fehlt': { spalten: { a: ['text'] } }, '„version“ geht nicht': { lesen: { version: 'int' } }, 'steht doppelt': { nurServer: ['a'] },
    'optional: Spalte „b“': { optional: { b: 1 } }, 'schluessel: Spalte „b“': { schluessel: ['b'] }, 'keine Liste': { vereinigen: { a: null } }, 'null oder Schlüsselfeld': { vereinigen: ['l'] }, 'muss vorher stehen': { bezug: { a: { ziel: 'spaeter', art: 'fest' } } },
    'art muss': { bezug: { a: { ziel: 'gut', art: 'lose' } } }, 'ein weicher muss leer sein dürfen': { bezug: { a: { ziel: 'gut', art: 'weich' } } }, 'zusatz ohne lesen': { zusatz: () => ({}) }, 'einzeln: Spalte „b“': { einzeln: 'b' }, 'einzeln: „a“ braucht': { einzeln: 'a' }, 'einzeln: „l“ braucht': { einzeln: 'l', vereinigen: { l: null } }, 'einzeln geht nicht': { einzeln: 'l', schluessel: ['a'] }, 'nurLesen schreibt': { nurLesen: true, pruefen: () => {} }, 'schließen sich aus': { festeId: true, schluessel: ['a'] }
  }
  for (const [meldung, d] of Object.entries(faelle)) assert.throws(() => beschreibungenLesen({ gut, probe: { ...gut, ...d } }), (e) => e.message.includes(meldung), meldung)
  assert.throws(() => beschreibungenLesen({ 'x; DROP': gut }), /ungültiger Name/)
  assert.throws(() => zusammenfuehren({ a: {} }, {}), /fehlt im Server/); assert.throws(() => zusammenfuehren({}, { a: {} }), /fehlt in den gemeinsamen/)
  assert.throws(() => zusammenfuehren({ a: { tag: null } }, { a: { tag: 'x' } }), /doppelt angegeben: tag/)
})

test('Der Start bricht bei einer falschen Übergabe ab', () => {
  assert.throws(() => fachLesen({ ...fach, wuensche: [] }), /unbekanntes Feld „wuensche“/)
  const arten = (app) => () => fachLesen({ ...fach, verbindungsarten: { app } })
  assert.throws(arten({ lesen: {} }), /unbekannte Angabe „lesen“/); assert.throws(arten({ schreiben: ['geheimnis'] }), /lässt sich nicht schreiben/)
  assert.throws(arten({ schreiben: ['summe'] }), /lässt sich nicht schreiben/); assert.throws(() => fachLesen({ ...fach, verbindungsarten: { haus: {} } }), /unbekannte Verbindungsart/)
  const f = fachLesen(fach); assert.equal(fachLesen(f), f)
  const A = (x) => () => fachLesen({ ...fach, auftraege: { ...fach.auftraege, x } }), lauf = async () => {}, Z = (x) => () => fachLesen({ ...fach, ziele: { ...fach.ziele, neu: x } }), P = (...zeitplan) => () => fachLesen({ ...fach, zeitplan }), fest = { namen: ['a.example'], frist: 1, hoechstens: 1 }
  const faelle = [[A({ platz: 'eilig', lauf }), /platz: meldung, leicht, ki, schwer/], [A({ platz: 'leicht' }), /Funktion lauf/], [A({ platz: 'schwer', lauf }), /datei \(URL\)/], [A({ platz: 'leicht', lauf, wiederholen: 9 }), /wiederholen: 0 bis 3/], [A({ platz: 'leicht', lauf, frist: 0 }), /frist/], [A({ platz: 'leicht', lauf, eile: 1 }), /unbekannte Angabe „eile“/],
    [() => fachLesen({ ...fach, auftraege: { 'kern.zustellen': { platz: 'leicht', lauf } } }), /ungültiger Name/], [P({ art: 'gibtsnicht', alle: 1 }), /gibt es nicht/], [P({ art: 'probe.plan' }), /uhrzeit \(HH:MM\) oder alle/], [P({ art: 'probe.plan', uhrzeit: '4:20' }), /uhrzeit/], [P({ art: 'probe.plan', uhrzeit: '04:20', alle: 5 }), /uhrzeit/], [P({ art: 'probe.plan', alle: 5 }, { art: 'probe.plan', alle: 6 }), /steht doppelt/],
    [Z(fest), null], [() => fachLesen({ ...fach, ziele: { push: fest } }), /ungültiger Name/], [Z({ ...fest, farbe: 1 }), /unbekannte Angabe „farbe“/], [Z({ frist: 1, hoechstens: 1 }), /namen oder umgebung/], [Z({ ...fest, umgebung: 'APP_X' }), /namen oder umgebung/], [Z({ umgebung: 'X_URL', frist: 1, hoechstens: 1 }), /muss mit APP_ beginnen/], [Z({ ...fest, namen: ['*'] }), /Liste aus Namen/], [Z({ ...fest, namen: ['10.0.0.1'] }), /Liste aus Namen/],
    [Z({ ...fest, namen: 'oeffentlich' }), /braucht jePerson/], [Z({ ...fest, ohneDaten: 1 }), /frist oder ohneDaten/], [Z({ ...fest, hoechstens: undefined }), /hoechstens fehlt/], [Z({ ...fest, gesamt: { anzahl: 1 } }), /anzahl und minuten/], [() => fachLesen({ ...fach, anlaesse: ['Mit Leerzeichen'] }), /Anlass/]]
  for (const [fn, muster] of faelle) if (muster) assert.throws(fn, muster); else fn()
})

test('Nach draußen verbindet im Server nur ausgang.js', () => {
  const muster = /\bfetch\s*\(|\bhttps?\.(?:request|get)\b|(?:from|import\()\s*['"](?:node:)?(?:https?|http2|net|tls|dgram|dns|dns\/promises|undici)['"]|\bWebSocket\b|\bEventSource\b/
  const server = [...ohneTests.filter(d => d.pfad.startsWith('server/')), ...readdirSync(join(APP, 'server'), { recursive: true, withFileTypes: true }).filter(d => d.isFile() && d.name.endsWith('.js')).map(d => ({ pfad: '../server/' + d.name, voll: join(d.parentPath, d.name) }))]
  assert.ok(server.length > 40)
  // app.js und anmeldeschutz.js rechnen nur mit Adressen
  const nurRechnen = (d) => ['server/app.js', 'server/anmeldeschutz.js'].includes(d.pfad) && !/\bnet\.|\bcreateConnection\b|\bnew Socket\b/.test(text(d))
  assert.deepEqual(server.filter(d => muster.test(text(d)) && !nurRechnen(d)).map(d => d.pfad), ['server/ausgang.js'])
})

test('Der Start bricht bei falschen Bereichen ab, auch bei einem Feld, das keiner zuordnet', () => {
  const B = fach.bereiche, mit = (b) => () => fachLesen({ ...fach, bereiche: { ...B, ...b } }), g = B.geheim, G = (x) => mit({ geheim: { ...g, ...x } }), T = (x) => G({ zwecke: {}, tabellen: { geheimnis: { ...g.tabellen.geheimnis, ...x } } })
  const faelle = [[mit({ 'x y': g }), /ungültiger Name/], [mit({ server: g }), /ungültiger Name/], [G({ farbe: 1 }), /unbekannte Angabe „farbe“/], [G({ tabellen: ['geheimnis'] }), /tabellen fehlt/], [T({ alles: true }), /unbekannte Angabe „alles“/], [T({ felder: { datum: { titel: 'x' } } }), /unbekannte Angabe „titel“/],
    [T({ felder: { datum: {} } }), /name fehlt/], [G({ zwecke: { alle: true } }), /unbekannter Zweck/], [G({ zwecke: { app: { geheimnis: ['x'] } } }), /„geheimnis\.x“ gibt es nicht/], [G({ zwecke: { haus: { geheimnis: ['notiz'] } } }), /ist eine Notiz/],
    [T({ felder: { datum: { name: 'x' }, stufe: { name: 'x' } } }), /„geheimnis\.notiz“ gehört zu keinem Bereich/], [T({ felder: { ...g.tabellen.geheimnis.felder, x: { name: 'x' } } }), /Spalte „geheimnis\.x“ gibt es nicht/], [T({ wo: { x: [1] } }), /Spalte „geheimnis\.x“/],
    [G({ zwecke: {}, tabellen: { ...g.tabellen, zettel: { felder: {} } } }), /gehört einem Haushalt/], [G({ zwecke: {}, tabellen: { ...g.tabellen, nix: { felder: {} } } }), /„nix“ gibt es nicht/], [mit({ tagebuch: { ...B.tagebuch, zwecke: {} } }), /Zweck eintragen/]]
  for (const [fn, muster] of faelle) assert.throws(fn, muster)
  assert.throws(() => fachLesen({ ...fach, ohneBereich: fach.ohneBereich.slice(1) }), /„kasten\.name“ gehört zu keinem Bereich/)
})

test('Das Probe-Fach übt jede Angabe eines Bereichs und jeden Zweck, der schon Empfänger hat', () => {
  const b = Object.values(fach.bereiche), t = b.flatMap(x => Object.values(x.tabellen)), f = t.flatMap(x => Object.values(x.felder)), da = (l) => new Set(l.flatMap(x => Object.keys(x)))
  for (const [angaben, l] of [[BEREICHSFELDER, b], [TABELLENFELDER, t], [FELDANGABEN, f]]) assert.deepEqual(Object.keys(angaben).filter(k => !da(l).has(k)), [])
  assert.deepEqual(ZWECKE.filter(z => !b.some(x => z in x.zwecke)), ['anbieter', 'trainingsapp'])
})

test('Die Texte des Kerns kennen kein Fach', () => {
  for (const p of ['server/sprachen/de.json', 'web/sprachen/de.json']) for (const [k, w] of Object.entries(JSON.parse(readFileSync(join(KERN, p), 'utf8'))))
    assert.doesNotMatch(w, /Training|Übung|Einheit|Coach|Muskel|Ernährung|Lebensmittel|Rezept/, `${p}: ${k}`)
})
