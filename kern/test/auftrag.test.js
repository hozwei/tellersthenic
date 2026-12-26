// Aufträge im Hintergrund (kern/server/auftrag.js): Plätze, Wiederholen, Abbruch mitten im Lauf, zwei Arbeiter, Ergebnis abholen und verfallen, eigener Faden, Zeitplan.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { umgebung, anfrage, schnellesKonto } from './hilfe.js'
import { Auftraege, PLAETZE, ZEITEN } from '../server/auftrag.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { kontoLoeschen } from '../server/konto.js'
import { Fehler } from '../server/hilfen.js'
import { LAUF } from './probe/server/fach.js'

let u, a, b, log = []
const offen = new Set(), VORGABE = { ...LAUF }, FEST = { ...ZEITEN }
const q = async (sql, w = []) => (await u.pool.query(sql, w)).rows
const schreiben = (stufe) => (x, text) => { log.push([stufe, text, x]) }
/** Ein Arbeiter wie in einem eigenen Prozess. */
const arbeiter = (pool = u.pool) => { const x = new Auftraege({ pool, e: u.e, fach: u.fach, geheim: u.app.geheim, ausgang: u.app.ausgang, log: { info: schreiben('info'), warn: schreiben('warn'), error: schreiben('error') } }); offen.add(x); x.starten(); return x }
const bis = async (fn, was = 'Zeit um', ms = 8000) => { const ende = Date.now() + ms; for (;;) { const r = await fn(); if (r) return r; if (Date.now() > ende) throw new Error(`${was}: ${JSON.stringify(await q('SELECT art, stand, versuche, abbrueche, fehler FROM auftrag'))} ${JSON.stringify(log.slice(-5))}`); await new Promise(ok => setTimeout(ok, 15)) } }
const zeile = async (id) => (await q('SELECT * FROM auftrag WHERE id = $1', [id]))[0]
const stand = (id, s) => bis(async () => { const z = await zeile(id); return z?.stand === s && z }, `${id} → ${s}`)
const neu = (x) => u.app.auftraege.einreihen(x)
const holen = (wer, id, mehr = '', methode = 'GET') => anfrage(u.app, methode, `/api/v1/auftraege/${id}${mehr}`, { cookie: wer.cookie })
/** Lauf, der erst weitergeht, wenn der Test es sagt; begonnen: was gerade läuft. */
const haltend = () => { const begonnen = [], los = []; return { begonnen, weiter: () => { for (const f of los.splice(0)) f() }, lauf: (k) => new Promise(ok => { begonnen.push(k); los.push(() => ok(undefined)) }) } }

before(async () => { u = await umgebung(); a = await schnellesKonto(u, 'anna'); b = await schnellesKonto(u, 'bert') })
beforeEach(async () => { for (const x of offen) await x.stoppen(); offen.clear(); Object.assign(LAUF, VORGABE); Object.assign(ZEITEN, FEST, { ende: 1000 }); log = []; await q('DELETE FROM auftrag') })
after(async () => { for (const x of offen) await x.stoppen(); Object.assign(ZEITEN, FEST); await u?.ende() })

test('Anlegen, ausführen, abholen: Eingaben weg, Ergebnis nur für die Person und nach dem Abholen noch kurz, dann verfallen', async () => {
  const w = arbeiter(); await new Promise(ok => setTimeout(ok, 150))
  const t0 = Date.now(), id = await neu({ art: 'probe.leicht', person: a.id, daten: { geheim: 1 } }), z = await stand(id, 'fertig'); assert.ok(Date.now() - t0 < 2000, 'das Anlegen weckt den Arbeiter')
  assert.deepEqual([z.daten, z.ergebnis, z.lauf, z.fehler], [null, { echo: { geheim: 1 } }, null, null])
  for (const [wer, i] of [[b, id], [a, '019b0000-0000-7000-8000-000000000001']]) for (const m of ['', '/anhang']) assert.equal((await holen(wer, i, m)).status, 404)
  assert.equal((await holen(a, id, '', 'HEAD')).status, 200); assert.ok((await zeile(id)).verfaellt_am - Date.now() > 23 * 3600_000, 'eine Frage nach den Kopfzeilen holt nichts ab')
  for (let i = 0; i < 2; i++) { const r = await holen(a, id); assert.deepEqual([r.json.stand, r.json.ergebnis, r.json.anhang, r.json.fehler, r.headers['cache-control']], ['fertig', { echo: { geheim: 1 } }, null, null, 'no-store']) }
  const rest = (await zeile(id)).verfaellt_am - Date.now(); assert.ok(rest > 4 * 60_000 && rest <= 5 * 60_000, String(rest)); await q(`UPDATE auftrag SET verfaellt_am = now() WHERE id = $1`, [id]); assert.equal((await holen(a, id)).json.ergebnis, null); await w.pflegen()
  const r = (await holen(a, id)).json; assert.deepEqual([r.stand, r.ergebnis], ['verfallen', null]); assert.deepEqual([(await zeile(id)).ergebnis, (await zeile(id)).verfaellt_am], [null, null])
  assert.ok(!JSON.stringify(log).includes('geheim'))
})

test('Datei: kommt mit Namen und Typ, verschwindet nach der ganzen Übertragung, nicht nach HEAD', async () => {
  LAUF.leicht = async () => ({ datei: { typ: 'application/pdf', name: 'Bericht „März“ (1).pdf', daten: Buffer.from('%PDF-x') } }); const w = arbeiter(), id = await neu({ art: 'probe.leicht', person: a.id }); await stand(id, 'fertig')
  assert.deepEqual((await holen(a, id)).json.anhang, { name: 'Bericht „März“ (1).pdf', typ: 'application/pdf', groesse: 6 }); assert.equal((await holen(a, id, '/anhang', 'HEAD')).status, 200)
  const r = await holen(a, id, '/anhang'); assert.equal(r.body, '%PDF-x'); assert.equal(r.headers['content-type'], 'application/pdf'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers['content-disposition'], `attachment; filename*=UTF-8''Bericht%20%E2%80%9EM%C3%A4rz%E2%80%9C%20%281%29.pdf`)
  await bis(async () => (await zeile(id)).stand === 'verfallen'); assert.equal((await q('SELECT 1 FROM auftrag_anhang')).length, 0); assert.equal((await holen(a, id, '/anhang')).status, 404); await w.stoppen()
})

test('Datei und Ergebnis zugleich: Ist das eine weg, bleibt das andere; nach 24 Stunden ist beides weg', async () => {
  LAUF.leicht = async () => ({ ergebnis: 1, datei: { typ: 'text/csv', name: 'x.csv', daten: Buffer.from('a') } }); const w = arbeiter(), ids = [await neu({ art: 'probe.leicht', person: a.id }), await neu({ art: 'probe.leicht', person: a.id })]; for (const id of ids) await stand(id, 'fertig')
  await holen(a, ids[0], '/anhang'); await bis(async () => !(await q('SELECT 1 FROM auftrag_anhang WHERE auftrag_id = $1', [ids[0]])).length); assert.equal((await holen(a, ids[0])).json.ergebnis, 1)
  await q('UPDATE auftrag SET verfaellt_am = now() WHERE id = $1', [ids[1]]); await w.pflegen(); let r = (await holen(a, ids[1])).json; assert.deepEqual([r.stand, r.ergebnis, r.anhang?.name], ['fertig', null, 'x.csv'])
  await q('UPDATE auftrag_anhang SET verfaellt_am = now()'); await q('UPDATE auftrag SET verfaellt_am = now()'); await w.pflegen(); for (const id of ids) { r = (await holen(a, id)).json; assert.deepEqual([r.stand, r.ergebnis, r.anhang], ['verfallen', null, null]) }
})

test('Wiederholen: nach Störungen mit wachsendem Abstand, nie nach Fehlern der Eingabe; der Grund steht in Worten da', async () => {
  Object.assign(ZEITEN, { warten: [0.05, 0.05, 0.05] }); arbeiter(); const versuche = []
  LAUF.leicht = async (k) => { versuche.push(k.versuch); if (k.versuch < 3) throw new Fehler(503, 'ausgang.pause'); return { ergebnis: k.versuch } }; let id = await neu({ art: 'probe.leicht', person: a.id }); assert.equal((await stand(id, 'fertig')).ergebnis, 3); assert.deepEqual(versuche, [1, 2, 3])
  versuche.length = 0; LAUF.leicht = async (k) => { versuche.push(k.versuch); throw Object.assign(new Error('Datenbank'), { detail: 'Failing row contains (GEHEIM)' }) }; id = await neu({ art: 'probe.leicht', person: a.id }); await stand(id, 'gescheitert'); assert.deepEqual(versuche, [1, 2, 3, 4]); let r = (await holen(a, id)).json; assert.deepEqual([r.fehler, r.meldung, r.ergebnis], ['auftrag.fehler', 'Das hat nicht geklappt. Bitte noch einmal versuchen.', null])
  assert.ok(log.some(l => l[0] === 'error' && l[2].err?.message === 'Datenbank') && !log.some(l => l[2].err?.detail))
  versuche.length = 0; LAUF.leicht = async (k) => { versuche.push(k.versuch); throw new Fehler(422, 'ausgang.zu_gross') }; id = await neu({ art: 'probe.leicht', person: a.id }); await stand(id, 'gescheitert'); assert.deepEqual(versuche, [1]); assert.equal((await holen(a, id)).json.fehler, 'ausgang.zu_gross')
  assert.deepEqual(FEST.warten, [60, 300, 1800]); Object.assign(ZEITEN, { warten: FEST.warten }); LAUF.leicht = async () => { throw new Error('x') }; id = await neu({ art: 'probe.leicht' }); const z = await bis(async () => { const y = await zeile(id); return y.versuche === 1 && y }); assert.equal(z.stand, 'offen'); assert.ok(Math.abs(z.faellig_am - Date.now() - 60_000) < 3000)
})

test('Zu lange: Der Lauf wird abgebrochen und zählt als Versuch, der Platz ist wieder frei', async () => {
  const art = u.fach.auftraege['probe.ki'], alt = art.frist; art.frist = 0.1; Object.assign(ZEITEN, { warten: [0, 0, 0], nachlauf: 100 })
  try { let signal; LAUF.ki = async (k) => { signal = k.signal; await new Promise(() => {}) }; arbeiter(); const id = await neu({ art: 'probe.ki', person: a.id }); const z = await stand(id, 'gescheitert'); assert.deepEqual([z.fehler, z.versuche, signal.aborted], ['auftrag.zu_lang', 2, true]); assert.ok(log.some(l => /übergeht seinen Abbruch/.test(l[1]))) } finally { art.frist = alt }
})

test('Vorrang: Meldungen warten nicht auf KI oder Leichtes; höchstens so viele zugleich wie Plätze, KI höchstens eine je Person', async () => {
  const ki = haltend(), leicht = haltend(); LAUF.ki = ki.lauf; LAUF.leicht = leicht.lauf; let gemeldet = 0; LAUF.meldung = async () => { gemeldet++ }; arbeiter(); const personen = [a, b, ...await Promise.all(['c1', 'c2', 'c3'].map(n => schnellesKonto(u, n)))]
  for (const p of personen) for (let i = 0; i < 2; i++) await neu({ art: 'probe.ki', person: p.id }); for (let i = 0; i < 5; i++) await neu({ art: 'probe.leicht', person: a.id })
  await bis(() => ki.begonnen.length === PLAETZE.ki.zugleich && leicht.begonnen.length === PLAETZE.leicht.zugleich); await neu({ art: 'probe.meldung', person: a.id }); await bis(() => gemeldet === 1, 'Meldung kommt sofort'); await new Promise(ok => setTimeout(ok, 100)); assert.deepEqual([ki.begonnen.length, leicht.begonnen.length, new Set(ki.begonnen.map(k => k.person)).size], [3, 2, 3])
  while ((await q(`SELECT 1 FROM auftrag WHERE stand IN ('offen', 'laeuft') AND art <> 'probe.plan'`)).length) { const l = await q(`SELECT benutzer_id FROM auftrag WHERE art = 'probe.ki' AND stand = 'laeuft'`); assert.equal(new Set(l.map(z => z.benutzer_id)).size, l.length); assert.ok(l.length <= 3); ki.weiter(); leicht.weiter(); await new Promise(ok => setTimeout(ok, 10)) }
  assert.equal(ki.begonnen.length, 10)
})

test('Zwei Arbeiter: Jeder Auftrag läuft genau einmal, und auch über beide zusammen läuft je Person nur eine KI', async () => {
  const gelaufen = [], jetzt = new Map(); let zuviel = 0; LAUF.leicht = async (k) => { gelaufen.push(k.id) }; LAUF.ki = async (k) => { jetzt.set(k.person, (jetzt.get(k.person) ?? 0) + 1); if (jetzt.get(k.person) > 1) zuviel++; await new Promise(ok => setTimeout(ok, 15)); jetzt.set(k.person, jetzt.get(k.person) - 1); gelaufen.push(k.id) }
  const ids = []; for (let i = 0; i < 40; i++) ids.push(await neu({ art: i % 2 ? 'probe.ki' : 'probe.leicht', person: i % 4 < 2 ? a.id : b.id })); arbeiter(); arbeiter(); await bis(async () => (await q(`SELECT 1 FROM auftrag WHERE stand = 'fertig'`)).length === 40); assert.deepEqual([...gelaufen].sort(), [...ids].sort()); assert.equal(zuviel, 0)
})

test('Abbruch mitten im Lauf: Nach Ablauf der Sperre beginnt er neu; wer sie verlor, schreibt nichts mehr; nach drei Abstürzen ist Schluss', async () => {
  Object.assign(ZEITEN, { sperre: 0.4, takt: 50 }); const h = haltend(); LAUF.leicht = h.lauf; const w = arbeiter(), id = await neu({ art: 'probe.leicht', person: a.id }); await bis(() => h.begonnen.length === 1)
  // Solange er lebt, verlängert er seine Sperre
  await new Promise(ok => setTimeout(ok, 900)); assert.equal(h.begonnen.length, 1); assert.equal((await zeile(id)).abbrueche, 0)
  // Ein anderer Prozess hat ihn übernommen: Das alte Ergebnis zählt nicht
  await q(`UPDATE auftrag SET lauf = gen_random_uuid(), gesperrt_bis = now() + interval '1 hour' WHERE id = $1`, [id]); await bis(() => h.begonnen[0].signal.aborted); h.weiter(); await bis(() => log.some(l => /Sperre verloren/.test(l[1]))); assert.equal((await zeile(id)).stand, 'laeuft'); assert.ok(log.some(l => /Sperre verloren/.test(l[1])))
  LAUF.leicht = VORGABE.leicht; await q(`UPDATE auftrag SET gesperrt_bis = now() - interval '1 second' WHERE id = $1`, [id]); const z = await stand(id, 'fertig'); assert.deepEqual([z.abbrueche, z.versuche], [1, 0])
  await w.stoppen(); const tot = await neu({ art: 'probe.leicht', person: a.id }); await q(`UPDATE auftrag SET stand = 'laeuft', lauf = gen_random_uuid(), gesperrt_bis = now() - interval '1 second', abbrueche = 3 WHERE id = $1`, [tot]); arbeiter(); assert.equal((await stand(tot, 'gescheitert')).fehler, 'auftrag.abgebrochen')
})

test('Beenden: Laufendes wird abgebrochen, ist gleich wieder offen und zählt nicht als Versuch; danach läuft nichts mehr an', async () => {
  const h = haltend(); LAUF.leicht = h.lauf; const w = arbeiter(), id = await neu({ art: 'probe.leicht', person: a.id }); await bis(() => h.begonnen.length === 1); const t0 = Date.now(); await w.stoppen(); assert.ok(Date.now() - t0 < 1000); const z = await zeile(id); assert.deepEqual([z.stand, z.versuche, z.abbrueche, z.lauf], ['offen', 0, 0, null]); assert.ok(h.begonnen[0].signal.aborted)
  LAUF.leicht = VORGABE.leicht; await new Promise(ok => setTimeout(ok, 100)); assert.equal((await zeile(id)).stand, 'offen'); arbeiter(); await stand(id, 'fertig')
})

test('Fälligkeit: Der Arbeiter wacht zur Zeit auf; ein Schlüssel verschiebt den offenen Auftrag, abbestellen nimmt ihn zurück', async () => {
  const wann = []; LAUF.leicht = async (k) => { wann.push([Date.now(), k.daten.n]) }; arbeiter(); await new Promise(ok => setTimeout(ok, 100)); const in_ = (ms) => new Date(Date.now() + ms), stelle = (n, ms) => neu({ art: 'probe.leicht', person: a.id, daten: { n }, faellig: in_(ms), schluessel: 'wecker:1' })
  const id = await stelle(1, 300), soll = Date.now() + 700; assert.equal(await stelle(2, 700), id); await neu({ art: 'probe.leicht', daten: { n: 9 }, faellig: in_(400), schluessel: 'wecker:2' }); assert.equal(await u.app.auftraege.abbestellen('probe.leicht', 'wecker:2'), true); assert.equal(await u.app.auftraege.abbestellen('probe.leicht', 'wecker:2'), false)
  await stand(id, 'fertig'); assert.deepEqual(wann.map(x => x[1]), [2]); await q(`INSERT INTO auftrag (art, schluessel, versuche, abbrueche, faellig_am) VALUES ('probe.leicht', 'alt', 2, 3, now() + interval '1 hour')`); const ersetzt = await zeile(await neu({ art: 'probe.leicht', schluessel: 'alt', faellig: in_(3600_000) })); assert.deepEqual([ersetzt.versuche, ersetzt.abbrueche], [0, 0]); await u.app.auftraege.abbestellen('probe.leicht', 'alt'); assert.ok(wann[0][0] - soll > -50 && wann[0][0] - soll < 1000, String(wann[0][0] - soll)); assert.notEqual(await stelle(3, 5000), id, 'ein erledigter bleibt erledigt')
  // Während er läuft, kommt ein neuer: Scheitert der alte, gilt der neue
  const h = haltend(); LAUF.leicht = async (k) => { await h.lauf(k); throw new Error('x') }; const alt = await neu({ art: 'probe.leicht', schluessel: 'w' }); await bis(() => h.begonnen.length === 1); const jung = await neu({ art: 'probe.leicht', schluessel: 'w', faellig: in_(60_000) }); assert.notEqual(jung, alt); h.weiter(); assert.equal((await stand(alt, 'gescheitert')).fehler, 'auftrag.ersetzt'); assert.equal((await zeile(jung)).stand, 'offen')
})

test('Mitgegebene Datei: nur 15 Minuten, danach scheitert der wartende Auftrag; nach dem Lauf ist sie weg, auch nach einem Fehler', async () => {
  const foto = { typ: 'image/jpeg', name: 'foto.jpg', daten: Buffer.from('bild') }, bekommen = []; LAUF.ki = async (k) => { bekommen.push((await k.eingang())?.daten.toString()); if (k.daten.kaputt) throw new Fehler(400, 'bild.ungueltig') }; const id = await neu({ art: 'probe.ki', person: a.id, eingang: foto }), alt = await neu({ art: 'probe.ki', person: a.id, eingang: foto }), kaputt = await neu({ art: 'probe.ki', person: a.id, eingang: foto, daten: { kaputt: true } })
  assert.equal((await holen(a, id, '/anhang')).status, 404, 'die eigene Eingabe ist kein Ergebnis'); const rest = (await q('SELECT extract(epoch FROM max(verfaellt_am) - now())::int AS s FROM auftrag_anhang'))[0].s; assert.ok(rest > 890 && rest <= 900); await q('UPDATE auftrag_anhang SET verfaellt_am = now() WHERE auftrag_id = $1', [alt]); arbeiter(); await stand(id, 'fertig'); assert.deepEqual([(await stand(alt, 'gescheitert')).fehler, (await stand(kaputt, 'gescheitert')).fehler], ['auftrag.verfallen', 'bild.ungueltig']); assert.deepEqual(bekommen, ['bild', 'bild']); assert.deepEqual(await q('SELECT 1 FROM auftrag_anhang'), [])
})

test('Schwer: eigener Faden mit eigener Verbindung, höchstens ein unerledigter je Person; Abbruch beendet auch eine Schleife', async () => {
  const w = arbeiter(), id = await neu({ art: 'probe.schwer', person: a.id, daten: {} }); await assert.rejects(neu({ art: 'probe.schwer', person: a.id }), (e) => e.status === 409 && e.schluessel === 'auftrag.laeuft_schon'); const fuerB = await neu({ art: 'probe.schwer', person: b.id, daten: { was: 'eingabe' } }), ohne = [await neu({ art: 'probe.schwer', daten: { was: 'kaputt' } }), await neu({ art: 'probe.schwer', daten: { was: 'kaputt' } })]
  assert.deepEqual((await stand(id, 'fertig')).ergebnis, { faden: true, name: 'anna' }); assert.equal((await holen(a, id, '/anhang')).body, 'a;b\n1;2\n'); assert.ok(log.some(l => l[1] === 'im Faden')); assert.equal((await stand(fuerB, 'gescheitert')).fehler, 'fehler.eingabe'); for (const o of ohne) await bis(async () => (await zeile(o)).versuche === 1); assert.ok(log.some(l => l[0] === 'error' && l[2].err?.message === 'kaputt'))
  const endlos = await neu({ art: 'probe.schwer', person: a.id, daten: { was: 'endlos' } }); await stand(endlos, 'laeuft'); assert.ok(!JSON.stringify(log).includes('GEHEIM') && log.some(l => l[1] === 'Fehler im Faden' && l[2].err.code === '23514')); await new Promise(ok => setTimeout(ok, 500)); const t0 = Date.now(); await q('SELECT 1'); assert.ok(Date.now() - t0 < 200, 'der Server bleibt flüssig'); await w.stoppen(); assert.equal((await zeile(endlos)).stand, 'offen'); await bis(() => !process.getActiveResourcesInfo().some(x => /MessagePort/.test(x)), 'der Faden ist beendet')
  await bis(async () => !(await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'SELECT anzeigename AS name%'`)).length)
})

test('Konto: Mit ihm verschwinden seine Aufträge, ein deaktiviertes bekommt nichts mehr ausgeführt', async () => {
  const c = await schnellesKonto(u, 'weg'), d = await schnellesKonto(u, 'aus'); let n = 0; LAUF.leicht = async () => { n++ }; const weg = await neu({ art: 'probe.leicht', person: c.id }), aus = await neu({ art: 'probe.leicht', person: d.id }); await kontoLoeschen(u.pool, u.fach, c.id); await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [d.id]); assert.equal(await zeile(weg), undefined); arbeiter(); assert.equal((await stand(aus, 'gescheitert')).fehler, 'auftrag.konto'); assert.equal(n, 0)
})

test('Zeitplan: genau ein nächster Lauf; ein verpasster wird nachgeholt; ein gescheiterter verhindert den nächsten nicht', async () => {
  let n = 0; LAUF.plan = async () => { n++; if (n === 1) throw new Error('x') }; const w = arbeiter(), w2 = arbeiter(), plan = () => q(`SELECT faellig_am FROM auftrag WHERE art = 'probe.plan' AND stand = 'offen'`); await bis(async () => (await plan()).length); for (let i = 0; i < 5; i++) await Promise.all([w.pflegen(), w2.pflegen()]); const l = await plan(); assert.equal(l.length, 1)
  const d = l[0].faellig_am, min = d.getHours() * 60 + d.getMinutes() - (4 * 60 + 20); assert.ok(min >= 0 && min <= 40 && d > new Date() && d - Date.now() < 25 * 3600_000, String(d))
  await q(`UPDATE auftrag SET faellig_am = now() - interval '3 days'`); await bis(() => n === 1); await bis(async () => (await q(`SELECT 1 FROM auftrag WHERE stand = 'gescheitert'`)).length); await w.pflegen(); assert.equal((await plan()).length, 1); assert.ok((await plan())[0].faellig_am > new Date())
  // Eine neue Uhrzeit gilt sofort, wenn sie früher liegt; eine unveränderte lässt den Zufall stehen
  const p = u.fach.zeitplan[0], alt = { ...p }, vorher = (await plan())[0].faellig_am, hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, in_ = (min) => new Date(Date.now() + min * 60_000), setze = (min, versuche = 0) => q(`UPDATE auftrag SET faellig_am = $1, versuche = $2 WHERE art = 'probe.plan' AND stand = 'offen'`, [in_(min), versuche])
  await w.pflegen(); assert.deepEqual((await plan())[0].faellig_am, vorher)
  try {
    const frueher = in_(60); Object.assign(p, { uhrzeit: hhmm(frueher), zufall: 0 }); await setze(600); await w.pflegen(); assert.equal(hhmm((await plan())[0].faellig_am), p.uhrzeit, 'vorgezogen')
    // Heute schon vorbei: Der alte läuft noch, sonst fiele heute einer aus. Eine wartende Wiederholung bleibt ebenso
    p.uhrzeit = hhmm(in_(-60)); await setze(30); let d2 = (await plan())[0].faellig_am; await w.pflegen(); assert.deepEqual((await plan())[0].faellig_am, d2); p.uhrzeit = hhmm(in_(5)); await setze(30, 1); d2 = (await plan())[0].faellig_am; await w.pflegen(); assert.deepEqual((await plan())[0].faellig_am, d2)
    delete p.uhrzeit; Object.assign(p, { alle: 10 }); await setze(30); await w.pflegen(); assert.ok((await plan())[0].faellig_am <= in_(10)); await setze(5); d2 = (await plan())[0].faellig_am; await w.pflegen(); assert.deepEqual((await plan())[0].faellig_am, d2)
  } finally { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, alt) }
})

test('Aufheben: Erledigtes 7 Tage, Gescheitertes 30; Offenes einer unbekannten Art verschwindet, sonst nichts', async () => {
  const setze = async (tage, stand, art = 'probe.leicht') => (await q(`INSERT INTO auftrag (art, stand, beendet_am, faellig_am) VALUES ($3, $1::text, CASE WHEN $1::text <> 'offen' THEN now() - make_interval(days => $2) END, now() - make_interval(days => $2)) RETURNING id`, [stand, tage, art]))[0].id
  const bleibt = [await setze(6, 'fertig'), await setze(6, 'verfallen'), await setze(29, 'gescheitert'), await setze(99, 'offen'), await setze(29, 'offen', 'frueher.art')]; for (const x of [[8, 'fertig'], [8, 'verfallen'], [31, 'gescheitert'], [31, 'offen', 'frueher.art']]) await setze(...x); await aufraeumen(u.pool, u.fach); assert.deepEqual((await q('SELECT id FROM auftrag ORDER BY id')).map(z => z.id), bleibt.sort())
})

test('Anlegen in einer Transaktion gilt erst mit ihr; falsche Angaben fallen sofort auf', async () => {
  let n = 0; LAUF.leicht = async () => { n++ }; arbeiter(); await new Promise(ok => setTimeout(ok, 100)); const c = await u.pool.connect(); try { await c.query('BEGIN'); await u.app.auftraege.einreihen({ art: 'probe.leicht' }, c); await new Promise(ok => setTimeout(ok, 100)); assert.equal(n, 0); await c.query('ROLLBACK'); await c.query('BEGIN'); await u.app.auftraege.einreihen({ art: 'probe.leicht' }, c); await c.query('COMMIT') } finally { c.release() } await bis(() => n === 1)
  await assert.rejects(neu({ art: 'gibtsnicht' }), /gibt es nicht/); await assert.rejects(neu({ art: 'probe.leicht', schluessel: 'x', eingang: { typ: 'image/jpeg', name: 'x', daten: Buffer.alloc(1) } }), /Schlüssel geht nicht/); await assert.rejects(neu({ art: 'probe.ki', person: a.id, eingang: { typ: 'text/html', name: 'x', daten: Buffer.alloc(1) } }), /violates check/)
  LAUF.leicht = async (k) => k.daten.r === 'null' ? null : k.daten.r === 'kreis' ? { ergebnis: { n: 1n } } : k.daten.r === 'typ' ? { datei: { typ: 'text/html', name: 'x', daten: Buffer.alloc(1) } } : { ergebnis: 1 }; let id = await neu({ art: 'probe.leicht' }); for (const x of [id, await neu({ art: 'probe.leicht', person: a.id, daten: { r: 'typ' } }), await neu({ art: 'probe.leicht', person: a.id, daten: { r: 'kreis' } })]) { const z = await stand(x, 'gescheitert'); assert.deepEqual([z.fehler, z.versuche], ['auftrag.fehler', 1], 'das hilft auch beim zweiten Mal nicht') } id = await neu({ art: 'probe.leicht', person: a.id, daten: { r: 'null' } }); assert.equal((await stand(id, 'fertig')).ergebnis, null)
})

test('Bricht das Abholen einer Datei ab, bleibt sie liegen', async () => {
  LAUF.leicht = async () => ({ datei: { typ: 'application/pdf', name: 'x.pdf', daten: Buffer.alloc(15e6) } }); arbeiter(); const id = await neu({ art: 'probe.leicht', person: a.id }); await stand(id, 'fertig'); await u.app.listen({ host: '127.0.0.1', port: 0 }); const { port } = u.app.server.address()
  await new Promise(ok => { const r = http.get({ host: '127.0.0.1', port, path: `/api/v1/auftraege/${id}/anhang`, headers: { cookie: a.cookie } }, (x) => { x.once('data', () => { r.destroy(); setTimeout(ok, 200) }) }) }); assert.equal((await holen(a, id)).json.anhang.groesse, 15e6)
})

test('Einzeln Fälliges kommt pünktlich, nie erst mit dem nächsten Takt', async () => {
  const da = new Map(); LAUF.meldung = async (k) => { da.set(k.id, Date.now()) }; arbeiter(); await new Promise(ok => setTimeout(ok, 100)); let spaet = 0
  for (let i = 0; i < 60; i++) { const f = new Date(Date.now() + 30 + Math.random() * 40), id = await neu({ art: 'probe.meldung', person: a.id, faellig: f }); await bis(() => da.has(id)); spaet = Math.max(spaet, da.get(id) - f.getTime()); assert.ok(da.get(id) >= f.getTime() - 1) } assert.ok(spaet < 1000, spaet + ' ms')
})

test('Beenden während des Holens gibt frei; mit vollem Pool dauert es höchstens die Frist', async () => {
  let lief = 0; LAUF.leicht = async () => { lief++ }; const pool = new Proxy(u.pool, { get: (z, k) => k === 'connect' ? async () => { const c = await z.connect(); return new Proxy(c, { get: (y, f) => f === 'query' ? async (...x) => { const r = await y.query(...x); if (x[0] === 'COMMIT') await new Promise(ok => setTimeout(ok, 150)); return r } : typeof y[f] === 'function' ? y[f].bind(y) : y[f] }) } : typeof z[k] === 'function' ? z[k].bind(z) : z[k] }), w = arbeiter(pool); await new Promise(ok => setTimeout(ok, 1200)); const id = await neu({ art: 'probe.leicht', person: a.id }); await stand(id, 'laeuft'); await w.stoppen(); assert.deepEqual([(await zeile(id)).stand, (await zeile(id)).abbrueche, lief], ['offen', 0, 0])
  Object.assign(ZEITEN, { ende: 200 }); const w2 = arbeiter(); await new Promise(ok => setTimeout(ok, 100)); const alle = await Promise.all(Array.from({ length: 10 }, () => u.pool.connect())); w2.wecken(); await new Promise(ok => setTimeout(ok, 20)); const t0 = Date.now(); await w2.stoppen(); assert.ok(Date.now() - t0 < 1000); for (const c of alle) c.release(); await new Promise(ok => setTimeout(ok, 100))
})

test('Wer seinen Abbruch übergeht, behält Platz und Sperre: nie zwei KI derselben Person zugleich', async () => {
  let zugleich = 0, hoechstens = 0; LAUF.ki = async () => { hoechstens = Math.max(hoechstens, ++zugleich); await new Promise(ok => setTimeout(ok, 300)); zugleich-- }; const art = u.fach.auftraege['probe.ki'], alt = art.frist; art.frist = 0.05; Object.assign(ZEITEN, { warten: [0, 0, 0] })
  try { arbeiter(); const ids = []; for (let i = 0; i < 3; i++) ids.push(await neu({ art: 'probe.ki', person: a.id })); for (const id of ids) await stand(id, 'gescheitert'); assert.equal(hoechstens, 1) } finally { art.frist = alt }
})

test('Störung beim Speichern: Die Arbeit läuft kein zweites Mal', async () => {
  let n = 0, stoerungen = 0; Object.assign(ZEITEN, { speichern: [20, 20, 20] }); LAUF.ki = async () => { n++; stoerungen = 2; return { ergebnis: 'teuer' } }; const pool = new Proxy(u.pool, { get: (z, k) => k === 'connect' ? async () => { if (stoerungen) { stoerungen--; throw Object.assign(new Error('weg'), { code: 'ECONNRESET' }) } return z.connect() } : typeof z[k] === 'function' ? z[k].bind(z) : z[k] }); arbeiter(pool); const id = await neu({ art: 'probe.ki', person: a.id }), z = await stand(id, 'fertig'); assert.deepEqual([z.ergebnis, z.versuche, n], ['teuer', 0, 1])
  // Auch ein Scheitern und eine Wiederholung gehen nicht verloren
  LAUF.leicht = async (k) => { stoerungen = 2; throw new Fehler(k.daten.s, 'x') }; for (const [s, soll] of [[400, 'gescheitert'], [503, 'offen']]) { const i = await neu({ art: 'probe.leicht', person: a.id, daten: { s } }), y = await bis(async () => { const y = await zeile(i); return y.versuche === 1 && y }); assert.deepEqual([y.stand, y.abbrueche], [soll, 0]) }
})

test('Ein Faden, der etwas offen lässt, wird nach seinem Ergebnis beendet; die Verbindung für neue Aufträge kommt nach einem Abriss wieder', async () => {
  Object.assign(ZEITEN, { faden: 100, horchen: 50 }); arbeiter(); const id = await neu({ art: 'probe.schwer', person: a.id, daten: { was: 'offen' } }); await stand(id, 'fertig'); await bis(async () => !(await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND query = 'SELECT 1 AS offen'`)).length, 'Verbindung des Fadens')
  const horcht = () => q(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND query = 'LISTEN auftrag'`), [{ pid }] = await horcht(); await q('SELECT pg_terminate_backend($1)', [pid]); await bis(async () => { const l = await horcht(); return l.length && l[0].pid !== pid }, 'horcht wieder'); const t0 = Date.now(); await stand(await neu({ art: 'probe.leicht', person: a.id }), 'fertig'); assert.ok(Date.now() - t0 < 2000)
})
