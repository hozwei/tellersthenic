// „Nicht übernommen“ und der Schalter für Empfindliches von der Seite her: was der Knopf gerade tut, übertragen und einzeln verwerfen, „Rückgängig“,
// und jeder Grund in Worten. Die Abläufe im Ganzen vergleicht geraet-modell.test.js.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { MARKE } from '../../marke.js'
import { TABELLEN } from './probe/gemeinsam/tabellen.js'
import { BEREICHE } from './probe/gemeinsam/bereiche.js'

const lesen = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), de = { ...JSON.parse(lesen('web/sprachen/de.json')), ...JSON.parse(lesen('test/probe/web/sprachen/de.json')) }
registerHooks({ resolve: (n, k, weiter) => (n === 'app:sprachen' ? { url: 'app:texte', shortCircuit: true } : weiter(n, k)), load: (u, k, weiter) => (u === 'app:texte' ? { format: 'module', source: `export default ${JSON.stringify({ de })}`, shortCircuit: true } : weiter(u, k)) })
// Zuerst die Texte: Der Nachbau des Geräts (geraete.js) hätte leere
await import('../web/sprache.js')
const { a, g, geraet, ruhe, s, tag } = await import('./geraete.js'), { kleinerServer } = await import('./kleiner-server.js'), { GEDULD, angekommen, ausschaltKnopf, ausschaltVorhaben } = await import('../web/ausschalten.js')
const { ablehnungsgrund, eintragTitel, eintragWerte, eintragZeile, moeglich } = await import('../web/eintrag.js'), { fachSetzen } = await import('../web/fach.js'), { heuteDatum, neulich, umText } = await import('../web/worte.js')
fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE, eintragText: (t, d) => (t === 'zettel' ? d.titel : t === 'geheimnis' ? 'Stufe ' + d.stufe : ''), eintragWerte: (t, d) => (t === 'zettel' ? [['Kürzel', d.kuerzel]] : []) })

const fetchVorher = globalThis.fetch
/** Der Server antwortet erst nach frei(). Auch nach einem gescheiterten Test: Sonst wartete der nächste auf dessen Abgleich. */
let frei = () => {}
const halten = (o) => { o.halt = new Promise(ok => { frei = () => { o.halt = null; ok() } }) }
afterEach(() => { frei(); g.vergessen(); a.anhalten(); globalThis.fetch = fetchVorher })
let lfd = 0
const neu = async () => { const o = kleinerServer(), x = await geraet('w' + ++lfd).wechseln(); await g.empfindlichEinschalten(); await a.abgleichen(); return { o, x } }
/** Alles in einem: Blatt auf, wählen, ausschalten, Blatt zu. */
const ausschalten = async (liste, weg) => { const v = ausschaltVorhaben(), r = await v.ausschalten(liste, weg); await v.schliessen(); return r }
const G = (stufe, n = 0) => ({ datum: tag(n), stufe, notiz: null }), sauber = (x) => !/geheimnis|empfindlich/.test(x.alles()), lage = async () => (await g.empfindlichOffenes()).map(x => x.id + (x.nr ? '!' : ''))
const AUS = { aus: false, fehler: null, rest: 0, gesendet: [], frueher: [], ungewiss: false }
const amServer = (o) => [...o.zeilen.values()].filter(z => z.tabelle === 'geheimnis' && !z.geloescht).map(z => z.id).sort()
const ohneNetz = async (o, fn) => { o.art = 'netz'; await fn(); await a.abgleichen(); o.art = null }

test('Der Knopf: Abgelehntes zuerst, dann das Netz; was verworfen wird, zählt nicht mehr', () => {
  const e = (id, rev = 1) => ({ tabelle: 'geheimnis', id, rev }), x = { nr: 7, tabelle: 'geheimnis', id: 'x' }, tut = (...w) => ausschaltKnopf(...w).tut
  assert.equal(tut([e('a'), x], [], false), 'entscheiden'); assert.equal(ausschaltKnopf([e('a'), x], [], true).klemmt, x, 'auch ohne Netz: Nur die Person kann es lösen')
  assert.deepEqual([tut([e('a'), x], ['nr:7'], false), tut([e('a'), x], ['nr:7'], true), tut([e('a'), x], ['nr:7', g.merkmal(e('a'))], true), tut([], [], true)], ['uebertragen', 'netz', 'verwerfen', 'aus'])
  assert.equal(tut([e('a', 2)], [g.merkmal(e('a', 1))], false), 'uebertragen', 'seither geändert: Über die neue Fassung hat niemand entschieden')
  for (const t of ['uebertragen', 'verwerfen', 'aus']) assert.ok(de['ausschalten.' + t], t)
  // Ebenso jeder Grund, aus dem etwas liegen bleibt (geraet.js, sendbares; blaetter.jsx)
  const gruende = [...lesen('web/geraet.js').matchAll(/grund: '([a-z]+)'/g)].map(m => m[1]); assert.deepEqual(gruende.toSorted(), ['bezug', 'halt', 'ruht']); for (const t of ['text', ...gruende]) assert.ok(de['abgleich.haengt_' + t] && lesen('web/blaetter.jsx').includes(`'${t}'`), t)
})

test('Übertragen und ausschalten: Was bleiben soll, ist beim Server, das Verworfene nie, und das Gerät ist leer', async () => {
  const { o, x } = await neu(); await ohneNetz(o, async () => { await s.speichern('geheimnis', 'bleibt', G(1)); await s.speichern('geheimnis', 'weg', G(2, -1)) })
  assert.ok(x.meta('unterwegs')[0].eintraege.length === 2, 'beide waren schon einmal unterwegs')
  const liste = await g.empfindlichOffenes(), r = await ausschalten(liste, [g.merkmal(liste.find(y => y.id === 'weg'))])
  assert.deepEqual([r, amServer(o), sauber(x)], [{ ...AUS, aus: true }, ['bleibt'], true]); assert.ok(!o.gesehen.some(([, b]) => b.aenderungen?.some(e => e.id === 'weg') && o.art !== 'netz' && o.zeilen.has('weg')))
})

test('Scheitert das Übertragen, liegt alles da wie vorher, auch das zum Verwerfen Gewählte, und es geht danach hinaus', async () => {
  const { o, x } = await neu(); await ohneNetz(o, async () => { await s.speichern('geheimnis', 'a', G(1)); await s.speichern('geheimnis', 'b', G(2, -1)) })
  const liste = await g.empfindlichOffenes(), weg = [g.merkmal(liste[1])]
  const v = ausschaltVorhaben(); o.art = 'netz'; assert.deepEqual(await v.ausschalten(liste, weg), { ...AUS, fehler: 'offline' }); o.art = null
  assert.ok(x.meta('wartet')['geheimnis:b'], 'das Blatt ist noch offen: Gewähltes geht weiter nicht hinaus'); await v.schliessen()
  assert.deepEqual([await lage(), x.meta('wartet'), x.merker.get(MARKE.kurz + '.geraet.' + x.person)], [['a', 'b'], {}, 'an'])
  await a.abgleichen(); assert.deepEqual(amServer(o), ['a', 'b'])
})

test('Solange das Blatt offen ist, überträgt kein Abgleich im Hintergrund, was verworfen werden soll; umentschieden oder geschlossen, geht es hinaus', async () => {
  const { o, x } = await neu(); await ohneNetz(o, async () => { for (const [i, id] of ['a', 'b', 'c'].entries()) await s.speichern('geheimnis', id, G(1, -i)) })
  const liste = await g.empfindlichOffenes(), m = Object.fromEntries(liste.map(y => [y.id, g.merkmal(y)])), v = ausschaltVorhaben()
  await v.waehlen(liste, [m.a]); await v.waehlen(liste, [m.a, m.b]); await a.abgleichen(); assert.deepEqual([amServer(o), await lage()], [['c'], ['a', 'b']])
  await v.waehlen(await g.empfindlichOffenes(), [m.b]); await a.abgleichen(); assert.deepEqual([amServer(o), await lage()], [['a', 'c'], ['b']], '„Doch behalten“')
  await v.schliessen(); assert.deepEqual(x.meta('wartet'), {}); await v.waehlen(liste, [m.b]); assert.deepEqual(x.meta('wartet'), {}, 'nach dem Schließen hält nichts mehr'); await a.abgleichen(); assert.deepEqual([amServer(o), await lage()], [['a', 'b', 'c'], []])
})

test('Alles verworfen: geht ohne Netz und ohne eine Anfrage; Abgelehntes lässt sich ebenso verwerfen', async () => {
  const { o, x } = await neu(); await ohneNetz(o, () => s.speichern('geheimnis', 'a', G(1)))
  await s.tx(['abgelehnt'], 'readwrite', (t) => s.p(t.abgelehnt.put({ nr: 99, tabelle: 'geheimnis', id: 'x', strom: 'empfindlich:' + x.person, haushalt_id: null, daten: G(3, -3), version: null, geaendert_geraet: '2026-12-01T10:00:00.000Z', geloescht: false, fehler: 'abgleich.schema', zeit: '2026-12-01T10:00:00.000Z' })))
  o.art = 'netz'; const vorher = o.gesehen.length, liste = await g.empfindlichOffenes(); assert.deepEqual(liste.map(y => y.id), ['x', 'a'], 'in der Reihenfolge der Eingaben')
  assert.equal((await ausschalten(liste, liste.map(g.merkmal))).aus, true); assert.deepEqual([o.gesehen.length, sauber(x)], [vorher, true])
})

test('Kommt beim Übertragen etwas zurück oder hinzu, bleibt eingeschaltet; „Eingeschaltet lassen“ mitten darin gilt', async () => {
  const { o, x } = await neu(); await ohneNetz(o, async () => { await s.speichern('geheimnis', 'a', { ...G(1), text: 'verboten' }); await s.speichern('geheimnis', 'b', G(2, -1)) })
  let liste = await g.empfindlichOffenes(); const r = await ausschalten(liste, [g.merkmal(liste[1])]); assert.deepEqual([r.aus, r.fehler, r.rest], [false, null, 1]); assert.deepEqual((await lage()).sort(), ['a!', 'b'])
  halten(o); await s.speichern('geheimnis', 'c', G(1, -2)); liste = await g.empfindlichOffenes()
  const v = ausschaltVorhaben(), lauf = v.ausschalten(liste, liste.filter(y => y.id !== 'c').map(g.merkmal)); await ruhe(); const zu = v.schliessen(); frei()
  assert.equal((await lauf).aus, false); await zu; assert.ok(x.strom('empfindlich')); await a.abgleichen(); assert.deepEqual([await lage(), amServer(o), x.meta('wartet')], [['a!'], ['b', 'c'], {}], 'geschlossen: Auch das Gewählte ist wieder ein Eintrag wie jeder andere')
})

test('Gewähltes war gerade unterwegs: Das Blatt wartet die Antwort ab und sagt, dass es beim Server liegt, ob allein im Teil oder mit anderen', async () => {
  for (const mehr of [false, true]) {
    const { o, x } = await neu(); await s.speichern('geheimnis', 'a', G(1)); if (mehr) await s.speichern('geheimnis', 'b', G(1, -1)); halten(o)
    const lauf = a.abgleichen(); await ruhe(); const liste = await g.empfindlichOffenes(), v = ausschaltVorhaben(), l2 = v.ausschalten(liste, [g.merkmal(liste[0])]); await ruhe(); assert.ok(x.strom('empfindlich'), 'nicht, solange es offen ist'); frei()
    const r = await l2; await lauf; assert.deepEqual([r.aus, r.gesendet.map(y => y.id), amServer(o), sauber(x)], [true, ['a'], mehr ? ['a', 'b'] : ['a'], true])
  }
  // Ohne Antwort ist nichts entschieden: Der Inhalt geht danach nicht noch einmal hinaus, das Gerät fragt nur nach
  const { o } = await neu(); await s.speichern('geheimnis', 'a', G(1)); halten(o); const lauf = a.abgleichen(); await ruhe(); const liste = await g.empfindlichOffenes(), v = ausschaltVorhaben(), w = v.waehlen(liste, liste.map(g.merkmal))
  o.status = 503; frei(); await lauf; await w; o.status = null; const n = o.gesehen.length; await a.abgleichen(); assert.deepEqual(o.gesehen.slice(n).flatMap(([, b]) => b.aenderungen), [{ tabelle: 'geheimnis', id: 'a', nachsehen: true }]); assert.deepEqual([amServer(o), await lage()], [[], ['a']])
})

test('Schon einmal ohne Antwort hinausgegangen: Die Liste sagt „vielleicht“, und vor dem Ausschalten holt das Gerät Gewissheit, ohne den Inhalt noch einmal zu schicken', async () => {
  for (const [art, beimServer] of [['weg', true], ['netz', false]]) {
    const { o, x } = await neu(); await s.speichern('geheimnis', 'a', G(1)); assert.ok(!(await g.empfindlichOffenes())[0].vielleicht, 'noch gar nicht hinausgegangen')
    o.art = art; await a.abgleichen(); o.art = null; const liste = await g.empfindlichOffenes(); assert.equal(liste[0].vielleicht, true, art); const n = o.gesehen.length
    const r = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([r.aus, r.gesendet.map(y => y.id), amServer(o), sauber(x)], [true, beimServer ? ['a'] : [], beimServer ? ['a'] : [], true], art)
    assert.deepEqual(o.gesehen.slice(n).flatMap(([, b]) => b.aenderungen), [{ tabelle: 'geheimnis', id: 'a', nachsehen: true }], art)
  }
})

test('Nach der verlorenen Antwort noch einmal geändert und verworfen: Das Gerät sagt, dass eine frühere Fassung beim Server liegt', async () => {
  for (const [art, beimServer] of [['weg', true], ['netz', false]]) {
    const { o, x } = await neu(); await s.speichern('geheimnis', 'a', G(1)); o.art = art; await a.abgleichen(); o.art = null; await s.speichern('geheimnis', 'a', G(3))
    const liste = await g.empfindlichOffenes(), r = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([r.aus, r.gesendet, r.frueher.map(y => y.id), sauber(x)], [true, [], beimServer ? ['a'] : [], true], art)
    assert.deepEqual([...o.zeilen.values()].filter(z => z.tabelle === 'geheimnis').map(z => z.daten.stufe), beimServer ? [1] : [], art)
  }
  // Das Löschen war unterwegs, danach wieder eingetragen und das verworfen: Beim Server ist es gelöscht
  const { o } = await neu(); await s.speichern('geheimnis', 'a', G(1)); await a.abgleichen(); o.art = 'weg'; await s.speichern('geheimnis', 'a', G(1), { loeschen: true }); await a.abgleichen(); o.art = null; await s.speichern('geheimnis', 'a', G(2))
  let liste = await g.empfindlichOffenes(); const r = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([r.aus, r.gesendet.map(y => [y.id, y.geloescht]), r.frueher, amServer(o)], [true, [['a', true]], [], []])
  // Was die Liste schon wusste, sagt danach niemand noch einmal
  const z = await neu(); await s.speichern('geheimnis', 'a', G(1)); await a.abgleichen(); await ohneNetz(z.o, () => s.speichern('geheimnis', 'a', G(2))); liste = await g.empfindlichOffenes(); assert.ok(liste[0].version > 0)
  const q = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([q.aus, q.gesendet, q.frueher], [true, [], []])
})

test('Ohne Gewissheit bleibt eingeschaltet, bis die Person weiß, dass es vielleicht schon dort liegt; mit einem Server, der hängt, dauert das nicht ewig', { timeout: 10_000 }, async () => {
  const { o, x } = await neu(); await s.speichern('geheimnis', 'a', G(1)); const vorher = await g.empfindlichOffenes(); o.art = 'netz'; await a.abgleichen()
  const v = ausschaltVorhaben(); assert.deepEqual(await v.ausschalten(vorher, vorher.map(g.merkmal)), { ...AUS, ungewiss: true }); assert.ok(x.strom('empfindlich'))
  const jetzt = await g.empfindlichOffenes(); assert.deepEqual(await v.ausschalten(jetzt, jetzt.map(g.merkmal)), { ...AUS, aus: true }, 'jetzt weiß sie es, und ohne Netz geht nicht mehr'); assert.ok(sauber(x)); await v.schliessen()
  const { ms } = GEDULD, z = await neu(); GEDULD.ms = 30
  try {
    await ohneNetz(z.o, () => s.speichern('geheimnis', 'b', G(1))); halten(z.o); const l = await g.empfindlichOffenes(), t0 = Date.now(), w = ausschaltVorhaben()
    assert.equal((await w.ausschalten(l, l.map(g.merkmal))).aus, true); assert.ok(Date.now() - t0 < 5000 && sauber(z.x)); frei(); await w.schliessen()
  } finally { GEDULD.ms = ms }
})

test('Sagt der Browser, dass kein Netz da ist, ging nichts hinaus: kein „vielleicht“. Nach drei Fehlern des Servers an diesem Eintrag schon', async () => {
  const { o } = await neu(); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  try { await ohneNetz(o, () => s.speichern('geheimnis', 'a', G(1))); assert.ok(!(await g.empfindlichOffenes())[0].vielleicht) } finally { delete navigator.onLine }
  o.art = 'netz'; await a.abgleichen(); assert.equal((await g.empfindlichOffenes())[0].vielleicht, true, 'mit Netz noch einmal versucht'); o.art = null
  const y = await neu(), antworten = globalThis.fetch; await s.speichern('geheimnis', 'b', G(1)); globalThis.fetch = async (url, q) => (JSON.parse(q.body).aenderungen.length ? Response.json({ fehler: 'fehler.intern', meldung: 'x' }, { status: 500 }) : antworten(url, q))
  for (let i = 0; i < 3; i++) await a.abgleichen()
  assert.ok(y.x.meta('wartet')['geheimnis:b']); assert.equal(y.x.meta('unterwegs').length, 0); assert.equal((await g.empfindlichOffenes())[0].vielleicht, true, 'gescheitert ist vielleicht nur die Antwort')
})

test('Das Fenster mit dem Blatt ist zu oder neu geladen: Der nächste Abgleich schickt, was dort gewählt war. Solange es offen ist, schickt es auch kein anderes Fenster', async () => {
  const { o, x } = await neu(); await ohneNetz(o, () => s.speichern('geheimnis', 'a', G(1))); let zu
  await new Promise(ok => { navigator.locks.request(MARKE.kurz + '-halt-anderes', () => { ok(); return new Promise(f => { zu = f }) }) })
  await g.empfindlichAnhalten(await g.empfindlichOffenes(), { kennung: 'anderes' }); await a.abgleichen(); await s.speichern('kasten', 'k', { name: 'k' }); await a.abgleichen()
  assert.deepEqual([amServer(o), a.zustand.ausgelassen], [[], [{ tabelle: 'geheimnis', id: 'a', grund: 'halt' }]], 'und das Gerät weiß, warum er wartet')
  await g.wartendesNochmal(); await a.abgleichen(); assert.deepEqual(amServer(o), [], '„Jetzt abgleichen“ ändert daran nichts')
  // Wer hier etwas anderes wählt, gibt es nicht frei; wer hier überträgt und ausschaltet, schon
  await ohneNetz(o, () => s.speichern('geheimnis', 'b', G(2, -1))); const v = ausschaltVorhaben(), liste = await g.empfindlichOffenes(); await v.waehlen(liste, [g.merkmal(liste.find(y => y.id === 'b'))]); await a.abgleichen(); assert.deepEqual(amServer(o), []); await v.schliessen()
  zu(); await ruhe(); await a.abgleichen(); assert.deepEqual([amServer(o), x.meta('wartet'), a.zustand.ausgelassen], [['a', 'b'], {}, []])
  await ohneNetz(o, () => s.speichern('geheimnis', 'c', G(3, -2))); await new Promise(ok => { navigator.locks.request(MARKE.kurz + '-halt-anderes', () => { ok(); return new Promise(f => { zu = f }) }) }); const l = await g.empfindlichOffenes()
  await g.empfindlichAnhalten(l, { kennung: 'anderes' }); assert.equal((await ausschalten(l, [])).aus, true); assert.deepEqual(amServer(o), ['a', 'b', 'c']); zu()
})

test('„Liegt jetzt auf dem Server“ nur, was der Server bestätigt hat: nicht, was ein anderes Fenster verworfen hat, auch nichts Abgelehntes', async () => {
  const { o } = await neu(); await ohneNetz(o, () => s.speichern('geheimnis', 'a', G(1))); let liste = await g.empfindlichOffenes(); const eins = ausschaltVorhaben(); await eins.waehlen(liste, liste.map(g.merkmal))
  assert.equal((await ausschalten(liste, liste.map(g.merkmal))).aus, true); const r = await eins.ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([r.aus, r.gesendet, amServer(o)], [true, [], []]); await eins.schliessen()
  await g.empfindlichEinschalten(); await a.abgleichen(); await s.speichern('geheimnis', 'x', { ...G(1), text: 'verboten' }); await a.abgleichen(); liste = await g.empfindlichOffenes(); assert.ok(liste[0].nr); await g.abgelehntVerwerfen(liste[0].nr)
  const zwei = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([zwei.aus, zwei.gesendet], [true, []])
  // Bestätigt, während das Blatt offen ist, auch in einem anderen Fenster: So steht es in der gemeinsamen Ablage
  await g.empfindlichEinschalten(); await s.speichern('geheimnis', 'b', G(1)); liste = await g.empfindlichOffenes(); await a.abgleichen(); const { dort, liste: jetzt } = await g.empfindlichLage(); const wie = (o, ...r) => angekommen({ ...liste[0], ...o }, dort, ...r), { rev } = liste[0]
  assert.deepEqual([jetzt, wie({}), wie({ rev: rev + 1 }), wie({ rev: rev + 1 }, true), wie({ rev: rev - 1 }), wie({ rev: rev - 1 }, true), wie({ nr: 1 })], [[], true, false, false, false, true, false], 'eine spätere Fassung ist eine andere')
})

test('Geändertes und Gelöschtes: Das Blatt weiß, dass der Eintrag selbst schon auf dem Server liegt', async () => {
  const { o } = await neu(); await s.speichern('geheimnis', 'a', G(1)); await s.speichern('geheimnis', 'b', G(1, -1)); await a.abgleichen(); const [va] = [o.zeilen.get('a').version]
  await ohneNetz(o, async () => { await s.speichern('geheimnis', 'a', G(2)); await s.speichern('geheimnis', 'b', null, { loeschen: true }); await s.speichern('geheimnis', 'c', G(3, -2)) })
  const liste = await g.empfindlichOffenes(); assert.deepEqual(liste.map(y => [y.id, y.version === null, y.geloescht]), [['a', false, false], ['b', false, true], ['c', true, false]]); assert.equal(liste[0].version, va)
  const r = await ausschalten(liste, liste.map(g.merkmal)); assert.deepEqual([r.aus, r.gesendet], [true, []]); assert.deepEqual([o.zeilen.get('a').daten.stufe, o.zeilen.get('b').geloescht, o.zeilen.has('c')], [1, false, false], 'verworfen heißt verworfen')
})

test('Ein inzwischen geöffnetes anderes Konto behält seinen Schalter', async () => {
  const { o } = await neu(); await ohneNetz(o, () => s.speichern('geheimnis', 'a', G(1))); const alt = await g.empfindlichOffenes(); halten(o)
  const l = ausschalten(alt, []); await ruhe(); const y = geraet('anders'); await y.wechseln(); await g.empfindlichEinschalten(); frei(); assert.equal((await l).aus, false); assert.ok(y.strom('empfindlich'))
})

test('Einschalten scheitert am Speicher: Der Schalter bleibt aus, auch beim nächsten Öffnen', async () => {
  kleinerServer(); const x = await geraet('voll').wechseln(); x.idb.stoere = true; await assert.rejects(g.empfindlichEinschalten()); x.idb.stoere = false; await x.wechseln(); assert.equal(x.strom('empfindlich'), undefined)
})

test('Verwerfen und „Rückgängig“: unverändert zurück, auch nach einem Abgleich; nach einem anderen Konto oder mit ausgeschaltetem Schalter geschieht nichts', async () => {
  const { o, x } = await neu(); await s.speichern('geheimnis', 'a', { ...G(1), text: 'verboten' }); await a.abgleichen(); const [da] = await s.abgelehntes(); assert.equal(da.geaendert_geraet.slice(0, 10), new Date().toISOString().slice(0, 10))
  let weg = await g.abgelehntVerwerfen(da.nr); assert.equal((await s.abgelehntes()).length, 0); assert.equal(await g.abgelehntVerwerfen(da.nr), null, 'schon weg')
  await s.speichern('kasten', 'k', { name: 'k' }); await a.abgleichen(); assert.equal(await g.abgelehntZurueck(weg), true); assert.deepEqual(await s.abgelehntes(), [da])
  weg = await g.abgelehntVerwerfen(da.nr); assert.equal(await g.empfindlichAusschalten(), 0); assert.equal(await g.abgelehntZurueck(weg), false); assert.ok(sauber(x))
  await g.empfindlichEinschalten(); const y = geraet('b' + lfd); await y.wechseln(); assert.equal(await g.abgelehntZurueck(weg), false); assert.equal((await s.abgelehntes()).length, 0); await x.wechseln(); assert.equal(await g.abgelehntZurueck(weg), false, 'auch wieder beim ersten nicht mehr'); assert.ok(o)
})

test('Die Zahl unter „Nicht übernommen“ stimmt gleich nach dem Verwerfen und dem Zurücklegen, nicht erst nach dem nächsten Abgleich', async () => {
  await neu(); await a.starten(); await s.speichern('geheimnis', 'a', { ...G(1), text: 'verboten' }); await a.abgleichen(); assert.equal(a.zustand.abgelehnt, 1)
  const weg = await g.abgelehntVerwerfen((await s.abgelehntes())[0].nr); await ruhe(); assert.equal(a.zustand.abgelehnt, 0); await g.abgelehntZurueck(weg); await ruhe(); assert.equal(a.zustand.abgelehnt, 1)
})

// ---------- In Worten ----------
const M = (id, name) => ({ id, name, rolle: 'mitglied' }), H = (id, name, o = {}) => ({ id, name, ruht: false, mitglieder: [M('ich', 'Carla')], ...o })
const ZUHAUSE = H('h1', 'Zuhause', { mitglieder: [M('ich', 'Carla'), M('b', 'Ben')] }), ALLEIN = H('h2', 'Haushalt von Carla'), RUHT = H('h3', 'Hütte', { ruht: true })
const X = (o = {}) => ({ nr: 1, tabelle: 'zettel', id: 'z', haushalt_id: 'h1', haushalt: 'Zuhause', daten: { titel: 'Linsencurry', kuerzel: null }, version: 3, geaendert_geraet: '2026-12-23T18:10:00.000Z', geloescht: false, fehler: 'haushalt.keine_rechte', ...o })

test('Grund: mit Namen von Person und Haushalt, wenn das Gerät sie kennt; jeder Fehler des Servers und ein unbekannter haben einen Satz', () => {
  const kurz = (o, h = [ZUHAUSE, ALLEIN]) => ablehnungsgrund(X(o), h).kurz, gabe = { tabelle: 'gabe', haushalt_id: null, fehler: 'haushalt.nicht_erlaubt' }
  assert.equal(kurz({ ...gabe, daten: { an_benutzer_id: 'b' } }), 'Du darfst für Ben nicht eintragen'); assert.match(ablehnungsgrund(X({ ...gabe, daten: { an_benutzer_id: 'b' } }), [ZUHAUSE]).lang, /Erlauben kann es nur Ben, unter „Mehr“, „Haushalt“/)
  assert.equal(kurz({ ...gabe, daten: { an_benutzer_id: 'fort' } }), 'Du darfst für diese Person nicht eintragen'); assert.equal(kurz({ ...gabe, daten: null }), 'Du darfst für diese Person nicht eintragen')
  assert.equal(kurz({ fehler: 'haushalt.kein_mitglied', haushalt_id: 'fort', haushalt: 'Ferienhaus' }), 'Du gehörst nicht mehr zu „Ferienhaus“'); assert.equal(kurz({ fehler: 'haushalt.kein_mitglied', haushalt_id: 'fort', haushalt: null }), 'Du gehörst nicht mehr zu diesem Haushalt')
  assert.equal(kurz({ fehler: 'haushalt.kein_mitglied', haushalt: 'Alter Name' }), 'Du gehörtest gerade nicht zu „Zuhause“', 'wieder beigetreten')
  assert.deepEqual(ablehnungsgrund(X({ fehler: 'abgleich.schema' }), []), { kurz: 'So lässt sich der Eintrag nicht speichern', lang: 'So lässt sich der Eintrag nicht speichern.' })
  assert.equal(kurz({ fehler: 'probe.abgeschlossen' }), 'Das ist schon abgeschlossen'); assert.equal(kurz({ fehler: 'neuer.fehler' }), 'Der Server hat den Eintrag nicht angenommen')
  const fehler = new Set([...lesen('server/abgleich.js').matchAll(/Abgelehnt\('([a-z_.]+)'\)/g)].map(m => m[1])); assert.ok(fehler.size >= 9)
  for (const f of fehler) { const r = ablehnungsgrund(X({ fehler: f }), []); assert.ok(r.kurz && r.lang && !/\{|^[a-z]+\./.test(r.kurz + r.lang) && r.kurz !== de['ablehnung.sonst'] && !r.kurz.endsWith('.'), f + ': ' + JSON.stringify(r)) }
})

test('Was noch geht: noch einmal, wieder anlegen, in einen anderen Haushalt; Gelöschtes und fest Hängendes bleibt, wo es ist', () => {
  const f = (o, h = [ZUHAUSE, ALLEIN, RUHT]) => { const r = moeglich(X(o), h); return [r.art, r.andere.map(x => x.id)] }
  assert.deepEqual(f({}), ['nochmal', ['h2']], 'ein ruhender Haushalt nimmt nichts an'); assert.deepEqual(f({ fehler: 'abgleich.entfernt' }), ['wieder', ['h2']]); assert.deepEqual(f({ haushalt_id: 'fort', fehler: 'haushalt.kein_mitglied' }), [null, ['h1', 'h2']])
  assert.deepEqual(f({ geloescht: true }), ['nochmal', []]); assert.deepEqual(f({ tabelle: 'randnotiz' }), ['nochmal', []]); assert.deepEqual(f({ tabelle: 'gabe', haushalt_id: null }), ['nochmal', []]); assert.deepEqual(f({ haushalt_id: 'fort', tabelle: 'gibtsnichtmehr' }, []), [null, []])
})

test('Ein Eintrag in Worten: Art, Inhalt, Löschung, Werte des Fachs oder sein Satz, zuletzt wann', () => {
  assert.equal(eintragZeile(X()), 'Zettel: Linsencurry'); assert.equal(eintragZeile(X({ geloescht: true })), 'Zettel: Linsencurry, gelöscht'); assert.equal(eintragZeile(X({ daten: null, geloescht: true })), 'Zettel: gelöscht'); assert.equal(eintragTitel(X({ geloescht: true })), 'Linsencurry')
  assert.equal(eintragTitel(X({ tabelle: 'gabe', daten: { text: null } })), 'Gabe', 'ohne Text die Art'); assert.equal(eintragTitel({ tabelle: 'bereich_einstellung', daten: { bereich: 'geheim', an: true } }), 'Geheimes an')
  const werte = (o) => eintragWerte(X(o)); assert.deepEqual(werte({ daten: { titel: 'x', kuerzel: 'lc' } }).map(w => w[0]), ['Kürzel', 'Geändert']); assert.deepEqual(werte({ daten: { titel: 'x', kuerzel: 'lc' }, geloescht: true }).map(w => w[0]), ['Kürzel', 'Gelöscht'], 'eine abgelehnte Löschung ist keine Änderung'); assert.deepEqual(werte({ tabelle: 'geheimnis', daten: { stufe: 2 }, version: null }).map(w => w[0]), ['Geheimes', 'Eingetragen']); assert.equal(werte({ tabelle: 'geheimnis', daten: { stufe: 2 } })[0][1], 'Stufe 2')
  assert.match(werte({})[0][1], /^Mi\., 23\. Dezember( 2026)?, \d\d:10$/, 'ein leerer Wert steht nicht da')
})

test('Vor Kurzem und länger her; am Satzanfang groß', () => {
  const um = (tage, uhr = '22:14') => { const d = new Date(heuteDatum() + 'T' + uhr + ':00'); d.setDate(d.getDate() + tage); return d.toISOString() }
  assert.equal(neulich(um(0)), 'heute, 22:14'); assert.equal(neulich(um(-1, '00:05')), 'gestern, 00:05'); assert.match(neulich(um(-2)), /^\d+\. [A-ZÄ][a-zä]+( \d{4})?$/); assert.doesNotMatch(neulich(um(1)), /:/, 'geht die Uhr hier nach, steht der Tag da')
  assert.equal(umText(um(0, '08:10')), 'Heute um 08:10'); assert.equal(umText(um(-1)), 'Gestern um 22:14'); assert.match(umText(um(-3)), /^Am \d+\. [A-ZÄ][a-zä]+( \d{4})? um 22:14$/)
})

test('Jedes Ereignis am Konto, das der Server vermerkt, hat einen Satz, und den Befehl im Container erkennt die Seite', () => {
  const server = readdirSync(new URL('../server/', import.meta.url), { recursive: true }).filter(n => n.endsWith('.js')).map(n => lesen('server/' + n)).join('\n')
  const arten = new Set([...server.matchAll(/(?:\bereignis|zurueckgesetzt)\((?:[^()']|\([^()]*\))*?'([a-z]+\.[a-z_]+)'/g)].map(m => m[1])); assert.ok(arten.size >= 9, [...arten].join())
  assert.deepEqual([...arten].filter(k => !de['konto.ereignis.' + k]), []); const wort = lesen('web/konto.jsx').match(/AM_SERVER = '([^']+)'/)[1]; assert.ok(server.includes(`BEFEHL = '${wort}'`))
  for (const [, art, von] of server.matchAll(/ereignis\([^']*'([a-z_.]+)', '([^']+)'\)/g)) assert.equal(von, wort, art)
})
