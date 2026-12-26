// Regeln der Haushaltsseiten ohne Browser: welche Seite, wer nach mir verwaltet, was ein Austritt nach sich zieht, Fragen beim Beitreten, Code, Worte.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { HAUSHALT, neuerCode } from '../server/haushalt.js'
import { zusammenfuehren } from '../server/beschreibung.js'
import { TABELLEN } from './probe/gemeinsam/tabellen.js'
import { BEREICHE } from './probe/gemeinsam/bereiche.js'

const texte = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')), PROBE = texte('./probe/web/sprachen/de.json'), DE = { ...texte('../web/sprachen/de.json'), ...PROBE }
registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: n, shortCircuit: true } : weiter(n, k)), load: (u, k, weiter) => (u === 'app:sprachen' ? { format: 'module', source: `export default ${JSON.stringify({ de: DE })}`, shortCircuit: true } : weiter(u, k)) })
const R = await import('../web/haushalt-regeln.js'), { amTagNah, gross, tagNah } = await import('../web/worte.js')

const p = (id, rolle = 'mitglied') => ({ id, name: id[0].toUpperCase() + id.slice(1), rolle }), ICH = 'carla'
const h = (id, rolle, andere = [], mehr = {}) => ({ id, name: id, ruht: false, rolle, vorgabe: false, mitglieder: [p(ICH, rolle), ...andere], ruhende: [], antrag: null, ...mehr }), ruht = (id) => ({ id, name: id, ruht: true })

test('Welche Seite ein Haushalt bekommt', () => {
  const faelle = [[ruht('a'), 'wartet'], [h('a', 'verwalter'), 'allein'], [h('a', 'verwalter', [p('ben')]), 'verwalter'], [h('a', 'mitglied', [p('tom', 'verwalter')]), 'mitglied'], [h('a', 'mitglied'), 'mitglied'],
    [h('a', 'verwalter', [], { ruhende: [p('mia')] }), 'bestaetigen'], [h('a', 'verwalter', [p('ben')], { ruhende: [p('mia')] }), 'verwalter'], [{ ...h('a', 'verwalter'), ruhende: undefined }, 'allein']]
  for (const [x, soll] of faelle) assert.equal(R.seiteFuer(x, ICH), soll, JSON.stringify(x))
})

test('Antrag: nur der eigene, und nur ohne Widerspruch', () => {
  const a = { person: ICH, am: 'x', widersprochen: false }
  assert.equal(R.meinAntrag(h('a', 'mitglied', [], { antrag: a }), ICH), a)
  for (const antrag of [null, undefined, { ...a, person: 'ben' }, { ...a, widersprochen: true }]) assert.equal(R.meinAntrag(h('a', 'mitglied', [], { antrag }), ICH), null)
})

test('Nachfolge: nur wer als einziger verwaltet und nicht allein ist, sucht jemanden aus', () => {
  const N = (x) => R.nachfolgeNoetig(x, ICH)
  assert.equal(N(h('a', 'verwalter', [p('ben')])), true); assert.equal(N(h('a', 'verwalter', [p('ben'), p('mia', 'verwalter')])), false); assert.equal(N(h('a', 'verwalter')), false); assert.equal(N(h('a', 'mitglied', [p('ben')])), false)
  assert.equal(N(h('a', 'verwalter', [p('ben')], { ruhende: [p('mia', 'verwalter')] })), true, 'wer wartet, zählt nicht'); assert.equal(N(ruht('a')), false)
})

test('Freigaben enden nur mit denen, die sonst keinen Haushalt mit mir teilen; wer wartet, zählt mit', () => {
  const a = h('a', 'verwalter', [p('ben'), p('mia')], { ruhende: [p('jonas')] }), wen = (...liste) => R.ohneAnderen([a, ...liste], a, ICH).map(x => x.id)
  assert.deepEqual(wen(), ['ben', 'mia', 'jonas']); assert.deepEqual(wen(h('b', 'mitglied', [p('mia')])), ['ben', 'jonas']); assert.deepEqual(wen(h('b', 'mitglied', [], { ruhende: [p('ben'), p('jonas')] })), ['mia']); assert.deepEqual(wen(ruht('b')), ['ben', 'mia', 'jonas'])
  assert.deepEqual(R.ohneAnderen([a, h('b', 'mitglied', [p('mia')])], a, ICH, [p('mia')]), [], 'eine Person allein gefragt')
})

test('Nach dem Austritt: Kopien gehen in den ältesten eigenen Haushalt, einen neuen gibt es nur, wenn keiner bleibt oder keiner dafür da ist', () => {
  const a = h('a', 'mitglied', [p('ben')]), allein = h('allein', 'verwalter'), geteilt = h('b', 'mitglied', [p('tom')]), ziel = (...l) => R.zielDerKopie([a, ...l], a, ICH)?.id ?? null, neu = (kopie, ...l) => R.danachEigener([a, ...l], a, ICH, kopie)
  assert.equal(ziel(geteilt, allein, h('spaeter', 'verwalter')), 'allein'); assert.equal(ziel(geteilt), null); assert.equal(ziel(ruht('c'), h('d', 'verwalter', [], { ruhende: [p('mia')] })), null, 'wo jemand wartet, bin ich nicht allein')
  assert.deepEqual([neu(false), neu(true), neu(false, ruht('c')), neu(false, geteilt), neu(true, geteilt), neu(true, geteilt, allein)], [true, true, true, false, true, false])
  const einsam = h('x', 'verwalter'); assert.equal(R.danachEigener([einsam, geteilt], einsam, ICH, true), false, 'wer allein war, bekommt für die Kopien keinen neuen')
})

test('Der bisherige Haushalt beim Beitreten: der für Neues, gefragt wird nur, wenn ich dort allein bin', () => {
  const v = (x) => ({ ...x, vorgabe: true }), f = (...l) => { const b = R.bisheriger(l, ICH); return b && [b.id, b.allein] }
  assert.deepEqual(f(h('b', 'mitglied', [p('tom')]), v(h('a', 'verwalter'))), ['a', true]); assert.deepEqual(f(v(h('a', 'verwalter', [p('ben')]))), ['a', false]); assert.deepEqual(f(v(h('a', 'verwalter', [], { ruhende: [p('ben')] }))), ['a', false]); assert.equal(f(v(ruht('a')), h('b', 'verwalter')), null)
  const o = (fragen, antworten) => R.offeneFragen({ mitnehmen: true, behalten: true, ...fragen }, { mitnehmen: null, behalten: null, ...antworten })
  assert.deepEqual(o(), ['mitnehmen', 'behalten']); assert.deepEqual(o({}, { mitnehmen: 'nein' }), ['behalten']); assert.deepEqual(o({ mitnehmen: false }), ['behalten']); assert.deepEqual(o({ behalten: false }, { mitnehmen: 'ja' }), [])
})

test('Code: gleich, was der Server für gleich hält; vollständig ab zehn Zeichen', () => {
  assert.equal(R.codeKern(' k7rm4–xwp9t '), 'K7RM4XWP9T'); assert.equal(R.codeKern('oO0-iIlL1'), '00011111'); assert.equal(R.codeKern(''), '')
  assert.equal(R.codeFehlt(' - '), 'Erst den Code eingeben'); assert.equal(R.codeFehlt('K7RM4-XWP9'), 'Erst alle 10 Zeichen eingeben'); assert.equal(R.codeFehlt('k7rm4xwp9t'), false)
  for (let i = 0; i < 50; i++) { const c = neuerCode(); assert.equal(R.codeFehlt(c), false); assert.equal(R.codeKern(c), c.replace('-', '')) }
})

test('Worte: nahe Tage beim Namen, lange Listen kurz, ein Verwalter mit Namen, sonst „ein Verwalter“', () => {
  const vor = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(12); return d.toISOString() }
  const in_ = (n) => new Date(vor(-n)).toLocaleDateString('sv'), JAHR = / \d{4}$/
  assert.deepEqual([-1, 0, 1].map(n => tagNah(in_(n))), ['gestern', 'heute', 'morgen']); assert.deepEqual([-1, 0, 1].map(n => amTagNah(in_(n))), ['gestern', 'heute', 'morgen']); assert.match(amTagNah(in_(-2)), /^am \d+\. /); assert.equal(gross('am 3. Mai'), 'Am 3. Mai')
  // Das Jahr nur, wo es sonst mehrdeutig wäre: Bald ist auch der Januar des nächsten Jahres eindeutig, in elf Monaten nicht, und Vergangenes aus einem anderen Jahr nie
  assert.doesNotMatch(tagNah(in_(20)), JAHR); assert.doesNotMatch(tagNah(in_(300)), JAHR); assert.match(tagNah(in_(-400)), JAHR); assert.match(tagNah(in_(400)), JAHR)
  assert.deepEqual(R.kurz(['a', 'b', 'c', 'd']), ['a', 'b', 'c', 'd']); assert.deepEqual(R.kurz(['a', 'b', 'c', 'd', 'e']), ['a', 'b', 'c', '2 weitere'])
  assert.equal(R.verwalterSatz('haushalt.verwalter_wann', [p('tom')]), 'Wenn Tom die App nicht mehr benutzt'); for (const l of [[], [p('tom'), p('mia')]]) assert.equal(R.verwalterSatz('haushalt.verwalter_wann', l), 'Wenn kein Verwalter mehr die App benutzt')
  assert.deepEqual(R.inWorten([['zettel', 6], ['randnotiz', 1], ['korbzeile', 0]]), ['6 Zettel', '1 Randnotiz'])
})

test('Fehler: ein genauerer Satz ersetzt den des Servers, der Status bleibt', () => {
  const e = { status: 409, schluessel: 'haushalt.voll', message: 'Voll.' }
  assert.deepEqual(R.mitSatz(e, { 'haushalt.voll': 'Genauer.' }), { ...e, message: 'Genauer.' }); assert.equal(R.mitSatz(e, {}), e); assert.equal(R.mitSatz(null, { 'haushalt.voll': 'x' }), null)
})

test('Die Zahlen in den Texten sind die des Servers', () => {
  const web = texte('../web/sprachen/de.json'), nennt = (k, n) => assert.match(web[k], new RegExp(`\\b${n}\\b`), k)
  for (const k of ['weg_code_text', 'codes_unter']) nennt('haushalt.' + k, HAUSHALT.einladungTage)
  for (const k of ['antrag_warten', 'antrag_text_1', 'antrag_text_n', 'antrag_nicht_1', 'antrag_nicht_n']) nennt('haushalt.' + k, HAUSHALT.antragTage)
  nennt('haushalt.code_voll', HAUSHALT.mitglieder); nennt('haushalt.zu_viele', HAUSHALT.haushalte); nennt('haushalt.zu_viele', HAUSHALT.aufgeloestTage); nennt('haushalt.hoechstens', HAUSHALT.haushalte); assert.equal(R.HOECHSTENS, HAUSHALT.haushalte)
})

test('Das Fach nennt je Haushaltstabelle ihre Zahl in Worten und je Bereich, wessen er ist', () => {
  for (const [n, d] of Object.entries(TABELLEN)) if (d.besitz === 'haushalt') for (const e of ['_1', '_n']) assert.match(PROBE['fach.zahl_' + n + e] ?? '', /\{n\} \S/, n + e)
})

test('mitnehmen steht in den gemeinsamen Angaben: Nur dort sieht es die App, die vor dem Wechsel danach fragt', () => {
  assert.ok(TABELLEN.zettel.mitnehmen && TABELLEN.randnotiz.mitnehmen && !TABELLEN.korbzeile.mitnehmen)
  assert.throws(() => zusammenfuehren({ zettel: {} }, { zettel: { mitnehmen: true } }), /„zettel“: mitnehmen gehört in die gemeinsamen Angaben/)
})
