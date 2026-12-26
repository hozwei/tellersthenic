// Was nicht auf dem Gerät liegt, wenn mehreres zugleich geschieht: zwei Fenster, Kontowechsel, verlorene Antworten, Tageswechsel, Schalter.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { a, f, fensterEreignis, g, geraet, ruhe, s, t, tag, uhr, TAG_MS } from './geraete.js'
import { kleinerServer } from './kleiner-server.js'
// Zweites Fenster: dieselben Module noch einmal (?w=2), gemeinsame IndexedDB, Kanal als Nachbau
registerHooks({ resolve: (n, k, weiter) => { const r = weiter(n, k); return k.parentURL?.endsWith('?w=2') && r.url.includes('/kern/') && !r.url.includes('?') ? { ...r, url: r.url + '?w=2' } : r } })
const kanaele = new Set()
globalThis.BroadcastChannel = class { constructor() { kanaele.add(this) } postMessage(d) { const w = structuredClone(d); setImmediate(() => { for (const k of kanaele) if (k !== this) k.onmessage?.({ data: w }) }) } }
const { fachSetzen } = await import('../web/fach.js?w=2')
const { TABELLEN } = await import('./probe/gemeinsam/tabellen.js'), { BEREICHE } = await import('./probe/gemeinsam/bereiche.js')
fachSetzen({ tabellen: TABELLEN, bereiche: BEREICHE })
const w2 = { s: await import('../web/speicher.js?w=2'), f: await import('../web/fluechtig.js?w=2'), t: await import('../web/tabellen.js?w=2'), a: await import('../web/abgleich.js?w=2') }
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
const tb = (n, text = 'x') => ({ datum: tag(n), text, zettel_id: null })
const konflikte = () => [...o.anfragen.values()].filter(Boolean).length
const kurz = (p) => p.alle.map(w => w.stand + ':' + w.zeilen.map(z => z.id + '=' + (z.daten.text ?? z.daten.stufe)).join(','))
const halten = () => { let los; o.halt = new Promise(ok => { los = ok }); return () => { o.halt = null; los() } }

test('Zwei schnelle Eingaben, Seite wird vor der ersten Antwort verlassen', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  const los = halten(), e1 = f.aendern('geheimnis', 'g', { stufe: 3 }), e2 = f.aendern('geheimnis', 'g', { notiz: 'x' }); await ruhe()
  p.weg(); los(); await Promise.all([e1, e2])
  assert.deepEqual([o.zeilen.get('g').daten, konflikte()], [{ ...wert(3), notiz: 'x' }, 0])
})
test('Löschen, gleich danach ändern: gelöschte Zeile lebt mit altem Inhalt wieder auf (Korb: Fehler)', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  const l = f.loeschen('geheimnis', 'g'), e = f.aendern('geheimnis', 'g', { stufe: 3 }).then(() => 'gespeichert', () => 'Fehler'); await l; const r = await e; p.weg()
  assert.deepEqual([r, o.zeilen.get('g').geloescht, konflikte()], ['Fehler', true, 0])
})
test('Schalter aus: kein Moment mit da und leer', async () => {
  o.legen('geheimnis', 'g', wert(1)); await g.empfindlichEinschalten(); await a.abgleichen(); const p = seite('geheimnis', { alle: true }); await ruhe(); p.alle.splice(0)
  await g.empfindlichAusschalten(); await ruhe(50); p.weg()
  assert.ok(!kurz(p).includes('da:'), JSON.stringify(kurz(p)))
})
test('Tageswechsel mit offener Seite: der Tag, der das Fenster verlässt, fehlt nie bei da', async () => {
  o.legen('tagebuch', 'rand', tb(-10)); o.legen('tagebuch', 'neu', tb(0)); await a.abgleichen()
  const von = tag(-10), bis = tag(0), p = seite('tagebuch', { von, bis }), lang = seite('tagebuch', { von: tag(-30), bis }); await ruhe(); p.alle.splice(0, 9); lang.alle.splice(0, 9)
  try { uhr.stellen(TAG_MS); await a.abgleichen(); await ruhe(50) } finally { uhr.zurueck() }
  p.weg(); lang.weg()
  const schlecht = [...kurz(p), ...kurz(lang)].filter(x => x.startsWith('da:') && !x.includes('rand'))
  assert.deepEqual(schlecht, [], JSON.stringify([kurz(p), kurz(lang)]))
})
test('Auffrischen, während noch geladen wird, geht nicht verloren (anderes Fenster schreibt)', async () => {
  o.legen('geheimnis', 'g', wert(1)); await w2.s.oeffnen('ich')
  // Antwort des Lesens ist fertig gerechnet, aber noch unterwegs
  const echt = globalThis.fetch; let los; const warte = new Promise(ok => { los = ok })
  globalThis.fetch = async (u, x) => { const r = await echt(u, x); if (u.endsWith('/zeilen/lesen') && !globalThis.schon) { globalThis.schon = 1; await warte } return r }
  const p = seite('geheimnis', { alle: true }); const q = w2.t.beobachten('geheimnis', { alle: true }, () => {}); await ruhe(50)
  await w2.f.aendern('geheimnis', 'g', { stufe: 4 }); await ruhe(); los(); await ruhe(50); p.weg(); q(); w2.s.schliessen()
  assert.equal(p.jetzt.stand + p.jetzt.zeilen[0].daten.stufe, 'da4')
})
test('Zwei Fenster: bestätigt das andere Fenster einen älteren Tag, zeigt dieses nie wieder die alte Fassung', async () => {
  o.legen('tagebuch', 'alt', tb(-20, 'v1')); await a.abgleichen(); await w2.s.oeffnen('ich'); const q = w2.t.beobachten('tagebuch', { von: tag(-30), bis: tag() }, () => {})
  const p = seite('tagebuch', { von: tag(-30), bis: tag() }); await ruhe(); await f.aendern('tagebuch', 'alt', { text: 'v2' }); await ruhe(); assert.equal(kurz(p).at(-1), 'da:alt=v2'); p.alle.splice(0)
  const echt = globalThis.fetch; globalThis.fetch = async (u, x) => { if (u.endsWith('/zeilen/lesen')) await ruhe(30); return echt(u, x) }
  await w2.a.abgleichen(); await ruhe(100); p.weg(); q(); w2.s.schliessen(); w2.a.anhalten()
  assert.ok(!kurz(p).includes('da:alt=v1'), JSON.stringify(kurz(p)))
})
test('Nachtrag ist älter als die Antwort des Lesens: die neuere Fassung gilt', async () => {
  o.seite = 1; o.legen('geheimnis', 'a', wert(1)); o.legen('geheimnis', 'g', wert(1)); const v = seite('geheimnis', { alle: true }); await ruhe()
  const echt = globalThis.fetch; let los; const warte = new Promise(ok => { los = ok }); let n = 0
  globalThis.fetch = async (u, x) => { if (u.endsWith('/zeilen/lesen') && ++n === 2) await warte; return echt(u, x) }
  f.abrufeAuffrischen(); await ruhe(); await f.aendern('geheimnis', 'g', { stufe: 2 }) // eigene Eingabe, während die zweite Seite noch aussteht
  o.legen('geheimnis', 'g', wert(4)); los(); await ruhe(50); v.weg() // danach ein anderes Gerät, dann liest der Server die zweite Seite
  assert.equal(v.jetzt.zeilen.find(z => z.id === 'g').daten.stufe, 4)
})
test('Schalter ging an, während eine sofort gesendete Eingabe unterwegs ist: Zeile bleibt sichtbar', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  const echt = globalThis.fetch; let los; const warte = new Promise(ok => { los = ok }); let schon = false
  globalThis.fetch = async (u, x) => { const r = await echt(u, x); if (!schon && JSON.parse(x.body).aenderungen?.length) { schon = true; await warte } return r }
  const e = f.aendern('geheimnis', 'g', { stufe: 3 }); await ruhe()
  await g.empfindlichEinschalten(); await a.abgleichen(); await ruhe(50); assert.equal(kurz(p).at(-1), 'da:g=3')
  los(); await e; await ruhe(50); p.weg()
  assert.equal((await s.alle('geheimnis')).length, 1); assert.equal(kurz(p).at(-1), 'da:g=3')
})
test('Kontowechsel, während die zweite Eingabe wartet: nichts geht unter dem neuen Konto hinaus', async () => {
  const los = halten(), e1 = f.speichern('geheimnis', 'neu', wert(1)), e2 = f.speichern('geheimnis', 'neu', { ...wert(1), notiz: 'geheim von ich' })
  const aus = Promise.allSettled([e1, e2]); await ruhe(); await geraet('andere').wechseln(); los(); await aus; await ruhe()
  const fremd = o.gesehen.filter(([q, b]) => q === '/abgleich' && b.benutzer_id === 'andere' && b.aenderungen.length)
  assert.deepEqual(fremd.map(([, b]) => b.aenderungen[0].daten), [])
})
test('500 am Inhalt: die berichtigte Eingabe kommt an', async () => {
  const echt = globalThis.fetch; globalThis.fetch = async (u, x) => (x.body.includes('kaputt') ? Response.json({ fehler: 'fehler.intern', meldung: 'x' }, { status: 500 }) : echt(u, x))
  await assert.rejects(f.speichern('geheimnis', 'g', { ...wert(1), notiz: 'kaputt' }))
  const r = []; for (let i = 0; i < 4; i++) r.push(await f.speichern('geheimnis', 'g', { ...wert(1), notiz: 'gut' }).then(() => 'ok', e => e.status))
  assert.ok(r.includes('ok'), JSON.stringify(r))
})
test('Löschen ohne Netz gescheitert und aufgegeben; später eine andere Eingabe: Das Löschen geht nicht noch einmal hinaus', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  o.art = 'netz'; await assert.rejects(f.loeschen('geheimnis', 'g')); o.art = null
  await f.aendern('geheimnis', 'g', { stufe: 2 }); await ruhe(); p.weg()
  assert.deepEqual([o.zeilen.get('g').geloescht, o.gesehen.some(([, b]) => b.aenderungen?.some(e => e.geloescht)), p.kurz], [false, false, ['da', 'g']])
})
test('Antwort verloren, Wiederholung bekommt 403 vom Proxy, dritter Versuch: kein Konflikt mit sich selbst', async () => {
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'g', wert(1)))
  o.status = 403; await assert.rejects(f.speichern('geheimnis', 'g', wert(1))); o.status = null
  await f.speichern('geheimnis', 'g', wert(1)); assert.deepEqual([o.nr, konflikte()], [1, 0])
})
test('Antwort verloren, Seite lädt neu und zeigt die Zeile, anderes Gerät ändert, Seite zeigt es, dann Eingabe: kein Konflikt', async () => {
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'g', wert(1)))
  const echt = globalThis.fetch; globalThis.fetch = async (u, x) => { const r = await echt(u, x), j = await r.json(); for (const e of j.ergebnisse || []) if (e.zeile?.version > 1 && JSON.parse(x.body).anfrage === erste) Object.assign(e, { status: 'konflikt', gewinner: 'server' }); return Response.json(j, { status: r.status }) }
  const erste = o.gesehen.at(-1)[1].anfrage
  o.legen('geheimnis', 'g', wert(2)); const p = seite('geheimnis', { alle: true }); await ruhe(); assert.equal(p.jetzt.zeilen[0].version, 2)
  await f.aendern('geheimnis', 'g', { stufe: 3 }); p.weg(); assert.deepEqual([o.gesehen.at(-1)[1].aenderungen[0]?.version_basis, konflikte()], [2, 0])
})
test('anlegen ohne geladene Seite überschreibt nicht, was es schon gibt', async () => {
  o.legen('geheimnis', 'g', { ...wert(4), notiz: 'wichtig' }); await f.anlegen('geheimnis', 'g', wert(1)).catch(() => {}); assert.equal(o.zeilen.get('g').daten.notiz, 'wichtig')
})
test('Freigabe widerrufen: nach dem Auffrischen stehen die fremden Zeilen nicht mehr als „da“', async () => {
  o.fremd = { zeilen: { tagblatt: [{ id: 'f1', version: 3, daten: { datum: tag(), stufe: 2 } }] }, nicht_frei: [], weiter: null }
  await a.abgleichen(); const p = seite('tagblatt', { person: 'andere', von: tag(-7), bis: tag() }); await ruhe(); assert.deepEqual(p.kurz, ['da', 'f1'])
  o.status = 404; f.abrufeAuffrischen(); await ruhe(); p.weg(); assert.notDeepEqual(p.kurz, ['da', 'f1'])
})
test('Ruhender Haushalt: ein Zeitraum über das Fenster hinaus zeigt nicht „da“ mit fehlenden alten Tagen', async () => {
  const kz = (n) => ({ datum: tag(n), artikel: 'a' + n }); o.haushalte = [{ id: 'h1', name: 'H', ruht: false, vorgabe: true, mitglieder: [] }]
  o.legen('korbzeile', 'alt', kz(-20), { haushalt_id: 'h1' }); o.legen('korbzeile', 'neu', kz(-1), { haushalt_id: 'h1' }); await a.abgleichen()
  const p = seite('korbzeile', { von: tag(-30), bis: tag() }); await ruhe(); assert.deepEqual(p.kurz, ['da', 'alt,neu'])
  o.haushalte = [{ id: 'h1', name: 'H', ruht: true }]; await a.abgleichen(); await ruhe(50); p.weg()
  assert.notDeepEqual(p.kurz, ['da', 'neu'])
})
test('Seite bleibt über einen Wechsel der Verbindung stehen: sie lädt neu', async () => {
  o.legen('geheimnis', 'g', wert(1)); const p = seite('geheimnis', { alle: true }); await ruhe()
  s.schliessen(); await s.oeffnen('ich'); fensterEreignis('blur'); fensterEreignis('focus'); await ruhe(50); const x1 = p.kurz.join(); f.abrufeAuffrischen(); f.abrufeAuffrischen({ fehlendes: true }); await a.abgleichen(); await ruhe(50); p.weg()
  assert.deepEqual(p.kurz, ['da', 'g'], x1)
})
for (const SCHRITTE of [0, 1, 2, 3, 4, 6]) test(`Älterer Tag: Eingabe, während die Bestätigung der vorigen gerade abgelegt wird, baut auf dieser auf (${SCHRITTE})`, async () => {
  o.legen('tagebuch', 'alt', { ...tb(-20, 'v1'), z: 0 }); await a.abgleichen(); const p = seite('tagebuch', { von: tag(-30), bis: tag() }); await ruhe()
  await f.aendern('tagebuch', 'alt', { text: 'v2' }); await ruhe()
  const echt = globalThis.fetch; let antwort; globalThis.fetch = async (u, x) => { const r = await echt(u, x); if (JSON.parse(x.body).aenderungen?.length) antwort = 1; return r }
  const lauf = a.abgleichen(); while (!antwort) await new Promise(r => setImmediate(r))
  // Treffer suchen: sobald die Transaktion der Antwort läuft (korb noch nicht leer, Antwort da)
  for (let i = 0; i < SCHRITTE; i++) await new Promise(r => setImmediate(r))
  await f.aendern('tagebuch', 'alt', { z: 1 }); await lauf; await a.abgleichen(); await ruhe(); p.weg()
  assert.deepEqual([o.zeilen.get('alt').daten.text, o.zeilen.get('alt').daten.z, konflikte()], ['v2', 1, 0])
})
test('Löschen mit Schalter an, übertragen, Schalter aus, Rückgängig: kein Konflikt mit sich selbst', async () => {
  o.legen('geheimnis', 'g', wert(1)); await g.empfindlichEinschalten(); await a.abgleichen(); const weg = await f.loeschen('geheimnis', 'g'); await a.abgleichen()
  await g.empfindlichAusschalten(); await f.rueckgaengig(weg); assert.equal(konflikte(), 0)
})
test('Antwort verloren, dann Teiländerung derselben neuen Zeile', async () => {
  o.art = 'weg'; await assert.rejects(f.speichern('geheimnis', 'g', wert(1))); const r = await f.aendern('geheimnis', 'g', { stufe: 3 }).then(() => 'ok', e => e.message)
  assert.deepEqual([r, o.zeilen.get('g').daten.stufe], ['ok', 3])
})
test('Andere Person, Verbindung wechselt (dasselbe Konto neu geöffnet): die Seite lädt neu', async () => {
  o.fremd = { zeilen: { tagblatt: [{ id: 'f1', version: 3, daten: { datum: tag(), stufe: 2 } }] }, nicht_frei: [], weiter: null }
  await a.abgleichen(); const p = seite('tagblatt', { person: 'andere', von: tag(-7), bis: tag() }); await ruhe()
  s.schliessen(); await s.oeffnen('ich'); fensterEreignis('blur'); fensterEreignis('focus'); f.abrufeAuffrischen(); fensterEreignis('online'); await a.abgleichen(); await ruhe(50)
  const nach = t.beobachten // Hörer neu anstoßen, wie es jede Meldung täte
  p.weg(); const q = seite('tagblatt', { person: 'andere', von: tag(-7), bis: tag() }); await ruhe(); q.weg(); assert.deepEqual([p.alle.length, q.kurz], [2, ['da', 'f1']])
})
test('Tageswechsel ohne Netz: was die Seite schon zeigte, bleibt', async () => {
  o.legen('tagebuch', 'rand', tb(-10)); o.legen('tagebuch', 'alt', tb(-20)); o.legen('tagebuch', 'neu', tb(0)); await a.abgleichen()
  const p = seite('tagebuch', { von: tag(-30), bis: tag() }); await ruhe(); assert.deepEqual(p.kurz, ['da', 'alt,neu,rand']); o.art = 'netz'
  try { uhr.stellen(TAG_MS); await a.abgleichen(); await ruhe(50) } finally { uhr.zurueck() }
  p.weg(); assert.equal(p.kurz[1], 'alt,neu,rand', JSON.stringify(kurz(p)))
})
test('Schalter gerade aus, gleich eine Teiländerung: kein Fehler', async () => {
  o.legen('geheimnis', 'g', wert(1)); await g.empfindlichEinschalten(); await a.abgleichen(); const p = seite('geheimnis', { alle: true }); await ruhe()
  await g.empfindlichAusschalten(); const r = await f.aendern('geheimnis', 'g', { stufe: 3 }).then(() => 'ok', e => e.message); p.weg(); assert.equal(r, 'ok')
})
test('Zufall: nach Ruhe zeigt jede Seite genau Server und Korb', async () => {
  let z = 7; const n = (k) => { z = (z * 48271) % 2147483647; return z % k }
  for (let lauf = 0; lauf < 40; lauf++) {
    o.zeilen.clear(); await geraet('p' + lauf).wechseln(); for (let i = 0; i < 12; i++) o.legen('tagebuch', 't' + i, tb(-n(30)))
    await a.abgleichen(); const fragen = [[-30, 0], [-9, 0], [-25, -5], [-12, -10], [-10, 3], [null, -4], [-15, null]].map(([v, b]) => ({ ...(v !== null && { von: tag(v) }), ...(b !== null && { bis: tag(b) }) })); fragen.push({ alle: true })
    const ps = fragen.map(q => seite('tagebuch', q)); await ruhe(5)
    const soll = new Map([...o.zeilen.values()].map(x => [x.id, x.daten]))
    for (let i = 0; i < 12; i++) {
      const id = 't' + n(12), was = n(5)
      if (was === 0) await a.abgleichen()
      else if (was === 1) { const y = 'n' + lauf + '_' + i, d = tb(-n(30), 'neu'); await f.speichern('tagebuch', y, d); soll.set(y, d) } else if (soll.has(id)) {
        if (was === 2) { const weg = await f.loeschen('tagebuch', id); if (n(2)) await f.rueckgaengig(weg); else soll.delete(id) } else { const d = was === 3 ? { text: 'x' + i } : { datum: tag(-n(30)) }; await f.aendern('tagebuch', id, d); soll.set(id, { ...soll.get(id), ...d }) }
      }
      if (n(2)) await ruhe(3)
      if (n(3)) continue
      await ruhe(8)
      ps.forEach((p, j) => { const q = fragen[j]; assert.deepEqual([p.jetzt.stand, p.jetzt.zeilen.map(x => [x.id, x.daten.text, x.daten.datum])], ['da', [...soll].filter(([, d]) => (!q.von || d.datum >= q.von) && (!q.bis || d.datum <= q.bis)).sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([i, d]) => [i, d.text, d.datum])], `Lauf ${lauf}/${i} ${JSON.stringify(q)}`) })
    }
    await a.abgleichen(); assert.equal(konflikte(), 0); ps.forEach(p => p.weg())
  }
})
