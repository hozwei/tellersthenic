// Jede Route des Kerns: ohne Anmeldung, als Fremder, mit ruhender Mitgliedschaft, als einfaches Mitglied, mit eigenem Haushalt und fremder Kennung, mit
// deaktiviertem Konto. Und die Spur: Jedes Feld bekommt einen eindeutigen Wert, dann darf in keinem Ausgang einer auftauchen, der nicht frei ist.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { umgebung, anfrage, adminCookie, schnellesKonto, bereichSetzen, freigabeSetzen, neueId, stroemeAbgleichen, INHALT } from './hilfe.js'
import { freieFelder } from '../gemeinsam/bereiche.js'
import { bauen } from '../server/app.js'
import { fach as probe } from './probe/server/fach.js'

let u, admin, a, b, c, h, hf, log = ''
const q = async (sql, w = []) => (await u.pool.query(sql, w)).rows
const ruf = (wer, methode, pfad, daten) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie: wer?.cookie, ...(daten === undefined ? {} : { daten }) })
const imHaushalt = () => u.app.routen.filter(r => ['mitglied', 'verwalter'].includes(r.config.recht)).flatMap(r => [].concat(r.method).filter(m => m !== 'HEAD').map(m => ({ m, url: r.url.replace('/api/v1', ''), recht: r.config.recht, auchRuhend: r.config.auchRuhend })))
/** Gültige Körper je Route, damit die Ablehnung nicht an der Eingabe liegt. */
const KOERPER = { 'PATCH /haushalte/:haushalt': { name: 'X' }, 'PATCH /haushalte/:haushalt/mitglieder/:person': { rolle: 'mitglied' }, 'POST /haushalte/:haushalt/austreten': {}, 'POST /haushalte/:haushalt/bestaetigen': () => ({ personen: [b.id] }), 'POST /haushalte/:haushalt/verlauf': () => ({ tabelle: 'zettel', id: neueId() }) }
const koerper = (r) => { const k = KOERPER[`${r.m} ${r.url}`]; return typeof k === 'function' ? k() : k }
const pfad = (r, haushalt, werte = {}) => r.url.replace(':haushalt', haushalt).replace(':person', werte.person ?? neueId()).replace(':id', werte.id ?? neueId())

before(async () => {
  u = await umgebung({ APP_PROXY: '127.0.0.1' }, { logger: { level: 'info', stream: new Writable({ write(s, _, f) { log += s; f() } }) } }); admin = { cookie: await adminCookie(u.app) }
  ;[a, b, c] = [await schnellesKonto(u, 'anna'), await schnellesKonto(u, 'bert'), await schnellesKonto(u, 'carl')]
  h = (await ruf(a, 'GET', '/haushalte')).json[0].id; hf = (await ruf(c, 'GET', '/haushalte')).json[0].id
  await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [h, b.id])
})
after(async () => { await u?.ende() })

test('Haushaltsrouten: Fremde bekommen 404 wie bei einem, den es nicht gibt, einfache Mitglieder bei Verwalterrouten 403, Ruhende 409', async () => {
  const alle = imHaushalt(); assert.equal(alle.length, 14, 'neue Route: KOERPER ergänzen')
  for (const r of alle) {
    const was = `${r.m} ${r.url}`
    for (const [wer, wo] of [[c, h], [a, neueId()], [a, 'kein-haushalt']]) { const x = await ruf(wer, r.m, pfad(r, wo), koerper(r)); assert.deepEqual([x.status, x.json.fehler], [404, 'haushalt.kein_mitglied'], was) }
    if (r.recht === 'verwalter') { const x = await ruf(b, r.m, pfad(r, h), koerper(r)); assert.deepEqual([x.status, x.json.fehler], [403, 'haushalt.keine_rechte'], was) }
  }
  await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1', [h])
  for (const r of alle.filter(r => !r.auchRuhend)) { const x = await ruf(a, r.m, pfad(r, h), koerper(r)); assert.deepEqual([x.status, x.json.fehler], [409, 'haushalt.ruht'], `${r.m} ${r.url}`) }
  await q('UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = $1', [h]); assert.deepEqual(alle.filter(r => r.auchRuhend).map(r => r.url), ['/haushalte/:haushalt/austreten'])
})

test('Eigener Haushalt im Pfad und fremde Kennung dahinter: 404, und nichts ändert sich', async () => {
  const e = (await ruf(c, 'POST', `/haushalte/${hf}/einladungen`)).json, vorher = JSON.stringify([await q('SELECT * FROM haushalt_mitglied ORDER BY haushalt_id, benutzer_id'), await q('SELECT id FROM haushalt_einladung')])
  const l = [['DELETE', `/haushalte/${h}/einladungen/${e.id}`], ['PATCH', `/haushalte/${h}/mitglieder/${c.id}`, { rolle: 'verwalter' }], ['DELETE', `/haushalte/${h}/mitglieder/${c.id}`, {}]]
  for (const [m, p, d] of l) assert.equal((await ruf(a, m, p, d)).status, 404, m + ' ' + p); assert.equal((await ruf(a, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [c.id] })).json.bestaetigt, 0)
  assert.equal(JSON.stringify([await q('SELECT * FROM haushalt_mitglied ORDER BY haushalt_id, benutzer_id'), await q('SELECT id FROM haushalt_einladung')]), vorher)
})

test('Jede Route mit eigener Kennung (Freigabe, Hinweis, Schlüssel) kennt die einer anderen Person nicht', async () => {
  const [{ id: hinweis }] = await q(`INSERT INTO hinweis (benutzer_id, art) VALUES ($1, 'x') RETURNING id`, [a.id]), schluessel = (await ruf(a, 'POST', '/ich/schluessel', { name: 'x', art: 'chat' })).json.schluessel.id, freigabe = await freigabeSetzen(u.pool, a.id, 'blaetter', 'coach', 'selbst'), auftrag = await u.app.auftraege.einreihen({ art: 'probe.leicht', person: a.id })
  const fremd = { '/auftraege/:id': auftrag, '/auftraege/:id/anhang': auftrag, '/freigaben/:id': freigabe, '/freigaben/:id/zurueckholen': freigabe, '/hinweise/:id/erledigt': hinweis, '/ich/schluessel/:id': schluessel, '/ich/schluessel/:id/token': schluessel }, da = []
  for (const r of u.app.routen.filter(r => r.config.recht === 'angemeldet' && r.url.includes(':id') && !r.url.includes('sitzungen'))) for (const m of [].concat(r.method)) { const url = r.url.replace('/api/v1', ''); da.push(url); assert.ok(url in fremd, 'neue Route: ' + url); assert.equal((await ruf(b, m, url.replace(':id', fremd[url]))).status, 404, m + ' ' + url) }
  assert.deepEqual([...new Set(da)].sort(), Object.keys(fremd).sort()); assert.equal((await q('SELECT 1 FROM hinweis WHERE erledigt_am IS NULL AND id = $1', [hinweis])).length, 1)
})

test('Ein deaktiviertes oder zu löschendes Konto kommt nirgends herein', async () => {
  const x = await schnellesKonto(u, 'weg'); for (const [sql, zurueck] of [['UPDATE benutzer SET aktiv = false WHERE id = $1', 'UPDATE benutzer SET aktiv = true WHERE id = $1'], ['UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', 'UPDATE benutzer SET loeschen_seit = NULL WHERE id = $1']]) {
    await q(sql, [x.id]); for (const r of u.app.routen.filter(r => !['oeffentlich', 'verbindung'].includes(r.config.recht))) for (const m of [].concat(r.method)) assert.equal((await ruf(x, m, r.url.replace('/api/v1', '').replace(/:\w+/g, h), ['GET', 'HEAD'].includes(m) ? undefined : {})).status, 401, m + ' ' + r.url); await q(zurueck, [x.id])
  }
  await q('UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', [x.id]); assert.equal((await ruf(admin, 'PATCH', '/benutzer/' + x.id, { aktiv: true })).status, 404, 'lässt sich nicht wieder einschalten'); await q('UPDATE benutzer SET loeschen_seit = NULL WHERE id = $1', [x.id])
})

test('Der Start verlangt :haushalt im Pfad und einen Zweck; eine Route, die ihre Freigabe nicht prüft, liefert nichts', async () => {
  const start = (route) => bauen(u.e, u.pool, { ...probe, module: [async (app) => { app.get(...route) }] }, { logger: false })
  await assert.rejects(start(['/x', { config: { recht: 'mitglied' } }, async () => 1]), /braucht :haushalt/); await assert.rejects(start(['/x', { config: { recht: 'person' } }, async () => 1]), /config\.zweck fehlt/)
  const app = await start(['/x', { config: { recht: 'person', zweck: 'sehen' } }, async () => ({ daten: 'SPUR' })]); const r = await anfrage(app, 'GET', '/api/v1/x', { cookie: a.cookie }); assert.equal(r.status, 500); assert.ok(!r.body.includes('SPUR')); await app.close()
})

test('Spur: Kein Ausgang zeigt einen Wert, der nicht frei ist, auch nicht in Protokollen und Fehlern', async () => {
  // Jedes Feld jeder Tabelle der Person bekommt einen eigenen Wert, auch jeder Name in JSON
  const spur = new Map(), wort = (feld) => { const w = 'SPUR' + String(spur.size).padStart(3, '0') + 'X'; spur.set(feld, w); return w }, bereiche = u.fach.abgleich.bereiche
  const tage = { notizbuch: '2026-03-01', tagebuch: '2026-03-02', geheimnis: '2026-03-03' }
  const zeilen = [
    ['notizbuch', INHALT.notizbuch({ datum: tage.notizbuch, titel: wort('notizbuch.titel'), text: wort('notizbuch.text'), zahl: 7654.321, fertig_am: '2026-03-05T11:22:33.000Z', merkmale: { farbe: wort('notizbuch.merkmale'), heimlich: wort('nie.heimlich'), teile: [{ farbe: 'x', heimlich: wort('nie.teil') }] } })],
    ['tagebuch', INHALT.tagebuch({ datum: tage.tagebuch, text: wort('tagebuch.text'), zettel_id: 'aaaaaaaa-0000-7000-8000-000000000001' })], ['geheimnis', INHALT.geheimnis({ datum: tage.geheimnis, notiz: wort('geheimnis.notiz') })],
    ['kasten', { name: wort('nie.kasten') }], ['vorliebe', INHALT.vorliebe({ worte: [wort('nie.wort')], farbe: wort('nie.farbe') }), a.id]]
  spur.set('notizbuch.zahl', '7654.321').set('notizbuch.fertig_am', '11:22:33').set('tagebuch.zettel_id', 'aaaaaaaa-0000')
  const r0 = await stroemeAbgleichen(u.app, a.cookie, [], zeilen.map(([tabelle, daten, id = neueId()]) => ({ tabelle, id, daten, geaendert_geraet: new Date().toISOString() }))); assert.ok(r0.ergebnisse.every(x => x.status === 'ok' || x.gewinner === 'geraet'), r0.body)
  await q(`UPDATE summe SET intern = $2 WHERE benutzer_id = $1`, [a.id, wort('nie.intern')]); await q('UPDATE tagebuch SET angelegt_von = $2 WHERE benutzer_id = $1', [a.id, a.id])
  const v = (await ruf(admin, 'POST', '/verbindungen', { name: 'Spur', benutzer: [a.id] })).json; await ruf(admin, 'PATCH', '/verbindungen/' + v.verbindung.id, { aktiv: true }); for (const x of Object.keys(bereiche)) await bereichSetzen(u.pool, a.id, x)
  /** Alles, was andere abrufen können. */
  async function ausgaenge() {
    const app = (m, daten) => anfrage(u.app, m, `/api/v1/verbindung/benutzer/${a.id}/aenderungen`, { origin: null, kopf: { authorization: 'Bearer ' + v.token }, daten })
    const aus = { person: [], app: [], sonst: [] }
    for (const x of Object.keys(bereiche)) aus.person.push((await ruf(b, 'POST', '/personen/zeilen/lesen', { person: a.id, bereiche: [x], von: '2000-01-01', bis: '2030-01-01' })).body)
    aus.app.push((await app('GET')).body, (await app('POST', { seit: 0, aenderungen: r0.ergebnisse.filter(x => ['notizbuch', 'tagblatt'].includes(x.tabelle)).map(x => ({ tabelle: x.tabelle, id: x.id, daten: { datum: '2026-01-01' }, version_basis: 1 })) })).body)
    for (const wer of [b, admin]) for (const p of ['/personen', '/haushalte', '/freigaben', '/zugriffe', '/ich/konflikte', '/ich/verbindungen']) aus.sonst.push((await ruf(wer, 'GET', p)).body)
    aus.sonst.push((await stroemeAbgleichen(u.app, b.cookie, ['ich', 'empfindlich'].flatMap(s => [{ strom: `${s}:${a.id}`, seit: 0 }, { strom: `${s}:${b.id}`, seit: 0 }]).concat({ strom: 'h:' + h, seit: 0 }))).body, (await ruf(b, 'POST', '/zeilen/lesen', { tabelle: 'notizbuch', alle: true })).body, (await ruf(admin, 'GET', '/benutzer')).body, (await ruf(admin, 'GET', `/verbindungen/${v.verbindung.id}/protokoll`)).body, (await ruf(b, 'GET', `/haushalte/${h}/papierkorb`)).body)
    return aus
  }
  const gefunden = (texte) => [...spur].filter(([, w]) => texte.some(t => t.includes(w))).map(([f]) => f).sort()
  let aus = await ausgaenge(); assert.deepEqual([gefunden(aus.person), gefunden(aus.app), gefunden(aus.sonst)], [[], [], []], 'ohne Freigabe')
  // Mit allen Freigaben: genau die Felder, die die Liste je Zweck nennt
  for (const [x, { zwecke }] of Object.entries(bereiche)) { if ('sehen' in zwecke) await freigabeSetzen(u.pool, a.id, x, 'sehen', b.id, { textfassung: 9 }); if ('app' in zwecke) await freigabeSetzen(u.pool, a.id, x, 'app', v.verbindung.id, { textfassung: 9 }) }
  const soll = (zweck, notizen) => Object.values(bereiche).flatMap(x => (zweck in x.zwecke ? Object.entries(freieFelder(x, zweck, { felder: null, mit_notizen: notizen, textfassung: 9 })).flatMap(([t, f]) => f.map(n => `${t}.${n}`)) : [])).filter(f => spur.has(f)).sort()
  aus = await ausgaenge(); assert.deepEqual(gefunden(aus.person), soll('sehen', false)); assert.deepEqual(gefunden(aus.app), soll('app', false)); assert.deepEqual(gefunden(aus.sonst), []); assert.ok(gefunden(aus.person).length >= 5)
  await q('UPDATE freigabe SET mit_notizen = true'); aus = await ausgaenge(); assert.deepEqual(gefunden(aus.person), soll('sehen', true)); assert.deepEqual(gefunden(aus.app), soll('app', true)); assert.ok(gefunden(aus.person).includes('geheimnis.notiz'))
  await q('UPDATE freigabe SET widerrufen_am = now()'); aus = await ausgaenge(); assert.deepEqual([gefunden(aus.person), gefunden(aus.app), gefunden(aus.sonst)], [[], [], []], 'nach dem Widerruf')
  // Protokolle: weder Werte noch wessen Bereich jemand ansah
  assert.ok(log.length > 1000); assert.deepEqual(gefunden([log, JSON.stringify(await q('SELECT * FROM protokoll'))]), []); assert.ok(!/geheimnis|tagebuch|2026-03/.test(log))
})
