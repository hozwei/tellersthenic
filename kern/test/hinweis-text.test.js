// Hinweise in Worten: Jede Art, die der Server verschickt, hat ihre Frage oder Nachricht, und die Antworten sind genau die, die gerade etwas bewirken.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { KERNSPRACHEN, sprachenLesen } from '../web/bau.mjs'
import { datumPlus } from '../gemeinsam/zeit.js'
import { BEREICHE } from './probe/gemeinsam/bereiche.js'

const wurzel = new URL('../', import.meta.url), { de } = await sprachenLesen([KERNSPRACHEN, fileURLToPath(new URL('./probe/web/sprachen', import.meta.url))])
registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: 'app:texte', shortCircuit: true } : weiter(n, k)), load: (u, k, weiter) => (u === 'app:texte' ? { format: 'module', source: `export default ${JSON.stringify({ de })}`, shortCircuit: true } : weiter(u, k)) })
const { gruppenText, hinweisMarke, hinweisText, resteText, ruhendeText } = await import('../web/hinweistext.js'), { heuteDatum } = await import('../web/worte.js'), { fachSetzen } = await import('../web/fach.js')
fachSetzen({ bereiche: BEREICHE })

const HEUTE = heuteDatum(), um = (tag, uhr = '22:14') => new Date(`${tag}T${uhr}:00`).toISOString(), GESTERN = datumPlus(HEUTE, -1), umstand = { ich: { id: 'ich' }, geraetName: (ua) => ua ?? 'Unbekanntes Gerät', eintragenAus: false }
const h = (art, angaben, mehr = {}) => ({ id: art, art, am: um(GESTERN), darf: true, angaben, ...mehr }), text = (art, angaben, mehr, u) => { const { was, wissen, antworten } = hinweisText(h(art, angaben, mehr), { ...umstand, ...u }); return [was, wissen, antworten.join()] }

test('Jede Art, die der Server verschickt, hat Worte; eine unbekannte ergibt nichts', () => {
  const server = new URL('server/', wurzel), code = readdirSync(server, { recursive: true }).filter(n => String(n).endsWith('.js')).map(n => readFileSync(new URL(String(n), server), 'utf8')).join('\n')
  const arten = new Set([...code.matchAll(/hinweisen\([^\n]*?'([a-z]+\.[a-z_]+)'/g)].map(m => m[1])); assert.ok(arten.size >= 9, [...arten].join())
  const angaben = { geraet: 'Firefox', sitzung: 'ab', schluessel: [{ id: '1', name: 'Uhr' }], freigabe: 'f', bereich: 'blaetter', zweck: 'sehen', empfaenger_name: 'Ben', name: 'Ben', haushalt_name: 'Zuhause', ziel_name: 'Allein', kopiert: 3, ausgelassen: 1, person: 'ben' }
  for (const art of arten) { const x = hinweisText(h(art, angaben), umstand); assert.ok(x, art); assert.ok(x.antworten.length, art); assert.doesNotMatch(x.was + x.wissen, /undefined|null|\{\w+\}|hinweis\./, art); assert.ok(de['hinweis.gruppe_' + x.gruppe], art); for (const a of x.antworten) assert.ok(a === 'verbindungen' || de['hinweis.antwort.' + a], a) }
  for (const art of ['coach.rat', 'haushalt', 'haushalt.toString', 'constructor.name', '', undefined]) assert.equal(hinweisText(h(art, {}), umstand), null, String(art))
})

test('Neue Anmeldung: „Das war ich“ nur, wo es sich bestätigen lässt; ist das Gerät schon weg, gibt es nichts abzumelden', () => {
  const a = { geraet: 'Firefox · Windows', sitzung: 'ab12' }
  assert.deepEqual(text('anmeldung.neu', a), ['Warst du das?', 'Firefox · Windows, gestern um 22:14 angemeldet. Wenn nicht, melde das Gerät ab.', 'war_ich,abmelden'])
  assert.deepEqual(text('anmeldung.neu', a, { darf: false }), ['Warst du das?', 'Firefox · Windows, gestern um 22:14 angemeldet. Bestätigen geht nur dort, wo du vorher schon angemeldet warst.', 'abmelden'])
  assert.deepEqual(text('anmeldung.neu', { ...a, sitzung: null }), ['Warst du das?', 'Firefox · Windows, gestern um 22:14 angemeldet. Das Gerät ist inzwischen abgemeldet.', 'war_ich,war_nicht'])
  assert.deepEqual(text('anmeldung.neu', { ...a, sitzung: null }, { darf: false }), ['Warst du das?', 'Firefox · Windows, gestern um 22:14 angemeldet. Das Gerät ist inzwischen abgemeldet. Bestätigen geht nur dort, wo du vorher schon angemeldet warst.', 'war_nicht'])
  assert.match(text('anmeldung.neu', a, { am: um(HEUTE, '00:00') })[1], /, heute um 00:00 angemeldet/); assert.match(text('anmeldung.neu', a, { am: um(datumPlus(HEUTE, -9)) })[1], /, am \d+\. \S+( \d{4})? um 22:14 angemeldet/)
})

test('Freigabe und Verbindung: wer, was, seit wann, und nur beenden, was noch besteht', () => {
  const f = { freigabe: 'f1', bereich: 'blaetter', zweck: 'sehen', empfaenger_name: 'Ben', ab: um(GESTERN) }
  assert.deepEqual(text('freigabe.neu', f), ['Hast du das freigegeben?', 'Ben sieht deine Blätter seit gestern. Freigegeben auf einem anderen Gerät.', 'war_ich,freigabe']); assert.deepEqual(text('freigabe.neu', { ...f, zweck: 'haus', empfaenger_name: 'Wohnung' }, { darf: false }).slice(1), ['„Wohnung“ bekommt deine Blätter seit gestern. Freigegeben auf einem anderen Gerät. Warst du es selbst, musst du nichts tun.', 'freigabe'])
  assert.match(text('freigabe.neu', { ...f, bereich: 'spaeter' })[1], /^Ben sieht „spaeter“ seit gestern/, 'ein Bereich, den diese Fassung nicht kennt'); assert.equal(text('freigabe.neu', f, { darf: false })[2], 'freigabe'); assert.match(text('freigabe.neu', { ...f, zweck: 'trainingsapp', empfaenger_name: null })[1], /^Eine andere App bekommt/)
  assert.deepEqual(text('freigabe.neu', { ...f, freigabe: null }), ['Hast du das freigegeben?', 'Ben konnte deine Blätter sehen. Die Freigabe ist inzwischen beendet.', 'verstanden'])
  assert.deepEqual(text('schluessel.neu', { schluessel: 's', name: 'Sportuhr', art: 'geraet' }), ['Hast du „Sportuhr“ verbunden?', 'Darf seit gestern Werte in dein Konto schicken. Eingerichtet auf einem anderen Gerät.', 'war_ich,verbindung'])
  assert.deepEqual(text('schluessel.neu', { schluessel: 's', name: 'Plaudern', art: 'chat' }, { darf: false }).slice(1), ['Darf seit gestern lesen, was du dafür freigibst. Eingerichtet auf einem anderen Gerät. Warst du es selbst, musst du nichts tun.', 'verbindung']); assert.equal(text('schluessel.neu', { schluessel: null, name: 'Sportuhr', art: 'geraet' })[2], 'verstanden')
  const zwei = [{ id: '1', name: 'iPhone' }, { id: '2', name: 'Sportuhr' }]
  assert.deepEqual(text('schluessel.laeuft_weiter', { schluessel: zwei }), ['2 Verbindungen schicken weiter Werte', '„iPhone“ und „Sportuhr“. Deine Anmeldung wurde zurückgesetzt, sie gelten trotzdem weiter.', 'passt,verbindungen']); assert.deepEqual(text('schluessel.laeuft_weiter', { schluessel: zwei.slice(0, 1) }).filter((_, i) => i !== 1), ['„iPhone“ schickt weiter Werte', 'passt,verbindung'])
})

test('Haushalt: gefragt wird nur, wer eine Antwort geben kann', () => {
  const a = { haushalt: 'z', haushalt_name: 'Zuhause', person: 'mia', name: 'Mia' }
  assert.deepEqual(text('haushalt.neu', a), ['Darf Mia für dich eintragen?', 'Mia ist neu in „Zuhause“. Deinen Tag sieht dadurch niemand.', 'erlauben,verbieten']); assert.deepEqual(text('haushalt.neu', a, {}, { eintragenAus: true }), ['Mia ist neu in „Zuhause“', 'Deinen Tag sieht dadurch niemand.', 'verstanden']); assert.deepEqual(text('haushalt.neu', { ...a, erlaubt: true }), text('haushalt.neu', a, {}, { eintragenAus: true }), 'darf es schon')
  const e = (kopiert, ausgelassen) => text('haushalt.entfernt', { haushalt_name: 'Ferienhaus', ziel_name: 'Haushalt von Carla', kopiert, ausgelassen })[1]
  assert.match(e(5, 3), /Kopie in „Haushalt von Carla“\. 3 passten nicht mehr hinein und fehlen\.$/); assert.match(e(5, 1), / 1 passte nicht mehr hinein und fehlt\.$/); assert.match(e(5, 0), /Kopie in „Haushalt von Carla“\.$/); assert.match(e(0, 3), /passten nicht in „Haushalt von Carla“ und fehlen\.$/); assert.equal(e(0, 0), '')
  assert.equal(text('haushalt.antrag', a)[0], 'Soll Mia Verwalter werden?'); assert.equal(text('haushalt.verwalter', a)[0], 'Mia ist jetzt Verwalter von „Zuhause“'); assert.equal(text('haushalt.verwalter', { ...a, person: 'ich' })[0], 'Du bist jetzt Verwalter von „Zuhause“')
  const ruhend = (n, mehr = {}) => ({ id: 'z', name: 'Zuhause', rolle: 'verwalter', ruht: false, ruhende: [{ name: 'Ben' }, { name: 'Mia' }].slice(0, n), ...mehr })
  assert.deepEqual(ruhendeText([ruhend(2)]).map(x => [x.was, x.wissen, x.ziel]), [['Wer gehört noch zu „Zuhause“?', 'Ben und Mia warten auf dich.', 'haushalt']]); assert.deepEqual(ruhendeText([ruhend(1), ruhend(0, { id: 'y' })]).map(x => [x.wissen, x.ziel]), [['Ben wartet auf dich.', 'haushalt/z']])
  for (const l of [null, [], [ruhend(0)], [ruhend(2, { rolle: 'mitglied' })], [ruhend(2, { ruht: true, ruhende: undefined })]]) assert.deepEqual(ruhendeText(l), [])
})

test('Nicht übernommen, Zeile der übrigen und Wiedererkennen', () => {
  assert.deepEqual(resteText(4).map(x => [x.was, x.wissen]), [['4 Einträge nicht übernommen', 'Sie liegen nur auf diesem Gerät.']]); assert.equal(resteText(1)[0].was, '1 Eintrag nicht übernommen'); for (const n of [0, null, undefined]) assert.deepEqual(resteText(n), [])
  const g = (...l) => gruppenText(l.map(gruppe => ({ gruppe }))); assert.deepEqual([g('freigabe'), g('freigabe', 'freigabe'), g('freigabe', 'haushalt'), g('freigabe', 'haushalt', 'eintraege'), g('haushalt', 'schluessel', 'haushalt', 'anmeldung')], ['Freigabe', 'Freigabe', 'Freigabe und Haushalt', 'Freigabe, Haushalt und mehr', 'Haushalt, Verbindung und mehr'])
  // Dasselbe Gerät noch einmal angemeldet: derselbe Hinweis, aber wieder etwas zu tun
  const m = (sitzung) => hinweisMarke(h('anmeldung.neu', { sitzung })); assert.equal(m('a'), m('a')); assert.notEqual(m('a'), m('b')); assert.notEqual(m('a'), m(null))
})
