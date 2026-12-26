// Freigaben in Worten (kern/web/teilen.js): wer gerade etwas sieht, was ruht oder hängt, bis wann es gilt, was hinausgeht und was an den Server geht.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

process.env.TZ = 'Europe/Berlin'
const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')), de = { ...json('../web/sprachen/de.json'), ...json('./probe/web/sprachen/de.json') }
registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: n, shortCircuit: true } : weiter(n, k)), load: (u, k, weiter) => (u === 'app:sprachen' ? { format: 'module', source: `export default ${JSON.stringify({ de })}`, shortCircuit: true } : weiter(u, k)) })
const T = await import('../web/teilen.js'), { BEREICHE } = await import('./probe/gemeinsam/bereiche.js')

// Freitag, 25. Dezember 2026, 14:00 in Berlin
const JETZT = Date.parse('2026-12-25T13:00:00Z'), echt = Date.now, stellen = (z = JETZT) => { Date.now = () => z }
stellen(); afterEach(() => stellen())
process.on('exit', () => { Date.now = echt })
const TAG = 86400_000, in_ = (tage) => new Date(JETZT + tage * TAG).toISOString(), ohneFest = (s) => s.replace(/\u00a0/g, ' ')
let nr = 0
const f = (name, mehr = {}) => ({ id: 'f' + ++nr, bereich: 'tagebuch', zweck: 'sehen', empfaenger: name.toLowerCase(), empfaenger_name: name, felder: null, mit_notizen: false, ab: in_(-3), bis: null, hilfe: false, ruht: false, ruht_wegen: null, haengt: null, textfassung: 1, ...mehr })
const teil = (...freigaben) => T.teilung({ freigaben }, 'tagebuch'), jonas = (mehr) => f('Jonas', { hilfe: true, bis: '2026-12-26T17:00:00Z', ...mehr })

test('Wer sieht es: dauerhaft zuerst, eine Frist steht dabei, viele zählen', () => {
  const sagt = (...l) => T.werSieht(teil(...l).sehende)
  assert.equal(sagt(), 'In der App nur du'); assert.equal(sagt(f('Mia'), f('Ben')), 'Ben und Mia'); assert.equal(sagt(jonas(), f('Ben')), 'Ben, und bis morgen Jonas'); assert.equal(sagt(jonas()), 'Bis morgen Jonas')
  assert.equal(sagt(f('Ben'), f('Mia', { bis: in_(30) })), 'Ben, und bis 24. Januar Mia'); assert.equal(sagt(f('Ben', { bis: in_(2) }), f('Mia', { bis: in_(1) })), 'Mia und Ben', 'mehrere Fristen: nur die Namen, die früheste zuerst')
  assert.equal(sagt(...['Ben', 'Mia', 'Tom', 'Eva'].map(n => f(n))), '4 Personen')
})

test('Was gilt, was ruht, was hängt: Nur was gilt, nennt die Antwort', () => {
  assert.equal(teil(f('Ben', { ruht: true, ruht_wegen: 'bereich' }), f('Mia')).sehende.map(T.nameVon).join(), 'Mia')
  // Ob und woran es hängt, sagt allein der Server
  assert.deepEqual([f('Ben'), f('Ben', { haengt: 'andere' }), f('Ben', { ruht: true, haengt: 'ich' }), jonas({ haengt: 'nie' })].map(x => T.wirkung(x)), ['gilt', 'haengt', 'ruht', 'haengt'])
  assert.deepEqual([f('Ben'), f('Ben', { ruht: true }), f('Ben', { haengt: 'andere' }), f('Ben', { haengt: 'ich' }), f('Ben', { haengt: 'konto' }), f('Ben', { ruht: true, haengt: 'ich' }), jonas({ ruht: true, haengt: 'nie' })].map(T.wirkungWort), [undefined, 'ruht', 'gilt noch nicht', 'gilt noch nicht', 'gilt gerade nicht', 'ruht', 'gilt nicht mehr'])
  const fragt = teil(f('Ben', { ruht: true, ruht_wegen: 'sicherung' }), f('Ben', { zweck: 'eintragen', ruht: true, ruht_wegen: 'sicherung' })); assert.deepEqual([fragt.fragt, fragt.sicherung], [true, true])
  assert.equal(teil(f('Ben', { ruht: true }), f('Mia')).fragt, false, 'Ist eine schon erlaubt, ist die Frage beantwortet'); assert.equal(teil().fragt, false)
  assert.deepEqual(T.hindernisse([f('Ben', { ruht: true, haengt: 'andere' }), f('Ben', { zweck: 'eintragen', ruht: true, haengt: 'andere' }), jonas({ ruht: true }), f('Mia', { ruht: true, haengt: 'ich' }), f('Tom', { ruht: true, haengt: 'andere' })]), [['andere', ['Ben', 'Tom']], ['ich', ['Mia']]])
  // Wer nicht mehr hilft, steht nicht zur Wahl; bleibt sonst niemand, fragt die Seite nicht
  const vorbei = jonas({ ruht: true, haengt: 'nie' }), mitBen = teil(f('Ben', { ruht: true }), vorbei); assert.deepEqual([mitBen.fragt, mitBen.wieder.map(T.nameVon), T.zeileSieht(mitBen), teil(vorbei).fragt], [true, ['Ben'], 'Soll Ben es wieder sehen?', false])
  assert.deepEqual([teil(jonas()), teil(f('Ben')), teil(f('Ben', { zweck: 'eintragen', ruht: true })), teil(f('App', { zweck: 'app' }))].map(x => x.haushalt), [false, true, true, false], 'Nur wer im Haushalt ist, macht „Erst jemanden einladen“ überflüssig')
  assert.deepEqual(T.teilung({ freigaben: [f('Ben'), f('Mia', { bereich: 'geheim' })] }, 'geheim').alle.map(T.nameVon), ['Mia'], 'jeder Bereich für sich')
  assert.deepEqual(teil(f('Ben', { zweck: 'eintragen' }), f('Ben'), jonas(), f('X', { zweck: 'app' })).alle.map(T.satzVon), ['Ben sieht dein Tagebuch', 'Jonas sieht dein Tagebuch', 'Ben trägt für dich ein', 'X bekommt dein Tagebuch'])
})

test('Zeile der Übersicht', () => {
  const sagt = (...l) => T.zeileSieht(teil(...l))
  assert.equal(sagt(), 'In der App nur du'); assert.equal(sagt(f('Ben'), jonas()), 'Ben sieht es, bis morgen auch Jonas'); assert.equal(sagt(f('Ben', { bis: in_(30) })), 'Ben sieht es bis 24. Januar'); assert.equal(sagt(f('Ben'), f('Mia')), 'Ben und Mia sehen es')
  assert.equal(sagt(f('Werkbank', { zweck: 'app', empfaenger: 'v1' })), 'Werkbank bekommt es', 'Bekommt es eine Verbindung, steht nicht „nur du“ da'); assert.equal(sagt(f('Ben'), f('Werkbank', { zweck: 'app' })), 'Ben sieht es, Werkbank bekommt es')
  assert.equal(sagt(f('Ben', { ruht: true })), 'Soll Ben es wieder sehen?'); assert.equal(sagt(f('Ben', { ruht: true }), f('Mia', { ruht: true })), 'Sollen Ben und Mia es wieder sehen?'); assert.equal(sagt(f('Ben', { zweck: 'eintragen', ruht: true })), 'Welche Freigaben sollen wieder gelten?')
})

test('Bühne der Übersicht: niemand, ein Bereich, mehrere, eine Verbindung', () => {
  const je = (o) => T.uebersicht(['blaetter', 'spitzen', 'tagebuch'].map(id => ({ ...T.teilung({ freigaben: (o[id] || []).map(x => ({ ...x, bereich: id })) }, id), name: BEREICHE[id].name })))
  assert.deepEqual(je({}), { antwort: 'In der App nur du', text: 'Andere sehen nur, was du freigibst. Neue Bereiche sind aus, bis du sie einschaltest.' })
  assert.deepEqual(je({ tagebuch: [f('Ben')] }), { antwort: 'Ben', text: 'Ben sieht nur dein Tagebuch. Neue Bereiche sind aus, bis du sie einschaltest.' })
  assert.deepEqual(je({ tagebuch: [f('Ben'), jonas()] }), { antwort: 'Ben, und bis morgen Jonas', text: 'Beide sehen nur dein Tagebuch. Neue Bereiche sind aus, bis du sie einschaltest.' })
  assert.deepEqual(je({ tagebuch: [f('Ben'), jonas()], blaetter: [f('Ben')], spitzen: [f('Werkbank', { zweck: 'haus', empfaenger: 'v1' })] }), { antwort: 'Ben und Jonas sehen einen Teil davon', text: 'Werkbank bekommt Spitzen, dort sehen es alle im Haus. Alles andere siehst in der App nur du.' })
  assert.deepEqual(je({ tagebuch: [f('Coach', { zweck: 'coach', empfaenger: 'selbst', empfaenger_name: null })] }).antwort, 'In der App nur du'); assert.doesNotMatch(je({ tagebuch: [f('x', { zweck: 'coach', empfaenger_name: null })] }).text, /bekommt/, 'Der Coach bleibt in der App')
})

test('Zeit in Worten: nah mit Uhrzeit, ein ganzer Tag ohne, das Jahr nur, wo es fehlt', () => {
  assert.equal(T.dauerWort(f('Ben')), 'Dauerhaft'); assert.equal(T.dauerWort(jonas()), 'Hilfe, bis morgen um 18:00'); assert.equal(T.dauerWort(f('Ben', { bis: in_(30) })), 'Bis 24. Januar'); assert.equal(T.dauerAngabe(f('Ben')), 'dauerhaft')
  const mitternacht = '2026-12-26T23:00:00Z'; assert.equal(T.letzterTag(mitternacht), '2026-12-26', 'Mitternacht gehört zum Tag davor'); assert.equal(T.dauerWort(f('Ben', { bis: mitternacht })), 'Bis morgen')
  assert.equal(T.bisWort('2028-03-01T12:00:00Z'), '1. März 2028'); assert.equal(T.seitWann('2026-12-22T09:00:00Z'), 'Seit 22. Dezember'); assert.equal(T.seitWann('2025-12-22T09:00:00Z'), 'Seit 22. Dezember 2025')
  assert.equal(T.wann('2026-12-25T11:40:00Z'), 'heute um 12:40'); assert.equal(T.standSatz('2026-12-25T12:40:00Z'), 'Stand von heute um 13:40'); assert.equal(T.standSatz('2026-12-20T12:40:00Z'), 'Stand vom 20. Dezember um 13:40')
  assert.equal(T.zugriffWort({ zuletzt: in_(0), anzahl: 3 }), 'heute, 3-mal'); assert.equal(T.zugriffWort({ zuletzt: in_(-1), anzahl: 1 }), 'gestern, einmal')
})

test('Dauer einer neuen Freigabe: was fehlt, was dasteht, ab wann der Server die Person prüft', () => {
  assert.deepEqual([T.dauerFehlt(null), T.dauerFehlt('7'), T.dauerFehlt('tag', ''), T.dauerFehlt('tag', '2026-12-24'), T.dauerFehlt('tag', '0002-01-01'), T.dauerFehlt('tag', '9999-12-31'), T.dauerFehlt('tag', '2026-12-25'), T.dauerFehlt('immer')], ['dauer', null, 'tag', 'tag', 'tag', 'tag', null, null])
  const satz = (dauer, tag, f) => T.dauerSatz(dauer, tag, T.wirdGeprueft({ dauer, tag }, f)), PRUEFT = ' Bei mehr als 7 Tagen prüft die App gleich, ob du es bist.'
  assert.equal(satz('7'), 'Endet am 1. Januar um 14:00.'); assert.equal(satz('1'), 'Endet morgen um 14:00.'); assert.equal(satz('30'), 'Endet am 24. Januar um 14:00.' + PRUEFT); assert.equal(satz('immer'), 'Gilt, bis du es beendest.' + PRUEFT)
  // Der letzte Tag zählt ganz: Der 1. Januar endet zehn Stunden nach den sieben Tagen
  assert.equal(satz('tag', '2026-12-31'), 'Endet nach diesem Tag.'); assert.equal(satz('tag', '2027-01-01'), 'Endet nach diesem Tag.' + PRUEFT)
  // Eine bestehende: Geprüft wird nur, was mehr wird
  const g = (x) => ({ ...f('Ben', x), wirkung: 'gilt' }), p = (dauer, f, notizen = false) => T.wirdGeprueft({ dauer, tag: '', notizen }, f)
  assert.deepEqual([p('30', g({})), p('immer', g({})), p('30', g({ bis: in_(40) })), p('30', g({ bis: in_(20) })), p('immer', g({ bis: in_(20) })), p('7', g({ bis: in_(2) }), true), p('30', g({}), true), p('30', g({ mit_notizen: true }), true), p('30', { ...g({}), wirkung: 'ruht' })], [false, false, false, true, true, false, true, false, true])
  assert.equal(T.sollSatz({ bereich: 'tagebuch', name: 'Mia', dauer: '30' }), 'Mia soll dein Tagebuch bis 24. Januar sehen.'); assert.equal(T.sollSatz({ bereich: 'tagebuch', name: 'Mia', dauer: 'immer' }), 'Mia soll dein Tagebuch dauerhaft sehen.')
})

test('An den Server geht eine Zahl von Tagen oder ein Kalendertag, nie ein Zeitpunkt aus der Uhr des Geräts', () => {
  const w = { bereich: 'tagebuch', empfaenger: 'mia', name: 'Mia', textfassung: 2 }, a = (x) => T.anfrage({ ...w, ...x })
  assert.deepEqual(a({ dauer: '7' }), { bereich: 'tagebuch', zweck: 'sehen', empfaenger: 'mia', felder: null, mit_notizen: false, hilfe: false, textfassung: 2, tage: 7 }); assert.ok(!('tage' in a({ dauer: 'immer' })) && !('bis' in a({ dauer: 'immer' })))
  assert.equal(a({ dauer: 'tag', tag: '2027-01-24' }).bis, '2027-01-24T23:00:00.000Z', 'Ende des Tages'); assert.equal(a({ dauer: 'tag', tag: '2027-07-01' }).bis, '2027-07-01T22:00:00.000Z', 'auch in der Sommerzeit')
  // Die Uhr des Geräts geht zwei Tage vor: Was hinausgeht, bleibt gleich
  const vorher = [a({ dauer: '7' }), a({ dauer: 'tag', tag: '2027-01-24' })]; stellen(JETZT + 2 * TAG); assert.deepEqual([a({ dauer: '7' }), a({ dauer: 'tag', tag: '2027-01-24' })], vorher)
  assert.equal(a({ dauer: '3', hilfe: true, notizen: true }).mit_notizen, true)
  assert.ok(!('id' in a({ dauer: '7' }))); assert.equal(a({ dauer: '7', aendert: 'f9' }).id, 'f9', 'Ändern nennt die Freigabe, um die es geht')
})

test('Bleibt der letzte Tag gewählt, bleibt das Ende auf die Minute: Nur Notizen wegnehmen verlängert nichts und verlangt keine Anmeldung', () => {
  const bis = in_(20), tag = '2027-01-14', g = { ...f('Ben', { bis, mit_notizen: true }), wirkung: 'gilt' }, w = { dauer: 'tag', tag, notizen: false }; assert.equal(T.letzterTag(bis), tag)
  assert.equal(T.anfrage({ bereich: 'tagebuch', empfaenger: 'ben', ...w, bisher: bis }).bis, bis); assert.equal(T.wirdGeprueft(w, g), false); assert.equal(T.wirdGeprueft({ ...w, tag: '2027-01-15' }, g), true, 'ein Tag länger'); assert.equal(T.wirdGeprueft({ ...w, notizen: true }, { ...g, mit_notizen: false }), true, 'Notizen dazu')
  assert.equal(T.dauerSatz('tag', tag, false, bis), 'Endet am 14. Januar um 14:00.', 'und so steht es da'); assert.equal(T.dauerSatz('tag', '2027-01-15', false, bis), 'Endet nach diesem Tag.'); assert.equal(T.dauerSatz('tag', '2027-01-14', false, '2027-01-14T23:00:00Z'), 'Endet nach diesem Tag.', 'endete sie schon mit dem Tag')
})

test('Auf diesem Gerät ausgeschaltet: Bis der Server davon weiß, steht nirgends, dass alles ruht', () => {
  const s = (teil, umgestellt, netz = false) => Object.values(T.ausStand(teil, umgestellt, netz)), ANDERE = 'Andere sehen es noch, bis du wieder Netz hast.'
  assert.deepEqual(s(teil(f('Ben')), true), [true, ANDERE]); assert.deepEqual(s(teil(f('Ben')), true, true), [true, 'Andere sehen es noch, bis der Abgleich durch ist.']); assert.deepEqual(s(teil(f('Ben')), null), [true, ANDERE], 'noch nicht gelesen')
  // Ohne Antwort des Servers weiß die Seite nicht, ob es jemand sieht
  assert.deepEqual(s(null, true), [true, 'Wem du es freigegeben hast, der sieht es noch, bis du wieder Netz hast.']); assert.deepEqual([s(null, false), s(null, null)], [[false, null], [false, null]])
  assert.deepEqual(s(teil(f('Ben')), false), [false, null], 'Der Server weiß es: Seine letzte Antwort war älter'); assert.deepEqual(s(teil(), true), [false, null]); assert.deepEqual(s(teil(f('Ben', { ruht: true })), true), [false, null])
  assert.deepEqual([teil(f('Ben', { zweck: 'eintragen' })), teil(f('x', { zweck: 'coach' })), teil(f('App', { zweck: 'app' }))].map(x => s(x, true)), [[true, null], [true, null], [true, ANDERE]], 'Eintragen und Coach zeigen niemandem etwas')
})

test('Beenden fragt, wo „Rückgängig“ den alten Stand nicht brächte', () => {
  const fragt = (x) => T.beendenFragt(x)
  assert.deepEqual([f('Ben'), f('Ben', { bis: in_(8) }), f('Ben', { bis: in_(7) }), jonas(), f('Ben', { zweck: 'eintragen' }), f('Ben', { bis: in_(1), ruht: true })].map(fragt), [true, true, false, false, false, true])
  assert.equal(T.folgeSatz(f('Ben'), true), 'Ben sieht dein Tagebuch dann sofort nicht mehr. Für dich eintragen darf Ben weiter.'); assert.equal(T.folgeSatz(f('Ben')), 'Ben sieht dein Tagebuch dann sofort nicht mehr.'); for (const x of [{ ruht: true }, { haengt: 'andere' }]) assert.match(T.folgeSatz(f('Ben', x), true), /^Willst du es später doch wieder erlauben/, 'Wer gerade nichts sieht, sieht es danach nicht „nicht mehr“')
  assert.deepEqual([f('Ben'), f('Ben', { zweck: 'eintragen' }), f('X', { zweck: 'app' })].map(T.endeSatz), ['Ben sieht dein Tagebuch nicht mehr', 'Ben trägt nicht mehr für dich ein', 'X bekommt dein Tagebuch nicht mehr'])
})

test('Was hinausgeht: nur mit Haken die Notizen, nichts aus einer späteren Fassung, nur gewählte Felder', () => {
  const felder = [{ feld: 'a.tag', name: 'Tag', notiz: false, seit: 1 }, { feld: 'b.tag', name: 'Tag', notiz: false, seit: 1 }, { feld: 'a.titel', name: 'Titel', notiz: false, seit: 1 }, { feld: 'a.text', name: 'Text', notiz: true, seit: 1 }, { feld: 'a.neu', name: 'Neues', notiz: false, seit: 2 }]
  const stand = { bereiche: [{ id: 'blaetter', zwecke: [{ zweck: 'sehen', felder }] }, { id: 'tagebuch', zwecke: [{ zweck: 'sehen', felder: [] }] }] }, n = (u) => T.felderNamen(stand, 'blaetter', 'sehen', u)
  assert.deepEqual(n({ textfassung: 2 }), ['Tag', 'Titel', 'Neues']); assert.deepEqual(n({ textfassung: 1, mit_notizen: true }), ['Tag', 'Titel', 'Text']); assert.deepEqual(n({ textfassung: 2, felder: ['a.titel'] }), ['Titel'])
  assert.deepEqual([T.mitNotizen(stand, 'blaetter'), T.mitNotizen(stand, 'tagebuch'), T.mitNotizen(null, 'blaetter')], [true, false, false]); assert.deepEqual(T.felderNamen(stand, 'fehlt', 'sehen', { textfassung: 1 }), [])
})

test('Jeder Bereich des Probe-Fachs hat jeden Satz', () => {
  assert.deepEqual(Object.keys(BEREICHE).flatMap(id => T.BEREICHSTEXTE.map(x => `fach.bereich_${id}_${x}`)).filter(k => !de[k]), [])
  assert.equal(ohneFest(T.bereichText('tagebuch', 'was')), 'dein Tagebuch')
})

test('Steht im Stand, was der Auftrag wollte? Danach entscheidet die Seite, wenn die Antwort des Servers fehlt', () => {
  const T0 = Date.now(), in_ = (tage) => new Date(T0 + tage * 86400_000).toISOString(), f = (mehr = {}) => ({ id: 'f', bereich: 'essen', zweck: 'sehen', empfaenger: 'mia', bis: null, mit_notizen: false, ruht: false, ...mehr })
  const soll = (mehr) => ({ bereich: 'essen', empfaenger: 'mia', dauer: 'immer', notizen: false, textfassung: 1, ...mehr }), da = (auftrag, ...freigaben) => !!T.erfuellt({ freigaben }, auftrag)
  assert.deepEqual([da(soll(), f()), da(soll()), da(soll(), f({ empfaenger: 'ben' })), da(soll(), f({ bereich: 'koerper' })), da(soll(), f({ zweck: 'eintragen' }))], [true, false, false, false, false])
  assert.deepEqual([da(soll(), f({ bis: in_(7) })), da(soll({ notizen: true }), f()), da(soll({ notizen: true }), f({ mit_notizen: true }))], [false, false, true], 'Dauer und Notizen müssen stimmen')
  // Eine Zahl von Tagen rechnet der Server: Ein anderes Ende als vorher ist das neue
  const bisher = in_(5), sieben = soll({ dauer: '7', aendert: 'f', bisher }); assert.deepEqual([da(sieben, f({ bis: bisher })), da(sieben, f({ bis: in_(7) })), da(sieben, f()), da(soll({ dauer: '7' }), f({ bis: in_(7) }))], [false, true, false, true])
  assert.deepEqual([da(sieben, f({ bis: in_(30) })), da(soll({ dauer: '7' }), f({ bis: in_(30) })), da(soll({ dauer: '1' }), f({ bis: in_(3) }))], [false, false, false], 'anderswo länger freigegeben: Das ist nicht das Gewählte')
  // Nur die Notizen weg, der letzte Tag bleibt: auf die Minute dasselbe Ende
  const tag = T.letzterTag(bisher), nur = soll({ dauer: 'tag', tag, aendert: 'f', bisher }); assert.deepEqual([da(nur, f({ bis: bisher, mit_notizen: true })), da(nur, f({ bis: bisher }))], [false, true])
})
