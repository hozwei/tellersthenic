// Freigaben über die Schnittstelle, Daten anderer Personen, Zugriffe, Kontoereignisse, Hinweise, frische Anmeldung, Schlüssel, Daten eines Bereichs
// löschen, eigene Zeilen eines Zeitraums und was eine Verbindung lesen und schreiben darf.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { befehlsUmgebung, umgebung, anfrage, adminCookie, anmelden, schnellesKonto, sitzungOeffnen, bereichSetzen, freigabeSetzen, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'
import { LESEN } from '../server/module/abgleich.js'
import { ohneSperre, sperrenUeberwachen } from './modell/ohne-sperre.js'
import { pool as neuerPool } from '../server/db.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { mitgliedschaftBeenden } from '../server/haushalt.js'
import { besitzerSperre } from '../server/sperren.js'
import { befehl } from '../server/befehl.js'
import { listenfassung } from '../gemeinsam/bereiche.js'
import { fach as probe } from './probe/server/fach.js'
import { bauen } from '../server/app.js'

let u, p2, admin, adminId, nr = 0
const q = async (sql, w = []) => (await p2.query(sql, w)).rows, zahl = async (sql, w) => (await q(sql, w))[0].n
const neu = () => schnellesKonto({ pool: p2, fach: u.fach }, 'person' + (++nr))
const ruf = (wer, methode, pfad, daten) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie: wer.cookie, kopf: { 'x-forwarded-for': `10.${[...randomBytes(3)].join('.')}` }, ...(daten === undefined ? {} : { daten }) })
const gut = async (...a) => { const r = await ruf(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${r.body}`); return r.json }
const fehler = async (...a) => { const r = await ruf(...a); return [r.status, r.json?.fehler] }
const TAGE = 86400_000, in_ = (tage) => new Date(Date.now() + tage * TAGE).toISOString()
/** Zwei Personen im selben Haushalt, die erste führt „Blätter“. */
async function paar() {
  const a = await neu(), b = await neu(), h = (await gut(a, 'GET', '/haushalte'))[0].id
  await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, b.id]); await bereichSetzen(p2, a.id, 'blaetter')
  return { a, b, h }
}
const schreibe = async (wer, ...l) => { const r = await stroemeAbgleichen(u.app, wer.cookie, [], l.map(([tabelle, daten, id = neueId(), mehr = {}]) => ({ tabelle, id, daten, ...mehr }))); assert.ok(r.ergebnisse?.every(x => x.status === 'ok'), r.body); return r.ergebnisse.map(x => x.zeile) }
const F = (empfaenger, mehr = {}) => ({ bereich: 'blaetter', zweck: 'sehen', empfaenger, textfassung: 2, ...mehr })
const ansehen = (wer, person, bereiche = ['blaetter'], mehr = {}) => ruf(wer, 'POST', '/personen/zeilen/lesen', { person, bereiche, von: '2026-11-01', bis: '2026-12-31', ...mehr })
const alt = (wer) => q(`UPDATE sitzung SET frisch_am = now() - interval '11 minutes' WHERE token_hash = $1`, [wer.sitzung])

before(async () => { u = await umgebung({ APP_PROXY: '127.0.0.1' }); p2 = neuerPool(u.e.db, 'app-test'); await sperrenUeberwachen(p2, u.fach); admin = await adminCookie(u.app); adminId = (await q('SELECT id FROM benutzer WHERE erster_admin'))[0].id })
after(async () => { await p2?.end(); await u?.ende() })

test('Ansehen: nur freigegebene Bereiche und Felder, Notizen nur mit Haken, spätere Felder nur mit neuer Fassung, jede Ansicht im Protokoll', async () => {
  const { a, b } = await paar(), voll = INHALT.notizbuch({ titel: 'sichtbar', text: 'NOTIZ', zahl: 3, fertig_am: '2026-12-01T10:00:00.000Z', merkmale: { farbe: 'rot', heimlich: 'HEIMLICH', teile: [{ farbe: 'x', heimlich: 'HEIMLICH' }, 1] } })
  await schreibe(a, ['notizbuch', voll], ['tagblatt', INHALT.tagblatt({ stufe: 4 })], ['tagblatt', INHALT.tagblatt({ datum: '2026-12-02', stufe: 1 })], ['kasten', INHALT.kasten({ name: 'KASTEN' })])
  assert.deepEqual([(await ansehen(b, a.id)).status, (await ansehen(b, neueId())).status], [404, 404]); assert.equal((await ansehen(b, a.id)).json.fehler, 'person.unbekannt')
  const f = await gut(a, 'PUT', '/freigaben', F(b.id, { textfassung: 1 })); let r = await ansehen(b, a.id, ['blaetter', 'geheim', 'gibtsnicht'])
  assert.deepEqual(r.json.nicht_frei, ['geheim', 'gibtsnicht']); assert.deepEqual(Object.keys(r.json.zeilen).sort(), ['notizbuch', 'summe', 'tagblatt'])
  assert.deepEqual(r.json.zeilen.notizbuch[0].daten, { datum: '2026-12-01', titel: 'sichtbar', zahl: 3, fertig_am: '2026-12-01T10:00:00.000Z', merkmale: { farbe: 'rot', teile: [{ farbe: 'x' }, 1] } })
  assert.deepEqual(r.json.zeilen.tagblatt.map(x => x.daten.stufe), [1], 'Stufe 4 gehört zu einem anderen Bereich'); assert.deepEqual(r.json.zeilen.summe[0].daten, { datum: '2026-12-01', anzahl: 1 })
  assert.ok(!/NOTIZ|HEIMLICH|KASTEN|zuerst_fertig_am|herkunft/.test(r.body))
  await gut(a, 'PUT', '/freigaben', F(b.id, { mit_notizen: true })); r = await ansehen(b, a.id); assert.deepEqual([r.json.zeilen.notizbuch[0].daten.text, r.json.zeilen.notizbuch[0].daten.zuerst_fertig_am], ['NOTIZ', '2026-12-01T10:00:00.000Z'])
  await gut(a, 'PUT', '/freigaben', F(b.id, { felder: ['notizbuch.titel'] })); r = await ansehen(b, a.id); assert.deepEqual(r.json.zeilen, { notizbuch: [{ id: r.json.zeilen.notizbuch[0].id, version: r.json.zeilen.notizbuch[0].version, daten: { datum: '2026-12-01', titel: 'sichtbar' } }] })
  // Eine Tabelle in zwei Bereichen: Es zählt, was einer von ihnen frei gibt
  await bereichSetzen(p2, a.id, 'spitzen'); await gut(a, 'PUT', '/freigaben', F(b.id, { bereich: 'spitzen' })); r = await ansehen(b, a.id, ['spitzen']); assert.deepEqual([r.json.zeilen.tagblatt.map(x => x.daten.stufe), Object.keys(r.json.zeilen.summe[0].daten)], [[4], ['datum', 'zahl']])
  assert.deepEqual((await gut(b, 'GET', '/personen')).map(p => [p.id, p.bereiche.map(x => x.id)]), [[a.id, ['blaetter', 'spitzen']]])
  // Nicht im Zeitraum, gelöscht: nicht dabei
  assert.deepEqual((await ansehen(b, a.id, ['blaetter'], { von: '2026-12-02' })).json.zeilen, {}); await gut(a, 'DELETE', '/freigaben/' + f.id).catch(() => {}); assert.equal((await ansehen(b, a.id)).status, 404)
  const z = (await gut(a, 'GET', '/zugriffe')).zugriffe; assert.deepEqual(z.map(x => [x.name, x.bereich, x.anzahl]).sort(), [[b.name, 'blaetter', 4], [b.name, 'spitzen', 1]])
  assert.deepEqual((await gut(b, 'GET', '/zugriffe')).zugriffe, [])
})

test('Ansehen in Seiten: alles genau einmal, eine Ansicht im Protokoll', async () => {
  const { a, b } = await paar(); await gut(a, 'PUT', '/freigaben', F(b.id)); const l = Array.from({ length: 7 }, (_, i) => ['notizbuch', INHALT.notizbuch({ datum: `2026-12-0${1 + (i % 3)}`, titel: 't' + i })])
  await schreibe(a, ...l, ['tagblatt', INHALT.tagblatt()]); const vorher = LESEN.zeilen; LESEN.zeilen = 3
  try {
    const da = []; let weiter = null, seiten = 0
    do { const r = await ansehen(b, a.id, ['blaetter'], weiter ? { weiter } : {}); assert.equal(r.status, 200, r.body); for (const [t, z] of Object.entries(r.json.zeilen)) da.push(...z.map(x => t + x.id)); weiter = r.json.weiter; seiten++ } while (weiter && seiten < 20)
    assert.equal(da.length, 7 + 1 + 3); assert.equal(new Set(da).size, da.length); assert.ok(seiten >= 4)
    // Eigene Zeilen ebenso, auch nach Byte
    const eigene = []; weiter = null; LESEN.zeilen = 100; const byte = GRENZEN.seiteByte; GRENZEN.seiteByte = 5
    try { do { const r = await gut(a, 'POST', '/zeilen/lesen', { tabelle: 'notizbuch', alle: true, ...(weiter ? { weiter } : {}) }); eigene.push(...r.zeilen.map(x => x.daten.datum + x.id)); weiter = r.weiter } while (weiter) } finally { GRENZEN.seiteByte = byte }
    assert.equal(eigene.length, 7); assert.deepEqual(eigene, eigene.toSorted())
  } finally { LESEN.zeilen = vorher }
  assert.equal((await gut(a, 'GET', '/zugriffe')).zugriffe[0].anzahl, 1)
})

test('Eigene Zeilen lesen: Zeitraum, Haushalt nur als Mitglied, Tabellen ohne Tag ganz', async () => {
  const { a, b, h } = await paar(), c = await neu(); await schreibe(a, ['tagblatt', INHALT.tagblatt()], ['tagblatt', INHALT.tagblatt({ datum: '2026-12-05' })], ['geheimnis', INHALT.geheimnis()], ['kasten', INHALT.kasten()], ['zettel', INHALT.zettel(), neueId(), { haushalt_id: h }])
  const lies = async (wer, d) => (await gut(wer, 'POST', '/zeilen/lesen', d)).zeilen.length
  assert.deepEqual([await lies(a, { tabelle: 'tagblatt', von: '2026-12-02', bis: '2026-12-31' }), await lies(a, { tabelle: 'tagblatt', alle: true }), await lies(a, { tabelle: 'geheimnis', alle: true }), await lies(a, { tabelle: 'kasten', von: '2030-01-01', bis: '2030-01-01' }), await lies(b, { tabelle: 'tagblatt', alle: true }), await lies(b, { tabelle: 'zettel', haushalt_id: h, alle: true })], [1, 2, 1, 1, 0, 1])
  const x = (d, wer = a) => fehler(wer, 'POST', '/zeilen/lesen', d); assert.deepEqual(await x({ tabelle: 'zettel', haushalt_id: h, alle: true }, c), [404, 'haushalt.kein_mitglied'])
  for (const d of [{ tabelle: 'zettel', alle: true }, { tabelle: 'kasten', haushalt_id: h, alle: true }, { tabelle: 'kasten' }, { tabelle: 'kasten', alle: true, von: '2026-01-01', bis: '2026-01-01' }, { tabelle: 'gibtsnicht', alle: true }, { tabelle: 'tagblatt', von: '2026-01-01' }]) assert.deepEqual(await x(d), [400, 'fehler.eingabe'], JSON.stringify(d))
})

test('Freigabe geben: Empfänger, Frist, Fassung, Felder, Zweck', async () => {
  const { a, b, h } = await paar(), c = await neu(), g = (w) => fehler(a, 'PUT', '/freigaben', w)
  for (const e of [c.id, a.id, neueId(), 'selbst', adminId]) assert.deepEqual(await g(F(e)), [400, 'freigabe.empfaenger'], e)
  assert.deepEqual(await g(F(b.id, { hilfe: true })), [400, 'freigabe.empfaenger'], 'Hilfe nur durch einen Admin'); assert.deepEqual(await g(F(adminId, { hilfe: true, bis: in_(8) })), [400, 'freigabe.frist']); assert.deepEqual(await g(F(b.id, { bis: in_(-1) })), [400, 'freigabe.frist'])
  assert.deepEqual(await g({ ...F(adminId, { hilfe: true }), bereich: 'tagebuch', zweck: 'eintragen' }), [400, 'freigabe.empfaenger'])
  assert.deepEqual(await g(F(b.id, { textfassung: 3 })), [400, 'freigabe.fassung']); assert.equal(listenfassung(u.fach.abgleich.bereiche), 2)
  for (const w of [F(b.id, { zweck: 'anbieter' }), F(b.id, { felder: ['notizbuch.gibtsnicht'] }), F(b.id, { felder: ['kasten.name'] }), F(b.id, { bereich: 'nix' }), F(b.id, { zweck: 'toString' }), { ...F('selbst'), zweck: 'haus', mit_notizen: true }]) assert.deepEqual(await g(w), [400, 'fehler.eingabe'], JSON.stringify(w))
  assert.deepEqual(await g({ ...F(b.id), zweck: 'coach' }), [400, 'freigabe.empfaenger']); await gut(a, 'PUT', '/freigaben', { ...F('selbst'), zweck: 'coach' }); assert.deepEqual((await stroemeAbgleichen(u.app, a.cookie, [])).freigaben.map(f => f.bereich), ['blaetter'])
  // Hilfe durch einen Admin: ohne Angabe ein Tag
  const hilfe = await gut(a, 'PUT', '/freigaben', F(adminId, { hilfe: true })), stunden = (Date.parse(hilfe.bis) - Date.now()) / 3600_000; assert.ok(stunden > 23 && stunden < 25)
  // Ruht eine der beiden Mitgliedschaften, ist die Person nicht wählbar
  assert.deepEqual((await gut(a, 'GET', '/freigaben')).waehlbar.map(w => [w.id, w.ueber]), [[b.id, 'haushalt'], [adminId, 'admin']]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); assert.deepEqual(await g(F(b.id)), [400, 'freigabe.empfaenger'])
  const l = await gut(a, 'GET', '/freigaben'); assert.deepEqual([l.textfassung, l.waehlbar.map(w => w.ueber), l.freigaben.length], [2, ['admin'], 2]); assert.deepEqual(l.bereiche.find(x => x.id === 'blaetter').zwecke.find(z => z.zweck === 'haus').felder.map(f => f.feld), ['summe.datum', 'summe.anzahl'])
  // Widerrufen kann nur, wer sie gab
  assert.deepEqual(await fehler(b, 'DELETE', '/freigaben/' + hilfe.id), [404, 'fehler.unbekannt']); assert.equal((await ruf(a, 'DELETE', '/freigaben/' + hilfe.id)).status, 204); assert.deepEqual(await fehler(a, 'DELETE', '/freigaben/' + hilfe.id), [404, 'fehler.unbekannt'])
  // Geben und widerrufen häuft nichts an
  for (let i = 0; i < 3; i++) await ruf(a, 'DELETE', '/freigaben/' + (await gut(a, 'PUT', '/freigaben', { ...F('selbst'), zweck: 'coach' })).id); assert.equal(await zahl(`SELECT count(*)::int AS n FROM freigabe WHERE geber = $1 AND zweck = 'coach'`, [a.id]), 1)
})

test('Frische Anmeldung: nur für Neues oder Erweitertes länger als 7 Tage; dann erfahren es die übrigen Geräte', async () => {
  const { a, b } = await paar(), g = (mehr) => fehler(a, 'PUT', '/freigaben', F(b.id, { textfassung: 1, ...mehr })), NEIN = [403, 'anmeldung.nicht_frisch'], JA = [200, undefined]
  await alt(a); assert.deepEqual(await g({}), NEIN); assert.deepEqual(await g({ bis: in_(8) }), NEIN); assert.deepEqual(await g({ bis: in_(6) }), JA)
  assert.deepEqual(await fehler(a, 'PUT', '/freigaben', { ...F(b.id), bereich: 'tagebuch', zweck: 'eintragen' }), JA); assert.deepEqual((await gut(a, 'GET', '/zugriffe')).ereignisse, [])
  await q('UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1', [a.sitzung]); assert.deepEqual(await g({ bis: in_(30), felder: ['notizbuch.titel'] }), JA); await alt(a)
  assert.deepEqual(await g({ bis: in_(20), felder: ['notizbuch.titel'] }), JA, 'kürzer'); for (const [was, w] of Object.entries({ länger: { bis: in_(21), felder: ['notizbuch.titel'] }, unbefristet: { felder: ['notizbuch.titel'] }, 'mehr Felder': { bis: in_(19), felder: ['notizbuch.titel', 'notizbuch.zahl'] }, 'alle Felder': { bis: in_(19) }, Notizen: { bis: in_(19), felder: ['notizbuch.titel'], mit_notizen: true }, Fassung: { bis: in_(19), felder: ['notizbuch.titel'], textfassung: 2 } })) assert.deepEqual(await g(w), NEIN, was)
  assert.deepEqual((await gut(a, 'GET', '/zugriffe')).ereignisse.map(e => e.art), ['freigabe.neu'])
  // Der Hinweis erscheint nicht auf dem Gerät, das ihn auslöste; sofort erledigen darf ihn nur ein älteres
  const juenger = { ...a, ...await sitzungOeffnen({ pool: p2 }, a.id) }, aelter = { ...a, ...await sitzungOeffnen({ pool: p2 }, a.id) }; await q(`UPDATE sitzung SET erstellt_am = now() - interval '9 days' WHERE token_hash = $1`, [aelter.sitzung])
  const hin = async (w) => (await stroemeAbgleichen(u.app, w.cookie, [])).hinweise.filter(h => h.art === 'freigabe.neu'), id = (await hin(juenger))[0].id, weg = (w) => fehler(w, 'POST', `/hinweise/${id}/erledigt`)
  assert.deepEqual([(await hin(a)).length, (await hin(aelter)).length], [0, 1]); for (const w of [a, juenger]) assert.deepEqual(await weg(w), [409, 'hinweis.noch_nicht']); assert.deepEqual(await weg(b), [404, 'fehler.unbekannt'])
  await q(`UPDATE hinweis SET am = now() - interval '8 days' WHERE id = $1`, [id]); assert.deepEqual(await weg(a), [409, 'hinweis.noch_nicht'], 'der Auslöser nie'); assert.deepEqual(await weg(juenger), JA, 'nach 7 Tagen jede andere'); await q('UPDATE hinweis SET erledigt_am = NULL, am = now() WHERE id = $1', [id]); assert.deepEqual(await weg(aelter), JA); assert.deepEqual(await weg(aelter), [404, 'fehler.unbekannt'])
})

test('Dauer in Tagen: Der Server rechnet mit seiner Uhr, 7 Tage sind nie länger als 7 Tage', async () => {
  const { a, b } = await paar(), g = (mehr) => fehler(a, 'PUT', '/freigaben', F(b.id, mehr)), dauer = async (mehr, e = b.id) => (Date.parse((await gut(a, 'PUT', '/freigaben', F(e, mehr))).bis) - Date.now()) / TAGE; await alt(a)
  // Ohne frische Anmeldung: genau bis 7 Tage, wie oft auch verlängert wird
  for (const tage of [1, 7, 7]) assert.ok(Math.abs(await dauer({ tage }) - tage) < 0.01, String(tage)); assert.deepEqual(await g({ tage: 8 }), [403, 'anmeldung.nicht_frisch']); assert.deepEqual(await zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [a.id]), 0)
  assert.ok(Math.abs(await dauer({ tage: 7, hilfe: true }, adminId) - 7) < 0.01); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F(adminId, { tage: 8, hilfe: true })), [400, 'freigabe.frist'])
  for (const w of [{ tage: 3, bis: in_(3) }, { tage: 3, bis: null }, { tage: 0 }, { tage: 1.5 }, { tage: 3651 }, { tage: null }]) assert.deepEqual(await g(w), [400, 'fehler.eingabe'], JSON.stringify(w))
  await q('UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1', [a.sitzung]); assert.ok(Math.abs(await dauer({ tage: 30 }) - 30) < 0.01)
})

test('Eigene Freigaben: Abgelaufene stehen nicht mehr da und lassen sich nicht bestätigen; danach neu gegeben, beginnt sie neu', async () => {
  const { a, b } = await paar(), da = async () => (await gut(a, 'GET', '/freigaben')).freigaben.map(f => [f.id, f.empfaenger_name, f.ruht_wegen]), f = await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 3 })), seit = async () => (await q('SELECT ab FROM freigabe WHERE id = $1', [f.id]))[0].ab
  assert.deepEqual(await da(), [[f.id, b.name, null]]); await q(`UPDATE freigabe SET ab = now() - interval '9 days', bis = now() + interval '1 minute' WHERE id = $1`, [f.id]); const damals = await seit(); assert.equal((await da()).length, 1, 'noch eine Minute')
  await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 5 })); assert.deepEqual(await seit(), damals, 'verlängert: seit damals'); await q(`UPDATE freigabe SET bis = now() - interval '1 second', ruht_wegen = 'bereich' WHERE id = $1`, [f.id])
  assert.deepEqual(await da(), []); assert.deepEqual(await gut(a, 'POST', '/freigaben/bestaetigen', { ids: [f.id] }), { bestaetigt: 0 }); await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 5 })); assert.deepEqual(await da(), [[f.id, b.name, null]]); assert.ok(await seit() > damals, 'dazwischen sah niemand etwas')
})

test('Ändern nennt die Freigabe: Ist sie anderswo beendet oder abgelaufen, belebt es sie nicht, und eine ruhende ruht weiter', async () => {
  const { a, b } = await paar(), f = await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 5 })), aendern = (mehr = {}) => fehler(a, 'PUT', '/freigaben', F(b.id, { id: f.id, tage: 7, ...mehr })), VORBEI = [404, 'freigabe.beendet'], sieht = async () => (await ansehen(b, a.id)).status
  assert.deepEqual(await aendern(), [200, undefined]); assert.equal(await sieht(), 200)
  await ruf(a, 'DELETE', '/freigaben/' + f.id); assert.deepEqual(await aendern(), VORBEI); assert.equal(await sieht(), 404); await alt(a); assert.deepEqual(await aendern({ tage: 30 }), VORBEI, 'vor der frischen Anmeldung: Niemand meldet sich für etwas an, das es nicht mehr gibt')
  // Eine neue für dieselbe Person ist nicht gemeint
  const g = await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 1 })); assert.deepEqual(await aendern(), VORBEI); assert.ok(Date.parse((await gut(a, 'GET', '/freigaben')).freigaben[0].bis) < Date.now() + 2 * TAGE)
  await q(`UPDATE freigabe SET bis = now() - interval '1 second' WHERE id = $1`, [g.id]); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F(b.id, { id: g.id, tage: 7 })), VORBEI, 'abgelaufen')
  for (const wegen of ['bereich', 'sicherung']) { await q(`UPDATE freigabe SET bis = now() + interval '20 days', ruht_wegen = $2, mit_notizen = true WHERE id = $1`, [g.id, wegen]); assert.equal((await gut(a, 'PUT', '/freigaben', F(b.id, { id: g.id, bis: in_(19) }))).ruht_wegen, wegen, 'weniger geht ohne Anmeldung, und sie ruht weiter'); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F(b.id, { id: g.id, bis: in_(21) })), [403, 'anmeldung.nicht_frisch']) }
  assert.equal(await sieht(), 404)
})

test('Notizen wegnehmen, das Ende bleibt auf die Minute: Das geht immer ohne frische Anmeldung', async () => {
  const { a, b } = await paar(), f = await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 20, mit_notizen: true })); await alt(a)
  const g = await gut(a, 'PUT', '/freigaben', F(b.id, { id: f.id, bis: f.bis })); assert.deepEqual([g.mit_notizen, g.bis, g.ab], [false, f.bis, f.ab])
})

test('Beendet und zurückgeholt: dieselbe Freigabe mit Beginn, Ende und Umfang, nur gleich danach und nur, was die Person selbst beendet hat', async () => {
  const { a, b, h } = await paar(), f = await gut(a, 'PUT', '/freigaben', F(b.id, { tage: 5, felder: ['notizbuch.titel'], mit_notizen: true, textfassung: 1 })), weg = () => ruf(a, 'DELETE', '/freigaben/' + f.id), holen = (wer = a) => fehler(wer, 'POST', `/freigaben/${f.id}/zurueckholen`), VORBEI = [404, 'freigabe.vorbei'], sieht = async () => (await ansehen(b, a.id)).status
  await q(`UPDATE freigabe SET ab = now() - interval '9 days' WHERE id = $1`, [f.id]); const wie = async () => (await q('SELECT ab, bis, felder, mit_notizen, hilfe, textfassung, ruht_wegen, widerrufen_am FROM freigabe WHERE id = $1', [f.id]))[0], vorher = await wie(); await alt(a)
  assert.deepEqual(await holen(), VORBEI, 'Sie gilt ja'); await weg(); assert.equal(await sieht(), 404); assert.deepEqual(await holen(b), VORBEI, 'eine fremde'); assert.deepEqual(await holen(), [200, undefined]); assert.deepEqual(await wie(), vorher); assert.equal(await sieht(), 200)
  await weg(); await q(`UPDATE freigabe SET widerrufen_am = now() - interval '61 seconds' WHERE id = $1`, [f.id]); assert.deepEqual(await holen(), VORBEI, 'zu spät'); const jetzt = () => q(`UPDATE freigabe SET widerrufen_am = now() WHERE id = $1`, [f.id])
  await jetzt(); await q(`UPDATE freigabe SET bis = now() - interval '1 second' WHERE id = $1`, [f.id]); assert.deepEqual(await holen(), VORBEI, 'inzwischen abgelaufen')
  // Länger als 7 Tage: Eine fremde Sitzung holte sonst zurück, was die Person gerade beendet hat
  for (const bis of [null, in_(8)]) { await jetzt(); await q('UPDATE freigabe SET bis = $2 WHERE id = $1', [f.id, bis]); assert.deepEqual(await holen(), [403, 'anmeldung.nicht_frisch']) } assert.equal(await sieht(), 404)
  // Der Bereich ging inzwischen aus: Sie ruht mit den übrigen. Und was ruhte, ruht weiter
  await q('UPDATE freigabe SET bis = $2 WHERE id = $1', [f.id, in_(5)]); await bereichSetzen(p2, a.id, 'blaetter', false); assert.deepEqual(await holen(), [200, undefined]); assert.equal((await wie()).ruht_wegen, 'bereich'); await bereichSetzen(p2, a.id, 'blaetter'); await weg(); assert.deepEqual(await holen(), [200, undefined]); assert.equal((await wie()).ruht_wegen, 'bereich'); assert.equal(await sieht(), 404)
  // Ben ist ausgetreten, oder es gibt schon eine neue
  await q('UPDATE freigabe SET ruht_wegen = NULL WHERE id = $1', [f.id]); await gut(b, 'POST', `/haushalte/${h}/austreten`, {}); assert.deepEqual(await holen(), VORBEI); await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, b.id]); assert.equal(await sieht(), 404, 'nach dem Wiederbeitritt lebt nichts auf')
  await q(`UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1`, [a.sitzung]); const neue = await q(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'blaetter', 'sehen', $2) RETURNING id`, [a.id, b.id]); await jetzt(); assert.deepEqual(await holen(), VORBEI); assert.equal((await gut(a, 'GET', '/freigaben')).freigaben[0].id, neue[0].id)
})

test('Wieder erlaubt beginnt sie neu; Hilfe endet trotzdem 7 Tage nach dem Geben', async () => {
  const { a, b } = await paar(), f = await gut(a, 'PUT', '/freigaben', F(b.id)), h = await gut(a, 'PUT', '/freigaben', F(adminId, { hilfe: true, tage: 7 })), da = async (id) => (await gut(a, 'GET', '/freigaben')).freigaben.find(x => x.id === id), JETZT = (s) => assert.ok(Math.abs(Date.now() - Date.parse(s)) < 60_000, s)
  const ruhen = () => q(`UPDATE freigabe SET ab = ab - interval '3 days', bis = bis - interval '3 days', ruht_wegen = 'bereich' WHERE geber = $1`, [a.id]), ja = () => gut(a, 'POST', '/freigaben/bestaetigen', { ids: [f.id, h.id] })
  await ruhen(); const bis = (await da(h.id)).bis; await ja(); for (const id of [f.id, h.id]) JETZT((await da(id)).ab); assert.equal((await da(f.id)).bis, null); assert.ok(Math.abs(Date.parse((await da(h.id)).bis) - Date.parse(bis)) < 1000, 'das Ende bleibt')
  // Auch wenn ihr Ende einmal zu weit weg läge: Bestätigen verlängert Hilfe nie
  await q(`UPDATE freigabe SET ab = now() - interval '6 days', bis = now() + interval '6 days', ruht_wegen = 'bereich' WHERE id = $1`, [h.id]); await ja(); assert.ok(Math.abs(Date.parse((await da(h.id)).bis) - Date.now() - TAGE) < 60_000)
})

test('Warum eine Freigabe nicht wirkt: seine oder meine Mitgliedschaft wartet, sein Konto ist aus, er ist kein Admin mehr', async () => {
  const { a, b, h } = await paar(), wer = await neu(), haengt = async () => (await gut(a, 'GET', '/freigaben')).freigaben.map(f => f.haengt), ruht = (p, x) => q('UPDATE haushalt_mitglied SET ruht = $3 WHERE haushalt_id = $1 AND benutzer_id = $2', [h, p, x])
  await gut(a, 'PUT', '/freigaben', F(b.id)); assert.deepEqual(await haengt(), [null]); const sieht = async () => (await ansehen(b, a.id)).status
  await ruht(b.id, true); assert.deepEqual([await haengt(), await sieht()], [['andere'], 404]); await ruht(a.id, true); assert.deepEqual(await haengt(), ['ich'], 'Ohne die eigene Bestätigung hilft seine nicht'); await ruht(b.id, false); assert.deepEqual([await haengt(), await sieht()], [['ich'], 404])
  // Ein zweiter gemeinsamer Haushalt, in dem nur er wartet
  const z = (await gut(a, 'POST', '/haushalte', { name: 'Zweiter' })).haushalt; await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle, ruht) VALUES ($1, $2, 'mitglied', true)`, [z, b.id]); assert.deepEqual(await haengt(), ['andere']); await q('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1', [z]); assert.deepEqual([await haengt(), await sieht()], [[null], 200])
  await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [b.id]); assert.deepEqual(await haengt(), ['konto']); await q('DELETE FROM freigabe WHERE geber = $1', [a.id])
  await q(`UPDATE benutzer SET rolle = 'admin' WHERE id = $1`, [wer.id]); await gut(a, 'PUT', '/freigaben', F(wer.id, { hilfe: true })); assert.deepEqual(await haengt(), [null]); await q(`UPDATE benutzer SET rolle = 'benutzer' WHERE id = $1`, [wer.id]); assert.deepEqual([await haengt(), (await ansehen(wer, a.id)).status], [['nie'], 404])
  await q('DELETE FROM freigabe WHERE geber = $1', [a.id]); await gut(a, 'PUT', '/freigaben', { ...F('selbst'), zweck: 'coach' }); assert.deepEqual(await haengt(), [null], 'nur zwischen Personen')
})

test('Zugriffe nennen die Kennung: Nach einer Umbenennung und bei gleichen Namen ist klar, wer geschaut hat', async () => {
  const { a, b, h } = await paar(), c = await neu(); await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, c.id]); for (const x of [b, c]) await gut(a, 'PUT', '/freigaben', F(x.id))
  assert.equal((await ansehen(b, a.id)).status, 200); await q(`UPDATE benutzer SET anzeigename = 'Ben' WHERE id = ANY($1)`, [[b.id, c.id]]); assert.deepEqual((await gut(a, 'GET', '/zugriffe')).zugriffe.map(z => [z.betrachter, z.name]), [[b.id, b.name]], 'der Name von damals')
})

test('Der Tag eines Zugriffs ist der der App, auch wenn die Datenbank in einer anderen Zeitzone läuft', async () => {
  // Eine Zone, in der gerade ein anderer Tag ist als in UTC: Dort ist es 14 Stunden später oder 12 früher
  const vorher = process.env.TZ, zone = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'; process.env.TZ = zone
  const heute = new Date().toLocaleDateString('sv', { timeZone: zone }), x = await umgebung({ APP_PROXY: '127.0.0.1' })
  try {
    await x.pool.query(`ALTER DATABASE ${x.db.name} SET timezone = 'UTC'`); const pool = neuerPool(x.e.db, 'app-test-utc'), app = await bauen(x.e, pool, x.fach, { logger: false }); await app.ready()
    try {
      assert.notEqual(heute, new Date().toISOString().slice(0, 10)); assert.equal((await pool.query('SELECT current_date AS d')).rows[0].d, heute)
      const [a, b] = [await schnellesKonto({ pool, fach: x.fach }, 'anna'), await schnellesKonto({ pool, fach: x.fach }, 'bert')]; await pool.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) SELECT haushalt_id, $2, 'mitglied' FROM haushalt_mitglied WHERE benutzer_id = $1`, [a.id, b.id]); await bereichSetzen(pool, a.id, 'blaetter'); await freigabeSetzen(pool, a.id, 'blaetter', 'sehen', b.id)
      const r = await anfrage(app, 'POST', '/api/v1/personen/zeilen/lesen', { cookie: b.cookie, daten: { person: a.id, bereiche: ['blaetter'], von: '2026-11-01', bis: '2026-12-31' } }); assert.equal(r.status, 200, r.body)
      assert.deepEqual((await anfrage(app, 'GET', '/api/v1/zugriffe', { cookie: a.cookie })).json.zugriffe.map(z => z.tag), [heute])
    } finally { await app.close(); await pool.end() }
  } finally { if (vorher === undefined) delete process.env.TZ; else process.env.TZ = vorher; await x.ende() }
})

test('Hilfe durch einen Admin: verlängert zählt sie ab jetzt, sonst endete sie 7 Tage nach dem ersten Mal', async () => {
  const { a } = await paar(), chef = { cookie: admin }, H = F(adminId, { hilfe: true, tage: 7 }), f = await gut(a, 'PUT', '/freigaben', H), vor = (tage) => q('UPDATE freigabe SET ab = ab - make_interval(days => $2), bis = bis - make_interval(days => $2) WHERE id = $1', [f.id, tage])
  await vor(6); assert.equal((await ansehen(chef, a.id)).status, 200); const g = await gut(a, 'PUT', '/freigaben', H); assert.equal(g.id, f.id); assert.ok(Date.now() - Date.parse(g.ab) < 60_000, 'beginnt neu')
  await vor(2); assert.equal((await ansehen(chef, a.id)).status, 200, 'zwei Tage später, die Frist läuft noch'); await vor(5); assert.equal((await ansehen(chef, a.id)).status, 404)
})

test('Eigene Freigaben: Wer gerade gelöscht wird, steht nicht mehr da; ein Empfänger, der weder Person noch Verbindung ist, schon', async () => {
  const { a, b } = await paar(), da = async () => (await gut(a, 'GET', '/freigaben')).freigaben.map(f => [f.zweck, f.empfaenger, f.empfaenger_name]); await gut(a, 'PUT', '/freigaben', F(b.id)); assert.deepEqual(await da(), [['sehen', b.id, b.name]])
  await q('UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', [b.id]); assert.deepEqual(await da(), []); await q('UPDATE benutzer SET loeschen_seit = NULL WHERE id = $1', [b.id]); assert.equal((await da()).length, 1)
  // Trainings-App und Anbieter bietet noch kein Bereich an; gibt es eine solche Freigabe, muss die Person sie sehen und beenden können
  await q('DELETE FROM freigabe WHERE geber = $1', [a.id]); for (const [zweck, e] of [['anbieter', 'eigen'], ['coach', 'selbst'], ['trainingsapp', 'selbst']]) await freigabeSetzen(p2, a.id, 'blaetter', zweck, e)
  assert.deepEqual(await da(), [['anbieter', 'eigen', null], ['coach', 'selbst', null], ['trainingsapp', 'selbst', null]]); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', { ...F(neueId()), zweck: 'haus' }), [400, 'freigabe.empfaenger']); await freigabeSetzen(p2, a.id, 'blaetter', 'haus', neueId()); assert.equal((await da()).length, 3, 'eine Verbindung, die es nicht gibt')
})

test('Bereich ausschalten lässt Freigaben ruhen, bis die Person sie bestätigt', async () => {
  const { a, b } = await paar(), f = await gut(a, 'PUT', '/freigaben', F(b.id)); await schreibe(a, ['tagblatt', INHALT.tagblatt()]); const [z] = await q('SELECT id, version FROM bereich_einstellung WHERE benutzer_id = $1', [a.id])
  const schalte = async (an) => { const [{ version }] = await q('SELECT version FROM bereich_einstellung WHERE id = $1', [z.id]); await schreibe(a, ['bereich_einstellung', { bereich: 'blaetter', an, seit: null }, z.id, { version_basis: Number(version) }]) }
  assert.equal((await ansehen(b, a.id)).status, 200); await schalte(false); assert.equal((await ansehen(b, a.id)).status, 404); assert.deepEqual(await gut(a, 'POST', '/freigaben/bestaetigen', { ids: [f.id] }), { bestaetigt: 0 }, 'solange er aus ist')
  const waehrend = await gut(a, 'PUT', '/freigaben', { ...F('selbst'), zweck: 'coach' }); assert.deepEqual([waehrend.ruht, waehrend.ruht_wegen], [true, 'bereich']); const wegen = async () => (await gut(a, 'GET', '/freigaben')).freigaben.map(x => x.ruht_wegen); assert.deepEqual(await wegen(), ['bereich', 'bereich'])
  await schalte(true); assert.equal((await ansehen(b, a.id)).status, 404, 'ruht weiter'); assert.deepEqual(await gut(b, 'POST', '/freigaben/bestaetigen', { ids: [f.id] }), { bestaetigt: 0 }, 'fremde'); assert.deepEqual(await gut(a, 'POST', '/freigaben/bestaetigen', { ids: [f.id] }), { bestaetigt: 1 }); assert.equal((await ansehen(b, a.id)).status, 200); assert.deepEqual(await wegen(), ['bereich', null])
  // Ruht sie, weil der Server aus einer Sicherung kam, bleibt das der Grund, auch wenn der Bereich danach aus und wieder an geht
  await q(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE id = $1`, [f.id]); await schalte(false); await schalte(true); assert.deepEqual(await wegen(), ['bereich', 'sicherung'])
})

test('Freigeben während eines Austritts und danach Wiederbeitritt: keine Einsicht', async () => {
  const { a, b, h } = await paar(), s = await p2.connect()
  try {
    await s.query('BEGIN'); for (const id of [a.id, b.id, h]) await besitzerSperre(s, id)
    const l = fehler(a, 'PUT', '/freigaben', F(b.id)); await new Promise(r => setTimeout(r, 200)); await mitgliedschaftBeenden(s, h, b.id); await s.query('COMMIT'); assert.deepEqual(await l, [400, 'freigabe.empfaenger'])
  } finally { await s.query('ROLLBACK'); s.release() }
  await gut(b, 'GET', '/haushalte'); const wieder = () => q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, b.id]); await wieder(); assert.equal((await ansehen(b, a.id)).status, 404)
  await gut(a, 'PUT', '/freigaben', F(b.id)); await gut(b, 'POST', `/haushalte/${h}/austreten`, {}); await wieder(); assert.equal((await ansehen(b, a.id)).status, 404, 'eine frühere lebt nicht auf')
})

test('Daten eines Bereichs löschen: endgültig, alle Geräte laden neu, andere Bereiche bleiben, Gerechnetes stimmt', async () => {
  const { a } = await paar(), strom = 'ich:' + a.id; await schreibe(a, ['notizbuch', INHALT.notizbuch({ zahl: 5 })], ['tagebuch', INHALT.tagebuch()], ['tagblatt', INHALT.tagblatt({ stufe: 4 })], ['tagblatt', INHALT.tagblatt({ datum: '2026-12-02', stufe: 1 })], ['kasten', INHALT.kasten()])
  await q(`INSERT INTO merker (benutzer_id, wort) VALUES ($1, 'blaetter'), ($1, 'x')`, [a.id]); await q(`INSERT INTO abgleich_konflikt (benutzer_id, strom, tabelle, zeile_id, gewinner, unterlegen) SELECT $1, $2, 'tagblatt', uuidv7(), 'server', jsonb_build_object('stufe', s) FROM unnest(ARRAY[1, 4]) s`, [a.id, strom])
  // Die Frage davor nennt nur Eigenes, ohne Gelöschtes, ohne Gerechnetes (summe) und je Bereich nur seine Zeilen (tagblatt nach stufe)
  const zaehlen = async (wer, bereich) => { const { eintraege, seit, sicherungen } = await gut(wer, 'POST', '/bereiche/daten/zaehlen', { bereich }); assert.equal(sicherungen, 14); return [eintraege, seit] }
  const { b: andere } = await paar(); await schreibe(andere, ['notizbuch', INHALT.notizbuch({ datum: '2020-01-01' })]); await schreibe(a, ['notizbuch', INHALT.notizbuch({ datum: '2026-11-30' })])
  assert.deepEqual([await zaehlen(a, 'blaetter'), await zaehlen(a, 'spitzen'), await zaehlen(a, 'geheim')], [[3, '2026-11-30'], [1, INHALT.tagblatt().datum], [0, null]])
  await q(`UPDATE notizbuch SET geloescht_am = now() WHERE benutzer_id = $1 AND datum = '2026-11-30'`, [a.id]); assert.deepEqual((await zaehlen(a, 'blaetter'))[0], 2, 'Gelöschtes zählt nicht')
  const stand = (await stroemeAbgleichen(u.app, a.cookie, [{ strom, seit: 0 }])).von(strom).stand; assert.equal((await gut(a, 'POST', '/bereiche/daten/loeschen', { bereich: 'blaetter' })).geloescht >= 3, true)
  const r = (await stroemeAbgleichen(u.app, a.cookie, [{ strom, seit: stand }])).von(strom); assert.equal(r.voll, true, 'auch ein Gerät mit aktuellem Stand'); const neu = (await stroemeAbgleichen(u.app, a.cookie, [{ strom, seit: 0, bereinigt: r.bereinigt }])).von(strom)
  assert.deepEqual(neu.aenderungen.map(z => z.tabelle).filter(t => t !== 'bereich_einstellung').sort(), ['kasten', 'tagblatt', 'tagebuch', 'vorliebe']); assert.equal((await stroemeAbgleichen(u.app, a.cookie, [{ strom, seit: neu.stand }])).von(strom).voll, false)
  assert.deepEqual(await q(`SELECT unterlegen ->> 'stufe' AS s FROM abgleich_konflikt WHERE benutzer_id = $1`, [a.id]), [{ s: '4' }]); assert.deepEqual(await q('SELECT wort FROM merker WHERE benutzer_id = $1', [a.id]), [{ wort: 'x' }])
  // „Spitzen“ löscht seine Zeilen, nicht die Summe, die vor allem zu „Blätter“ gehört
  await schreibe(a, ['notizbuch', INHALT.notizbuch({ zahl: 7 })]); await gut(a, 'POST', '/bereiche/daten/loeschen', { bereich: 'spitzen' }); assert.equal(await zahl('SELECT count(*)::int AS n FROM tagblatt WHERE benutzer_id = $1', [a.id]), 0); assert.equal(await zahl('SELECT count(*)::int AS n FROM summe WHERE benutzer_id = $1', [a.id]), 1)
  // „Tagebuch“ gehört nicht zur Summe, sie wird neu gerechnet
  assert.equal(await zahl('SELECT anzahl AS n FROM summe WHERE benutzer_id = $1', [a.id]), 2); await gut(a, 'POST', '/bereiche/daten/loeschen', { bereich: 'tagebuch' }); assert.equal(await zahl('SELECT anzahl AS n FROM summe WHERE benutzer_id = $1', [a.id]), 1)
})

test('Persönliche Schlüssel: nur mit frischer Anmeldung, nur für die Person, chat endet mit dem Zurücksetzen, geraet läuft weiter', async () => {
  const a = await neu(), b = await neu(), S = { name: 'Uhr', art: 'geraet', klasse: 'uhr' }; await alt(a); assert.deepEqual(await fehler(a, 'POST', '/ich/schluessel', S), [403, 'anmeldung.nicht_frisch'])
  await q('UPDATE sitzung SET frisch_am = now() WHERE token_hash = $1', [a.sitzung]); const g = await gut(a, 'POST', '/ich/schluessel', S), c = await gut(a, 'POST', '/ich/schluessel', { name: 'Chat', art: 'chat' }); assert.deepEqual(await fehler(a, 'POST', '/ich/schluessel', S), [409, 'verbindung.name_vergeben']); await gut(b, 'POST', '/ich/schluessel', S)
  assert.equal(g.schluessel.laeuft_ab, null); assert.ok(Math.abs(Date.parse(c.schluessel.laeuft_ab) - Date.now() - 90 * TAGE) < TAGE); const l = await ruf(a, 'GET', '/ich/schluessel'); assert.equal(l.json.length, 2); assert.ok(!l.body.includes(g.token))
  assert.deepEqual((await gut(a, 'GET', '/zugriffe')).ereignisse.map(e => e.art), ['schluessel.neu', 'schluessel.neu'])
  // Fremde und Admins kommen nicht heran, auch nicht über die Verwaltung; als Verbindung einer App gilt er nicht
  for (const [m, p] of [['DELETE', ''], ['POST', '/token']]) assert.deepEqual(await fehler(b, m, `/ich/schluessel/${g.schluessel.id}${p}`), [404, 'fehler.unbekannt'])
  const vonAdmin = { cookie: admin }; assert.ok(!(await gut(vonAdmin, 'GET', '/verbindungen')).some(v => v.id === g.schluessel.id)); for (const [m, p, d] of [['DELETE', ''], ['POST', '/token'], ['PATCH', '', { aktiv: false }]]) assert.deepEqual(await fehler(vonAdmin, m, `/verbindungen/${g.schluessel.id}${p}`, d), [404, 'verbindung.unbekannt'])
  assert.equal((await anfrage(u.app, 'GET', '/api/v1/verbindung/ich', { origin: null, kopf: { authorization: 'Bearer ' + g.token } })).status, 401)
  const e = await gut(a, 'POST', `/ich/schluessel/${g.schluessel.id}/token`); assert.notEqual(e.token, g.token); await alt(a); assert.deepEqual(await fehler(a, 'POST', `/ich/schluessel/${g.schluessel.id}/token`), [403, 'anmeldung.nicht_frisch'])
  await q(`UPDATE benutzer SET passwort_hash = 'x' WHERE id = $1`, [a.id]); await gut(vonAdmin, 'POST', `/benutzer/${a.id}/passwort`); assert.deepEqual((await q('SELECT art FROM verbindung WHERE besitzer_id = $1', [a.id])), [{ art: 'geraet' }])
  assert.deepEqual((await q('SELECT art, von_name FROM kontoereignis WHERE benutzer_id = $1 ORDER BY id DESC LIMIT 1', [a.id])), [{ art: 'passwort.zurueckgesetzt', von_name: 'chef' }]); assert.deepEqual((await q(`SELECT angaben FROM hinweis WHERE benutzer_id = $1 AND art = 'schluessel.laeuft_weiter'`, [a.id])), [{ angaben: { schluessel: [g.schluessel.id] } }])
  await gut(vonAdmin, 'POST', `/benutzer/${b.id}/totp-zuruecksetzen`); assert.ok((await q('SELECT art FROM kontoereignis WHERE benutzer_id = $1', [b.id])).some(x => x.art === 'totp.zurueckgesetzt'))
  // „Andere Geräte abmelden“ beendet Chatschlüssel
  const d = await neu(); await gut(d, 'POST', '/ich/schluessel', { name: 'Chat', art: 'chat' }); await gut(d, 'POST', '/ich/sitzungen/andere-beenden'); assert.deepEqual(await gut(d, 'GET', '/ich/schluessel'), [])
})

test('Neues Gerät: Kontoereignis immer, Hinweis erst ab dem zweiten; das Passwort macht frisch', async () => {
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin, daten: { name: 'lokal', anzeigename: 'lokal' } }), id = json.benutzer.id
  await q(`DELETE FROM last_ohne_sperre WHERE was LIKE '%' || $1 || '%'`, [id]) // Ein neues Konto ist noch für niemanden sichtbar, es entsteht ohne Sperre
  const c = await anmelden(u.app, 'lokal', json.passwort), w = await anfrage(u.app, 'POST', '/api/v1/ich/passwort', { cookie: c, daten: { alt: json.passwort, neu: 'Eigenes-Passwort-3' } }), a = { cookie: w.cookie }
  const da = async () => [(await q(`SELECT 1 FROM kontoereignis WHERE benutzer_id = $1 AND art = 'anmeldung.neu'`, [id])).length, (await q(`SELECT 1 FROM hinweis WHERE benutzer_id = $1 AND art = 'anmeldung.neu'`, [id])).length]
  assert.deepEqual(await da(), [1, 0]); const zweites = { cookie: await anmelden(u.app, 'lokal', 'Eigenes-Passwort-3') }; assert.deepEqual(await da(), [2, 1])
  const h = (await stroemeAbgleichen(u.app, a.cookie, [])).hinweise.find(x => x.art === 'anmeldung.neu'); await q(`UPDATE hinweis SET am = now() - interval '8 days' WHERE id = $1`, [h.id]); assert.deepEqual(await fehler(zweites, 'POST', `/hinweise/${h.id}/erledigt`), [409, 'hinweis.noch_nicht']); assert.deepEqual(await fehler(a, 'POST', `/hinweise/${h.id}/erledigt`), [200, undefined])
  await q('UPDATE sitzung SET frisch_am = NULL'); const S = { name: 'x', art: 'geraet' }; assert.deepEqual(await fehler(a, 'POST', '/ich/bestaetigen', { passwort: 'falsch' }), [400, 'totp.passwort_falsch']); assert.deepEqual(await fehler(a, 'POST', '/ich/schluessel', S), [403, 'anmeldung.nicht_frisch'])
  await gut(a, 'POST', '/ich/bestaetigen', { passwort: 'Eigenes-Passwort-3' }); await gut(a, 'POST', '/ich/schluessel', S); assert.deepEqual(await fehler(zweites, 'POST', '/ich/schluessel', { ...S, name: 'y' }), [403, 'anmeldung.nicht_frisch'], 'nur diese Sitzung')
  assert.deepEqual(await fehler(await neu(), 'POST', '/ich/bestaetigen', { passwort: 'x' }), [400, 'passwort.nur_lokal'])
  // Alte Hinweise verschwinden
  await q(`UPDATE hinweis SET am = now() - interval '31 days', erledigt_am = NULL WHERE benutzer_id = $1`, [id]); assert.deepEqual((await stroemeAbgleichen(u.app, a.cookie, [])).hinweise, []); await aufraeumen(u.pool, u.fach); assert.equal(await zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [id]), 0)
})

test('Verbindung: Verdecktes bleibt, Zeilen außerhalb der Freigabe sind fremd, nach dem Löschen eines Bereichs kommt Altes nicht zurück', async () => {
  const { a } = await paar(), v = (await gut({ cookie: admin }, 'POST', '/verbindungen', { name: 'App', benutzer: [a.id] })); await gut({ cookie: admin }, 'PATCH', '/verbindungen/' + v.verbindung.id, { aktiv: true }); const vid = v.verbindung.id
  const app = async (aenderungen, mehr = {}) => { const r = await anfrage(u.app, 'POST', `/api/v1/verbindung/benutzer/${a.id}/aenderungen`, { origin: null, kopf: { authorization: 'Bearer ' + v.token, 'x-forwarded-for': '10.1.1.1' }, daten: { aenderungen, ...mehr } }); assert.equal(r.status, 200, r.body); return r }
  await gut(a, 'PUT', '/freigaben', { ...F(vid), zweck: 'app' }); const [n] = await schreibe(a, ['notizbuch', INHALT.notizbuch({ text: 'GEHEIM', zahl: 1, fertig_am: '2026-12-01T10:00:00.000Z', merkmale: { farbe: 'rot', heimlich: 1, teile: [{ farbe: 'a', heimlich: 2 }] } })])
  // Berichtigen, auch mit den verdeckten Feldern im Gepäck oder ohne sie
  for (const [i, dazu] of [{}, { text: 'ÜBERSCHRIEBEN', fertig_am: null }].entries()) {
    const version = Number((await q('SELECT version FROM notizbuch WHERE id = $1', [n.id]))[0].version), r = await app([{ tabelle: 'notizbuch', id: n.id, version_basis: version, daten: { datum: '2026-12-01', titel: 'berichtigt' + i, zahl: 2, merkmale: { farbe: 'blau', heimlich: 9, teile: [{ farbe: 'a', heimlich: 9 }, { farbe: 'neu' }] }, ...dazu } }])
    assert.equal(r.json.ergebnisse[0].status, 'ok', r.body); assert.ok(!/GEHEIM|heimlich|fertig/.test(r.body)); assert.deepEqual((await q('SELECT titel, text, fertig_am, merkmale FROM notizbuch WHERE id = $1', [n.id])), [{ titel: 'berichtigt' + i, text: 'GEHEIM', fertig_am: new Date('2026-12-01T10:00:00Z'), merkmale: { heimlich: 1, farbe: 'blau', teile: [{ heimlich: 2, farbe: 'a' }, { farbe: 'neu' }] } }])
  }
  // Stufe 4 gehört zu „Spitzen“ und ist nicht frei: weder ändern noch dorthin schieben noch löschen, und die Zeile sieht sie nicht
  const [frei, zu] = await schreibe(a, ['tagblatt', INHALT.tagblatt({ stufe: 1 })], ['tagblatt', INHALT.tagblatt({ datum: '2026-12-02', stufe: 4 })]), T = (z, stufe, o = {}) => ({ tabelle: 'tagblatt', id: z.id, version_basis: z.version, daten: { datum: z.daten.datum, stufe }, ...o })
  const r = await app([T(zu, 1), T(frei, 4), { ...T(zu, 1), id: neueId(), version_basis: null }], { seit: 0 }); assert.deepEqual(r.json.ergebnisse.map(x => [x.fehler, x.zeile]), Array(3).fill(['abgleich.fremd', null])); assert.ok(!r.json.aenderungen.some(x => x.id === zu.id)); assert.deepEqual((await app([T(zu, 1, { geloescht: true, daten: null })])).json.ergebnisse[0].fehler, 'abgleich.fremd')
  // Über den Schlüssel trifft eine neue Zeile eine vorhandene: Verdecktes dort bleibt
  assert.equal((await app([{ ...T(frei, 3), id: neueId(), version_basis: null, geaendert_geraet: in_(0) }])).json.ergebnisse[0].zeile.id, frei.id)
  // Gelöschtes kommt ohne Inhalt, wenn sein Inhalt frei war
  await schreibe(a, ['tagblatt', null, zu.id, { geloescht: true, version_basis: zu.version }], ['notizbuch', null, n.id, { geloescht: true, version_basis: Number((await q('SELECT version FROM notizbuch WHERE id = $1', [n.id]))[0].version) }])
  const alle = (await app([], { seit: 0 })).json; assert.deepEqual(alle.aenderungen.find(x => x.id === n.id).daten, null); assert.ok(!alle.aenderungen.some(x => x.id === zu.id))
  // Bereich gelöscht: Tage davor nimmt die Verbindung nicht mehr an, heutige schon; eigene Eingaben sind frei
  await gut(a, 'POST', '/bereiche/daten/loeschen', { bereich: 'blaetter' }); const heute = (await q('SELECT current_date AS d'))[0].d; assert.deepEqual((await app([{ tabelle: 'tagblatt', id: neueId(), daten: { datum: '2020-01-01', stufe: 1 } }, { tabelle: 'tagblatt', id: neueId(), daten: { datum: heute, stufe: 1 } }])).json.ergebnisse.map(x => x.fehler ?? x.status), ['abgleich.entfernt', 'ok']); await schreibe(a, ['tagblatt', INHALT.tagblatt({ datum: '2020-01-01', stufe: 1 })])
})

test('Verbindung: neu Freigegebenes lädt nach, auch über mehrere Seiten, und das Laden endet; nach dem Widerruf bleibt nichts', async () => {
  const { a } = await paar(), v = (await gut({ cookie: admin }, 'POST', '/verbindungen', { name: 'Seiten', benutzer: [a.id] })); await gut({ cookie: admin }, 'PATCH', '/verbindungen/' + v.verbindung.id, { aktiv: true })
  await schreibe(a, ...Array.from({ length: 25 }, (_, i) => ['notizbuch', INHALT.notizbuch({ titel: 't' + i })]), ['kasten', INHALT.kasten()])
  let stand = 0; const bestand = new Map(), vorher = GRENZEN.seite; GRENZEN.seite = 4
  /** Wie eine andere App: lesen, bis nichts mehr kommt; bei voll von vorn. */
  const laden = async () => {
    let bereinigt = 0, neuLaden = 0
    for (let i = 0; i < 60; i++) {
      const r = (await anfrage(u.app, 'GET', `/api/v1/verbindung/benutzer/${a.id}/aenderungen?seit=${stand}&bereinigt=${bereinigt}`, { origin: null, kopf: { authorization: 'Bearer ' + v.token, 'x-forwarded-for': `10.2.${i}.1` } })).json
      if (r.voll) { neuLaden++; stand = 0; bereinigt = r.bereinigt; bestand.clear(); continue }
      for (const z of r.aenderungen) if (z.geloescht) bestand.delete(z.id); else bestand.set(z.id, z)
      stand = r.stand; if (!r.mehr) return neuLaden
    }
    assert.fail('das Laden endet nicht')
  }
  try {
    await schreibe(a, ['kasten', INHALT.kasten()]); await laden(); assert.equal(bestand.size, 0); stand ||= 1
    const f = await gut(a, 'PUT', '/freigaben', { ...F(v.verbindung.id), zweck: 'app' }); assert.equal(await laden(), 1); assert.equal([...bestand.values()].filter(z => z.tabelle === 'notizbuch').length, 25); assert.equal(await laden(), 0)
    assert.equal((await ruf(a, 'DELETE', '/freigaben/' + f.id)).status, 204); assert.equal(await laden(), 1); assert.equal(bestand.size, 0); assert.equal(await laden(), 0)
  } finally { GRENZEN.seite = vorher }
})

test('Befehle im Container: Haushalt zurückgeben und Verwalter bestimmen', async (t) => {
  const { a, b, h } = await paar(), z = (await gut(a, 'POST', '/haushalte', { name: 'Zweiter' })).haushalt; await gut(a, 'POST', `/haushalte/${z}/austreten`, {}); const alt = { ...process.env }, aus = []
  Object.assign(process.env, { ...befehlsUmgebung(u.e) }); t.mock.method(console, 'log', (s) => aus.push(s)); const err = t.mock.method(console, 'error', () => {})
  try {
    await befehl(probe, ['haushalt-zurueckgeben']); assert.ok(aus.some(s => s.includes(z) && s.includes('Zweiter'))); await befehl(probe, ['haushalt-zurueckgeben', z]); assert.deepEqual(await q('SELECT benutzer_id AS id, rolle FROM haushalt_mitglied WHERE haushalt_id = $1', [z]), [{ id: a.id, rolle: 'verwalter' }]); assert.equal((await gut(a, 'GET', '/haushalte')).filter(x => x.vorgabe).length, 1)
    await befehl(probe, ['haushalt-zurueckgeben', z]); assert.equal(err.mock.callCount(), 1); process.exitCode = 0
    await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); await befehl(probe, ['haushalt-verwalter', h, b.name]); assert.deepEqual(await q('SELECT rolle, ruht FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]), [{ rolle: 'verwalter', ruht: false }])
    assert.deepEqual(await q(`SELECT von_name FROM kontoereignis WHERE benutzer_id = $1 AND art = 'haushalt.verwalter'`, [b.id]), [{ von_name: 'Befehl im Container' }]); await befehl(probe, ['sichern', '--unsinn']); assert.equal(err.mock.callCount(), 2)
  } finally { process.exitCode = 0; for (const k of Object.keys(process.env)) if (!(k in alt)) delete process.env[k]; Object.assign(process.env, alt) }
})

test('Nichts davon schrieb ohne die Sperre des Besitzers', async () => { assert.deepEqual(await ohneSperre(p2), []) })
