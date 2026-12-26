// Haushalte über die Schnittstelle: einladen, beitreten, Rollen, mitnehmen, austreten, entfernen, Antrag, Papierkorb, Fassungen, Grenzen und Wettläufe.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, schnellesKonto, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { ohneSperre, sperrenUeberwachen } from './modell/ohne-sperre.js'
import { pool as neuerPool } from '../server/db.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { besitzerSperre } from '../server/sperren.js'
import { HAUSHALT } from '../server/haushalt.js'

let u, p2, admin, nr = 0
const q = async (sql, w = []) => (await p2.query(sql, w)).rows, zahl = async (sql, w) => (await q(sql, w))[0].n
const neu = () => schnellesKonto({ pool: p2, fach: u.fach }, 'person' + (++nr))
const ruf = (wer, methode, pfad, daten) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie: wer.cookie, ...(daten === undefined ? {} : { daten }) })
const gut = async (...a) => { const r = await ruf(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${r.body}`); return r.json }
const fehler = async (...a) => { const r = await ruf(...a); return [r.status, r.json?.fehler] }
const haushalte = (wer) => gut(wer, 'GET', '/haushalte'), eigener = async (wer) => (await haushalte(wer))[0].id
const einladen = async (wer, h) => (await gut(wer, 'POST', `/haushalte/${h}/einladungen`)).code
const beitreten = async (wer, code, mehr = {}) => gut(wer, 'POST', '/haushalte/beitreten', { code, ...mehr })
const dazu = async (chef, h, wer, mehr) => { await beitreten(wer, await einladen(chef, h), mehr) }
const anlegen = async (wer, h, tabelle, daten, id = neueId()) => { const r = await stroemeAbgleichen(u.app, wer.cookie, [], [{ tabelle, id, haushalt_id: h, daten }]); assert.equal(r.ergebnisse?.[0].status, 'ok', r.body); return r.ergebnisse[0].zeile }
const loeschen = async (wer, h, tabelle, z) => { const r = await stroemeAbgleichen(u.app, wer.cookie, [], [{ tabelle, id: z.id, haushalt_id: h, version_basis: z.version, geloescht: true }]); assert.equal(r.ergebnisse[0].status, 'ok', r.body) }
const zettel = (h) => q('SELECT id, titel, kuerzel, inhalt, erstellt_von FROM zettel WHERE haushalt_id = $1 AND geloescht_am IS NULL ORDER BY titel', [h])
const arten = async (wer) => (await stroemeAbgleichen(u.app, wer.cookie, [])).hinweise.map(h => h.art)

before(async () => { u = await umgebung({ APP_PROXY: '127.0.0.1' }); p2 = neuerPool(u.e.db, 'app-test'); admin = await adminCookie(u.app); await sperrenUeberwachen(p2, u.fach) })
after(async () => { await p2?.end(); await u?.ende() })

test('Einladen und beitreten: Code einmal, nur als Prüfsumme gespeichert, Verwechselbares zählt nicht', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await eigener(a), bisher = await eigener(b)
  const e = await gut(a, 'POST', `/haushalte/${h}/einladungen`); assert.match(e.code, /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/)
  const l = await ruf(a, 'GET', `/haushalte/${h}/einladungen`); assert.equal(l.json.length, 1); assert.ok(!l.body.includes(e.code))
  assert.ok(!(JSON.stringify(await q('SELECT code_hash::text, * FROM haushalt_einladung'))).includes(e.code.replace('-', '')))
  const getippt = e.code.toLowerCase().replace('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l')
  const p = await gut(b, 'POST', '/haushalte/einladung/pruefen', { code: getippt }); assert.deepEqual([p.haushalt, p.mitglieder.map(m => m.id)], [h, [a.id]])
  assert.deepEqual(await beitreten(b, getippt, { eintragen: [a.id], bisherigen_behalten: false }), { haushalt: h })
  assert.deepEqual((await haushalte(b)).map(x => [x.id, x.vorgabe, x.rolle]), [[h, true, 'mitglied']])
  assert.deepEqual(await q('SELECT aufgeloest_von FROM haushalt WHERE id = $1', [bisher]), [{ aufgeloest_von: b.id }])
  // Nur wer genannt ist, darf für die neue Person eintragen
  assert.deepEqual([(await haushalte(a))[0].mitglieder.find(m => m.id === b.id).darf_ich_eintragen, (await haushalte(b))[0].mitglieder.find(m => m.id === a.id).darf_ich_eintragen], [true, false])
  assert.deepEqual(await arten(a), ['haushalt.neu'])
  assert.deepEqual(await fehler(c, 'POST', '/haushalte/beitreten', { code: e.code }), [400, 'einladung.ungueltig'], 'einmal nutzbar')
  // Jemand außerhalb des Haushalts lässt sich nicht nennen, und dann ändert sich nichts
  const zweiter = await einladen(a, h); assert.deepEqual(await fehler(c, 'POST', '/haushalte/beitreten', { code: zweiter, eintragen: [neueId()] }), [400, 'freigabe.empfaenger']); assert.equal((await haushalte(c)).length, 1)
  await beitreten(c, zweiter); assert.equal((await haushalte(c)).length, 2, 'ohne Angabe bleibt der bisherige')
  assert.deepEqual(await beitreten(c, await einladen(a, h)), { haushalt: h }, 'schon Mitglied: nichts ändert sich'); assert.equal((await gut(a, 'GET', `/haushalte/${h}/einladungen`)).length, 1)
  // Zurückgezogen, abgelaufen, von jemandem, der herabgestuft wurde: derselbe Fehler
  const d = await neu(), weg = await gut(a, 'POST', `/haushalte/${h}/einladungen`); assert.equal((await ruf(a, 'DELETE', `/haushalte/${h}/einladungen/${weg.id}`)).status, 204); assert.deepEqual(await fehler(d, 'POST', '/haushalte/beitreten', { code: weg.code }), [400, 'einladung.ungueltig'])
  const alt = await gut(a, 'POST', `/haushalte/${h}/einladungen`); await q('UPDATE haushalt_einladung SET laeuft_ab = now() WHERE id = $1', [alt.id]); assert.deepEqual(await fehler(d, 'POST', '/haushalte/einladung/pruefen', { code: alt.code }), [400, 'einladung.ungueltig'])
  await gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${b.id}`, { rolle: 'verwalter' }); const vonB = await einladen(b, h); await gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${b.id}`, { rolle: 'mitglied' })
  assert.deepEqual(await fehler(d, 'POST', '/haushalte/beitreten', { code: vonB }), [400, 'einladung.ungueltig'])
})

test('Offene Codes: In der Liste, beim Zählen und beim Eingeben gilt dieselbe Bedingung', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await eigener(a), offen = async () => (await gut(a, 'GET', `/haushalte/${h}/einladungen`)).map(e => e.von), gilt = async (code) => (await ruf(c, 'POST', '/haushalte/einladung/pruefen', { code })).status
  await dazu(a, h, b); await gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${b.id}`, { rolle: 'verwalter' }); const vonB = await einladen(b, h), aktiv = (ja) => q('UPDATE benutzer SET aktiv = $2 WHERE id = $1', [b.id, ja]), alt = HAUSHALT.einladungen
  assert.deepEqual([await offen(), await gilt(vonB)], [[b.name], 200]); await aktiv(false); assert.deepEqual([await offen(), await gilt(vonB)], [[], 400], 'sein Konto ist aus')
  HAUSHALT.einladungen = 1; try { await einladen(a, h); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/einladungen`), [429, 'fehler.zu_viele'], 'nur was gilt, zählt'); await q('UPDATE haushalt_einladung SET laeuft_ab = now() WHERE erstellt_von = $1', [a.id]); assert.deepEqual(await offen(), [], 'abgelaufen'); await einladen(a, h) } finally { HAUSHALT.einladungen = alt }
  await aktiv(true); assert.deepEqual([await offen(), await gilt(vonB)], [[a.name, b.name], 200]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); assert.deepEqual([await offen(), await gilt(vonB)], [[a.name], 400], 'er wartet selbst auf Bestätigung')
})

test('Einen Code prüfen: Er nennt nur Bestätigte und sagt, wer für mich eintragen kann; genau die nimmt der Beitritt an', async () => {
  const [a, aus, wartet, neuling] = [await neu(), await neu(), await neu(), await neu()], h = await eigener(a), code = await einladen(a, h); for (const p of [aus, wartet]) await dazu(a, h, p)
  await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [aus.id]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, wartet.id])
  const { mitglieder } = await gut(neuling, 'POST', '/haushalte/einladung/pruefen', { code }); assert.deepEqual(mitglieder, [{ id: a.id, name: a.name, waehlbar: true }, { id: aus.id, name: aus.name, waehlbar: false }])
  for (const p of [aus, wartet]) assert.deepEqual(await fehler(neuling, 'POST', '/haushalte/beitreten', { code, eintragen: [p.id] }), [400, 'freigabe.empfaenger']); assert.deepEqual(await beitreten(neuling, code, { eintragen: mitglieder.filter(m => m.waehlbar).map(m => m.id) }), { haushalt: h })
})

test('Codes raten: nach 10 falschen in einer Stunde gilt auch ein richtiger nicht mehr', async () => {
  const [a, b, zugleich] = [await neu(), await neu(), await neu()], code = await einladen(a, await eigener(a))
  const r = await Promise.all(Array.from({ length: 10 }, () => fehler(b, 'POST', '/haushalte/einladung/pruefen', { code: 'AAAAA-AAAAA' }))); assert.ok(r.every(x => x[0] === 400), JSON.stringify(r))
  for (const pfad of ['/haushalte/einladung/pruefen', '/haushalte/beitreten']) assert.deepEqual(await fehler(b, 'POST', pfad, { code }), [429, 'fehler.zu_viele'])
  // Neun sind verbraucht: Von acht gleichzeitigen geht noch einer durch, sonst ließe sich die Grenze umgehen
  await q(`INSERT INTO anmeldeversuch (name, adresse) SELECT 'einladung:' || $1::text, 'x' FROM generate_series(1, 9)`, [zugleich.id]); const viele = await Promise.all(Array.from({ length: 8 }, () => fehler(zugleich, 'POST', '/haushalte/einladung/pruefen', { code: 'AAAAA-AAAAA' })))
  assert.deepEqual(viele.map(x => x[0]).sort(), [400, ...Array(7).fill(429)])
})

test('Anlegen: Dieselbe Kennung noch einmal ergibt denselben Haushalt, für andere gibt es sie nicht; Leerzeichen am Rand fallen weg', async () => {
  const [a, b] = [await neu(), await neu()], id = neueId(), weg = '/haushalte', namen = async (wer) => (await haushalte(wer)).map(h => h.name).sort(), eigen = 'Haushalt von ' + a.name
  assert.deepEqual(await gut(a, 'POST', weg, { id, name: ' Ferienhaus ' }), { haushalt: id, name: 'Ferienhaus' }); assert.deepEqual(await gut(a, 'POST', weg, { id, name: 'Ferienhaus' }), { haushalt: id, name: 'Ferienhaus' })
  assert.deepEqual(await gut(a, 'POST', weg, { id, name: 'Anders' }), { haushalt: id, name: 'Ferienhaus' }, 'Er heißt, wie er angelegt wurde; die Antwort sagt es'); assert.deepEqual(await namen(a), ['Ferienhaus', eigen])
  const zwei = neueId(), r = await Promise.all([1, 2].map(() => gut(a, 'POST', weg, { id: zwei, name: 'Zugleich' }))); assert.deepEqual(r.map(x => x.haushalt), [zwei, zwei]); await gut(a, 'POST', weg, { name: 'Ohne Kennung' }); assert.deepEqual(await gut(a, 'POST', weg, { id, name: 'x' }), { haushalt: id, name: 'Ferienhaus' }, 'auch wenn keiner mehr dazukommen darf')
  assert.deepEqual(await fehler(b, 'POST', weg, { id, name: 'Meins' }), [400, 'fehler.eingabe']); assert.equal((await haushalte(b)).length, 1); assert.deepEqual(await namen(a), ['Ferienhaus', eigen, 'Ohne Kennung', 'Zugleich']); assert.equal(await zahl(`SELECT count(*)::int AS n FROM protokoll WHERE wer = $1 AND aktion = 'haushalt.angelegt'`, [a.id]), 3)
  await gut(a, 'PATCH', '/haushalte/' + id, { name: '  Am See ' }); assert.ok((await namen(a)).includes('Am See'))
})

test('Mitnehmen: Kopien mit neuen Kennungen, Verweise umgeschrieben, belegte Schlüssel bleiben, was gebraucht wird, kommt mit', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], ziel = await eigener(a), von = await eigener(b); await dazu(b, von, c)
  const fremd = await anlegen(c, von, 'zettel', INHALT.zettel({ titel: 'von C, gebraucht' })), ungenutzt = await anlegen(c, von, 'zettel', INHALT.zettel({ titel: 'von C, nicht gebraucht' }))
  const eigen = await anlegen(b, von, 'zettel', INHALT.zettel({ titel: 'von B', inhalt: { siehe: fremd.id, x: 1 } })), belegt = await anlegen(b, von, 'zettel', INHALT.zettel({ titel: 'B belegt', kuerzel: 'k' }))
  const dort = await anlegen(a, ziel, 'zettel', INHALT.zettel({ titel: 'A dort', kuerzel: 'k' })), geloescht = await anlegen(b, von, 'zettel', INHALT.zettel({ titel: 'gelöscht' })); await loeschen(b, von, 'zettel', geloescht)
  await anlegen(b, von, 'randnotiz', INHALT.randnotiz(eigen.id, { text: 'an eigenem' })); await anlegen(b, von, 'randnotiz', INHALT.randnotiz(belegt.id, { text: 'an belegtem' })); await anlegen(b, von, 'randnotiz', INHALT.randnotiz(ungenutzt.id, { text: 'an fremdem' }))
  await anlegen(b, von, 'korbzeile', INHALT.korbzeile())
  await dazu(a, ziel, b, { mitnehmen: true })
  const da = await zettel(ziel); assert.deepEqual(da.map(z => z.titel), ['A dort', 'von B', 'von C, gebraucht'])
  const kopie = da.find(z => z.titel === 'von B'), gebraucht = da.find(z => z.titel === 'von C, gebraucht')
  assert.ok(kopie.id !== eigen.id && gebraucht.id !== fremd.id); assert.deepEqual([kopie.inhalt, kopie.erstellt_von, gebraucht.erstellt_von], [{ siehe: gebraucht.id, x: 1 }, b.id, b.id])
  assert.deepEqual((await q('SELECT text, zettel_id FROM randnotiz WHERE haushalt_id = $1 ORDER BY text', [ziel])), [{ text: 'an belegtem', zettel_id: dort.id }, { text: 'an eigenem', zettel_id: kopie.id }], 'ohne ihr Ziel hat die dritte keinen Sinn')
  assert.equal((await zettel(von)).length, 4, 'das Original bleibt'); assert.equal(await zahl('SELECT count(*)::int AS n FROM korbzeile WHERE haushalt_id = $1', [ziel]), 0)
  assert.equal((await gut(b, 'POST', `/haushalte/${ziel}/verlauf`, { tabelle: 'zettel', id: kopie.id })).length, 1)
  // Reicht der Platz nicht, ändert sich nichts
  const g = u.fach.abgleich.tabellen.get('zettel').grenze, vorher = g.zeilen; g.zeilen = 1
  try { const d = await neu(), hd = await eigener(d); assert.deepEqual(await fehler(b, 'POST', '/haushalte/beitreten', { code: await einladen(d, hd), mitnehmen: true }), [409, 'haushalt.kein_platz']); assert.equal((await gut(d, 'GET', '/haushalte'))[0].mitglieder.length, 1) } finally { g.zeilen = vorher }
})

test('Austreten: Ziel der Kopien, neuer eigener Haushalt, letzter Verwalter, allein im einzigen', async () => {
  const [a, b] = [await neu(), await neu()], h = await eigener(a)
  assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/austreten`, {}), [409, 'haushalt.allein'])
  await dazu(a, h, b, { bisherigen_behalten: false }); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/austreten`, {}), [409, 'haushalt.letzter_verwalter'])
  await anlegen(b, h, 'zettel', INHALT.zettel({ titel: 'von B' })); assert.deepEqual(await gut(b, 'POST', `/haushalte/${h}/austreten`, { mitnehmen: true }), { kopiert: 1 })
  const [neuer] = await haushalte(b); assert.ok(neuer.id !== h && neuer.vorgabe && neuer.rolle === 'verwalter'); assert.deepEqual((await zettel(neuer.id)).map(z => z.titel), ['von B'])
  // Kopiert wird in den ältesten Haushalt, in dem man allein ist, nie in einen geteilten
  const zweiter = (await gut(b, 'POST', '/haushalte', { name: 'Zweiter' })).haushalt, c = await neu(); await dazu(b, neuer.id, c); await dazu(a, h, b); await anlegen(b, h, 'zettel', INHALT.zettel({ titel: 'noch einer' }))
  await gut(b, 'POST', `/haushalte/${h}/austreten`, { mitnehmen: true }); assert.deepEqual((await zettel(zweiter)).map(z => z.titel), ['noch einer', 'von B']); assert.equal((await zettel(neuer.id)).length, 1)
  // Ohne Wunsch kommt nichts mit; der verlassene war Vorgabe, die älteste verbliebene wird es
  await dazu(a, h, b); await anlegen(b, h, 'zettel', INHALT.zettel({ titel: 'bleibt' })); assert.deepEqual(await gut(b, 'POST', `/haushalte/${h}/austreten`, {}), { kopiert: 0 }); assert.equal((await haushalte(b)).find(x => x.vorgabe).id, neuer.id)
  await gut(b, 'PUT', `/haushalte/${zweiter}/vorgabe`); assert.equal((await haushalte(b)).find(x => x.vorgabe).id, zweiter)
  // Ein deaktivierter zweiter Verwalter zählt nicht
  const d = await neu(); await dazu(a, h, d); await gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${d.id}`, { rolle: 'verwalter' }); await q('UPDATE benutzer SET aktiv = false WHERE id = $1', [d.id]); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/austreten`, {}), [409, 'haushalt.letzter_verwalter'])
  assert.deepEqual(await fehler(a, 'PATCH', `/haushalte/${h}/mitglieder/${a.id}`, { rolle: 'mitglied' }), [409, 'haushalt.letzter_verwalter'])
})

test('Austreten mit Nachfolge: Rolle und Austritt gelten zusammen oder gar nicht; bleibt ein Verwalter, zählt die Angabe nicht', async () => {
  const [a, b, c, fremd] = [await neu(), await neu(), await neu(), await neu()], h = await eigener(a); for (const p of [b, c]) await dazu(a, h, p, { bisherigen_behalten: false }); await gut(c, 'POST', '/haushalte', { name: 'x' })
  const raus = (wer, d) => fehler(wer, 'POST', `/haushalte/${h}/austreten`, d), rollen = async () => Object.fromEntries((await q('SELECT benutzer_id AS id, rolle FROM haushalt_mitglied WHERE haushalt_id = $1', [h])).map(m => [m.id, m.rolle])), vorher = await rollen(), gleich = async (was) => assert.deepEqual(await rollen(), vorher, was)
  // Von jemandem, der keine Rollen vergeben darf, zählt sie nicht
  await dazu(a, h, fremd); assert.deepEqual(await raus(fremd, { nachfolge: b.id }), [200, undefined]); await gleich('einfaches Mitglied')
  for (const id of [fremd.id, a.id, neueId()]) assert.deepEqual(await raus(a, { nachfolge: id }), [404, 'person.unbekannt']); assert.deepEqual(await raus(a, { nachfolge: 'x' }), [400, 'fehler.eingabe'])
  const setze = (spalte, wert, tabelle = 'benutzer', wo = 'id = $1') => q(`UPDATE ${tabelle} SET ${spalte} = ${wert} WHERE ${wo}`, [b.id]), mitglied = ['haushalt_mitglied', 'benutzer_id = $1']
  await setze('ruht', true, ...mitglied); assert.deepEqual(await raus(a, { nachfolge: b.id }), [409, 'haushalt.ruht']); await setze('ruht', false, ...mitglied); await setze('aktiv', false); assert.deepEqual(await raus(a, { nachfolge: b.id }), [409, 'haushalt.letzter_verwalter'], 'gesperrtes Konto'); await setze('loeschen_seit', 'now()'); assert.deepEqual(await raus(a, { nachfolge: b.id }), [404, 'person.unbekannt'], 'wird gerade gelöscht'); await setze('loeschen_seit', 'NULL'); await setze('aktiv', true)
  // Wer ruht, vergibt keine Rolle und erfährt nicht, wer dazugehört
  await q('UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1 AND haushalt_id = $2', [a.id, h]); for (const id of [b.id, neueId()]) assert.deepEqual(await raus(a, { nachfolge: id }), [409, 'haushalt.letzter_verwalter']); await q('UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1 AND haushalt_id = $2', [a.id, h]); await gleich('abgelehnt')
  // Scheitert der Austritt danach am Platz für die Kopien, hat niemand die Rolle und niemand einen Hinweis
  await gut(a, 'POST', '/haushalte', { name: 'Ziel' }); for (const titel of ['eins', 'zwei']) await anlegen(a, h, 'zettel', INHALT.zettel({ titel })); const g = u.fach.abgleich.tabellen.get('zettel').grenze, alt = g.zeilen; g.zeilen = 1
  try { assert.deepEqual(await raus(a, { nachfolge: b.id, mitnehmen: true }), [409, 'haushalt.kein_platz']) } finally { g.zeilen = alt } await gleich('kein Platz'); assert.ok(!(await arten(b)).includes('haushalt.verwalter'))
  // Es gelingt: Alle erfahren es, außer der Person, die die Rolle vergab. Ein offener Antrag hat sich damit erledigt
  await q('INSERT INTO haushalt_antrag (haushalt_id, benutzer_id) VALUES ($1, $2)', [h, c.id]); assert.deepEqual(await gut(a, 'POST', `/haushalte/${h}/austreten`, { nachfolge: b.id, mitnehmen: true }), { kopiert: 2 }); assert.deepEqual(await rollen(), { [b.id]: 'verwalter', [c.id]: 'mitglied' })
  assert.deepEqual([await arten(a), await arten(b), await arten(c)].map(l => l.filter(x => x === 'haushalt.verwalter').length), [0, 1, 1]); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt_antrag WHERE haushalt_id = $1', [h]), 0); assert.deepEqual(await q(`SELECT wer, angaben ->> 'rolle' AS rolle FROM protokoll WHERE aktion = 'haushalt.rolle' AND ziel = $1`, [b.id]), [{ wer: a.id, rolle: 'verwalter' }])
  // Bleibt ein anderer Verwalter, ändert die Angabe nichts, auch keine unbekannte
  const d = await neu(); await dazu(b, h, d); await gut(b, 'PATCH', `/haushalte/${h}/mitglieder/${d.id}`, { rolle: 'verwalter' }); const wen = async (p) => (await stroemeAbgleichen(u.app, p.cookie, [])).hinweise.filter(x => x.art === 'haushalt.verwalter').map(x => x.angaben.person); assert.deepEqual([await wen(b), await wen(c), await wen(d)], [[b.id], [d.id, b.id], [d.id]], 'auch hier nicht an die Person, die sie vergab')
  assert.deepEqual(await raus(d, { nachfolge: neueId() }), [200, undefined]); await dazu(b, h, d); await gut(b, 'PATCH', `/haushalte/${h}/mitglieder/${d.id}`, { rolle: 'verwalter' }); assert.deepEqual(await raus(d, { nachfolge: c.id }), [200, undefined]); assert.equal((await rollen())[c.id], 'mitglied')
  // Ein einfaches Mitglied bestimmt auch dann niemanden, wenn der Verwalter gerade ruht
  await dazu(b, h, d); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); assert.deepEqual(await raus(d, { nachfolge: c.id }), [200, undefined]); assert.equal((await rollen())[c.id], 'mitglied')
})

test('Entfernen: immer mit Kopie, auf Wunsch wird Angelegtes gelöscht; was nicht passt, nennt der Hinweis', async () => {
  const [a, b] = [await neu(), await neu()], h = await eigener(a); await dazu(a, h, b, { bisherigen_behalten: false })
  for (const titel of ['eins', 'zwei']) await anlegen(b, h, 'zettel', INHALT.zettel({ titel })); await anlegen(a, h, 'zettel', INHALT.zettel({ titel: 'von A' })); await anlegen(b, h, 'korbzeile', INHALT.korbzeile())
  assert.deepEqual(await fehler(a, 'DELETE', `/haushalte/${h}/mitglieder/${a.id}`, {}), [403, 'haushalt.keine_rechte'], 'sich selbst: austreten')
  const g = u.fach.abgleich.tabellen.get('zettel').grenze, vorher = g.zeilen; g.zeilen = 1
  try { assert.equal((await ruf(a, 'DELETE', `/haushalte/${h}/mitglieder/${b.id}`, { angelegtes_loeschen: true })).status, 204) } finally { g.zeilen = vorher }
  const [neuer] = await haushalte(b); assert.equal((await zettel(neuer.id)).length, 1); assert.deepEqual((await zettel(h)).map(z => z.titel), ['von A']); assert.equal(await zahl('SELECT count(*)::int AS n FROM korbzeile WHERE haushalt_id = $1 AND geloescht_am IS NULL', [h]), 0)
  const hin = (await stroemeAbgleichen(u.app, b.cookie, [])).hinweise.find(x => x.art === 'haushalt.entfernt'); assert.deepEqual(hin.angaben, { haushalt: h, haushalt_name: 'Haushalt von ' + a.name, ziel: neuer.id, ziel_name: 'Haushalt von ' + b.name, kopiert: 1, ausgelassen: 1 })
  // Ohne etwas zu kopieren nennt er keinen Haushalt
  const c = await neu(); await dazu(a, h, c); assert.equal((await ruf(a, 'DELETE', `/haushalte/${h}/mitglieder/${c.id}`)).status, 204); const leer = (await stroemeAbgleichen(u.app, c.cookie, [])).hinweise.find(x => x.art === 'haushalt.entfernt').angaben; assert.deepEqual([leer.ziel, leer.ziel_name, leer.kopiert, leer.ausgelassen], [null, null, 0, 0])
  // Ohne Körper: Angelegtes bleibt
  await dazu(a, h, b); await anlegen(b, h, 'zettel', INHALT.zettel({ titel: 'bleibt' })); assert.equal((await ruf(a, 'DELETE', `/haushalte/${h}/mitglieder/${b.id}`)).status, 204); assert.deepEqual((await zettel(h)).map(z => z.titel), ['bleibt', 'von A'])
})

test('Grenzen: 5 Haushalte je Person samt aufgelösten, 3 neue am Tag, 12 Mitglieder', async () => {
  const a = await neu(); for (let i = 0; i < 3; i++) await gut(a, 'POST', '/haushalte', { name: 'H' + i })
  assert.deepEqual(await fehler(a, 'POST', '/haushalte', { name: 'H4' }), [409, 'haushalt.zu_viele'], '3 am Tag')
  await q(`UPDATE protokoll SET zeit = now() - interval '2 days' WHERE wer = $1`, [a.id]); await gut(a, 'POST', '/haushalte', { name: 'H4' }); assert.deepEqual(await fehler(a, 'POST', '/haushalte', { name: 'H5' }), [409, 'haushalt.zu_viele'], '5 insgesamt')
  // Verlassen macht keinen Platz, der aufgelöste zählt mit
  await gut(a, 'POST', `/haushalte/${(await haushalte(a))[4].id}/austreten`, {}); assert.deepEqual(await fehler(a, 'POST', '/haushalte', { name: 'H5' }), [409, 'haushalt.zu_viele'])
  const b = await neu(), h = await eigener(b); assert.deepEqual(await fehler(a, 'POST', '/haushalte/beitreten', { code: await einladen(b, h) }), [409, 'haushalt.zu_viele']); assert.equal((await haushalte(b))[0].mitglieder.length, 1)
  await beitreten(a, await einladen(b, h), { bisherigen_behalten: false }).catch(() => {}); assert.equal((await haushalte(b))[0].mitglieder.length, 1, 'der aufgelöste zählt auch hier')
  // Voll meldet schon das Prüfen des Codes; wer dazugehört, erfährt das statt dessen, und als falscher Code zählt es nicht
  const alt = HAUSHALT.mitglieder, vorbei = await neu(), pruefen = (wer, code) => ruf(wer, 'POST', '/haushalte/einladung/pruefen', { code }); HAUSHALT.mitglieder = 1; try { const code = await einladen(b, h); for (let i = 0; i < 12; i++) assert.deepEqual((await pruefen(vorbei, code)).json.fehler, 'haushalt.voll'); assert.equal((await pruefen(vorbei, code)).status, 409); assert.deepEqual(await fehler(vorbei, 'POST', '/haushalte/beitreten', { code }), [409, 'haushalt.voll']); assert.equal((await pruefen(b, code)).json.dabei, true); HAUSHALT.mitglieder = 2; assert.equal((await pruefen(vorbei, code)).json.dabei, false) } finally { HAUSHALT.mitglieder = alt }
  // Der letzte Platz: Von zwei gleichzeitigen Beitritten gelingt einer
  HAUSHALT.mitglieder = 2; try { const [x, y] = [await neu(), await neu()], codes = [await einladen(b, h), await einladen(b, h)], r = await Promise.all([ruf(x, 'POST', '/haushalte/beitreten', { code: codes[0] }), ruf(y, 'POST', '/haushalte/beitreten', { code: codes[1] })]); assert.deepEqual(r.map(z => z.status).sort(), [200, 409]) } finally { HAUSHALT.mitglieder = alt }
  // Derselbe Code zweimal zugleich: einer
  const [x, y] = [await neu(), await neu()], code = await einladen(b, h), r = await Promise.all([x, y].map(p => ruf(p, 'POST', '/haushalte/beitreten', { code }))); assert.deepEqual(r.map(z => z.status).sort(), [200, 400])
})

test('Antrag auf die Verwalterrolle: nur, wenn kein Verwalter mehr da ist; er verfällt, sobald einer die App benutzt oder widerspricht', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await eigener(a); await dazu(a, h, b); await dazu(a, h, c)
  const weg = (tage) => q('UPDATE benutzer SET zuletzt_am = now() - make_interval(days => $2) WHERE id = $1', [a.id, tage]), rolle = async (p) => (await q('SELECT rolle FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, p.id]))[0].rolle, antrag = `/haushalte/${h}/antrag`
  const nachts = () => aufraeumen(u.pool, u.fach), alt = () => q(`UPDATE haushalt_antrag SET am = now() - interval '15 days' WHERE haushalt_id = $1`, [h]), offen = () => zahl('SELECT count(*)::int AS n FROM haushalt_antrag WHERE haushalt_id = $1', [h])
  assert.deepEqual(await fehler(b, 'POST', antrag), [409, 'haushalt.verwalter_da']); await weg(15); await gut(b, 'POST', antrag); assert.deepEqual(await fehler(c, 'POST', antrag), [409, 'haushalt.verwalter_da'], 'es läuft schon einer')
  assert.equal((await haushalte(b))[0].antrag ?? (await haushalte(b)).find(x => x.id === h).antrag.person, b.id); await nachts(); assert.deepEqual([await offen(), await rolle(b)], [1, 'mitglied'], 'erst nach der Frist')
  // bis nennt den Tag, ab dem der Nachtlauf ihn gelten lässt
  const [{ bis }] = (await haushalte(b)).filter(x => x.id === h).map(x => x.antrag); assert.ok(Math.abs(Date.parse(bis) - Date.now() - HAUSHALT.antragTage * 86400_000) < 2 * 3600_000, bis)
  await alt(); await weg(1); await nachts(); assert.deepEqual([await offen(), await rolle(b)], [0, 'mitglied'], 'ein Verwalter war da')
  await weg(15); await gut(b, 'POST', antrag); assert.ok((await arten(a)).includes('haushalt.antrag')); await gut(a, 'POST', antrag + '/widersprechen'); assert.ok(!(await arten(a)).includes('haushalt.antrag'), 'beantwortet: Er fragt nicht noch einmal'); await weg(40); await alt(); await nachts(); assert.deepEqual([await offen(), await rolle(b)], [0, 'mitglied'], 'widersprochen')
  await gut(b, 'POST', antrag); await alt(); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); await weg(40); await nachts(); assert.deepEqual([await offen(), await rolle(b)], [0, 'mitglied'], 'ruht'); assert.deepEqual(await fehler(b, 'POST', antrag), [409, 'haushalt.ruht'])
  await q('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1', [h]); await gut(b, 'POST', antrag); await alt(); await nachts(); assert.deepEqual([await offen(), await rolle(b)], [0, 'verwalter']); for (const x of [a, c]) assert.ok((await arten(x)).includes('haushalt.verwalter')); assert.ok(!(await arten(a)).includes('haushalt.antrag'), 'schon entschieden, es gibt nichts mehr zu fragen')
})

test('Wird der einzige Verwalter deaktiviert, rückt jemand nach; ruhende Mitglieder bestätigt ein Verwalter', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await eigener(a); await dazu(a, h, b); await dazu(a, h, c)
  await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); assert.deepEqual((await haushalte(b)).find(x => x.id === h), { id: h, name: (await q('SELECT name FROM haushalt WHERE id = $1', [h]))[0].name, ruht: true })
  assert.deepEqual((await haushalte(a))[0].ruhende.map(x => x.id), [b.id]); assert.deepEqual(await fehler(c, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [b.id] }), [403, 'haushalt.keine_rechte'])
  await anfrage(u.app, 'PATCH', '/api/v1/benutzer/' + a.id, { cookie: admin, daten: { aktiv: false } }); assert.equal((await haushalte(c)).find(x => x.id === h).rolle, 'verwalter', 'nicht wer ruht')
  assert.deepEqual((await anfrage(u.app, 'GET', '/api/v1/benutzer', { cookie: admin })).json.find(x => x.id === a.id).verwalter_in.length, 1)
  assert.deepEqual(await gut(c, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [b.id] }), { bestaetigt: 1, dabei: [b.id] }); assert.equal((await haushalte(b)).find(x => x.id === h).ruht, false)
  // Noch einmal bestätigt ändert nichts, und niemand bekommt den Hinweis zweimal. Wer gegangen ist, gehört auch danach nicht dazu
  const d = await neu(); assert.deepEqual(await gut(c, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [b.id, d.id] }), { bestaetigt: 0, dabei: [b.id] }); assert.equal((await arten(b)).filter(x => x === 'haushalt.bestaetigt').length, 1)
  // Wer ruht, darf gehen, nimmt aber nichts mit
  await anlegen(b, h, 'zettel', INHALT.zettel()); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); assert.deepEqual(await gut(b, 'POST', `/haushalte/${h}/austreten`, { mitnehmen: true }), { kopiert: 0 })
})

test('Papierkorb und Fassungen: Randnotizen sieht nur, wer sie schrieb; geleert laden andere neu', async () => {
  const [a, b] = [await neu(), await neu()], h = await eigener(a), strom = 'h:' + h; await dazu(a, h, b)
  const z = await anlegen(a, h, 'zettel', INHALT.zettel({ titel: 'weg' })), n = await anlegen(b, h, 'randnotiz', INHALT.randnotiz(z.id, { text: 'privat von B' })), k = await anlegen(a, h, 'korbzeile', INHALT.korbzeile()); for (const [w, t, x] of [[b, 'randnotiz', n], [a, 'zettel', z], [a, 'korbzeile', k]]) await loeschen(w, h, t, x)
  const korb = async (w) => (await gut(w, 'GET', `/haushalte/${h}/papierkorb`)).zeilen.map(x => x.tabelle).sort(); assert.deepEqual([await korb(a), await korb(b)], [['zettel'], ['randnotiz', 'zettel']])
  assert.equal((await gut(b, 'POST', `/haushalte/${h}/verlauf`, { tabelle: 'zettel', id: z.id }))[0].daten.titel, 'weg'); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/verlauf`, { tabelle: 'randnotiz', id: n.id }), [404, 'fehler.unbekannt'])
  // Eine Zeile eines anderen Haushalts öffnet der eigene im Pfad nicht
  const fremd = await neu(), hf = await eigener(fremd), y = await anlegen(fremd, hf, 'zettel', INHALT.zettel()); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/verlauf`, { tabelle: 'zettel', id: y.id }), [404, 'fehler.unbekannt'])
  const stand = (await stroemeAbgleichen(u.app, b.cookie, [{ strom, seit: 0 }])).von(strom).stand; assert.deepEqual(await fehler(b, 'DELETE', `/haushalte/${h}/papierkorb`), [403, 'haushalt.keine_rechte'])
  assert.equal((await ruf(a, 'DELETE', `/haushalte/${h}/papierkorb`)).status, 204); assert.deepEqual(await korb(b), []); assert.equal(await zahl('SELECT count(*)::int AS n FROM verlauf WHERE haushalt_id = $1', [h]), 0)
  assert.equal((await stroemeAbgleichen(u.app, b.cookie, [{ strom, seit: 1 }])).von(strom).voll, true); assert.equal((await stroemeAbgleichen(u.app, b.cookie, [{ strom, seit: stand }])).von(strom).voll, false)
})

test('Aufgelöste Haushalte verschwinden nach 30 Tagen; bis dahin bleibt alles', async () => {
  const a = await neu(), h = (await gut(a, 'POST', '/haushalte', { name: 'Weg' })).haushalt, z = await anlegen(a, h, 'zettel', INHALT.zettel()); await gut(a, 'POST', `/haushalte/${h}/austreten`, {})
  await q(`INSERT INTO ablage (benutzer_id, haushalt_id, wort) VALUES ($1, $2, 'x')`, [a.id, h])
  await aufraeumen(u.pool, u.fach); assert.equal(await zahl('SELECT count(*)::int AS n FROM zettel WHERE id = $1', [z.id]), 1)
  const r = await aufraeumen(u.pool, u.fach, `(now() + interval '31 days')`); assert.deepEqual(r.fehler, []); assert.ok(r.haushalte >= 1); assert.equal(await zahl('SELECT (SELECT count(*) FROM haushalt WHERE id = $1)::int + (SELECT count(*) FROM zettel WHERE haushalt_id = $1)::int AS n', [h]), 0)
})

test('Wettlauf: Austritt mitten im Abgleich und Einladung, die während des Wartens zurückgezogen wird', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await eigener(a); await dazu(a, h, b); const code = await gut(a, 'POST', `/haushalte/${h}/einladungen`)
  const s = await p2.connect()
  try {
    await s.query('BEGIN'); await besitzerSperre(s, h)
    const korb = stroemeAbgleichen(u.app, b.cookie, [], [{ tabelle: 'zettel', id: neueId(), haushalt_id: h, daten: INHALT.zettel({ titel: 'zu spät' }) }]), rein = ruf(c, 'POST', '/haushalte/beitreten', { code: code.code }), rolle = ruf(b, 'POST', `/haushalte/${h}/antrag`)
    await new Promise(r => setTimeout(r, 250))
    await s.query('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); await s.query('DELETE FROM haushalt_einladung WHERE id = $1', [code.id]); await s.query('COMMIT')
    assert.equal((await korb).ergebnisse[0].fehler, 'haushalt.kein_mitglied'); assert.equal((await rein).json.fehler, 'einladung.ungueltig'); assert.equal((await rolle).json.fehler, 'haushalt.kein_mitglied', 'auch jede andere Route prüft unter der Sperre')
  } finally { await s.query('ROLLBACK'); s.release() }
})

test('Wettlauf: Die Nachfolge geht selbst, während der Austritt wartet. Niemand löst den Haushalt dadurch ungewollt auf', async () => {
  const [a, b] = [await neu(), await neu()], h = await eigener(a); await dazu(a, h, b); await gut(a, 'POST', '/haushalte', { name: 'x' }); const s = await p2.connect()
  try {
    await s.query('BEGIN'); await besitzerSperre(s, h); const raus = fehler(a, 'POST', `/haushalte/${h}/austreten`, { nachfolge: b.id }); await new Promise(r => setTimeout(r, 250))
    await s.query('DELETE FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); await s.query('COMMIT'); assert.deepEqual(await raus, [404, 'person.unbekannt'])
  } finally { await s.query('ROLLBACK'); s.release() }
  assert.deepEqual(await q('SELECT rolle, aufgeloest_am FROM haushalt_mitglied m JOIN haushalt h ON h.id = m.haushalt_id WHERE h.id = $1', [h]), [{ rolle: 'verwalter', aufgeloest_am: null }])
  // Zwei gehen zugleich und nennen einander: Einer bleibt
  const c = await neu(); await dazu(a, h, c); await gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${c.id}`, { rolle: 'verwalter' }); const r = await Promise.all([fehler(a, 'POST', `/haushalte/${h}/austreten`, { nachfolge: c.id }), fehler(c, 'POST', `/haushalte/${h}/austreten`, { nachfolge: a.id })])
  assert.deepEqual(r.map(x => x[0]).sort(), [200, 404]); assert.deepEqual(await q('SELECT rolle FROM haushalt_mitglied WHERE haushalt_id = $1', [h]), [{ rolle: 'verwalter' }])
})

test('Nichts davon schrieb ohne die Sperre des Besitzers', async () => { assert.deepEqual(await ohneSperre(p2), []) })
