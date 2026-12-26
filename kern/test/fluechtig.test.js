// Was nicht auf dem Gerät liegt (kern/web/fluechtig.js, tabellen.js): Empfindliches ohne Schalter sofort senden, ältere Tage und andere Personen vom Server,
// der Korb überdeckt immer, „nicht geladen“ sieht nie aus wie „leer“, und nichts Empfindliches landet auf dem Gerät.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { a, f, fensterEreignis, g, geraet, ruhe, s, t, tag } from './geraete.js'
import { kleinerServer } from './kleiner-server.js'

let o, x
beforeEach(async () => {
  o = kleinerServer()
  x = await geraet('ich').wechseln()
})
afterEach(() => { a.anhalten() })
const wert = (stufe, n = 0) => ({ datum: tag(n), stufe, notiz: null })
const sauber = () => assert.ok(!/geheimnis|empfindlich/.test(x.alles()), 'nichts Empfindliches auf dem Gerät')
/** Wie eine Seite. */
const seite = (tabelle, frage) => { const p = { alle: [], weg: null, get jetzt() { return p.alle.at(-1) }, get kurz() { return [p.jetzt.stand, p.jetzt.zeilen.map(z => z.id).join()] } }; p.weg = t.beobachten(tabelle, frage, (w) => p.alle.push(w)); return p }

test('Schalter aus: Speichern geht sofort hinaus, erst die Antwort macht es gespeichert, und nichts davon liegt auf dem Gerät', async () => {
  const p = seite('geheimnis', { alle: true }); assert.deepEqual(p.kurz, ['laedt', '']); await ruhe()
  assert.deepEqual(p.kurz, ['da', ''])
  const z = await f.speichern('geheimnis', 'g1', wert(2)); assert.equal(z.version, 1); await ruhe()
  assert.deepEqual(p.kurz, ['da', 'g1'])
  const [, b] = o.gesehen.findLast(([pfad, b]) => pfad === '/abgleich' && b.aenderungen.length); assert.deepEqual([b.stroeme, b.benutzer_id, b.aenderungen[0].version_basis], [[], 'ich', null])
  await f.aendern('geheimnis', 'g1', { stufe: 4 }); assert.deepEqual([o.zeilen.get('g1').daten.stufe, p.jetzt.zeilen[0].daten.stufe], [4, 4])
  const weg = await f.loeschen('geheimnis', 'g1'); assert.deepEqual(p.kurz, ['da', '']); assert.equal(weg.daten.stufe, 4)
  await f.rueckgaengig(weg); assert.deepEqual(p.kurz, ['da', 'g1']); assert.ok(![...o.anfragen.values()].includes(true), 'kein Konflikt mit sich selbst')
  await assert.rejects(f.aendern('geheimnis', 'gibtsnicht', { stufe: 1 }), /fehlt/); await assert.rejects(f.loeschen('geheimnis', 'gibtsnicht'), /fehlt/)
  sauber(); p.weg()
})

test('Schalter aus, Antwort verloren: Derselbe Versuch schickt dieselbe Anfrage; etwas anderes baut auf dem auf, was aus der ersten wurde', async () => {
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'g', wert(1)))
  await f.speichern('geheimnis', 'g', wert(1)); assert.deepEqual([o.nr, o.wiederholt], [1, 1])
  const p = seite('geheimnis', { von: tag(), bis: tag() }); await ruhe()
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'g', wert(2)))
  const z = await f.speichern('geheimnis', 'g', wert(3)); assert.deepEqual([z.daten.stufe, o.zeilen.get('g').daten.stufe], [3, 3])
  assert.ok(![...o.anfragen.values()].includes(true), 'kein Konflikt mit sich selbst')
  o.art = 'netz'; await assert.rejects(f.speichern('geheimnis', 'g', wert(4)), (e) => e.status === 0); assert.equal(p.jetzt.zeilen[0].daten.stufe, 3, 'die Seite zeigt nichts als gespeichert, was es nicht ist')
  o.art = null; o.status = 403; await assert.rejects(f.speichern('geheimnis', 'g', wert(4))); o.status = null
  await f.speichern('geheimnis', 'g', wert(4)); assert.equal(o.zeilen.get('g').daten.stufe, 4)
  sauber(); p.weg()
})

test('Schalter aus: Zwei schnelle Eingaben an derselben Zeile bauen aufeinander auf; eine Ablehnung ist ein Fehler mit ihrem Schlüssel', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  await Promise.all([f.aendern('geheimnis', 'g', { stufe: 2 }), f.aendern('geheimnis', 'g', { notiz: 'x' })])
  assert.deepEqual(o.zeilen.get('g').daten, { ...wert(2), notiz: 'x' }); assert.ok(![...o.anfragen.values()].includes(true))
  await assert.rejects(f.speichern('geheimnis', 'h', { ...wert(1), text: 'verboten' }), (e) => e.schluessel === 'abgleich.schema'); assert.deepEqual(p.kurz, ['da', 'g'])
  sauber(); p.weg()
})

test('Schalter an: Eintragen geht in den Korb; die Seite wechselt die Quelle, ohne dass etwas verschwindet', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe(); assert.deepEqual(p.kurz, ['da', 'g'])
  await g.empfindlichEinschalten(); await a.abgleichen(); await ruhe(); assert.deepEqual(p.kurz, ['da', 'g']); assert.ok(p.alle.every(w => w.stand !== 'da' || !p.alle.indexOf(w) || w.zeilen.length), 'nie „leer“ dazwischen')
  o.art = 'netz'; await f.speichern('geheimnis', 'h', wert(2)); await ruhe(); assert.deepEqual(p.kurz, ['da', 'g,h']); assert.equal(await s.unuebertragen(), 1)
  o.art = null; await a.abgleichen(); assert.equal(await g.empfindlichAusschalten(), 0); await ruhe(); assert.deepEqual(p.kurz, ['da', 'g,h']); sauber(); p.weg()
})

test('Zeitraum über das Fenster hinaus: Neueres vom Gerät, Älteres vom Server; der Korb überdeckt es, und nach der Bestätigung bleibt es richtig', async () => {
  const tb = (n, text = 'x') => ({ datum: tag(n), text, zettel_id: null })
  o.legen('tagebuch', 'alt', tb(-20)); o.legen('tagebuch', 'weg', tb(-21)); o.legen('tagebuch', 'neu', tb(-1)); o.legen('tagebuch', 'uralt', tb(-60))
  await a.abgleichen(); assert.deepEqual((await s.alle('tagebuch')).map(z => z.id), ['neu'])
  const p = seite('tagebuch', { von: tag(-30), bis: tag() }), nah = seite('tagebuch', { von: tag(-5), bis: tag() }); await ruhe()
  assert.deepEqual([p.kurz, nah.kurz], [['da', 'alt,neu,weg'], ['da', 'neu']])
  assert.deepEqual(o.gesehen.filter(([q]) => q === '/zeilen/lesen').map(([, b]) => [b.von, b.bis]), [[tag(-30), tag(-11)]], 'nur der ältere Teil kommt vom Server')
  o.art = 'netz'
  await f.aendern('tagebuch', 'alt', { text: 'geändert' }); await f.loeschen('tagebuch', 'weg'); await f.speichern('tagebuch', 'dazu', tb(-15)); await f.aendern('tagebuch', 'neu', { datum: tag(-12) }); await ruhe()
  assert.deepEqual([p.kurz, nah.kurz], [['da', 'alt,dazu,neu'], ['da', '']]); assert.equal(p.jetzt.zeilen[0].daten.text, 'geändert')
  o.art = null; p.alle.length = 0; await a.abgleichen(); await ruhe()
  assert.ok(![...o.anfragen.values()].includes(true)); assert.equal((await s.alle('tagebuch')).length, 0, 'liegt nicht mehr auf dem Gerät')
  for (const w of [...p.alle, t.beobachten && p.jetzt].filter(Boolean)) assert.deepEqual(w.zeilen.map(z => [z.id, z.daten.text]), [['alt', 'geändert'], ['dazu', 'x'], ['neu', 'x']], 'auch zwischendurch')
  p.weg(); nah.weg()
})

test('Ohne Netz: Was fehlt, heißt „nur mit Netz“ und zeigt, was im Korb liegt; kommt das Netz zurück, holt die Seite es nach', async () => {
  o.legen('tagebuch', 'alt', { datum: tag(-20), text: 'x', zettel_id: null }); await a.abgleichen()
  o.art = 'netz'; await f.speichern('tagebuch', 'dazu', { datum: tag(-15), text: 'y', zettel_id: null })
  const p = seite('tagebuch', { von: tag(-30), bis: tag() }), h = seite('geheimnis', { alle: true }); await ruhe()
  assert.deepEqual([p.kurz, h.kurz], [['nur_mit_netz', 'dazu'], ['nur_mit_netz', '']])
  o.art = null; fensterEreignis('online'); await ruhe(); assert.deepEqual([p.kurz, h.kurz], [['da', 'alt,dazu'], ['da', '']])
  p.weg(); h.weg()
  o.status = 400; const q = seite('geheimnis', { alle: true }); await ruhe(); assert.equal(q.jetzt.stand, 'fehler')
  o.status = null; await a.abgleichen(); await ruhe(); assert.equal(q.jetzt.stand, 'da', 'auch ein geglückter Abgleich holt es nach'); q.weg()
})

test('Bis der erste Abgleich fertig ist, lädt die Seite und ist nicht leer; Haushaltstabellen warten auf die Haushalte; ein ruhender hält nichts auf', async () => {
  const p = seite('kasten'), z = seite('zettel'); await ruhe(); assert.deepEqual([p.jetzt.stand, z.jetzt.stand], ['laedt', 'laedt'])
  o.legen('kasten', 'k', { name: 'k' }); o.legen('zettel', 'z', { titel: 'z' }, { haushalt_id: 'h1' }); o.haushalte = [{ id: 'h1', name: 'H', ruht: false, vorgabe: true, mitglieder: [] }, { id: 'h2', name: 'R', ruht: true }]
  await a.abgleichen(); await ruhe(); assert.deepEqual([p.kurz, z.kurz], [['da', 'k'], ['da', 'z']])
  p.weg(); z.weg()
  o.legen('korbzeile', 'e', { datum: tag(-40), artikel: 'x' }, { haushalt_id: 'h1' }); const e = seite('korbzeile', { von: tag(-50), bis: tag(-30) }); await ruhe()
  assert.deepEqual(e.kurz, ['nur_mit_netz', 'e'], 'die älteren Tage des ruhenden fehlen'); assert.equal(o.gesehen.at(-1)[1].haushalt_id, 'h1'); assert.equal(o.gesehen.filter(([q]) => q === '/zeilen/lesen').length, 1); e.weg()
})

test('Eine andere Person: nur vom Server, nur die Bereiche der Tabelle, nie mit eigenen Zeilen vermischt', async () => {
  o.fremd = { zeilen: { tagblatt: [{ id: 'f1', version: 3, daten: { datum: tag(), stufe: 2 } }] }, nicht_frei: ['spitzen'], weiter: null }
  await a.abgleichen(); await f.speichern('tagblatt', 'meins', { datum: tag(), stufe: 1 })
  const p = seite('tagblatt', { person: 'andere', von: tag(-7), bis: tag() }); await ruhe()
  assert.deepEqual(p.kurz, ['da', 'f1']); assert.deepEqual(p.jetzt.nicht_frei, ['spitzen'])
  const [, b] = o.gesehen.find(([q]) => q === '/personen/zeilen/lesen'); assert.deepEqual([b.person, b.bereiche, b.von], ['andere', ['blaetter', 'spitzen'], tag(-7)])
  assert.throws(() => t.beobachten('tagblatt', { person: 'andere' }, () => {}), /Zeitraum/); assert.throws(() => t.beobachten('tagebuch', {}, () => {}), /Zeitraum/)
  p.weg(); const eigene = seite('tagblatt', { person: 'ich' }); await ruhe(); assert.deepEqual(eigene.kurz, ['da', 'meins']); eigene.weg()
})

test('Mehrere Seiten; was während des Ladens gespeichert wird, geht nicht verloren; nach dem Kontowechsel gilt nichts mehr', async () => {
  o.seite = 2; for (const n of [1, 2, 3, 4, 5]) o.legen('geheimnis', 'g' + n, wert(1, -n))
  let weiter; o.halt = new Promise(ok => { weiter = ok })
  const p = seite('geheimnis', { alle: true }); await ruhe(); o.halt = null
  await f.speichern('geheimnis', 'dazu', wert(3)); weiter(); await ruhe(50)
  assert.equal(p.jetzt.zeilen.length, 6); assert.equal(o.gesehen.filter(([q]) => q === '/zeilen/lesen').length, 3)
  await geraet('zweite').wechseln(); fensterEreignis('blur'); fensterEreignis('focus'); o.zeilen.clear(); await ruhe()
  assert.ok(!p.jetzt.zeilen.length, 'Zeilen des vorigen Kontos'); p.weg()
})
