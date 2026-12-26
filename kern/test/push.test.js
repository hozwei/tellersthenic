// Meldungen auf Geräte (kern/server/push.js): Testvektor der Norm, Abo je Sitzung, nachgebauter Push-Dienst, der wie ein Gerät entschlüsselt.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { umgebung, adminCookie, anfrage, konto, schnellesKonto, sitzungOeffnen, totpEinrichten } from './hilfe.js'
import { netz } from './netz.js'
import { bauen } from '../server/app.js'
import { geheim } from '../server/geheim.js'
import { PUSH, pushSchluessel, verschluesseln } from '../server/push.js'

const b = (s) => Buffer.from(s, 'base64url'), hkdf = (...x) => Buffer.from(hkdfSync('sha256', ...x))
/** Ein Browser: eigener Schlüssel, eigene Adresse beim Dienst, liest seine Meldungen. */
function browser(host = 'fcm.googleapis.com') {
  const k = createECDH('prime256v1'), auth = randomBytes(16); k.generateKeys(); const pfad = '/send/' + randomBytes(9).toString('base64url')
  return { host, pfad, abo: (anlaesse = ['wecker']) => ({ adresse: `https://${host}${pfad}`, schluessel: { p256dh: k.getPublicKey('base64url'), auth: auth.toString('base64url') }, anlaesse }),
    lesen(koerper) { const salz = koerper.subarray(0, 16), n = koerper[20], fremd = koerper.subarray(21, 21 + n), rest = koerper.subarray(21 + n), ikm = hkdf(k.computeSecret(fremd), auth, Buffer.concat([Buffer.from('WebPush: info\0'), k.getPublicKey(), fremd]), 32), d = createDecipheriv('aes-128-gcm', hkdf(ikm, salz, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salz, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(rest.subarray(-16)); const klar = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]); assert.equal(klar.at(-1), 2); return JSON.parse(klar.subarray(0, -1).toString()) } }
}
async function aufbau(t, antwort = (req, res) => { res.writeHead(201); res.end() }) {
  const u = await umgebung(), n = await netz(t, antwort), log = [], app = await bauen({ ...u.e, ausgang: { ...u.e.ausgang, kontakt: 'post@app.example' } }, u.pool, u.fach, { logger: { stream: { write: (z) => log.push(z) } }, ausgang: n.mehr }); await app.ready(); n.namen['app.test'] = '1.1.1.1'
  t.after(async () => { await app.auftraege.stoppen(); await app.close(); await u.ende() })
  const x = { u, n, app, log, q: async (sql, w = []) => (await u.pool.query(sql, w)).rows, setzen: (wer, daten) => anfrage(app, 'PUT', '/api/v1/push/abo', { cookie: wer.cookie, daten }), abos: () => x.q('SELECT adresse, benutzer_id, anlaesse FROM push_abo ORDER BY erneuert_am') }
  return x
}
const bis = async (fn, was = 'Zeit um') => { for (let i = 0; i < 400; i++) { const r = await fn(); if (r) return r; await new Promise(ok => setTimeout(ok, 15)) } throw new Error(was) }

test('Verschlüsselung: Testvektor aus RFC 8291, Anhang A; Höchstlänge genau ein Block', () => {
  const aus = verschluesseln(Buffer.from('When I grow up, I want to be a watermelon'), b('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'), b('BTBZMqHH6r4Tts7J_aSIgg'), { salz: b('DGv6ra1nlYgDCS1FRnbzlw'), privat: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') })
  assert.equal(aus.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  const g = browser(), p = b(g.abo().schluessel.p256dh), auth = b(g.abo().schluessel.auth); assert.equal(verschluesseln(Buffer.alloc(PUSH.byte), p, auth).length, 4096); assert.throws(() => verschluesseln(Buffer.alloc(PUSH.byte + 1), p, auth), /zu lang/)
})

test('Schlüssel des Servers: einmal für alle, privat nur verschlüsselt; passt er nicht mehr, entsteht ein neuer und alte Abos gehen', async (t) => {
  const x = await aufbau(t), g = geheim('s'.repeat(32)), alle = await Promise.all(Array.from({ length: 5 }, () => pushSchluessel(x.u.pool, g))); assert.equal(new Set(alle.map(k => k.oeffentlich)).size, 1); assert.equal(b(alle[0].oeffentlich).length, 65)
  const roh = JSON.stringify((await x.q(`SELECT wert FROM einstellung WHERE schluessel = 'push'`))[0].wert); assert.ok(!roh.includes(/** @type {any} */ (alle[0].privat.export({ format: 'jwk' })).d))
  const a = await schnellesKonto(x.u, 'anna'); await x.setzen(a, browser().abo()); const neu = await pushSchluessel(x.u.pool, geheim('t'.repeat(32))); assert.notEqual(neu.oeffentlich, alle[0].oeffentlich); assert.deepEqual(await x.abos(), []); assert.equal((await pushSchluessel(x.u.pool, geheim('t'.repeat(32)))).oeffentlich, neu.oeffentlich)
})

test('Abo: nur bekannte Dienste, gültige Schlüssel, vorhandene Anlässe; eines je Sitzung, höchstens zehn je Person', async (t) => {
  const x = await aufbau(t), a = await schnellesKonto(x.u, 'anna'), g = browser(), gut = g.abo(['wecker', 'stille']); const r = await x.setzen(a, gut); assert.equal(r.status, 200); assert.ok(new Date(r.json.bis) > new Date()); const s = (await anfrage(x.app, 'GET', '/api/v1/push/schluessel', { cookie: a.cookie })).json; assert.deepEqual(s.anlaesse, ['wecker', 'stille']); assert.equal(b(s.schluessel).length, 65)
  const falsch = [[{ adresse: 'https://boese.example/x' }, 'push.dienst'], [{ adresse: 'http://fcm.googleapis.com/x' }, 'push.dienst'], [{ adresse: 'https://192.168.7.1/x' }, 'push.dienst'], [{ adresse: 'https://fcm.googleapis.com.boese.example/' }, 'push.dienst'], [{ anlaesse: ['anderes'] }, 'fehler.eingabe'], [{ anlaesse: [] }, 'fehler.eingabe'], [{ mehr: 1 }, 'fehler.eingabe'], [{ schluessel: { ...gut.schluessel, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') } }, 'fehler.eingabe'], [{ schluessel: { ...gut.schluessel, auth: 'zu-kurz' } }, 'fehler.eingabe']]
  for (const [d, soll] of falsch) { const f = await x.setzen(a, { ...gut, ...d }); assert.deepEqual([f.status, f.json.fehler], [400, soll], JSON.stringify(d)) } assert.equal((await x.setzen({}, gut)).status, 401)
  const zweites = browser().abo(); await x.setzen(a, zweites); assert.deepEqual(await x.abos(), [{ adresse: zweites.adresse, benutzer_id: a.id, anlaesse: ['wecker'] }], 'ersetzt das dieses Geräts'); assert.equal((await anfrage(x.app, 'DELETE', '/api/v1/push/abo', { cookie: a.cookie })).status, 204); assert.deepEqual(await x.abos(), [])
  const adressen = [], sitzungen = []; for (let i = 0; i < 12; i++) { const s = await sitzungOeffnen(x.u, a.id); sitzungen.push(s); const d = browser().abo(); adressen.push(d.adresse); assert.equal((await x.setzen(s, d)).status, 200) } assert.deepEqual((await x.abos()).map(z => z.adresse), adressen.slice(2))
  // Wer die App benutzt, behält sein Abo: Es fällt das am längsten nicht erneuerte weg
  const [alt, naechstes] = await x.abos(), sitzung = (await x.q(`SELECT s.token_hash FROM push_abo p JOIN sitzung s ON s.token_hash = p.sitzung WHERE adresse = $1`, [alt.adresse]))[0].token_hash; const gemerkt = sitzungen.find(s => s.sitzung.equals(sitzung)); await x.setzen(gemerkt, { ...browser().abo(), adresse: alt.adresse }); await x.setzen(await sitzungOeffnen(x.u, a.id), browser().abo()); const da = (await x.abos()).map(z => z.adresse); assert.ok(da.includes(alt.adresse) && !da.includes(naechstes.adresse) && da.length === 10)
})

test('Abo und Anmeldung: endet mit der Sitzung; nach neuer Anmeldung gilt dasselbe Gerät neu, auch unter einem anderen Konto; keine Meldung nach Ablauf', async (t) => {
  const x = await aufbau(t), a = await schnellesKonto(x.u, 'anna'), c = await schnellesKonto(x.u, 'bert'), g = browser(); await x.setzen(a, g.abo()); assert.equal((await anfrage(x.app, 'POST', '/api/v1/abmeldung', { cookie: a.cookie })).status < 300, true); assert.deepEqual(await x.abos(), [])
  const a2 = await sitzungOeffnen(x.u, a.id); await x.setzen(a2, g.abo()); assert.equal((await x.abos())[0].benutzer_id, a.id); await x.setzen(c, g.abo()); assert.deepEqual((await x.abos()).map(z => z.benutzer_id), [c.id], 'das vorige Konto meldet dort nichts mehr')
  const k = { ...x.app.auftraege.dienste, id: 'x', einreihen: () => {}, person: c.id }, { melden } = await import('../server/push.js'), rufe = () => melden(k, { anlass: 'wecker', titel: 'x' }); assert.equal((await rufe()).gesendet, 1)
  await x.q(`UPDATE sitzung SET laeuft_ab = now() - interval '1 second' WHERE benutzer_id = $1`, [c.id]); assert.equal((await rufe()).gesendet, 0); await x.q(`UPDATE sitzung SET laeuft_ab = now() + interval '1 day' WHERE benutzer_id = $1`, [c.id]); await x.q('UPDATE benutzer SET loeschen_seit = now() WHERE id = $1', [c.id]); assert.equal((await rufe()).gesendet, 0); await x.q('UPDATE benutzer SET loeschen_seit = NULL, aktiv = false WHERE id = $1', [c.id]); assert.equal((await rufe()).gesendet, 0); assert.equal(x.n.gesehen.length, 1)
})

test('Meldung: Das Gerät liest sie, der Dienst sieht nur Verschlüsseltes und einen gültigen Ausweis; nur wer den Anlass will', async (t) => {
  const x = await aufbau(t), a = await schnellesKonto(x.u, 'anna'), c = await schnellesKonto(x.u, 'bert'), geraete = [browser(), browser('web.push.apple.com'), browser()]; await x.setzen(a, geraete[0].abo()); await x.setzen(await sitzungOeffnen(x.u, a.id), geraete[1].abo(['stille', 'wecker'])); await x.setzen(await sitzungOeffnen(x.u, a.id), geraete[2].abo(['stille'])); await x.setzen(c, browser().abo())
  x.app.auftraege.starten(); await x.app.auftraege.einreihen({ art: 'probe.meldung', person: a.id, daten: { anlass: 'wecker', titel: 'Nudeln', text: 'fertig', ziel: '#kueche/timer', thema: 'wecker-1', eilig: true, spaetestens: new Date(Date.now() + 120_000) } }); await bis(() => x.n.gesehen.length === 2); await new Promise(ok => setTimeout(ok, 50)); assert.equal(x.n.gesehen.length, 2); const zeilen = x.log.filter(z => z.includes('"ausgang":"push"')); assert.equal(zeilen.length, 2, 'jeder Abruf steht im Protokoll'); assert.ok(!geraete.some(y => x.log.join('').includes(y.pfad)) && !x.log.join('').includes('Nudeln'), 'ohne Adresse und Inhalt')
  const oeffentlich = b((await anfrage(x.app, 'GET', '/api/v1/push/schluessel', { cookie: a.cookie })).json.schluessel)
  for (const g of x.n.gesehen) {
    const geraet = geraete.find(y => y.pfad === g.url); assert.equal(g.host, geraet.host); assert.deepEqual(geraet.lesen(g.koerper), { titel: 'Nudeln', text: 'fertig', ziel: '#kueche/timer', thema: 'wecker-1' }); assert.ok(!g.koerper.includes('Nudeln'))
    assert.deepEqual([g.methode, g.kopf['content-encoding'], g.kopf.urgency, g.kopf.topic], ['POST', 'aes128gcm', 'high', 'wecker-1']); assert.ok(Number(g.kopf.ttl) > 100 && Number(g.kopf.ttl) <= 120)
    const [, kopf, inhalt, unterschrift, k] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(g.kopf.authorization), i = JSON.parse(b(inhalt).toString()); assert.equal(k, oeffentlich.toString('base64url')); assert.deepEqual(JSON.parse(b(kopf).toString()), { typ: 'JWT', alg: 'ES256' }); assert.equal(i.aud, 'https://' + geraet.host); assert.equal(i.sub, 'mailto:post@app.example'); assert.ok(i.exp * 1000 > Date.now() && i.exp * 1000 < Date.now() + 24 * 3600_000)
    assert.ok(verify('sha256', Buffer.from(`${kopf}.${inhalt}`), { key: createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: oeffentlich.subarray(1, 33).toString('base64url'), y: oeffentlich.subarray(33).toString('base64url') } }), dsaEncoding: 'ieee-p1363' }, b(unterschrift)))
  }
})

test('404 und 410 löschen das Abo; bei einer Störung bekommt nur dieses Gerät sie noch einmal, aber nie zu spät', async (t) => {
  const art = {}, x = await aufbau(t, (req, res) => { const l = art[req.url]; res.writeHead(l?.length > 1 ? l.shift() : l?.[0] ?? 201); res.end() }), a = await schnellesKonto(x.u, 'anna'), g = [browser(), browser('web.push.apple.com'), browser('updates.push.services.mozilla.com'), browser()]
  for (const y of g) await x.setzen(await sitzungOeffnen(x.u, a.id), y.abo()); art[g[0].pfad] = [410]; art[g[1].pfad] = [404]; art[g[2].pfad] = [503, 201]; const senden = (mehr = {}) => x.app.auftraege.einreihen({ art: 'probe.meldung', person: a.id, daten: { anlass: 'wecker', titel: 'x', ...mehr } }); x.app.auftraege.starten(); await senden(); await bis(async () => (await x.abos()).length === 2)
  const [z] = await bis(async () => { const l = await x.q(`SELECT * FROM auftrag WHERE art = 'kern.zustellen'`); return l.length && l }); assert.ok(Math.abs(z.faellig_am - Date.now() - 60_000) < 3000); assert.equal(x.n.gesehen.length, 4); await x.q('UPDATE auftrag SET faellig_am = now() WHERE id = $1', [z.id]); await bis(() => x.n.gesehen.length === 5); assert.equal(x.n.gesehen[4].url, g[2].pfad); assert.equal(g[2].lesen(x.n.gesehen[4].koerper).titel, 'x')
  await bis(async () => (await x.q(`SELECT 1 FROM auftrag WHERE id = $1 AND stand = 'fertig'`, [z.id])).length); const n = x.n.gesehen.length; await senden({ spaetestens: new Date(Date.now() - 1000) }); await bis(async () => !(await x.q(`SELECT 1 FROM auftrag WHERE art = 'probe.meldung' AND stand <> 'fertig'`)).length); assert.equal(x.n.gesehen.length, n, 'zu spät: entfällt')
  art[g[2].pfad] = [500]; await senden({ spaetestens: new Date(Date.now() + 1000) }); const [s] = await bis(async () => { const l = await x.q(`SELECT * FROM auftrag WHERE art = 'kern.zustellen' AND stand = 'offen'`); return l.length && l }); await new Promise(ok => setTimeout(ok, 1100)); const m = x.n.gesehen.length; await x.q('UPDATE auftrag SET faellig_am = now() WHERE id = $1', [s.id]); await bis(async () => (await x.q(`SELECT 1 FROM auftrag WHERE id = $1 AND stand = 'fertig'`, [s.id])).length); assert.equal(x.n.gesehen.length, m)
})

test('Aus einem schweren Auftrag geht eine Meldung denselben Weg; falsche Anlässe und Ziele fallen auf', async (t) => {
  const x = await aufbau(t), a = await schnellesKonto(x.u, 'anna'); x.app.auftraege.starten(); const id = await x.app.auftraege.einreihen({ art: 'probe.schwer', person: a.id, daten: { was: 'melden' } }); const [z] = await bis(async () => { const l = await x.q(`SELECT * FROM auftrag WHERE id = $1 AND beendet_am IS NOT NULL`, [id]); return l.length && l }); assert.deepEqual([z.stand, z.ergebnis], ['fertig', { gesendet: 0, weg: 0, spaeter: 0, abgelehnt: 0 }])
  const { melden } = await import('../server/push.js'), k = { ...x.app.auftraege.dienste, person: a.id }; await assert.rejects(melden(k, { anlass: 'nix', titel: 'x' }), /Anlass/); await assert.rejects(melden(k, { anlass: 'wecker', titel: 'x', ziel: 'https://boese.example' }), /ziel oder thema/); await assert.rejects(melden(k, { anlass: 'wecker', titel: 'x', thema: 'mit Leerzeichen' }), /ziel oder thema/)
})

test('Neues Passwort und neuer zweiter Faktor: Das Gerät behält sein Abo, andere Geräte verlieren ihres', async (t) => {
  const x = await aufbau(t), chef = await adminCookie(x.app), a = await konto(x.app, chef, 'anna'), g = browser(); await x.setzen(a, g.abo(['stille'])); await x.q(`UPDATE push_abo SET erneuert_am = '2026-01-01'`); const zeile = () => x.q('SELECT adresse, anlaesse, erneuert_am, p256dh, auth FROM push_abo WHERE adresse = $1', [g.abo().adresse]), vorher = await zeile(); await x.setzen(await sitzungOeffnen(x.u, a.id), browser().abo()); assert.equal((await x.abos()).length, 2)
  const r = await anfrage(x.app, 'POST', '/api/v1/ich/passwort', { cookie: a.cookie, daten: { alt: 'Eigenes-Passwort-3', neu: 'Eigenes-Passwort-4' }, roh: true }); assert.equal(r.status, 200, r.body); assert.deepEqual((await x.abos()).map(z => z.adresse), [g.abo().adresse]); const neu = await totpEinrichten(x.app, r.cookie, 'Eigenes-Passwort-4'); assert.deepEqual((await x.abos()).map(z => z.adresse), [g.abo().adresse]); assert.deepEqual(await zeile(), vorher)
  assert.equal((await anfrage(x.app, 'POST', '/api/v1/abmeldung', { cookie: neu.cookie })).status < 300, true); assert.deepEqual(await x.abos(), [], 'es hängt an der neuen Sitzung')
})

test('Lehnt der Push-Dienst dreimal in Folge ab, ist das Abo wertlos und weg; eine Zustellung dazwischen beginnt neu. Nicht vorgemerkte Wiederholungen stellen nichts doppelt zu', async (t) => {
  let status = 403; const x = await aufbau(t, (req, res) => { res.writeHead(status); res.end() }), a = await schnellesKonto(x.u, 'anna'); await x.setzen(a, browser().abo()); const { melden, ARTEN, PUSH } = await import('../server/push.js'), k = { ...x.app.auftraege.dienste, person: a.id, id: 'x', einreihen: async () => { throw Object.assign(new Error('weg'), { code: 'ECONNRESET' }) } }, rufe = () => melden(k, { anlass: 'wecker', titel: 'x' })
  for (const s of [403, 401, 201, 400, 403]) { status = s; await rufe() } assert.equal((await x.abos()).length, 1); status = 413; assert.equal((await rufe()).abgelehnt, 1); assert.equal((await x.abos()).length, 1); status = 503; assert.equal((await rufe()).spaeter, 1, 'kein Fehler nach außen'); const da = (await x.abos())[0].adresse; await x.setzen(a, { ...browser().abo(), adresse: da }); assert.equal((await x.q('SELECT abgelehnt FROM push_abo'))[0].abgelehnt, 0, 'erneuert beginnt neu'); status = 403; await rufe(); await rufe(); assert.equal((await rufe()).abgelehnt, 1); assert.deepEqual(await x.abos(), []); assert.equal(PUSH.abgelehnt, 3)
  assert.deepEqual([ARTEN['kern.zustellen'].platz, ARTEN['kern.zustellen'].wiederholen], ['meldung', 2])
})

test('Eine Störung der Datenbank nach dem Senden stellt keinem Gerät etwas doppelt zu; antwortet der Dienst weiter nicht, wartet nur die Wiederholung', async (t) => {
  let status = 201; const x = await aufbau(t, (req, res) => { res.writeHead(status, { 'content-encoding': 'gzip', 'content-length': 0 }); res.end() }), a = await schnellesKonto(x.u, 'anna'), { melden } = await import('../server/push.js'); await x.setzen(a, browser().abo()); await x.q('UPDATE push_abo SET abgelehnt = 1')
  const pool = new Proxy(x.u.pool, { get: (z, k) => k === 'query' ? (...w) => (/^(UPDATE|DELETE|WITH)/.test(w[0]) && /push_abo/.test(w[0]) ? Promise.reject(Object.assign(new Error('weg'), { code: 'ECONNRESET' })) : z.query(.../** @type {[any]} */ (w))) : typeof z[k] === 'function' ? z[k].bind(z) : z[k] }), k = { ...x.app.auftraege.dienste, pool, person: a.id, id: 'x' }
  for (const [s, art] of [[201, 'gesendet'], [410, 'weg'], [403, 'abgelehnt']]) { status = s; assert.equal((await melden(k, { anlass: 'wecker', titel: 'x' }))[art], 1, String(s)) }
  status = 503; const id = await x.app.auftraege.einreihen({ art: 'kern.zustellen', person: a.id, daten: { abo: (await x.q('SELECT id FROM push_abo'))[0].id, nachricht: { titel: 'x' } } }); x.app.auftraege.starten(); const [z] = await bis(async () => { const l = await x.q('SELECT * FROM auftrag WHERE id = $1 AND versuche = 1', [id]); return l.length && l }); assert.equal(z.stand, 'offen')
})
