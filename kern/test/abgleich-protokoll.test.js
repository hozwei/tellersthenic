// Das Protokoll über die Route: Ströme, Fenster, Haushalt, für andere eintragen, Wiederholung derselben Anfrage, Bereiche, Verlauf. Dazu feste
// Abläufe für Regeln, deren Fehlen zufällige Abläufe selten treffen.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { umgebung, anfrage, adminCookie, konto, korb, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { mitgliedschaftBeenden } from '../server/haushalt.js'
import { haushalt, mitSperren, person } from '../server/sperren.js'

let u, admin, anna, bert, carl, H
const T0 = Date.parse('2026-12-20T10:00:00Z'), z = (s) => new Date(T0 + s * 1000).toISOString()
const e = (tabelle, id, daten, o = {}) => ({ tabelle, id, daten, geaendert_geraet: z(0), ...(['zettel', 'randnotiz', 'korbzeile'].includes(tabelle) ? { haushalt_id: H } : {}), ...o })
const weg = (tabelle, id, version_basis, o = {}) => e(tabelle, id, null, { geloescht: true, version_basis, ...o })
const kurz = (r) => r.ergebnisse.map(x => x.fehler ?? (x.gewinner ? x.status + ' ' + x.gewinner : x.status))
const ab = (wer, aenderungen, stroeme = [], rest) => stroemeAbgleichen(u.app, wer.cookie, stroeme, aenderungen, rest)
/** Ein Eintrag; Ergebnis ist seine Zeile, er muss gelungen sein. */
const setze = async (wer, x) => { const r = await ab(wer, [x]); assert.equal(r.ergebnisse?.[0]?.status, 'ok', r.body); return r.ergebnisse[0].zeile }
const zahl = async (sql, w = []) => (await u.pool.query(sql, w)).rows[0].n
const beitreten = (p, rolle = 'mitglied') => u.pool.query('INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, $3) ON CONFLICT (haushalt_id, benutzer_id) DO UPDATE SET rolle = $3, ruht = false', [H, p.id, rolle])
const austreten = (p) => mitSperren(u.pool, { besitzer: () => [person(p.id), haushalt(H)] }, (c) => mitgliedschaftBeenden(c, H, p.id))
const erlauben = (geber, empfaenger) => u.pool.query(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'tagebuch', 'eintragen', $2) ON CONFLICT DO NOTHING`, [geber.id, empfaenger.id])
const entziehen = (geber, empfaenger) => u.pool.query('UPDATE freigabe SET widerrufen_am = now() WHERE geber = $1 AND empfaenger = $2 AND widerrufen_am IS NULL', [geber.id, empfaenger.id])
const spaeterAufraeumen = (tage) => aufraeumen(u.pool, u.fach, `now() + interval '${tage} days'`)

before(async () => {
  u = await umgebung({ APP_PROXY: '127.0.0.1' }); admin = await adminCookie(u.app)
  ;[anna, bert, carl] = [await konto(u.app, admin, 'anna'), await konto(u.app, admin, 'bert'), await konto(u.app, admin, 'carl')]
  H = (await u.pool.query('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1', [anna.id])).rows[0].id
  await beitreten(bert)
})
after(async () => { await u?.ende() })

test('Jedes Konto hat einen eigenen Haushalt; die Antwort nennt Haushalte, Mitglieder und wer mich eintragen lässt', async () => {
  const r = await ab(anna, [])
  assert.deepEqual(r.haushalte.map(h => [h.id, h.name, h.ruht, h.rolle, h.vorgabe]), [[H, 'Haushalt von anna', false, 'verwalter', true]])
  assert.deepEqual(r.haushalte[0].mitglieder.map(m => [m.id, m.rolle, m.darf_ich_eintragen]).sort(), [[anna.id, 'verwalter', false], [bert.id, 'mitglied', false]].sort())
  assert.deepEqual([r.stroeme, r.freigaben, r.hinweise, r.konflikte], [[], [], [], 0])
  await erlauben(bert, anna)
  const darf = async (wer) => Object.fromEntries((await ab(wer, [])).haushalte.find(h => h.id === H).mitglieder.map(m => [m.id, m.darf_ich_eintragen]))
  assert.equal((await darf(anna))[bert.id], true); assert.equal((await darf(bert))[anna.id], false, 'nur in einer Richtung')
  await entziehen(bert, anna)
  assert.equal((await ab(bert, [])).haushalte.length, 2)
})

test('Eingaben: anfrage ist Pflicht bei Änderungen, ein Strom nur einmal, Tage und Kennungen haben ihre Form', async () => {
  const s = 'ich:' + anna.id, senden = async (daten) => (await anfrage(u.app, 'POST', '/api/v1/abgleich', { cookie: anna.cookie, daten })).status
  const x = e('kasten', neueId(), INHALT.kasten())
  assert.equal(await senden({ stroeme: [], aenderungen: [x] }), 400)
  assert.equal(await senden(korb([{ strom: s, seit: 0 }, { strom: s, seit: 0 }])), 400)
  assert.equal(await senden(korb([{ strom: 'ich:' + anna.id.toUpperCase(), seit: 0 }])), 400)
  assert.equal(await senden({ ...korb(), fenster_ab: { tagebuch: 'gestern' } }), 400)
  assert.equal(await senden({ ...korb(), fenster_ab: { tagebuch: '2026-12-01', gibtsnicht: '2026-12-01' } }), 200, 'eine neuere App darf Tabellen nennen, die der Server nicht kennt')
})

test('Ströme: jeder mit eigenem Stand; fremde und unbekannte fehlen in der Antwort', async () => {
  await setze(anna, e('geheimnis', neueId(), INHALT.geheimnis({ notiz: 'nur ich' }))); await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'gemeinsam' })))
  const alle = ['ich', 'empfindlich'].flatMap(a => [anna, bert].map(p => a + ':' + p.id)).concat('h:' + H, 'h:' + randomUUID()).map(strom => ({ strom, seit: 0 }))
  const r = await ab(anna, [], alle), b = await ab(bert, [], alle), c = await ab(carl, [], alle)
  assert.deepEqual(r.stroeme.map(s => s.strom), ['ich:' + anna.id, 'empfindlich:' + anna.id, 'h:' + H])
  assert.deepEqual(r.von('empfindlich:' + anna.id).aenderungen.map(x => x.tabelle), ['geheimnis']); assert.ok(!r.von('ich:' + anna.id).aenderungen.some(x => x.tabelle === 'geheimnis'))
  assert.deepEqual(b.stroeme.map(s => s.strom), ['ich:' + bert.id, 'empfindlich:' + bert.id, 'h:' + H]); assert.ok(!b.body.includes('nur ich'))
  assert.deepEqual(b.von('h:' + H).aenderungen.map(x => [x.daten.titel, x.haushalt_id, x.erstellt_von]), [['gemeinsam', H, anna.id]])
  assert.deepEqual(c.stroeme, [])
})

test('Aufteilen: zusammen höchstens eine Seite, jeder Strom kommt voran', async () => {
  for (let i = 0; i < 5; i++) { await setze(anna, e('geheimnis', neueId(), INHALT.geheimnis({ datum: '2026-11-1' + i }))); await setze(anna, e('zettel', neueId(), INHALT.zettel())) }
  const vorher = GRENZEN.seite, namen = ['ich:' + anna.id, 'empfindlich:' + anna.id, 'h:' + H]
  const soll = (await ab(anna, [], namen.map(strom => ({ strom, seit: 0 })))).stroeme.map(s => s.aenderungen.map(x => x.id))
  GRENZEN.seite = 4
  try {
    const stand = Object.fromEntries(namen.map(n => [n, { strom: n, seit: 0 }])), ist = Object.fromEntries(namen.map(n => [n, []]))
    for (let runde = 0, mehr = true; mehr; runde++) {
      assert.ok(runde < 30)
      const r = await ab(anna, [], Object.values(stand))
      assert.ok(r.stroeme.reduce((n, s) => n + s.aenderungen.length, 0) <= 4); assert.ok(r.stroeme.every(s => !s.mehr || s.aenderungen.length))
      for (const s of r.stroeme) { ist[s.strom].push(...s.aenderungen.map(x => x.id)); stand[s.strom] = { strom: s.strom, seit: s.stand, laden_bis: s.laden_bis, bereinigt: s.bereinigt } }
      mehr = r.stroeme.some(s => s.mehr)
    }
    assert.deepEqual(namen.map(n => ist[n]), soll)
  } finally { GRENZEN.seite = vorher }
})

test('Fenster: Beim ersten Laden fehlen alte Tage, danach kommt jede Änderung; Zeilen ohne Tag immer', async () => {
  const s = 'ich:' + carl.id, fenster_ab = { tagebuch: '2026-12-10', korbzeile: '2026-12-10' }, texte = (r) => r.von(s).aenderungen.filter(x => x.tabelle === 'tagebuch').map(x => x.daten.text)
  const alt = await setze(carl, e('tagebuch', neueId(), INHALT.tagebuch({ datum: '2026-12-09', text: 'alt' }))); await setze(carl, e('tagebuch', neueId(), INHALT.tagebuch({ datum: '2026-12-10', text: 'neu' })))
  const a = await ab(carl, [], [{ strom: s, seit: 0 }], { fenster_ab }), { stand, laden_bis } = a.von(s)
  assert.deepEqual(texte(a), ['neu']); assert.ok(laden_bis > 0 && stand >= laden_bis)
  await setze(carl, e('tagebuch', alt.id, INHALT.tagebuch({ datum: '2026-12-08', text: 'alt, geändert' }), { version_basis: alt.version }))
  assert.deepEqual(texte(await ab(carl, [], [{ strom: s, seit: stand, laden_bis }], { fenster_ab })), ['alt, geändert'])
  assert.deepEqual(texte(await ab(carl, [], [{ strom: s, seit: 0 }])), ['neu', 'alt, geändert'], 'ohne Fenster alles')
  const h = (await ab(carl, [])).haushalte[0].id
  await setze(carl, { ...e('korbzeile', neueId(), INHALT.korbzeile()), haushalt_id: h })
  assert.deepEqual((await ab(carl, [], [{ strom: 'h:' + h, seit: 0 }], { fenster_ab })).von('h:' + h).aenderungen.map(x => x.daten.datum), [null], 'die offene Liste liegt immer im Fenster')
})

test('Grabsteine gehen ohne Inhalt hinaus, in Strömen und Ergebnissen', async () => {
  const x = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'verschwindet' }))), r = await ab(anna, [weg('zettel', x.id, x.version)], [{ strom: 'h:' + H, seit: x.version }])
  assert.deepEqual([r.ergebnisse[0].zeile.geloescht, r.ergebnisse[0].zeile.daten, r.von('h:' + H).aenderungen[0].daten], [true, null, null]); assert.ok(!r.body.includes('verschwindet'))
})

test('Dieselbe Anfrage noch einmal: nichts wird zweimal ausgeführt, die Antwort nennt die Zeile von jetzt', async () => {
  const id = neueId(), eintrag = e('notizbuch', id, INHALT.notizbuch({ text: 'eins' })), rest = { anfrage: randomUUID() }
  const erst = await ab(anna, [eintrag], [], rest), v = erst.ergebnisse[0].zeile.version
  const noch = await ab(anna, [eintrag], [], rest)
  assert.deepEqual([noch.ergebnisse[0].status, noch.ergebnisse[0].zeile.version], ['ok', v])
  // Inzwischen hat ein anderes Gerät weitergeschrieben: Ohne das Gemerkte gäbe es hier einen Konflikt mit sich selbst
  await setze(anna, e('notizbuch', id, INHALT.notizbuch({ text: 'zwei' }), { version_basis: v, geaendert_geraet: z(10) }))
  const spaet = await ab(anna, [eintrag], [], rest)
  assert.deepEqual([kurz(spaet), spaet.ergebnisse[0].zeile.daten.text, spaet.konflikte], [['konflikt server'], 'zwei', 0])
  // Andere Prüfsumme: normal ausführen und dazu merken. Abgelehntes wird nicht gemerkt, es darf beim nächsten Mal gelingen
  const kasten = neueId(), ding = e('ding', neueId(), INHALT.ding(kasten))
  assert.deepEqual(kurz(await ab(anna, [ding], [], rest)), ['abgleich.bezug_fehlt']); await setze(anna, e('kasten', kasten, INHALT.kasten()))
  assert.deepEqual(kurz(await ab(anna, [ding, eintrag], [], rest)), ['ok', 'konflikt server'])
  assert.deepEqual(Object.keys((await u.pool.query('SELECT eintraege FROM abgleich_anfrage WHERE anfrage = $1', [rest.anfrage])).rows[0].eintraege).sort(), ['ding:' + ding.id, 'notizbuch:' + id])
  assert.deepEqual(kurz(await ab(bert, [eintrag], [], rest)), ['abgleich.fremd'], 'gemerkt je Person')
})

test('Nachsehen: Der Server sagt nur, ob ein Eintrag aus dieser Anfrage ausgeführt ist. Was es nicht ist, bleibt es, auch wenn die erste Sendung noch ankommt', async () => {
  const frage = (tabelle, id) => ({ tabelle, id, nachsehen: true }), folge = async () => (await u.pool.query('SELECT last_value AS n FROM aenderung_nr_folge')).rows[0].n
  const da = e('geheimnis', neueId(), INHALT.geheimnis({ datum: '2026-12-03', notiz: 'da' })), nie = e('geheimnis', neueId(), INHALT.geheimnis({ datum: '2026-12-02', notiz: 'nie' })), rest = { anfrage: randomUUID() }
  await ab(anna, [da], [], rest); const n = await folge(), r = await ab(anna, [frage('geheimnis', da.id), frage('geheimnis', nie.id)], [], rest)
  assert.deepEqual(r.ergebnisse.map(x => [x.id, x.status, x.zeile?.daten.notiz ?? null]), [[da.id, 'ok', 'da'], [nie.id, 'unbekannt', null]]); assert.equal(await folge(), n, 'geschrieben ist nichts')
  assert.deepEqual(kurz(await ab(anna, [nie], [], rest)), ['unbekannt'], 'die erste Sendung kommt verspätet an'); assert.equal(await zahl('SELECT count(*)::int AS n FROM geheimnis WHERE id = $1', [nie.id]), 0)
  assert.deepEqual(kurz(await ab(bert, [frage('geheimnis', da.id)], [], rest)), ['unbekannt'], 'gemerkt je Person')
  assert.deepEqual(kurz(await ab(anna, [nie])), ['ok'], 'doch behalten: mit einer neuen Anfrage geht er hinaus')
  assert.equal((await ab(anna, [{ ...nie, nachsehen: false }])).status, 400)
})

test('Gemerkte Anfragen sind je Person begrenzt, die ältesten fallen weg; nach 400 Tagen alle', async () => {
  const vorher = GRENZEN.anfragen; GRENZEN.anfragen = 3
  try { for (let i = 0; i < 5; i++) await setze(carl, e('kasten', neueId(), INHALT.kasten())) } finally { GRENZEN.anfragen = vorher }
  assert.equal(await zahl('SELECT count(*)::int AS n FROM abgleich_anfrage WHERE benutzer_id = $1', [carl.id]), 3)
  await spaeterAufraeumen(399); assert.equal(await zahl('SELECT count(*)::int AS n FROM abgleich_anfrage WHERE benutzer_id = $1', [carl.id]), 3)
  await spaeterAufraeumen(401); assert.equal(await zahl('SELECT count(*)::int AS n FROM abgleich_anfrage WHERE benutzer_id = $1', [carl.id]), 0)
})

test('Haushalt: wer nicht oder nicht mehr dazugehört, schreibt und liest nichts; ruhende Mitgliedschaft wartet', async () => {
  const id = neueId(), x = await setze(anna, e('zettel', id, INHALT.zettel()))
  assert.deepEqual(kurz(await ab(carl, [e('zettel', id, INHALT.zettel({ titel: 'x' }), { version_basis: x.version }), e('zettel', neueId(), INHALT.zettel()), e('zettel', neueId(), INHALT.zettel(), { haushalt_id: undefined })])), Array(3).fill('haushalt.kein_mitglied'))
  assert.deepEqual(kurz(await ab(anna, [e('zettel', id, INHALT.zettel({ titel: 'x' }), { haushalt_id: (await ab(bert, [])).haushalte.find(h => h.id !== H).id, version_basis: x.version }), e('kasten', neueId(), INHALT.kasten(), { haushalt_id: H })])), ['abgleich.fremd', 'abgleich.fremd'], 'falscher Haushalt')
  await u.pool.query('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [H, bert.id])
  const r = await ab(bert, [e('zettel', neueId(), INHALT.zettel())], [{ strom: 'h:' + H, seit: 0 }])
  assert.deepEqual([kurz(r), r.stroeme], [['haushalt.ruht'], []]); assert.deepEqual(r.haushalte.find(h => h.id === H), { id: H, name: 'Haushalt von anna', ruht: true })
  assert.ok(!(await ab(anna, [])).haushalte[0].mitglieder.some(m => m.id === bert.id))
  await beitreten(bert)
})

test('Wer was darf: löschen, wer anlegte oder verwaltet; Randnotizen nur, wer sie schrieb', async () => {
  const zettel = await setze(anna, e('zettel', neueId(), INHALT.zettel())), notiz = await setze(anna, e('randnotiz', neueId(), INHALT.randnotiz(zettel.id)))
  assert.equal((await setze(bert, e('zettel', zettel.id, INHALT.zettel({ titel: 'von Bert' }), { version_basis: zettel.version, geaendert_geraet: z(5) }))).geaendert_von, bert.id)
  const r = await ab(bert, [weg('zettel', zettel.id, zettel.version), e('randnotiz', notiz.id, INHALT.randnotiz(zettel.id, { text: 'x' }), { version_basis: notiz.version })])
  assert.deepEqual(kurz(r), Array(2).fill('haushalt.keine_rechte')); assert.deepEqual(r.ergebnisse.map(x => x.zeile.id), [zettel.id, notiz.id], 'mit der Zeile des Servers')
  assert.deepEqual(kurz(await ab(bert, [weg('randnotiz', notiz.id, notiz.version)])), ['haushalt.keine_rechte'])
  const eigener = await setze(bert, e('zettel', neueId(), INHALT.zettel())); await setze(anna, weg('zettel', eigener.id, eigener.version))
})

test('Über den Schlüssel auf eine andere Zeile: Die gesendete wird Grabstein, und dafür muss die Person sie löschen dürfen', async () => {
  const A = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'A' }))), B = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'B', kuerzel: 'b' })))
  const um = e('zettel', A.id, INHALT.zettel({ titel: 'A wird B', kuerzel: 'b' }), { version_basis: A.version, geaendert_geraet: z(50) })
  const nein = await ab(bert, [um]); assert.deepEqual([kurz(nein), nein.ergebnisse[0].zeile.id], [['haushalt.keine_rechte'], A.id], 'Bert darf A nicht löschen; er bekommt A, nicht B')
  const ja = await ab(anna, [um]); assert.deepEqual([kurz(ja), ja.ergebnisse[0].zeile.id, ja.ergebnisse[0].zeile.daten.titel], [['konflikt geraet'], B.id, 'A wird B'])
  assert.equal(await zahl('SELECT count(*)::int AS n FROM zettel WHERE id = $1 AND geloescht_am IS NOT NULL', [A.id]), 1)
})

test('Eine Zeile, die wieder in die Geltung ihres Schlüssels kommt, sucht ihn neu', async () => {
  const alt = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'alt', kuerzel: 'k' }))), g = await setze(anna, weg('zettel', alt.id, alt.version))
  const neu = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'neu', kuerzel: 'k' })))
  const r = await ab(anna, [e('zettel', alt.id, INHALT.zettel({ titel: 'wieder da', kuerzel: 'k' }), { version_basis: g.version, geaendert_geraet: z(60) })])
  assert.deepEqual([kurz(r), r.ergebnisse[0].zeile.id], [['konflikt geraet'], neu.id])
  // Leeres Kürzel zählt nicht
  await setze(anna, e('zettel', neueId(), INHALT.zettel())); await setze(anna, e('zettel', neueId(), INHALT.zettel()))
})

test('Grabstein: dieselbe Kennung ohne Version belebt ihn nur mit späterer Zeit; über den Schlüssel gilt die spätere von beiden', async () => {
  const x = await setze(anna, e('kasten', neueId(), INHALT.kasten())); await setze(anna, weg('kasten', x.id, x.version, { geaendert_geraet: z(100) }))
  const r = await ab(anna, [e('kasten', x.id, INHALT.kasten({ name: 'alter Korb' }), { geaendert_geraet: z(50) })]); assert.deepEqual([kurz(r), r.ergebnisse[0].zeile.geloescht], [['konflikt server'], true])
  const tag = await setze(anna, e('tagblatt', neueId(), INHALT.tagblatt({ datum: '2026-08-01' }))); await setze(anna, weg('tagblatt', tag.id, tag.version, { geaendert_geraet: z(100) }))
  const neu = await setze(anna, e('tagblatt', neueId(), INHALT.tagblatt({ datum: '2026-08-01', stufe: 4 }), { geaendert_geraet: z(50) })); assert.deepEqual([neu.id, neu.geaendert_geraet], [tag.id, z(100)])
})

test('Offene Liste: zwei Geräte, derselbe Artikel, eine Zeile; Anteile vereinigt nach ihrer Zeit; Abgehaktes geht wieder auf', async () => {
  const teil = (schluessel, menge, s, mehr) => ({ schluessel, menge, am: z(s), ...mehr }), K = (d) => INHALT.korbzeile({ artikel: 'brot', ...d })
  const a = await setze(anna, e('korbzeile', neueId(), K({ anteile: [teil('tipp', 1, 0)] })))
  let r = await ab(bert, [e('korbzeile', neueId(), K({ anteile: [teil('rezept', 5, 1)] }), { geaendert_geraet: z(-5) })])
  assert.deepEqual([kurz(r), r.ergebnisse[0].zeile.id, r.ergebnisse[0].zeile.daten.anteile.map(x => x.schluessel)], [['konflikt server'], a.id, ['tipp', 'rezept']])
  const v = r.ergebnisse[0].zeile.version
  // Anna hakt ab, Bert ergänzt ohne Netz
  const hak = await setze(anna, e('korbzeile', a.id, K({ erledigt_am: z(20), anteile: [teil('tipp', 1, 0), teil('rezept', 5, 1)] }), { version_basis: v, geaendert_geraet: z(20) })); assert.equal(hak.daten.erledigt_von, anna.id)
  r = await ab(bert, [e('korbzeile', a.id, K({ anteile: [teil('tipp', 1, 0, { weg: true }), teil('rezept', 9, 15), teil('extra', 2, 15)] }), { version_basis: v, geaendert_geraet: z(15) })])
  const d = r.ergebnisse[0].zeile.daten
  assert.deepEqual([kurz(r), d.erledigt_am, d.erledigt_von, d.anteile.map(x => [x.schluessel, x.menge, !!x.weg])], [['konflikt server'], null, null, [['tipp', 1, false], ['rezept', 9, false], ['extra', 2, false]]])
  assert.deepEqual((await u.pool.query('SELECT benutzer_id AS p, gewinner FROM abgleich_konflikt WHERE zeile_id = $1 ORDER BY erstellt_am, id', [a.id])).rows, [{ p: bert.id, gewinner: 'server' }, { p: bert.id, gewinner: 'server' }, { p: anna.id, gewinner: 'geraet' }], 'auch die siegende Fassung, die ein Element verlor')
  // Abgeschlossen: Der Schlüssel ist frei; bloßes Abhaken und Löschen von einem Gerät, das davon nichts weiß, werden übergangen
  await mitSperren(u.pool, { besitzer: () => [haushalt(H)] }, (c) => c.query(`UPDATE korbzeile SET abschluss_id = gen_random_uuid(), datum = '2026-12-20', erledigt_am = now() WHERE id = $1`, [a.id]))
  r = await ab(bert, [e('korbzeile', a.id, { ...K({ anteile: d.anteile, erledigt_am: z(30) }) }, { version_basis: r.ergebnisse[0].zeile.version, geaendert_geraet: z(30) })]); assert.deepEqual([kurz(r), r.ergebnisse[0].zeile.daten.datum], [['konflikt server'], '2026-12-20'], 'das Gerät kannte den Abschluss nicht')
  assert.deepEqual(kurz(await ab(bert, [weg('korbzeile', a.id, 1)])), ['konflikt server']); assert.deepEqual(kurz(await ab(bert, [e('korbzeile', a.id, K({ text: 'anders' }), { version_basis: 1 })])), ['probe.abgeschlossen'])
  assert.notEqual((await setze(bert, e('korbzeile', neueId(), K()))).id, a.id)
  // Ohne Zeit oder mit doppeltem Schlüssel ließe sich nicht vereinigen; eine Zeit weit voraus gilt als jetzt
  assert.deepEqual(kurz(await ab(anna, [e('korbzeile', neueId(), INHALT.korbzeile({ artikel: 'x', anteile: [teil('a', 1, 0), teil('a', 2, 0)] })), e('korbzeile', neueId(), INHALT.korbzeile({ artikel: 'y', anteile: [{ schluessel: 'a' }] }))])), ['abgleich.schema', 'abgleich.schema'])
  const voraus = await setze(anna, e('korbzeile', neueId(), INHALT.korbzeile({ artikel: 'z', anteile: [{ schluessel: 'a', menge: 1, am: '2999-01-01T00:00:00.000Z' }] }), { geaendert_geraet: '2999-01-01T00:00:00.000Z' }))
  assert.ok(Date.parse(voraus.daten.anteile[0].am) <= Date.now() + 1000 && Date.parse(voraus.geaendert_geraet) <= Date.now() + 1000)
})

test('Gleicher Inhalt eines Elements auf beiden Seiten: Die spätere Zeit bleibt, sonst verlöre es gegen eine ältere Änderung', async () => {
  const teil = (schluessel, menge, s) => ({ schluessel, menge, am: z(s) }), K = (...anteile) => INHALT.korbzeile({ artikel: 'reis', anteile })
  const a = await setze(anna, e('korbzeile', neueId(), K(teil('x', 1, 0), teil('y', 1, 9))))
  const r = await ab(bert, [e('korbzeile', a.id, K(teil('x', 1, 9), teil('y', 1, 0)), { version_basis: 1, geaendert_geraet: z(10) })])
  assert.deepEqual([kurz(r), r.ergebnisse[0].zeile.daten.anteile.map(x => x.am)], [['konflikt geraet'], [z(9), z(9)]])
})

test('Entfernte Elemente verschwinden nach 30 Tagen: neue Nummer, alte Version', async () => {
  const x = await setze(anna, e('korbzeile', neueId(), INHALT.korbzeile({ artikel: 'mehl', anteile: [{ schluessel: 'a', menge: 1, am: z(0), weg: true }, { schluessel: 'b', menge: 2, am: z(0) }] })))
  assert.equal((await spaeterAufraeumen(10)).elemente, 0); assert.equal((await spaeterAufraeumen(40)).elemente, 1)
  const n = (await ab(anna, [], [{ strom: 'h:' + H, seit: x.aenderung_nr }])).von('h:' + H).aenderungen.find(y => y.id === x.id)
  assert.deepEqual([n.version, n.aenderung_nr > x.aenderung_nr, n.daten.anteile.map(y => y.schluessel)], [x.version, true, ['b']])
})

test('Für andere eintragen: nur mit Erlaubnis, mit eigener Kennung, bis die Zielperson ihre Zeile anfasst', async () => {
  const buch = async () => (await u.pool.query(`SELECT id, text, datum, angelegt_von, herkunft, version, geaendert_geraet, geloescht_am IS NOT NULL AS weg FROM tagebuch WHERE benutzer_id = $1 ORDER BY id`, [bert.id])).rows
  const G = (d) => INHALT.gabe(bert.id, d), id = neueId(), neu = e('gabe', id, G())
  assert.deepEqual(kurz(await ab(anna, [neu, e('gabe', neueId(), INHALT.gabe(randomUUID())), e('gabe', neueId(), INHALT.gabe(anna.id))])), Array(3).fill('haushalt.nicht_erlaubt'), 'ohne Erlaubnis, unbekannt und für sich selbst sehen gleich aus')
  assert.deepEqual(kurz(await ab(anna, [e('gabe', neueId(), INHALT.gabe(null))])), ['abgleich.schema'])
  await erlauben(bert, anna)
  let g = await setze(anna, { ...neu, geaendert_geraet: z(7) }), [t] = await buch()
  assert.equal(g.daten.stand, 'gespiegelt'); assert.ok(!('ziel_id' in g.daten)); assert.notEqual(t.id, id)
  assert.deepEqual([t.text, t.angelegt_von, t.herkunft, t.geaendert_geraet.toISOString()], ['für dich', anna.id, 'person:' + anna.id, z(7)])
  assert.equal(await zahl(`SELECT anzahl AS n FROM summe WHERE benutzer_id = $1 AND datum = '2026-12-01'`, [bert.id]), 1, 'danach läuft auch für die Zielperson')
  g = await setze(anna, e('gabe', id, G({ datum: '2026-12-02', text: 'mehr' }), { version_basis: g.version, geaendert_geraet: z(8) }))
  assert.deepEqual((await buch()).map(x => [x.id, x.text, x.datum]), [[t.id, 'mehr', '2026-12-02']])
  assert.deepEqual((await u.pool.query(`SELECT datum, anzahl FROM summe WHERE benutzer_id = $1 AND datum IN ('2026-12-01', '2026-12-02') ORDER BY datum`, [bert.id])).rows, [{ datum: '2026-12-01', anzahl: 0 }, { datum: '2026-12-02', anzahl: 1 }])
  // Regeln und Grenze der Zieltabelle gelten mit; für wen steht fest
  const falsch = await ab(anna, [e('gabe', id, G({ text: 'unzulässig' }), { version_basis: g.version }), e('gabe', neueId(), G({ text: 'x'.repeat(550) }))]); assert.deepEqual(kurz(falsch), ['haushalt.nicht_erlaubt', 'haushalt.nicht_erlaubt'])
  assert.deepEqual(kurz(await ab(anna, [e('gabe', id, INHALT.gabe(carl.id), { version_basis: g.version })])), ['abgleich.schema'])
  // Löschen und wiederherstellen durch die eintragende Person
  g = await setze(anna, weg('gabe', id, g.version, { geaendert_geraet: z(9) })); assert.equal((await buch())[0].weg, true)
  g = await setze(anna, e('gabe', id, G({ text: 'wieder' }), { version_basis: g.version, geaendert_geraet: z(10) })); assert.deepEqual((await buch()).map(x => [x.id, x.text, x.weg]), [[t.id, 'wieder', false]])
  // Ohne Erlaubnis löscht sie nur ihre eigene Zeile
  await entziehen(bert, anna); g = await setze(anna, weg('gabe', id, g.version, { geaendert_geraet: z(11) })); assert.equal((await buch())[0].weg, false)
  await erlauben(bert, anna); g = await setze(anna, e('gabe', id, G({ text: 'lebte noch' }), { version_basis: g.version, geaendert_geraet: z(12) })); assert.equal((await buch())[0].text, 'lebte noch')
  // Bert ändert: Ab da gehört der Eintrag ihm
  await setze(bert, e('tagebuch', t.id, INHALT.tagebuch({ text: 'meins' }), { version_basis: Number((await buch())[0].version), geaendert_geraet: z(13) }))
  g = await setze(anna, e('gabe', id, G({ text: 'zu spät' }), { version_basis: g.version, geaendert_geraet: z(14) })); assert.equal(g.daten.stand, 'uebernommen')
  await setze(anna, weg('gabe', id, g.version, { geaendert_geraet: z(15) })); assert.deepEqual((await buch()).map(x => [x.text, x.weg]), [['meins', false]])
  await entziehen(bert, anna)
})

test('Die Erlaubnis endet mit Bereich, Haushalt, Konto und Frist; nach dem Wiedereinschalten ruht sie, bis sie bestätigt ist', async () => {
  const darf = async () => (await ab(anna, [])).haushalte.find(h => h.id === H).mitglieder.find(m => m.id === bert.id)?.darf_ich_eintragen, bereich = neueId()
  await erlauben(bert, anna); assert.equal(await darf(), true)
  assert.deepEqual(kurz(await ab(bert, [e('bereich_einstellung', neueId(), { bereich: 'gibtsnicht', an: true, seit: null })])), ['abgleich.schema'])
  const aus = await setze(bert, e('bereich_einstellung', bereich, { bereich: 'tagebuch', an: false, seit: '2026-12-20' })); assert.equal(await darf(), false)
  await setze(bert, e('bereich_einstellung', bereich, { bereich: 'tagebuch', an: true, seit: null }, { version_basis: aus.version })); assert.equal(await darf(), false, 'ruht weiter')
  await u.pool.query('UPDATE freigabe SET ruht_wegen = NULL WHERE geber = $1', [bert.id]); assert.equal(await darf(), true)
  await u.pool.query(`UPDATE freigabe SET bis = now() - interval '1 minute' WHERE geber = $1`, [bert.id]); assert.equal(await darf(), false)
  await u.pool.query('UPDATE freigabe SET bis = NULL WHERE geber = $1', [bert.id])
  // Austritt beendet sie, auch beim Wiederbeitritt lebt sie nicht auf
  await austreten(bert); await beitreten(bert); assert.equal(await darf(), false)
})

test('Gelöschte Einträge für andere bleiben ohne Inhalt liegen: Ein altes Gerät legt sie nicht neu an', async () => {
  await erlauben(bert, anna)
  const id = neueId(), senden = e('gabe', id, INHALT.gabe(bert.id, { text: 'einmal' })), g = await setze(anna, senden); await setze(anna, weg('gabe', id, g.version, { geaendert_geraet: z(5) }))
  await spaeterAufraeumen(31)
  assert.deepEqual((await u.pool.query('SELECT an_benutzer_id AS an, datum, text, ziel_id IS NOT NULL AS ziel FROM gabe WHERE id = $1', [id])).rows, [{ an: bert.id, datum: null, text: null, ziel: true }])
  assert.deepEqual(kurz(await ab(anna, [senden])), ['konflikt server']); assert.equal(await zahl(`SELECT count(*)::int AS n FROM tagebuch WHERE text = 'einmal'`), 0)
  const vorher = await zahl('SELECT aenderung_nr::int AS n FROM gabe WHERE id = $1', [id]); await spaeterAufraeumen(32); assert.equal(await zahl('SELECT aenderung_nr::int AS n FROM gabe WHERE id = $1', [id]), vorher, 'nur einmal geleert')
  await entziehen(bert, anna)
})

test('Weicher Bezug: auf einen fremden Haushalt wird er leer, ein unveränderter bleibt auch nach dem Austritt', async () => {
  const zettel = await setze(anna, e('zettel', neueId(), INHALT.zettel())), T = (d) => INHALT.tagebuch({ datum: '2026-12-05', ...d })
  assert.equal((await setze(carl, e('tagebuch', neueId(), T({ zettel_id: zettel.id })))).daten.zettel_id, null)
  const unbekannt = randomUUID(); assert.equal((await setze(carl, e('tagebuch', neueId(), T({ zettel_id: unbekannt })))).daten.zettel_id, unbekannt)
  let t = await setze(bert, e('tagebuch', neueId(), T({ zettel_id: zettel.id }))); assert.equal(t.daten.zettel_id, zettel.id)
  await austreten(bert)
  t = await setze(bert, e('tagebuch', t.id, T({ text: 'geändert', zettel_id: zettel.id }), { version_basis: t.version })); assert.equal(t.daten.zettel_id, zettel.id)
  await beitreten(bert)
})

test('Konflikte gehören dem, von dem die Fassung stammt, auch wenn seine Mitgliedschaft ruht; nach dem Austritt entfallen sie', async () => {
  const x = await setze(bert, e('zettel', neueId(), INHALT.zettel({ titel: 'von Bert' }))), konflikte = () => zahl('SELECT count(*)::int AS n FROM abgleich_konflikt WHERE benutzer_id = $1 AND zeile_id = $2', [bert.id, x.id])
  const ueberschreiben = (s) => ab(anna, [e('zettel', x.id, INHALT.zettel({ titel: 'Anna ' + s }), { version_basis: 1, geaendert_geraet: z(s) })])
  await u.pool.query('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [H, bert.id])
  assert.deepEqual(kurz(await ueberschreiben(10)), ['konflikt geraet']); assert.equal(await konflikte(), 1)
  await austreten(bert); assert.equal(await konflikte(), 0, 'mit dem Austritt')
  await u.pool.query('UPDATE zettel SET geaendert_von = $2 WHERE id = $1', [x.id, bert.id]); await ueberschreiben(20); assert.equal(await konflikte(), 0)
  await beitreten(bert)
})

test('Konflikte sind je Person begrenzt; unter der Sperre des Haushalts nur in seinem Strom, den Rest holt der Nachtlauf nach', async () => {
  const n = () => zahl('SELECT count(*)::int AS n FROM abgleich_konflikt WHERE benutzer_id = $1', [bert.id]), vorher = GRENZEN.konflikte
  await u.pool.query('DELETE FROM abgleich_konflikt'); await u.pool.query(`INSERT INTO abgleich_konflikt (benutzer_id, strom, tabelle, zeile_id, gewinner, unterlegen) SELECT $1::uuid, 'ich:' || $1::uuid, 'kasten', gen_random_uuid(), 'server', '{}' FROM generate_series(1, 4)`, [bert.id])
  const x = await setze(bert, e('zettel', neueId(), INHALT.zettel())); GRENZEN.konflikte = 2
  try {
    for (let i = 1; i < 5; i++) { await ab(anna, [e('zettel', x.id, INHALT.zettel({ titel: 'A' + i }), { version_basis: 1, geaendert_geraet: z(i * 10) })]); await ab(bert, [e('zettel', x.id, INHALT.zettel({ titel: 'B' + i }), { version_basis: 1, geaendert_geraet: z(i * 10 + 5) })]) }
    assert.equal(await n(), 6); await spaeterAufraeumen(0); assert.equal(await n(), 2)
  } finally { GRENZEN.konflikte = vorher }
})

test('Verlauf: die letzten Fassungen mit Person, je Zeile und je Haushalt begrenzt, weg mit der Zeile', async () => {
  let x = await setze(anna, e('zettel', neueId(), INHALT.zettel({ titel: 'F0' }))); const id = x.id
  for (let i = 1; i <= 22; i++) x = await setze(i % 2 ? bert : anna, e('zettel', id, INHALT.zettel({ titel: 'F' + i }), { version_basis: x.version, geaendert_geraet: z(i) }))
  const fassungen = async () => (await u.pool.query(`SELECT daten ->> 'titel' AS t, von FROM verlauf WHERE zeile_id = $1 ORDER BY version`, [id])).rows
  const l = await fassungen(); assert.deepEqual([l.length, l[0], l.at(-1)], [20, { t: 'F3', von: bert.id }, { t: 'F22', von: anna.id }])
  const vorher = GRENZEN.verlaufByte; GRENZEN.verlaufByte = 300
  try { x = await setze(anna, e('zettel', id, INHALT.zettel({ titel: 'F23' }), { version_basis: x.version, geaendert_geraet: z(30) })) } finally { GRENZEN.verlaufByte = vorher }
  assert.ok((await fassungen()).length < 5); assert.equal((await fassungen()).at(-1).t, 'F23')
  await setze(anna, weg('zettel', id, x.version, { geaendert_geraet: z(31) })); await spaeterAufraeumen(31); assert.equal((await fassungen()).length, 0)
})

test('Aufräumen im Haushalt: Randnotizen ohne Zettel werden Grabstein, der Strom des Haushalts lädt neu, der eigene nicht', async () => {
  const zettel = await setze(anna, e('zettel', neueId(), INHALT.zettel())), notiz = await setze(bert, e('randnotiz', neueId(), INHALT.randnotiz(zettel.id)))
  const s = [{ strom: 'h:' + H, seit: notiz.aenderung_nr }, { strom: 'empfindlich:' + bert.id, seit: notiz.aenderung_nr }]
  await setze(anna, weg('zettel', zettel.id, zettel.version, { geaendert_geraet: z(5) })); await spaeterAufraeumen(31)
  assert.equal(await zahl('SELECT count(*)::int AS n FROM randnotiz WHERE id = $1 AND geloescht_am IS NOT NULL', [notiz.id]), 1, 'Grabstein, nicht entfernt: Sonst erführe kein Gerät davon')
  const r = await ab(bert, [], s); assert.deepEqual(r.stroeme.map(x => x.voll), [true, false]); assert.ok(r.von('h:' + H).bereinigt > 0)
  assert.deepEqual(kurz(await ab(anna, [e('zettel', zettel.id, INHALT.zettel(), { version_basis: zettel.version })])), ['abgleich.entfernt'])
})

test('Konto löschen: Verweise bei anderen werden leer, ohne neue Nummer; Haushaltszeilen bleiben, nur ein Verwalter darf sie löschen', async () => {
  const dora = await konto(u.app, admin, 'dora'), eigener = (await ab(dora, [])).haushalte[0].id; await beitreten(dora); await erlauben(dora, anna); await erlauben(bert, dora)
  const zettel = await setze(dora, e('zettel', neueId(), INHALT.zettel({ titel: 'von Dora' }))), notiz = await setze(dora, e('randnotiz', neueId(), INHALT.randnotiz(zettel.id)))
  let g = await setze(anna, e('gabe', neueId(), INHALT.gabe(dora.id))); await setze(dora, e('gabe', neueId(), INHALT.gabe(bert.id, { text: 'von Dora' })))
  assert.equal((await anfrage(u.app, 'DELETE', '/api/v1/benutzer/' + dora.id, { cookie: admin })).status, 204)
  assert.deepEqual((await u.pool.query('SELECT erstellt_von, geaendert_von, version::int AS v, aenderung_nr::int AS n FROM zettel WHERE id = $1', [zettel.id])).rows, [{ erstellt_von: null, geaendert_von: null, v: zettel.version, n: zettel.aenderung_nr }])
  assert.deepEqual((await u.pool.query(`SELECT angelegt_von, herkunft FROM tagebuch WHERE benutzer_id = $1 AND text = 'von Dora'`, [bert.id])).rows, [{ angelegt_von: null, herkunft: 'server' }])
  assert.equal(await zahl('SELECT count(*)::int AS n FROM verlauf WHERE von = $1', [dora.id]), 0); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt WHERE id = $1', [eigener]), 0)
  // Annas Zeile für Dora behält ihren Inhalt und lässt sich ohne Prüfung der Erlaubnis ändern und löschen, gleich was das Gerät als Zielperson nennt
  g = await setze(anna, e('gabe', g.id, INHALT.gabe(dora.id, { text: 'danach' }), { version_basis: g.version, geaendert_geraet: z(20) })); assert.deepEqual([g.daten.an_benutzer_id, g.daten.text, g.daten.stand], [null, 'danach', 'uebernommen'])
  await setze(anna, weg('gabe', g.id, g.version, { geaendert_geraet: z(21) }))
  assert.deepEqual(kurz(await ab(bert, [weg('randnotiz', notiz.id, notiz.version)])), ['haushalt.keine_rechte']); await setze(anna, weg('randnotiz', notiz.id, notiz.version))
})

test('Jede Spalte mit einer Person ist beschrieben: Fremdschlüssel auf benutzer und personen stimmen überein, keiner löscht von selbst', async () => {
  const { rows } = await u.pool.query(`SELECT c.conrelid::regclass::text AS t, a.attname AS s, c.confdeltype AS beim FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] WHERE c.contype = 'f' AND c.confrelid = 'benutzer'::regclass`)
  const soll = [...u.fach.abgleich.tabellen.values()].flatMap(d => [...d.personen, ...(d.besitz === 'haushalt' ? ['erstellt_von', 'geaendert_von'] : ['benutzer_id'])].map(s => d.name + '.' + s)).sort()
  const imAbgleich = rows.filter(x => u.fach.abgleich.tabellen.has(x.t)); assert.deepEqual(imAbgleich.map(x => x.t + '.' + x.s).sort(), soll); assert.ok(imAbgleich.every(x => x.beim === 'a'))
})
