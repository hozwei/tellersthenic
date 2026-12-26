// Je Bedingung in fluechtig.js und tabellen.js ein eigener Fall: Was die übrigen Tests nicht bemerkten, wenn man die Zeile kaputt macht.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { a, f, fensterEreignis, g, geraet, ruhe, s, tag, uhr } from './geraete.js'
import { kleinerServer } from './kleiner-server.js'
import { fachSetzen } from '../web/fach.js'
import { TABELLEN } from './probe/gemeinsam/tabellen.js'
import { BEREICHE } from './probe/gemeinsam/bereiche.js'
const kanaele = []
globalThis.BroadcastChannel = class { constructor() { this.gesendet = []; kanaele.push(this) } postMessage(d) { this.gesendet.push(structuredClone(d)) } }
const { t } = await import('./geraete.js')

let o, x
beforeEach(async () => { o = kleinerServer(); x = await geraet('ich').wechseln() })
afterEach(() => { a.anhalten(); uhr.zurueck(); document.visibilityState = 'visible' })
const wert = (stufe, n = 0) => ({ datum: tag(n), stufe, notiz: null }), tb = (n, text = 'x') => ({ datum: tag(n), text, zettel_id: null })
const seite = (tabelle, frage) => { const p = { alle: [], get jetzt() { return p.alle.at(-1) }, get kurz() { return [p.jetzt.stand, p.jetzt.zeilen.map(z => z.id).join()] } }; p.weg = t.beobachten(tabelle, frage, (w) => p.alle.push(w)); return p }
const gelesen = () => o.gesehen.filter(([q]) => q.endsWith('/zeilen/lesen')).length
const konflikte = () => [...o.anfragen.values()].filter(Boolean).length
const halten = () => { let los; o.halt = new Promise(ok => { los = ok }); return () => { o.halt = null; los() } }
const imNetz = (von, bis) => o.gesehen.filter(([q]) => q === '/zeilen/lesen').map(([, b]) => [b.von, b.bis])
const sofort = (z) => s.ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: false, zeilen: z.map(y => ({ ...y, weg: true, sofort: true })) } }))

test('Andere Person: „alle“ als weitester Zeitraum, mehrere Seiten, eigene Eingaben kommen nicht hinein und ihre Zeilen nicht in eigene', async () => {
  let n = 0; const echt = globalThis.fetch; globalThis.fetch = async (u, y) => (u.includes('personen') ? (o.gesehen.push([u.slice(7), JSON.parse(y.body)]), Response.json(++n === 1 ? { zeilen: { geheimnis: [{ id: 'f1', version: 1, daten: wert(1) }] }, nicht_frei: [], weiter: { tabelle: 'geheimnis', tag: tag(), id: 'f1' } } : { zeilen: { geheimnis: [{ id: 'f2', version: 1, daten: wert(1) }] }, nicht_frei: ['x'], weiter: null })) : echt(u, y))
  const p = seite('geheimnis', { person: 'andere', alle: true }); await ruhe(); assert.deepEqual([p.kurz, p.jetzt.nicht_frei], [['da', 'f1,f2'], ['x']])
  assert.deepEqual([o.gesehen[0][1].von, o.gesehen[0][1].bis, o.gesehen[1][1].weiter.id], ['1000-01-01', '2999-12-31', 'f1'])
  await f.speichern('geheimnis', 'g', wert(2)); assert.deepEqual(p.kurz, ['da', 'f1,f2']); await assert.rejects(f.aendern('geheimnis', 'f1', { stufe: 3 }), /fehlt/); p.weg()
})

test('Nachführen: nur, was nach Tabelle, Haushalt und Zeitraum dazugehört; eine ältere Fassung nie über eine neuere', async () => {
  o.haushalte = [{ id: 'h1', name: 'H', ruht: false, vorgabe: true, mitglieder: [] }, { id: 'h2', name: 'I', ruht: false, vorgabe: false, mitglieder: [] }]; await a.abgleichen()
  o.legen('korbzeile', 'k', { datum: tag(-20), artikel: 'a' }, { haushalt_id: 'h1' })
  const p = seite('korbzeile', { von: tag(-25), bis: tag(-15) }), r = seite('tagebuch', { von: tag(-25), bis: tag(-15) }); await ruhe(); assert.deepEqual([p.kurz, r.kurz], [['da', 'k'], ['da', '']])
  const z = (tabelle, id, n, nr = 9, h = null) => ({ tabelle, id, haushalt_id: h, version: nr, aenderung_nr: nr, daten: tb(n), geloescht: false })
  sofort([z('tagebuch', 'vor', -26), z('tagebuch', 'nach', -14), z('tagebuch', 'rand1', -25), z('tagebuch', 'rand2', -15), z('korbzeile', 'ohne', -20), z('korbzeile', 'h3', -20, 9, 'h3')]); assert.deepEqual([p.kurz, r.kurz], [['da', 'k'], ['da', 'rand1,rand2']])
  sofort([{ ...z('tagebuch', 'rand1', -20, 3), daten: tb(-20, 'alt') }]); assert.equal(r.jetzt.zeilen[0].daten.text, 'x'); sofort([z('tagebuch', 'rand1', -30, 12)]); assert.deepEqual(r.kurz, ['da', 'rand2'], 'verschoben')
  p.weg(); r.weg()
})

test('Laden: nie zweimal nebeneinander; scheitert das Auffrischen, bleibt „da“; 408 heißt kein Netz; mit einem zweiten Hörer bleibt der Abruf', async () => {
  o.legen('geheimnis', 'g', wert(1)); const los = halten(), p = seite('geheimnis', { alle: true }), q = seite('geheimnis', { alle: true }); await ruhe(); f.abrufeAuffrischen(); f.abrufeAuffrischen(); await ruhe(); assert.equal(gelesen(), 1)
  los(); await ruhe(); assert.equal(gelesen(), 2, 'danach genau noch einmal'); q.weg(); await f.speichern('geheimnis', 'h', wert(2)); assert.deepEqual(p.kurz, ['da', 'g,h'])
  o.art = 'netz'; f.abrufeAuffrischen(); await ruhe(); assert.deepEqual(p.kurz, ['da', 'g,h']); o.art = null; p.weg()
  o.status = 408; const r = seite('geheimnis', { alle: true }); await ruhe(); assert.equal(r.jetzt.stand, 'nur_mit_netz'); o.status = null; r.weg()
})

test('Ein geglückter Abgleich holt nur Fehlendes und nach zwei Minuten auch Gezeigtes neu; „nur“ gilt', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe(); const n = gelesen(); await a.abgleichen(); await ruhe(5); await a.abgleichen(); await ruhe(); assert.equal(gelesen(), n)
  o.legen('geheimnis', 'h', wert(2)); uhr.stellen(130_000); await a.abgleichen(); await ruhe(); assert.deepEqual([gelesen(), p.kurz], [n + 1, ['da', 'g,h']])
  f.abrufeAuffrischen({ nur: ['tagebuch'] }); await ruhe(); assert.equal(gelesen(), n + 1); p.weg()
})

test('Kontowechsel: Was für das vorige Konto geladen oder gemerkt ist, gilt nicht mehr; ein alter Hörer nimmt dem neuen nichts weg', async () => {
  o.legen('geheimnis', 'g', wert(1)); const los = halten(), p = seite('geheimnis', { alle: true }); await ruhe()
  const y = await geraet('zwei').wechseln(); o.zeilen.clear(); o.legen('geheimnis', 'neu', wert(2)); los(); await ruhe(); assert.ok(!p.jetzt.zeilen.some(z => z.id === 'g'))
  const q = seite('geheimnis', { alle: true }); await ruhe(); p.weg(); assert.deepEqual(q.kurz, ['da', 'neu']); await f.speichern('geheimnis', 'noch', wert(3, -1)); assert.deepEqual(q.kurz, ['da', 'neu,noch'])
  await x.wechseln(); await assert.rejects(f.aendern('geheimnis', 'neu', { stufe: 1 }), /fehlt/); q.weg()
  await y.wechseln(); o.art = 'netz'; await assert.rejects(f.speichern('geheimnis', 'offen', wert(1))); await x.wechseln(); o.art = null; o.gesehen.length = 0
  await f.speichern('geheimnis', 'offen', wert(1)); assert.deepEqual(o.gesehen.map(([, b]) => b.benutzer_id), ['ich'], 'mit eigener Anfrage')
})

test('Sofort senden: abgewiesen beginnt neu, beantwortet ist erledigt, eine Ablehnung ohne Zeile lässt die Seite in Ruhe', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe(); const anfragen = () => new Set(o.gesehen.filter(([, b]) => b.aenderungen?.length).map(([, b]) => b.anfrage)).size
  o.status = 403; await assert.rejects(f.aendern('geheimnis', 'g', { stufe: 2 })); o.status = null; await f.aendern('geheimnis', 'g', { stufe: 2 }); assert.equal(anfragen(), 2)
  await f.aendern('geheimnis', 'g', { stufe: 3 }); await f.aendern('geheimnis', 'g', { stufe: 3 }); assert.equal(anfragen(), 4)
  const n = p.alle.length; await assert.rejects(f.speichern('geheimnis', 'g', { ...wert(1), text: 'verboten' })); assert.equal(p.alle.length, n); assert.deepEqual(p.kurz, ['da', 'g'])
  // Nach einem Fehler geht die nächste Eingabe derselben Zeile hinaus; drei schnelle bauen aufeinander auf
  const l = await Promise.allSettled([f.speichern('geheimnis', 'g', { ...wert(1), text: 'verboten' }), f.aendern('geheimnis', 'g', { stufe: 4 }), f.aendern('geheimnis', 'g', { notiz: 'a' }), f.aendern('geheimnis', 'g', { notiz: 'b' })])
  assert.deepEqual([l.map(y => y.status[0]).join(''), o.zeilen.get('g').daten, konflikte()], ['rfff', { ...wert(4), notiz: 'b' }, 0]); p.weg()
})

test('Gewinnt der Server, baut eine schon wartende Eingabe nicht still auf seiner Fassung auf; eine genannte Basis geht hinaus', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe(); o.legen('geheimnis', 'g', wert(4))
  const echt = globalThis.fetch; let n = 0; globalThis.fetch = async (u, y) => { const b = JSON.parse(y.body); if (b.aenderungen?.length && ++n === 1) { o.gesehen.push(['/abgleich', b]); return Response.json({ ergebnisse: [{ tabelle: 'geheimnis', id: 'g', status: 'konflikt', gewinner: 'server', zeile: o.zeilen.get('g') }], stroeme: [], haushalte: [], konflikte: 1 }) } return echt(u, y) }
  await Promise.all([f.speichern('geheimnis', 'g', wert(2)), f.speichern('geheimnis', 'g', wert(3))])
  const basis = () => o.gesehen.filter(([, b]) => b.aenderungen?.length).map(([, b]) => b.aenderungen[0].version_basis); assert.deepEqual(basis(), [1, 1])
  await f.speichern('geheimnis', 'g', wert(1), { basis: { version: 1, fremd: 0, rev: 0 } }); assert.equal(basis().at(-1), 1); p.weg()
})

test('Nach verlorener Antwort: gelöscht oder nicht, zählt beim Vergleich; anlegen findet, was schon ausgeführt ist', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  o.art = 'weg'; await assert.rejects(f.loeschen('geheimnis', 'g')); const weg = await f.loeschen('geheimnis', 'g'); assert.deepEqual([o.wiederholt, weg.geloescht, weg.version], [1, true, 2])
  await f.rueckgaengig(weg); assert.equal(o.gesehen.at(-1)[1].aenderungen[0].version_basis, 2); assert.equal(konflikte(), 0)
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'n', wert(2, -3))); const z = await f.anlegen('geheimnis', 'n', wert(9, -3)); assert.deepEqual([z.daten.stufe, o.zeilen.get('n').daten.stufe], [2, 2])
  assert.equal((await f.anlegen('kasten', 'k', { name: 'a' })).daten.name, 'a'); assert.equal((await f.anlegen('kasten', 'k', { name: 'b' })).daten.name, 'a'); p.weg()
})

test('Der Schalter geht in einem anderen Fenster aus, während geschrieben wird: Die Eingabe geht sofort hinaus', async () => {
  await g.empfindlichEinschalten(); const echt = s.ereignisse, lager = x.idb.lager.get([...x.idb.lager.keys()][0])
  const einmalAus = () => { const l = lager.get('stroeme'), m = l.zeilen; let n = 0; Object.defineProperty(l, 'zeilen', { configurable: true, get: () => (n++ ? new Map([...m].filter(([k]) => !k.includes('empfindlich'))) : m), set: (w) => { delete l.zeilen; l.zeilen = w } }); return () => { delete l.zeilen; l.zeilen = new Map([...m].filter(([k]) => !k.includes('empfindlich'))) } }
  let zurueck = einmalAus(); const z = await f.speichern('geheimnis', 'g', wert(2)); zurueck(); assert.deepEqual([z.version, o.zeilen.get('g').daten.stufe], [1, 2])
  const weg = await f.loeschen('geheimnis', 'g', { zeile: z }); await g.empfindlichEinschalten(); zurueck = einmalAus(); await f.rueckgaengig(weg); zurueck(); assert.equal(o.zeilen.get('g').geloescht, false); assert.ok(echt)
})

test('Zeitraum: nur von, nur bis, Zeilen ohne Tag, Tabelle ohne Tag, der Rand des Fensters', async () => {
  o.legen('tagebuch', 'a', tb(-30)); o.legen('tagebuch', 'b', tb(-12)); o.legen('tagebuch', 'c', tb(-2)); o.legen('tagebuch', 'd', tb(2)); o.legen('kasten', 'k', { name: 'k' }); await a.abgleichen()
  const l = { nurVon: { von: tag(-15) }, nurBis: { bis: tag(-1) }, rand: { von: tag(-10), bis: tag() }, alle: { alle: true }, frueher: { von: tag(-40), bis: tag(-20) } }, p = Object.fromEntries(Object.entries(l).map(([k, q]) => [k, seite('tagebuch', q)])); await ruhe()
  assert.deepEqual(Object.fromEntries(Object.entries(p).map(([k, q]) => [k, q.kurz.join(':')])), { nurVon: 'da:b,c,d', nurBis: 'da:a,b,c', rand: 'da:c', alle: 'da:a,b,c,d', frueher: 'da:a' })
  assert.deepEqual(imNetz().sort(), [['1000-01-01', tag(-11)], [tag(-40), tag(-20)], [tag(-15), tag(-11)]]); for (const q of Object.values(p)) q.weg()
  const k = seite('kasten', { von: tag(), bis: tag() }); await ruhe(); assert.deepEqual(k.kurz, ['da', 'k']); k.weg()
  await f.speichern('notizbuch', 'ohne', { datum: null, titel: 'x' }); await f.speichern('notizbuch', 'mit', { datum: tag(-3), titel: 'x' }); const m = seite('notizbuch', { von: tag(-1), bis: tag() }); await ruhe(); assert.deepEqual(m.kurz, ['da', 'ohne']); m.weg()
  assert.throws(() => t.beobachten('geheimnis', {}, () => {}), /Zeitraum/)
})

test('Fehlt der Strom oder ist die Tabelle nicht gelesen, ist nichts „da“; nach dem Abbestellen kommt nichts mehr; nur nicht_frei zählt auch', async () => {
  await a.abgleichen(); const lager = x.idb.lager.get([...x.idb.lager.keys()][0]), str = lager.get('stroeme').zeilen
  const p = seite('ding'); await ruhe(); assert.equal(p.jetzt.stand, 'da'); assert.ok(p.alle.length > 1 && p.alle[0].stand === 'laedt'); p.weg(); const n = p.alle.length; await f.speichern('ding', 'd', { kasten_id: 'k', menge: 1 }); assert.equal(p.alle.length, n)
  lager.get('stroeme').zeilen = new Map(); fensterEreignis('blur'); fensterEreignis('focus'); const q = seite('ding'); await ruhe(); assert.equal(q.jetzt.stand, 'laedt'); q.weg(); lager.get('stroeme').zeilen = str; fensterEreignis('blur'); fensterEreignis('focus')
  o.fremd = { zeilen: {}, nicht_frei: [], weiter: null }; const r = seite('tagblatt', { person: 'andere', von: tag(), bis: tag() }); await ruhe(); o.fremd = { zeilen: {}, nicht_frei: ['spitzen'], weiter: null }; f.abrufeAuffrischen(); await ruhe(); assert.deepEqual(r.jetzt.nicht_frei, ['spitzen']); r.weg()
})

test('Tabellen im Arbeitsspeicher: gleicher Inhalt zeichnet nicht neu, jede Änderung von Version, rev oder fremd schon; verdeckt liest niemand', async () => {
  await a.abgleichen(); await f.speichern('kasten', 'k', { name: 'a' }); const p = seite('kasten'); await ruhe(); const n = p.alle.length, ablage = x.idb.lager.get([...x.idb.lager.keys()][0]).get('zeilen').zeilen, schl = '["kasten","k"]'
  const zurueck = async () => { fensterEreignis('blur'); fensterEreignis('focus'); await ruhe() }
  await zurueck(); assert.equal(p.alle.length, n)
  for (const [i, k] of ['version', 'rev', 'fremd', 'aenderung_nr'].entries()) { ablage.set(schl, { ...ablage.get(schl), [k]: 1000 + i }); await zurueck(); assert.equal(p.alle.length, n + 1 + i, k) }
  document.visibilityState = 'hidden'; ablage.set(schl, { ...ablage.get(schl), rev: 5000 }); await zurueck(); assert.equal(p.alle.length, n + 4); document.visibilityState = 'visible'; document.dispatchEvent(new Event('visibilitychange')); await ruhe(); assert.equal(p.alle.length, n + 5); p.weg()
})

test('Was während des Lesens geschrieben wird, fehlt danach nicht; überholtes Lesen und eine andere Datenbank gelten nicht', async () => {
  await a.abgleichen(); for (let i = 0; i < 4; i++) { const p = seite(['kasten', 'ding', 'tagblatt', 'vorliebe'][i]); const e = s.speichern(['kasten', 'ding', 'tagblatt', 'vorliebe'][i], 'n', { datum: tag() }); for (let j = 0; j < i; j++) await new Promise(r => setImmediate(r)); await e; await ruhe(); assert.deepEqual(p.kurz, ['da', 'n']); p.weg() }
  await s.speichern('kasten', 'eins', { name: 'x' }); fensterEreignis('blur'); fensterEreignis('focus'); const p = seite('kasten'); await geraet('leer').wechseln(); await ruhe(300); assert.ok(!p.jetzt.zeilen.length); p.weg()
})

test('Ein anderes Fenster hat geschrieben: Tabelle und ältere Tage werden neu geholt, von einem anderen Konto nicht; eigene Meldungen nennen nur Tabellen', async () => {
  o.legen('tagebuch', 'alt', tb(-20)); await a.abgleichen(); const p = seite('tagebuch', { von: tag(-30), bis: tag() }); await ruhe(); const kanal = kanaele[0], ablage = x.idb.lager.get([...x.idb.lager.keys()][0]).get('zeilen').zeilen
  o.legen('tagebuch', 'alt', tb(-20, 'neu')); ablage.set('["tagebuch","hier"]', { tabelle: 'tagebuch', id: 'hier', strom: 'ich:ich', daten: tb(0), version: 1, rev: 0, fremd: 0, geloescht: false })
  kanal.onmessage({ data: { benutzer: 'andere', tabellen: ['tagebuch'] } }); await ruhe(); assert.deepEqual(p.kurz, ['da', 'alt'])
  kanal.onmessage({ data: { benutzer: 'ich', tabellen: ['tagebuch'] } }); await ruhe(50); assert.deepEqual([p.kurz, p.jetzt.zeilen[0].daten.text], [['da', 'alt,hier'], 'neu'])
  o.legen('tagebuch', 'alt', tb(-20, 'noch neuer')); document.dispatchEvent(new Event('visibilitychange')); await ruhe(50); assert.equal(p.jetzt.zeilen[0].daten.text, 'noch neuer', 'beim Zurückkommen'); p.weg()
  kanal.gesendet.length = 0; await f.speichern('geheimnis', 'g', { ...wert(1), notiz: 'streng geheim' }); assert.ok(kanal.gesendet.some(d => d.tabellen?.includes('geheimnis'))); assert.ok(!JSON.stringify(kanal.gesendet).includes('streng'))
})

test('Während des Lesens Geschriebenes: der Abruf und die Tabelle behalten es, auch wenn ihre Antwort älter ist', async () => {
  o.legen('geheimnis', 'g', wert(1)); const echt = globalThis.fetch; let los; const warte = new Promise(r => { los = r }); let n = 0
  globalThis.fetch = async (u, y) => { const r = await echt(u, y); if (u.endsWith('/zeilen/lesen') && !n++) await warte; return r } // der Server hat schon gelesen
  const p = seite('geheimnis', { alle: true }); await ruhe(); await f.speichern('geheimnis', 'h', wert(2)); los(); await ruhe(); assert.deepEqual([p.alle.find(w => w.stand === 'da').zeilen.length, p.kurz], [2, ['da', 'g,h']]); p.weg()
  await a.abgleichen(); await s.speichern('kasten', 'a', { name: 'a' }); fensterEreignis('blur'); fensterEreignis('focus'); const q = seite('kasten') // liest gerade
  s.ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: true, zeilen: [{ tabelle: 'kasten', id: 'b', daten: { name: 'b' }, version: 1, rev: 1, fremd: 0, geloescht: false }] } })); await ruhe(); assert.deepEqual(q.kurz, ['da', 'a,b']); q.weg()
})

test('Empfindliches und Gewöhnliches in einem Aufruf, dazwischen ein anderes Konto: Es landet nicht in dessen Korb', async () => {
  const los = halten(), l = f.speichernAlle([{ tabelle: 'geheimnis', id: 'g', daten: wert(1) }, { tabelle: 'kasten', id: 'k', daten: { name: 'privat' } }]); l.catch(() => {}); await ruhe()
  const y = await geraet('drei').wechseln(); los(); await assert.rejects(l); await ruhe(); assert.equal(y.ablage('korb').length, 0)
})

test('Einzelne Spalten ohne Schalter: Auch sofort Gesendetes trägt seine Zeiten, und nach einer verlorenen Antwort geht dieselbe Anfrage noch einmal hinaus', async () => {
  fachSetzen({ tabellen: { ...TABELLEN, angabe: { besitz: 'person', strom: 'empfindlich', tag: null, festeId: true, einzeln: 'gesetzt' } }, bereiche: BEREICHE })
  try {
    o.art = 'weg'; const setzen = () => f.speichern('angabe', 'ich', { eins: 1, zwei: null }); await assert.rejects(setzen()); await setzen(); assert.equal(o.anfragen.size, 1); const z = o.zeilen.get('ich'); assert.deepEqual(z.daten.gesetzt, { eins: z.geaendert_geraet })
    uhr.stellen(5000); await f.speichern('angabe', 'ich', { eins: 1, zwei: 2 }, { zeile: z }); const n = o.zeilen.get('ich'); assert.deepEqual(n.daten.gesetzt, { eins: z.geaendert_geraet, zwei: n.geaendert_geraet })
  } finally { fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE }) }
})

test('Nur „von“ reicht in die Zukunft und geht mit beiden Grenzen an den Server; Rückgängig lässt eine inzwischen wieder lebende Zeile stehen', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { von: tag(-3) }); await ruhe(); assert.deepEqual([p.kurz, imNetz()], [['da', 'g'], [[tag(-3), '2999-12-31']]])
  const weg = await f.loeschen('geheimnis', 'g'); o.legen('geheimnis', 'g', wert(4)); f.abrufeAuffrischen(); await ruhe(); const n = o.nr; await f.rueckgaengig(weg); assert.deepEqual([o.nr, o.zeilen.get('g').daten.stufe], [n, 4])
  assert.equal((await f.rueckgaengig(o.zeilen.get('g'))).daten.stufe, 4); assert.equal(o.nr, n); p.weg()
})
