// Jede Bedingung der Rechte einzeln, soweit sie in haushalt, freigabe und routen nicht schon vorkommt: Umgehungen, die es einmal gab, was eine Verbindung
// nicht sieht und deshalb nicht ändern kann, und was sich ändert, während eine Anfrage auf eine Sperre wartet.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, schnellesKonto, sitzungOeffnen, bereichSetzen, freigabeSetzen, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { auszug, bereicheLesen, freieFelder, kuerzen } from '../gemeinsam/bereiche.js'
import { GRENZEN } from '../server/abgleich.js'
import { aufraeumen } from '../server/aufbewahrung.js'
import { HAUSHALT, neuerCode } from '../server/haushalt.js'
import { LESEN } from '../server/module/abgleich.js'
import { geltendeFreigaben, schreibgrenze } from '../server/rechte.js'
import { besitzerSperre } from '../server/sperren.js'
import { verbindungLesen } from '../server/schluessel.js'
import { beschreibungenLesen } from '../server/beschreibung.js'
import { kontoLoeschen } from '../server/konto.js'

let u, admin, adminId, nr = 0
const q = async (sql, w = []) => (await u.pool.query(sql, w)).rows, zahl = async (sql, w) => (await q(sql, w))[0].n, neu = () => schnellesKonto(u, 'p' + (++nr))
const ruf = (wer, methode, pfad, daten) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie: wer.cookie, kopf: { 'x-forwarded-for': `10.9.${nr % 250}.${Math.floor(Math.random() * 250)}` }, ...(daten === undefined ? {} : { daten }) })
const gut = async (...a) => { const r = await ruf(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${r.body}`); return r.json }, fehler = async (...a) => { const r = await ruf(...a); return [r.status, r.json?.fehler] }
const haushaltVon = async (p) => (await q('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1 AND vorgabe', [p.id]))[0].id
const rein = (h, p, mehr = {}) => { const f = { haushalt_id: h, benutzer_id: p.id, rolle: 'mitglied', ...mehr }, n = Object.keys(f); return q(`INSERT INTO haushalt_mitglied (${n}) VALUES (${n.map((_, i) => '$' + (i + 1))})`, Object.values(f)) }
const schreibe = async (wer, ...l) => { const r = await stroemeAbgleichen(u.app, wer.cookie, [], l.map(([tabelle, daten, mehr = {}]) => ({ tabelle, id: neueId(), daten, ...mehr }))); assert.ok(r.ergebnisse?.every(x => x.status === 'ok'), r.body); return r.ergebnisse.map(x => x.zeile) }
const einladen = async (wer, h) => (await gut(wer, 'POST', `/haushalte/${h}/einladungen`)).code
async function verbindung(p, mehr = {}) { const v = await gut({ cookie: admin }, 'POST', '/verbindungen', { name: 'V' + (++nr), benutzer: [p.id], ...mehr }); await gut({ cookie: admin }, 'PATCH', '/verbindungen/' + v.verbindung.id, { aktiv: true }); return { id: v.verbindung.id, token: v.token, senden: (aenderungen, rest = {}) => anfrage(u.app, 'POST', `/api/v1/verbindung/benutzer/${p.id}/aenderungen`, { origin: null, kopf: { authorization: 'Bearer ' + v.token, 'x-forwarded-for': `10.8.${nr % 250}.${Math.floor(Math.random() * 250)}` }, daten: { aenderungen, ...rest } }) } }
/** Führt fn aus, während die Sperren gehalten werden; aendern läuft vor dem Freigeben. */
async function waehrend(ids, fn, aendern) { const c = await u.pool.connect(); try { await c.query('BEGIN'); for (const id of ids) await besitzerSperre(c, id); const l = fn(); await new Promise(r => setTimeout(r, 200)); await aendern(c); await c.query('COMMIT'); return await l } finally { await c.query('ROLLBACK'); c.release() } }

before(async () => { u = await umgebung({ APP_PROXY: '127.0.0.1' }); admin = await adminCookie(u.app); adminId = (await q('SELECT id FROM benutzer WHERE erster_admin'))[0].id })
after(async () => { await u?.ende() })

test('Austreten in Schleife füllt nichts: allein mit Mitnehmen geht nur, wenn es schon einen Ort gibt', async () => {
  const a = await neu(), b = await neu(), eigen = await haushaltVon(a); await rein(await haushaltVon(b), a); await schreibe(a, ['zettel', INHALT.zettel(), { haushalt_id: eigen }])
  assert.deepEqual(await fehler(a, 'POST', `/haushalte/${eigen}/austreten`, { mitnehmen: true }), [409, 'haushalt.allein']); const zweiter = (await gut(a, 'POST', '/haushalte', { name: 'x' })).haushalt; assert.deepEqual(await gut(a, 'POST', `/haushalte/${eigen}/austreten`, { mitnehmen: true }), { kopiert: 1 }); assert.deepEqual(await fehler(a, 'POST', `/haushalte/${zweiter}/austreten`, { mitnehmen: true }), [409, 'haushalt.allein'])
})

test('Ansehen steht immer im Protokoll, auch mit erfundener Marke; die Marke nennt nie eine verdeckte Zeile', async () => {
  const a = await neu(), b = await neu(); await rein(await haushaltVon(a), b); await bereichSetzen(u.pool, a.id, 'blaetter'); await freigabeSetzen(u.pool, a.id, 'blaetter', 'sehen', b.id); await schreibe(a, ['notizbuch', INHALT.notizbuch()], ...Array.from({ length: 6 }, (_, i) => ['tagblatt', INHALT.tagblatt({ datum: `2026-12-1${i}`, stufe: 4 })]))
  const sehen = (mehr) => ruf(b, 'POST', '/personen/zeilen/lesen', { person: a.id, bereiche: ['blaetter'], von: '2000-01-01', bis: '2030-01-01', ...mehr }); const r = await sehen({ weiter: { tabelle: 'notizbuch', tag: '2000-01-01', id: '00000000-0000-0000-0000-000000000000' } }); assert.equal(r.json.zeilen.notizbuch.length, 1); assert.equal((await gut(a, 'GET', '/zugriffe')).zugriffe.length, 1)
  const alt = LESEN.zeilen; LESEN.zeilen = 2; try { let weiter = null; for (let i = 0; i < 10; i++) { const s = (await sehen(weiter ? { weiter } : {})).json; weiter = s.weiter; assert.ok(!weiter || weiter.tabelle !== 'tagblatt', JSON.stringify(weiter)); if (!weiter) break } assert.equal(weiter, null) } finally { LESEN.zeilen = alt }
})

test('Auszug und Kürzen: Namen zweier Bereiche zusammen, Objekte nur mit Namen, Notizen nie an Verbindungen des Hauses', () => {
  const F = (schluessel, mehr = {}) => ({ felder: { j: { name: 'J', ...(schluessel ? { schluessel } : {}), ...mehr } } }), B = bereicheLesen({ a: { tabellen: { t: F(['x']) }, zwecke: { app: true, haus: true } }, b: { tabellen: { t: F(['y']) }, zwecke: { app: true } }, n: { tabellen: { t: F(null, { notiz: true }) }, zwecke: { haus: true, app: true } } }), voll = { felder: null, mit_notizen: true, textfassung: 1 }
  const j = { x: 1, y: 2, z: 3, l: [{ x: 1 }] }; assert.deepEqual(auszug(B, 'app', new Map([['a', voll], ['b', voll]]), 't', { j }), { j: { x: 1, y: 2 } }); assert.deepEqual(auszug(B, 'app', new Map([['a', voll]]), 't', { j }), { j: { x: 1 } }); assert.equal(auszug(B, 'app', new Map([['toString', voll]]), 't', { j }), null)
  assert.deepEqual([kuerzen([{ x: 1 }, 'w', [{ x: 1 }]], null), kuerzen({ x: 1 }, null), kuerzen([[{ x: 1, z: 2 }]], ['x'])], [['w', []], null, [[{ x: 1 }]]]); assert.deepEqual([freieFelder(B.n, 'haus', voll), freieFelder(B.n, 'app', voll), freieFelder(B.n, 'app', { ...voll, mit_notizen: false })], [{}, { t: ['j'] }, {}])
})

test('Was eine Verbindung nicht sieht, bleibt, gleich was sie schickt', () => {
  const T = { t: { besitz: 'person', strom: 'ich', tag: null, optional: { zu: null }, spalten: { j: ['json', {}], k: ['json', {}], zu: ['text', { type: ['string', 'null'] }] }, grenze: { zeilen: 1, byte: 1 } } }, d = beschreibungenLesen(T).get('t')
  const B = bereicheLesen({ a: { tabellen: { t: { felder: { j: { name: 'J', schluessel: ['f', 'l'] }, k: { name: 'K' }, zu: { name: 'Z' } } } }, zwecke: { app: { t: ['j', 'k'] } } }, b: { tabellen: { t: { felder: { j: { name: 'J', schluessel: ['c'] } } } }, zwecke: { app: true } } }), voll = { felder: null, mit_notizen: false, textfassung: 1 }, S = schreibgrenze(B, 'app', new Map([['a', voll], ['b', voll]]), [])
  const nach = (alt, neu) => S.ergaenzen(d, { k: null, ...neu }, { j: null, k: null, zu: 'Z', ...alt })
  const faelle = [[{ f: 1, g: 2 }, null, { g: 2 }], [{ f: 1, g: 2 }, 'x', { g: 2 }], [{ f: 1 }, null, null], [{ f: 1, c: 2, g: 3 }, { f: 9, c: 8, g: 7 }, { g: 3, f: 9, c: 8 }], [{ l: [[{ f: 1, g: 2 }]] }, { l: [[{ f: 1, h: 5 }]] }, { l: [[{ g: 2, f: 1 }]] }],
    [[{ f: 1, g: 2 }], [{ f: 5 }], [{ g: 2, f: 5 }]], [[{ f: 1, g: 1 }, { f: 1, g: 2 }], [{ f: 1 }, { f: 1 }], [{ g: 1, f: 1 }, { g: 2, f: 1 }]], [[{ f: 1, g: 1 }, { f: 2, g: 2 }], [{ f: 2 }], [{ g: 2, f: 2 }]], [null, { f: 1, g: 9 }, { f: 1 }], [null, [{ f: 1, g: 9 }], [{ f: 1 }]]]
  for (const [alt, neu, soll] of faelle) assert.deepEqual(nach({ j: alt }, { j: neu }).j, soll, JSON.stringify([alt, neu]))
  assert.deepEqual(nach({ k: { a: 1 } }, { k: null }).k, { a: 1 }, 'ohne Namen sieht sie das Objekt nicht'); assert.deepEqual(nach({ k: ['w', { a: 1 }] }, { k: ['w'] }).k, ['w', { a: 1 }], 'auch in Listen nicht'); assert.deepEqual(nach({ k: [1] }, { k: [2] }).k, [2]); assert.equal(nach({}, { zu: 'geändert' }).zu, 'Z'); assert.equal(S.ergaenzen(d, { j: null, k: null, zu: 'gesetzt' }, null).zu, null, 'neu: die Vorgabe'); assert.equal(nach({}, { fremd: 1 }).fremd, 1, 'scheitert am Schema')
})

test('Verbindung: schiebt keine Zeile auf eine andere, holt Gelöschtes nicht zurück, umgeht das Löschen eines Bereichs nicht, sieht keine Personen', async () => {
  const a = await neu(), b = await neu(), v = await verbindung(a); await bereichSetzen(u.pool, a.id, 'blaetter'); await freigabeSetzen(u.pool, a.id, 'blaetter', 'app', v.id, { textfassung: 2 }); const T = (z, daten, mehr = {}) => ({ tabelle: 'tagblatt', id: z.id, version_basis: z.version, daten: { stufe: 1, ...daten }, ...mehr })
  const [x, y] = await schreibe(a, ['tagblatt', INHALT.tagblatt({ stufe: 1 })], ['tagblatt', INHALT.tagblatt({ datum: '2026-12-02', stufe: 2 })]); const r = async (...l) => (await v.senden(...l)).json.ergebnisse.map(e => e.fehler ?? e.status); assert.deepEqual(await r([T(x, { datum: '2026-12-02' })]), ['abgleich.schluessel']); assert.equal((await q('SELECT stufe FROM tagblatt WHERE id = $1', [y.id]))[0].stufe, 2)
  await freigabeSetzen(u.pool, b.id, 'tagebuch', 'eintragen', a.id); await q(`UPDATE tagblatt SET herkunft = 'person:' || $2 WHERE id = $1`, [y.id, b.id]); const s = await v.senden([], { seit: 0 }); assert.ok(!s.body.includes(b.id)); assert.equal(s.json.aenderungen.find(z => z.id === y.id).herkunft, 'app')
  // Notiz mit verdecktem Text gelöscht, die Verbindung stellt sie wieder her
  const [n] = await schreibe(a, ['notizbuch', INHALT.notizbuch({ text: 'GEHEIM' })]), weg = await stroemeAbgleichen(u.app, a.cookie, [], [{ tabelle: 'notizbuch', id: n.id, version_basis: n.version, geloescht: true }]); assert.deepEqual(await r([{ tabelle: 'notizbuch', id: n.id, version_basis: weg.ergebnisse[0].zeile.version, daten: { datum: '2026-12-01', titel: 'wieder', zahl: null } }]), ['ok']); assert.deepEqual(await q('SELECT titel, text FROM notizbuch WHERE id = $1', [n.id]), [{ titel: 'wieder', text: null }])
  await gut(a, 'POST', '/bereiche/daten/loeschen', { bereich: 'blaetter' }); const heute = (await q('SELECT current_date AS d'))[0].d, id = neueId(); assert.deepEqual(await r([{ tabelle: 'tagblatt', id, daten: { datum: heute, stufe: 1 } }]), ['ok']); const version = Number((await q('SELECT version FROM tagblatt WHERE id = $1', [id]))[0].version); assert.deepEqual(await r([T({ id, version }, { datum: '2020-01-01' })]), ['abgleich.entfernt'])
})

test('Freigabe an eine Verbindung gilt nur eingeschaltet, mit passender Art, vor dem Ablauf und bei Zuordnung oder eigenem Schlüssel', async () => {
  const a = await neu(), b = await neu(), v = await verbindung(a), frei = async (zweck = 'app', e = v.id) => (await geltendeFreigaben(u.pool, u.fach.abgleich.bereiche, { zweck, empfaenger: e })).length; await bereichSetzen(u.pool, a.id, 'blaetter'); await bereichSetzen(u.pool, a.id, 'geheim'); await freigabeSetzen(u.pool, a.id, 'blaetter', 'app', v.id); assert.equal(await frei(), 1)
  for (const [aus, an] of [['aktiv = false', 'aktiv = true'], [`art = 'haus'`, `art = 'app'`], ['laeuft_ab = now()', 'laeuft_ab = NULL']]) { await q(`UPDATE verbindung SET ${aus} WHERE id = $1`, [v.id]); assert.equal(await frei(), 0, aus); assert.equal(await verbindungLesen(u.pool, 'Bearer ' + v.token, 'app'), null, aus); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', { bereich: 'blaetter', zweck: 'app', empfaenger: v.id, textfassung: 1 }), [400, 'freigabe.empfaenger'], aus); await q(`UPDATE verbindung SET ${an} WHERE id = $1`, [v.id]) }
  await q('DELETE FROM verbindung_benutzer WHERE verbindung_id = $1', [v.id]); assert.equal(await frei(), 0); const c = (await gut(a, 'POST', '/ich/schluessel', { name: 'c', art: 'chat' })).schluessel.id; await gut(a, 'PUT', '/freigaben', { bereich: 'geheim', zweck: 'chat', empfaenger: c, textfassung: 1 }); assert.equal(await frei('chat', c), 1); assert.deepEqual(await fehler(b, 'PUT', '/freigaben', { bereich: 'geheim', zweck: 'chat', empfaenger: c, textfassung: 1 }), [400, 'freigabe.empfaenger'])
})

test('Freigeben: gesperrte Empfänger, fremde ruhende, seltsame Felder und Zeiten', async () => {
  const a = await neu(), b = await neu(), h = await haushaltVon(a); await rein(h, b); await bereichSetzen(u.pool, a.id, 'blaetter'); const F = (m = {}) => ({ bereich: 'blaetter', zweck: 'sehen', empfaenger: b.id, textfassung: 1, ...m })
  for (const s of ['aktiv = false', 'loeschen_seit = now()']) { await q(`UPDATE benutzer SET ${s} WHERE id = $1`, [b.id]); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F()), [400, 'freigabe.empfaenger'], s); await q('UPDATE benutzer SET aktiv = true, loeschen_seit = NULL WHERE id = $1', [b.id]) }
  for (const f of ['constructor.x', '__proto__.x', 'notizbuch', '']) assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F({ felder: [f] })), [400, 'fehler.eingabe'], f); assert.deepEqual(await fehler(a, 'PUT', '/freigaben', F({ bis: '2030-06-30T23:59:60Z' })), [400, 'fehler.eingabe'])
  const f = await freigabeSetzen(u.pool, a.id, 'blaetter', 'sehen', b.id, { ruht_wegen: 'bereich' }); await bereichSetzen(u.pool, b.id, 'blaetter'); await gut(b, 'POST', '/freigaben/bestaetigen', { ids: [f] }); assert.equal((await q('SELECT ruht FROM freigabe WHERE id = $1', [f]))[0].ruht, true)
  // Viele Änderungen hintereinander verdrängen nichts
  for (let i = 1; i <= 5; i++) await gut(a, 'PUT', '/freigaben', F({ bis: new Date(Date.now() + (20 + i) * 864e5).toISOString() })); assert.deepEqual([await zahl('SELECT count(*)::int AS n FROM kontoereignis WHERE benutzer_id = $1', [a.id]), await zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [a.id])], [1, 1])
})

test('Sicherheitshinweise stehen vor allen anderen; gleiche werden einer; anmeldung.neu erledigt auch später nur eine ältere Sitzung', async () => {
  const a = await neu(), andere = { ...a, ...await sitzungOeffnen(u, a.id) }; await gut(a, 'POST', '/ich/schluessel', { name: 'x', art: 'chat' }); await q(`INSERT INTO hinweis (benutzer_id, art, angaben) SELECT $1, 'x', jsonb_build_object('n', n) FROM generate_series(1, 60) n`, [a.id]); assert.equal((await stroemeAbgleichen(u.app, andere.cookie, [])).hinweise[0].art, 'schluessel.neu')
  const b = await neu(), h = await haushaltVon(b); await rein(h, a); for (let i = 0; i < 4; i++) await gut(b, 'PATCH', `/haushalte/${h}/mitglieder/${a.id}`, { rolle: i % 2 ? 'mitglied' : 'verwalter' }); assert.equal(await zahl(`SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1 AND art = 'haushalt.verwalter'`, [a.id]), 1)
  const [{ id }] = await q(`INSERT INTO hinweis (benutzer_id, art, am, sitzung_beginn) VALUES ($1, 'anmeldung.neu', now() - interval '8 days', now() - interval '8 days') RETURNING id`, [a.id]); assert.deepEqual(await fehler(a, 'POST', `/hinweise/${id}/erledigt`), [409, 'hinweis.noch_nicht'])
  // Der Name eines gelöschten Kontos bleibt nicht in Hinweisen anderer
  await kontoLoeschen(u.pool, u.fach, a.id); assert.equal(await zahl(`SELECT count(*)::int AS n FROM hinweis WHERE angaben ->> 'person' = $1`, [a.id]), 0)
})

test('Mitnehmen: nur aus dem eigenen Haushalt, nichts aus einem ruhenden, auch die Byte-Grenze zählt', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], von = await haushaltVon(a), fremd = await haushaltVon(c), [zf] = await schreibe(c, ['zettel', INHALT.zettel({ titel: 'FREMD' }), { haushalt_id: fremd }]); await schreibe(a, ['zettel', INHALT.zettel({ titel: 'mein', inhalt: { siehe: zf.id } }), { haushalt_id: von }]); const ziel = await haushaltVon(b)
  const g = u.fach.abgleich.tabellen.get('zettel').grenze, alt = g.byte; g.byte = 5; try { assert.deepEqual(await fehler(a, 'POST', '/haushalte/beitreten', { code: await einladen(b, ziel), mitnehmen: true }), [409, 'haushalt.kein_platz']) } finally { g.byte = alt }
  await gut(a, 'POST', '/haushalte/beitreten', { code: await einladen(b, ziel), mitnehmen: true }); assert.deepEqual(await q('SELECT titel, inhalt FROM zettel WHERE haushalt_id = $1', [ziel]), [{ titel: 'mein', inhalt: { siehe: null } }], 'was in einem fremden Haushalt liegt, kommt nie mit')
  // Vorgabe ruht: nichts kommt mit
  await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [ziel, a.id]); const d = await neu(), hd = await haushaltVon(d); await gut(a, 'POST', '/haushalte/beitreten', { code: await einladen(d, hd), mitnehmen: true }); assert.equal(await zahl('SELECT count(*)::int AS n FROM zettel WHERE haushalt_id = $1', [hd]), 0)
  // Auch ein Austritt kopiert nie in einen ruhenden, und die Vorgabe wird kein ruhender
  const e = await neu(), eigen = await haushaltVon(e); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1', [eigen]); await rein(hd, e); await schreibe(e, ['zettel', INHALT.zettel(), { haushalt_id: hd }]); await gut(e, 'POST', `/haushalte/${hd}/austreten`, { mitnehmen: true }); assert.equal(await zahl('SELECT count(*)::int AS n FROM zettel WHERE haushalt_id = $1', [eigen]), 0); assert.ok(await haushaltVon(e) !== eigen); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt_mitglied WHERE benutzer_id = $1 AND NOT ruht', [e.id]), 1)
})

test('Beitreten: geteilter bisheriger Haushalt bleibt, Haken gilt wie eine Freigabe, Codes Deaktivierter und Aufgelöster nicht, höchstens 20 offene', async () => {
  const [a, b, c] = [await neu(), await neu(), await neu()], h = await haushaltVon(a), geteilt = await haushaltVon(b); await rein(geteilt, c); await bereichSetzen(u.pool, b.id, 'tagebuch', false); await freigabeSetzen(u.pool, b.id, 'tagebuch', 'eintragen', a.id, { bis: new Date(Date.now() - 1000) })
  await gut(b, 'POST', '/haushalte/beitreten', { code: await einladen(a, h), eintragen: [a.id], bisherigen_behalten: false }); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [geteilt, b.id]), 1); assert.deepEqual(await q(`SELECT ruht, bis FROM freigabe WHERE geber = $1 AND widerrufen_am IS NULL`, [b.id]), [{ ruht: true, bis: null }])
  const code = await einladen(a, h), pruefen = () => fehler(c, 'POST', '/haushalte/einladung/pruefen', { code }); for (const [sql, w] of [['UPDATE benutzer SET aktiv = $2 WHERE id = $1', [a.id, false]], ['UPDATE haushalt SET aufgeloest_am = CASE WHEN $2 THEN NULL ELSE now() END WHERE id = $1', [h, false]]]) { await q(sql, w); assert.deepEqual(await pruefen(), [400, 'einladung.ungueltig'], sql); await q(sql, [w[0], true]) } assert.equal((await pruefen())[0], 200)
  const alt = HAUSHALT.einladungen; HAUSHALT.einladungen = 1; try { assert.deepEqual(await fehler(a, 'POST', `/haushalte/${h}/einladungen`), [429, 'fehler.zu_viele']) } finally { HAUSHALT.einladungen = alt }
  assert.equal(new Set(Array.from({ length: 50 }, neuerCode)).size, 50); const wer = await neu(); await rein(h, wer, { ruht: true }); assert.deepEqual(await fehler(a, 'PATCH', `/haushalte/${h}/mitglieder/${wer.id}`, { rolle: 'verwalter' }), [409, 'haushalt.ruht'])
  // Bestätigt wird nur, wer genannt ist; Papierkorb leeren lässt Lebendes stehen
  const noch = await neu(); await rein(h, noch, { ruht: true }); assert.deepEqual(await gut(a, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [wer.id] }), { bestaetigt: 1, dabei: [wer.id] }); assert.equal((await q('SELECT ruht FROM haushalt_mitglied WHERE benutzer_id = $1 AND haushalt_id = $2', [noch.id, h]))[0].ruht, true)
  const [lebt] = await schreibe(a, ['zettel', INHALT.zettel(), { haushalt_id: h }]); await ruf(a, 'DELETE', `/haushalte/${h}/papierkorb`); assert.equal(await zahl('SELECT count(*)::int AS n FROM zettel WHERE id = $1', [lebt.id]), 1)
  // Fremde Kennungen im Haken halten niemanden auf
  const s = await u.pool.connect(); try { await s.query('BEGIN'); await besitzerSperre(s, c.id); const t0 = Date.now(); await fehler(noch, 'POST', '/haushalte/beitreten', { code: 'AAAAA-AAAAA', eintragen: [c.id] }); await fehler(noch, 'PUT', '/freigaben', { bereich: 'blaetter', zweck: 'sehen', empfaenger: c.id, textfassung: 1 }); assert.ok(Date.now() - t0 < 3000) } finally { await s.query('ROLLBACK'); s.release() }
})

test('Während des Wartens gesperrt, herabgestuft oder ausgeschaltet: Es geschieht nichts mehr', async () => {
  const a = await neu(), b = await neu(), h = await haushaltVon(a); await rein(h, b); const name = (c) => fehler(a, 'PATCH', `/haushalte/${h}`, { name: c }), da = async () => (await q('SELECT name FROM haushalt WHERE id = $1', [h]))[0].name, vorher = await da()
  assert.deepEqual(await waehrend([h], () => name('neu'), (c) => c.query(`UPDATE haushalt_mitglied SET rolle = 'mitglied' WHERE benutzer_id = $1`, [a.id])), [403, 'haushalt.keine_rechte']); await q(`UPDATE haushalt_mitglied SET rolle = 'verwalter' WHERE benutzer_id = $1`, [a.id]); assert.deepEqual(await waehrend([h], () => name('neu'), (c) => c.query('UPDATE benutzer SET aktiv = false WHERE id = $1', [a.id])), [401, 'fehler.nicht_angemeldet']); assert.equal(await da(), vorher)
  assert.deepEqual(await waehrend([b.id], () => fehler(b, 'PUT', '/freigaben', { bereich: 'blaetter', zweck: 'coach', empfaenger: 'selbst', textfassung: 1 }), (c) => c.query('UPDATE benutzer SET aktiv = false WHERE id = $1', [b.id])), [401, 'fehler.nicht_angemeldet'])
  const x = await schnellesKonto(u, 'admin2', { rolle: 'admin' }), z = await neu(); assert.deepEqual(await waehrend([z.id], () => fehler(x, 'PATCH', '/benutzer/' + z.id, { rolle: 'admin' }), (c) => c.query(`UPDATE benutzer SET rolle = 'benutzer' WHERE id = $1`, [x.id])), [403, 'fehler.keine_rechte'])
  const p = await neu(); await bereichSetzen(u.pool, p.id, 'blaetter'); for (const sql of ['UPDATE verbindung SET aktiv = false WHERE id = $1', `UPDATE verbindung SET richtung = 'lesen' WHERE id = $1`, 'DELETE FROM verbindung_benutzer WHERE verbindung_id = $1']) { const v = await verbindung(p); await freigabeSetzen(u.pool, p.id, 'blaetter', 'app', v.id); const r = await waehrend([p.id], () => v.senden([{ tabelle: 'tagblatt', id: neueId(), daten: INHALT.tagblatt() }]), (c) => c.query(sql, [v.id])); assert.equal(r.status, 404, sql) } assert.equal(await zahl('SELECT count(*)::int AS n FROM tagblatt WHERE benutzer_id = $1', [p.id]), 0)
})

test('Passwort zurücksetzen, während ein Schlüssel entsteht: Er überlebt nicht', async () => {
  const a = await neu(); await q(`UPDATE benutzer SET passwort_hash = 'x' WHERE id = $1`, [a.id]); const s = await u.pool.connect(); let k, p
  try { await s.query('BEGIN'); await s.query('LOCK TABLE verbindung IN SHARE MODE'); k = ruf(a, 'POST', '/ich/schluessel', { name: 'c', art: 'chat' }); await new Promise(r => setTimeout(r, 200)); p = ruf({ cookie: admin }, 'POST', `/benutzer/${a.id}/passwort`); await new Promise(r => setTimeout(r, 400)); await s.query('COMMIT'); await k; assert.equal((await p).status, 200) } finally { await s.query('ROLLBACK'); s.release() }
  assert.equal(await zahl('SELECT count(*)::int AS n FROM verbindung WHERE besitzer_id = $1', [a.id]), 0)
})

test('Ein Haushalt mit Mitgliedern verschwindet nie, auch wenn er als aufgelöst vermerkt ist', async () => {
  const a = await neu(), h = await haushaltVon(a); await q(`UPDATE haushalt SET aufgeloest_am = now() - interval '40 days', aufgeloest_von = $2 WHERE id = $1`, [h, a.id]); assert.deepEqual((await aufraeumen(u.pool, u.fach)).fehler, []); assert.equal(await zahl('SELECT count(*)::int AS n FROM haushalt WHERE id = $1', [h]), 1); assert.ok(adminId && GRENZEN.seite)
})
