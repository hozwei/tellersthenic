// Der Weg nach draußen (kern/server/ausgang.js) an einem eigenen https-Server: was er ablehnt, bevor eine Verbindung entsteht, Umleitungen, Größen, Fristen, Pausen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { Ausgang, PAUSE, zieleLesen } from '../server/ausgang.js'
import { EinstellungsFehler, lesen } from '../server/einstellungen.js'
import { Fehler } from '../server/hilfen.js'
import { MARKE } from '../../marke.js'
import { netz } from './netz.js'
import { fach } from './probe/server/fach.js'

const ENV = { APP_URL: 'https://app.example', APP_GEHEIM_SCHLUESSEL: 'x'.repeat(32) }
const gut = (req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<p>gut</p>') }
async function aufbau(t, antwort = gut, env = {}, mehr = {}) {
  const n = await netz(t, antwort), log = [], schreiben = (a) => { log.push(a) }
  const a = new Ausgang(lesen({ ...ENV, ...env }, fach), zieleLesen(fach.ziele), { log: { info: schreiben, warn: schreiben }, ...n.mehr, ...mehr })
  const ruf = (ziel, url, x = {}) => a.abrufen(ziel, { url, person: 'p1', ...x }).then(r => r, e => e.schluessel ?? e)
  return { ...n, a, log, ruf }
}

test('Abruf: Kennung mit Kontakt, keine Cookies, kein Referer; Status und Inhalt kommen zurück, auch bei 404', async (t) => {
  const x = await aufbau(t, (req, res) => { res.writeHead(req.url === '/weg' ? 404 : 200, { 'set-cookie': 'a=b' }); res.end(req.method + ' ' + req.url) }, { APP_KONTAKT: 'post@app.example' })
  const r = await x.ruf('fest', 'https://dienst.example/pfad?geheim=1', { kopf: { accept: 'application/json' } }); assert.equal(r.status, 200); assert.equal(r.daten.toString(), 'GET /pfad?geheim=1')
  assert.equal((await x.ruf('fest', 'https://dienst.example/weg')).status, 404); assert.equal((await x.ruf('fest', 'https://a.unter.example/', { methode: 'POST', koerper: 'äh' })).daten.toString(), 'POST /'); assert.equal(x.gesehen[2].koerper.toString(), 'äh'); assert.equal(x.gesehen[2].kopf['content-length'], '3')
  for (const g of x.gesehen) { assert.match(g.kopf['user-agent'], new RegExp(`^${MARKE.name}/\\d+\\.\\d+\\.\\d+\\S* \\(post@app\\.example\\)$`)); assert.equal(g.kopf.cookie, undefined); assert.equal(g.kopf.referer, undefined) }
  await assert.rejects(x.a.abrufen('fest', { url: 'https://dienst.example/', kopf: { Cookie: 'x' } }), /setzt der Ausgang/); await assert.rejects(x.a.abrufen('nix', { url: 'https://dienst.example/' }), /unbekanntes Ziel/)
  // Ins Protokoll kommt weder Adresse noch Inhalt
  assert.deepEqual(Object.keys(x.log[0]), ['ausgang', 'auftrag', 'status', 'ms', 'byte']); assert.ok(!/geheim|dienst\.example/.test(JSON.stringify(x.log))); assert.deepEqual([x.log[0].status, x.log[0].byte], [200, 18])
})

test('Vor jeder Verbindung abgelehnt: Ziffern statt Namen, http, andere Ports, Zugangsdaten, fremde Namen, die eigene Adresse', async (t) => {
  const x = await aufbau(t); x.namen['app.example'] = '93.184.216.99'
  const falsch = ['http://offen.example/', 'https://offen.example:8443/', 'https://ich:pw@offen.example/', 'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://127.1/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://localhost/', 'https://nas/', 'https://app.example/', 'https://app.example./', 'https://APP.example/', 'ftp://offen.example/', 'file:///etc/passwd', 'offen.example', '']
  for (const u of falsch) assert.equal(await x.ruf('offen', u), 'ausgang.adresse', u)
  for (const u of ['https://offen.example/', 'https://dienst.example.boese.example/', 'https://boesedienst.example/', 'https://unter.example/', 'https://.unter.example/', 'https://xunter.example/']) assert.equal(await x.ruf('fest', u), 'ausgang.adresse', u)
  assert.deepEqual([x.gesehen, x.gefragt], [[], []], 'nichts gefragt, nichts geschickt')
  assert.equal((await x.ruf('offen', 'https://offen.example./')).status, 200, 'Punkt am Ende ist derselbe Name'); assert.equal(x.gesehen[0].host, 'offen.example')
  assert.deepEqual(['https://fcm.googleapis.com/fcm/send/a', 'https://wns2-x.notify.windows.com/w/?token=a', 'https://boese.example/', 'http://fcm.googleapis.com/', 'https://fcm.googleapis.com:444/'].map(u => x.a.erlaubt('push', u)), [true, true, false, false, false])
})

test('Private Adressen: Geprüft wird jede, zu der ein Name auflöst, auch in IPv6 eingebettete und Netze des Betreibers', async (t) => {
  const x = await aufbau(t, gut, { APP_AUSGANG_GESPERRT: '93.184.217.0/24, 2a00:1::/32' }), privat = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.7.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.0.1',
    '::1', '::', '::ffff:192.168.7.1', '::ffff:8.8.8.8', '::127.0.0.1', '64:ff9b::a00:1', '64:ff9b:1::1', '100::1', 'fec0::1', '::ffff:0:192.168.7.1', '3fff::1', '5f00::1', '4000::1', '2002:a00:1::', '2001:0:1::', 'fe80::1', 'fe80::1%eth0', 'fd00::1', 'ff02::1', '93.184.217.5', '2a00:1:2::3']
  for (const p of privat) { x.namen['boese.example'] = p; assert.equal(await x.ruf('offen', 'https://boese.example/', { person: p }), 'ausgang.adresse', p) }
  // Eine einzige genügt, gleich an welcher Stelle; die eigene Adresse der App zählt auch unter fremdem Namen
  x.namen['boese.example'] = ['93.184.216.9', '10.0.0.1']; assert.equal(await x.ruf('offen', 'https://boese.example/'), 'ausgang.adresse')
  const y = await aufbau(t); y.namen['app.example'] = y.namen['boese.example'] = '93.184.216.99'; assert.equal(await y.ruf('offen', 'https://boese.example/'), 'ausgang.adresse')
  for (const p of ['8.8.8.8', '93.184.216.9', '172.32.0.1', '2a00:1450:4001::1', '2001:4860:4860::8888']) { x.namen['offen.example'] = p; assert.equal((await x.ruf('offen', 'https://offen.example/', { person: p })).status, 200, p) }
  assert.equal(x.gesehen.length, 5); assert.equal(await x.ruf('offen', 'https://gibtsnicht.example/'), 'ausgang.adresse', 'verrät nicht, ob es den Namen gibt')
})

test('Ein Name, der beim zweiten Nachschlagen ins Heimnetz zeigt, hilft nicht: Verbunden wird mit der geprüften Adresse, gefragt nur einmal', async (t) => {
  let n = 0
  const ziele = [], x = await aufbau(t, gut); x.namen['wechsel.example'] = () => (n++ ? '10.0.0.1' : '93.184.216.3'); x.namen['app.example'] = '1.2.3.4'
  const a = new Ausgang(lesen(ENV, fach), zieleLesen(fach.ziele), { ...x.mehr, leitung: (adresse) => { ziele.push(adresse); return x.mehr.leitung() } })
  const r = await a.abrufen('offen', { url: 'https://wechsel.example/', person: 'p' }).catch(e => e); assert.deepEqual([n, ziele], [1, ['93.184.216.3']]); assert.equal(r.schluessel, 'ausgang.nicht_erreichbar', 'Zertifikat nennt den Namen nicht'); assert.equal(await a.abrufen('offen', { url: 'https://wechsel.example/', person: 'p' }).catch(e => e.schluessel), 'ausgang.adresse')
})

test('Umleitungen: jede neu geprüft, höchstens drei, nie nach einem POST, eigene Kopfzeilen nur an denselben Dienst', async (t) => {
  const zu = { '/heim': 'https://boese.example/', '/ziffern': 'https://192.168.7.1/', '/http': 'http://offen.example/', '/weiter': 'https://zweite.example/gut', '/selbst': '/gut', '/1': '/2', '/2': '/3', '/3': '/gut', '/0': '/1', '/kreis': '/kreis', '/unsinn': 'https://[' }
  const x = await aufbau(t, (req, res) => { if (zu[req.url]) { res.writeHead(302, { location: zu[req.url] }); res.end() } else gut(req, res) }); x.namen['boese.example'] = '192.168.7.10'
  for (const [p, soll] of [['/heim', 'ausgang.adresse'], ['/ziffern', 'ausgang.adresse'], ['/http', 'ausgang.adresse'], ['/kreis', 'ausgang.umleitung'], ['/unsinn', 'ausgang.umleitung'], ['/0', 'ausgang.umleitung'], ['/1', 200], ['/weiter', 200], ['/selbst', 200]]) { const r = await x.ruf('offen', 'https://offen.example' + p, { person: p }); assert.equal(r.status ?? r, soll, p) }
  assert.ok(x.gesehen.every(g => ['offen.example', 'zweite.example'].includes(g.host)))
  zu['/fremd'] = 'https://offen.example/'; assert.equal(await x.ruf('fest', 'https://dienst.example/fremd'), 'ausgang.adresse', 'bei festen Zielen nur die erlaubten Namen'); assert.equal(await x.ruf('fest', 'https://dienst.example/selbst', { methode: 'POST', koerper: 'x' }), 'ausgang.umleitung')
  zu['/anderer'] = 'https://a.unter.example/gut'; x.gesehen.length = 0; const kopf = { authorization: 'geheim', accept: 'text/html' }; await x.ruf('fest', 'https://dienst.example/anderer', { kopf }); await x.ruf('fest', 'https://dienst.example/selbst', { kopf }); assert.deepEqual(x.gesehen.map(g => [g.kopf.authorization, g.kopf.accept]), [['geheim', 'text/html'], [undefined, 'text/html'], ['geheim', 'text/html'], ['geheim', 'text/html']])
})

test('Zu groß, falscher Inhalt, gepackte Bombe: abgebrochen, ohne alles zu lesen', async (t) => {
  let geschickt = 0
  const x = await aufbau(t, (req, res) => {
    const html = { 'content-type': 'text/html' }
    if (req.url === '/angesagt') { res.writeHead(200, { ...html, 'content-length': 5000 }); res.end('x'.repeat(5000)) } else if (req.url === '/strom') { res.writeHead(200, html); const weiter = () => { while (!res.destroyed && geschickt < 5e7) { geschickt += 65536; if (!res.write('x'.repeat(65536))) return res.once('drain', weiter) } res.end() }; weiter() } else if (req.url === '/bombe') { res.writeHead(200, { ...html, 'content-encoding': 'gzip' }); res.end(zlib.gzipSync(Buffer.alloc(1e7))) } else if (req.url === '/bild') { res.writeHead(200, { 'content-type': 'image/png' }); res.end('x') } else if (req.url === '/seltsam') { res.writeHead(200, { ...html, 'content-encoding': 'zstd' }); res.end('x') } else if (req.url === '/br') { res.writeHead(200, { ...html, 'content-encoding': 'br' }); res.end(zlib.brotliCompressSync('ausgepackt')) } else if (req.url === '/kaputt') { res.writeHead(200, { ...html, 'content-encoding': 'gzip' }); res.end('kein gzip') } else if (req.url === '/ab') { res.writeHead(200, { ...html, 'content-length': 100 }); res.write('halb'); setTimeout(() => res.destroy(), 20) } else gut(req, res)
  })
  for (const [p, soll] of [['/angesagt', 'ausgang.zu_gross'], ['/strom', 'ausgang.zu_gross'], ['/bombe', 'ausgang.zu_gross'], ['/bild', 'ausgang.inhalt'], ['/seltsam', 'ausgang.inhalt'], ['/kaputt', 'ausgang.nicht_erreichbar'], ['/ab', 'ausgang.nicht_erreichbar']]) assert.equal(await x.ruf('offen', 'https://offen.example' + p, { person: p }), soll, p)
  assert.ok(geschickt < 1e7, 'geschickt: ' + geschickt); assert.equal((await x.ruf('offen', 'https://offen.example/br')).daten.toString(), 'ausgepackt')
})

test('Zu langsam: Frist für alles zusammen, beim Strom nur ohne neue Daten; Abbruch von außen', async (t) => {
  const x = await aufbau(t, (req, res) => { if (req.url === '/stumm') return; res.writeHead(200); let n = 0; const id = setInterval(() => { if (res.destroyed || ++n > 8) { clearInterval(id); res.end() } else res.write('x') }, 200) })
  const zeit = async (fn) => { const t0 = performance.now(), r = await fn(); return [r, performance.now() - t0] }
  for (const p of ['/stumm', '/tropft']) { const [r, ms] = await zeit(() => x.ruf('fest', 'https://dienst.example' + p)); assert.equal(r, 'ausgang.zu_langsam', p); assert.ok(ms < 1500, p + ms) }
  let text = ''; const r = await x.a.strom('strom', { url: 'https://dienst.example/tropft' }, async (s, a) => { assert.equal(a.status, 200); for await (const d of s) text += d }); assert.deepEqual([r.status, text], [200, 'xxxxxxxx'], 'länger als eine Sekunde, aber nie so lange still')
  assert.equal((await x.a.strom('strom', { url: 'https://dienst.example/stumm' }, async () => {}).catch(e => e)).schluessel, 'ausgang.zu_langsam')
  const ab = new AbortController(); setTimeout(() => ab.abort(), 100); const [e, ms] = await zeit(() => x.ruf('fest', 'https://dienst.example/stumm', { signal: ab.signal })); assert.equal(e, 'ausgang.abgebrochen'); assert.ok(ms < 600)
  await assert.rejects(x.a.strom('strom', { url: 'https://dienst.example/tropft' }, async () => { throw new Error('beim Verarbeiten') }), /beim Verarbeiten/)
})

test('Pause nach fünf Fehlern in Folge, je Ziel oder je Name; eine gute Antwort beendet die Reihe', async (t) => {
  let art = 500, zeit = 1e12
  const x = await aufbau(t, (req, res) => { if (art === 'weg') return res.destroy(); res.writeHead(art, { 'content-type': 'text/html' }); res.end() }, {}, { uhr: () => zeit }), ruf = async (ziel, host) => { const r = await x.ruf(ziel, `https://${host}/`, { person: 'p' + zeit++ }); return r.status ?? r }
  for (const a of [500, 429, 'weg', 503]) { art = a; await ruf('fest', 'dienst.example') } art = 200; assert.equal(await ruf('fest', 'dienst.example'), 200)
  art = 404; for (let i = 0; i < 6; i++) assert.equal(await ruf('fest', 'dienst.example'), 404, 'ein Fehler der Anfrage zählt nicht')
  art = 500; for (let i = 0; i < 5; i++) assert.equal(await ruf('fest', 'dienst.example'), 500); const n = x.gesehen.length
  assert.equal(await ruf('fest', 'a.unter.example'), 'ausgang.pause', 'gilt für das ganze Ziel'); assert.equal(x.gesehen.length, n); zeit += PAUSE.minuten * 60_000
  assert.equal(await ruf('fest', 'dienst.example'), 500); assert.equal(await ruf('fest', 'dienst.example'), 'ausgang.pause', 'die Reihe geht weiter'); zeit += PAUSE.minuten * 60_000; art = 200; assert.equal(await ruf('fest', 'dienst.example'), 200); art = 500; assert.equal(await ruf('fest', 'dienst.example'), 500); assert.equal(await ruf('fest', 'dienst.example'), 500)
  // Offene Ziele und Push: Ein kaputter Dienst hält die anderen nicht auf
  for (const [ziel, a, b] of [['offen', 'offen.example', 'zweite.example'], ['push', 'fcm.googleapis.com', 'web.push.apple.com']]) { for (let i = 0; i < 5; i++) await ruf(ziel, a); assert.equal(await ruf(ziel, a), 'ausgang.pause'); assert.equal(await ruf(ziel, b), 500) }
  assert.equal(await ruf('offen', 'boese.example'), 'ausgang.adresse')
})

test('Anteil je Person und für alle zusammen; abgelehnte Adressen zählen, sobald nachgeschlagen wird', async (t) => {
  let zeit = 1e12
  const x = await aufbau(t, gut, {}, { uhr: () => zeit }), ruf = async (person) => { const r = await x.ruf('offen', 'https://offen.example/', { person }); return r.status ?? r }
  x.namen['boese.example'] = '10.0.0.1'; for (let i = 0; i < 5; i++) assert.equal(await x.ruf('offen', 'https://boese.example/', { person: 'a' }), 'ausgang.adresse')
  for (let i = 0; i < 15; i++) assert.equal(await ruf('a'), 200); assert.equal(await ruf('a'), 'ausgang.zu_viele'); assert.equal(await ruf('b'), 200); zeit += 3600_001; assert.equal(await ruf('a'), 200)
  await assert.rejects(x.a.abrufen('offen', { url: 'https://offen.example/' }), /person fehlt/)
  const viele = await Promise.all(Array.from({ length: 501 }, () => x.ruf('fest', 'https://dienst.example/'))); assert.equal(viele.filter(r => r === 'ausgang.zu_viele').length, 1)
})

test('Ziele aus der Umgebung: http und Heimnetz erlaubt, aber nur genau diese Adresse; ohne Angabe aus', async (t) => {
  const zu = { '/fort': 'http://127.0.0.1:1/', '/da': '/gut' }, ohne = await aufbau(t, (req, res) => { if (zu[req.url]) { res.writeHead(307, { location: zu[req.url] }); res.end() } else gut(req, res) }); assert.equal(ohne.a.an('eigen'), false); assert.equal(await ohne.ruf('eigen', '/'), 'ausgang.aus'); assert.equal(ohne.a.an('fest'), true)
  const e = lesen({ ...ENV, APP_PROBE_URL: `http://127.0.0.1:${ohne.klar}/basis` }, fach), a = new Ausgang(e, zieleLesen(fach.ziele)), ruf = (url) => a.abrufen('eigen', { url }).then(r => r.status, f => f.schluessel); assert.equal(a.an('eigen'), true)
  assert.deepEqual([await ruf('/v1/x?y=1'), await ruf(`http://127.0.0.1:${ohne.klar}/da`), await ruf('http://127.0.0.1:1/'), await ruf('/fort'), await ruf('//boese.example/')], [200, 200, 'ausgang.adresse', 200, 200]); assert.deepEqual(ohne.gesehen.map(g => g.url), ['/basis/v1/x?y=1', '/da', '/gut', '/basis/fort', '/basis//boese.example/'], 'der Pfad des Betreibers gilt')
  assert.equal(await ruf(`http://127.0.0.1:${ohne.klar}/fort`), 'ausgang.adresse')
})

test('Einstellungen: Kontakt, gesperrte Netze und Adressen brechen den Start ab, wenn sie falsch sind', () => {
  const l = (x) => lesen({ ...ENV, ...x }, fach); assert.deepEqual(l({}).ausgang, { kontakt: MARKE.quelle, gesperrt: [], adressen: {} }); assert.deepEqual(l({ APP_KONTAKT: 'a@b.de', APP_AUSGANG_GESPERRT: '2a00::/16,1.2.3.4', APP_PROBE_URL: 'http://ki:8080' }).ausgang, { kontakt: 'a@b.de', gesperrt: ['2a00::/16', '1.2.3.4'], adressen: { eigen: 'http://ki:8080/' } })
  for (const [x, m] of [[{ APP_KONTAKT: 'ich' }, /APP_KONTAKT/], [{ APP_KONTAKT: 'a@b.de\r\nX: y' }, /APP_KONTAKT/], [{ APP_KONTAKT: 'http://a.de' }, /APP_KONTAKT/], [{ APP_KONTAKT: '😀@x.de' }, /APP_KONTAKT/], [{ APP_KONTAKT: 'https://x.de/€' }, /APP_KONTAKT/], [{ APP_KONTAKT: 'https://x.de/\u0001' }, /APP_KONTAKT/], [{ APP_AUSGANG_GESPERRT: 'alles' }, /APP_AUSGANG_GESPERRT.*alles/], [{ APP_AUSGANG_GESPERRT: '10.0.0.0/33' }, /GESPERRT/], [{ APP_AUSGANG_GESPERRT: '10.0.0.0/8/8' }, /GESPERRT/], [{ APP_AUSGANG_GESPERRT: '::/0' }, /GESPERRT/], [{ APP_PROBE_URL: 'http://ki/basis?version=1' }, /ohne Benutzername, Passwort, \? und #/], [{ APP_PROBE_URL: 'http://ki/#x' }, /APP_PROBE_URL/], [{ APP_PROBE_URL: 'http://ki/basis?' }, /APP_PROBE_URL/], [{ APP_PROBE_URL: 'http://ki/basis#' }, /APP_PROBE_URL/], [{ APP_PROBE_URL: 'ki' }, /APP_PROBE_URL/], [{ APP_PROBE_URL: 'http://a:b@ki' }, /ohne Benutzername/], [{ APP_PROBE_URL: 'file:///x' }, /APP_PROBE_URL/]]) assert.throws(() => l(x), (e) => e instanceof EinstellungsFehler && m.test(e.message), JSON.stringify(x))
})

test('Strom: Ein Fehler oder Abbruch, bevor das erste Stück gelesen ist, beendet nur den Abruf, nie den Server; langsames Verarbeiten zählt nicht als Stille', async (t) => {
  const x = await aufbau(t, (req, res) => {
    if (req.url === '/kaputt') { res.writeHead(200, { 'content-encoding': 'gzip' }); res.end('kein gzip') } else if (req.url.startsWith('/haengt')) { res.writeHead(200, req.url === '/haengt-klar' ? {} : { 'content-encoding': 'gzip' }); res.write(zlib.gzipSync('x'.repeat(500)).subarray(0, 12)) } else if (req.url === '/leer') { res.writeHead(204, { 'content-encoding': 'gzip' }); res.end() } else { res.writeHead(200); for (let i = 0; i < 3; i++) res.write('x'.repeat(40_000)); res.end() }
  }), warte = (ms) => new Promise(ok => setTimeout(ok, ms)), spaet = (pfad, mehr = {}, vorher = 300) => x.a.strom('strom', { url: 'https://dienst.example' + pfad, ...mehr }, async (s) => { await warte(vorher); for await (const d of s) void d }).then(r => r.status, e => e.schluessel ?? e)
  assert.equal(await spaet('/kaputt'), 'ausgang.nicht_erreichbar'); assert.equal(await spaet('/haengt'), 'ausgang.zu_langsam'); for (const p of ['/haengt', '/haengt-klar']) { const ab = new AbortController(); setTimeout(() => ab.abort(), 100); assert.equal(await spaet(p, { signal: ab.signal }), 'ausgang.abgebrochen', p) } assert.equal(await spaet('/leer'), 204)
  let n = 0; assert.equal((await x.a.strom('strom', { url: 'https://dienst.example/viel' }, async (s) => { for await (const d of s) { n += d.length; await warte(1100) } })).status, 200); assert.equal(n, 120_000)
})

test('Nie ohne Ende: Protokollwechsel, stummer Namensdienst, angesagte Größe ohne Inhalt; je Abruf eine eigene Verbindung', async (t) => {
  const x = await aufbau(t, (req, res) => { if (req.url === '/101') { res.writeHead(101, { connection: 'upgrade', upgrade: 'x' }); res.end() } else if (req.url === '/riesig') { res.writeHead(200, { 'content-type': 'text/html', 'content-length': 5000 }); res.flushHeaders() } else gut(req, res) }), t0 = performance.now()
  assert.equal(await x.ruf('offen', 'https://offen.example/101'), 'ausgang.nicht_erreichbar'); assert.equal(await x.ruf('offen', 'https://offen.example/riesig'), 'ausgang.zu_gross'); assert.ok(performance.now() - t0 < 800, 'ohne auf die Frist zu warten')
  const stumm = await aufbau(t, gut, {}, { aufloesen: () => new Promise(() => {}) }); assert.equal(await stumm.ruf('offen', 'https://offen.example/'), 'ausgang.zu_langsam'); const vorher = x.verbindungen(); for (let i = 0; i < 3; i++) await x.ruf('fest', 'https://dienst.example/'); assert.equal(x.verbindungen() - vorher, 3)
})

test('Namen: Jeder Fehler beim Nachschlagen klingt bei offenen Zielen wie ein Name im Heimnetz und zählt nicht; ohne eigene Adresse gelten die letzten', async (t) => {
  let zeit = 1e12, code = null, eigen = '93.184.216.3'; const x = await netz(t, gut), a = new Ausgang(lesen(ENV, fach), zieleLesen(fach.ziele), { ...x.mehr, uhr: () => zeit, aufloesen: async (n) => { if (n === 'app.example') { if (!eigen) throw new Error('weg'); return [{ address: eigen, family: 4 }] } if (code) throw Object.assign(new Error('x'), { code }); return x.mehr.aufloesen(n) } }), ruf = (n, i = 'p') => a.abrufen(n === 'dienst' ? 'fest' : 'offen', { url: `https://${n}.example/`, person: i }).then(r => r.status, e => e.schluessel)
  let i = 0; for (code of ['ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'EAI_FAIL', 'ESERVFAIL', 'EAI_NODATA']) assert.equal(await ruf('zweite', 'q' + i++), 'ausgang.adresse', code); for (code of ['ENOTFOUND', 'ESERVFAIL']) assert.equal(await ruf('dienst'), 'ausgang.nicht_erreichbar'); code = null; assert.equal(await ruf('zweite'), 200)
  assert.equal(await ruf('offen'), 'ausgang.adresse', 'offen.example zeigt auf die App selbst'); zeit += 120_000; eigen = null; assert.equal(await ruf('offen'), 'ausgang.adresse', 'ihr Name löst gerade nicht auf'); zeit += 120_000; eigen = '93.184.216.4'; assert.equal(await ruf('offen'), 200)
})

test('Pause gilt auch für den Namen, zu dem eine Umleitung führt', async (t) => {
  const x = await aufbau(t, (req, res) => { if (req.headers.host === 'offen.example') { res.writeHead(302, { location: 'https://zweite.example/' }); res.end() } else { res.writeHead(500); res.end() } }); for (let i = 0; i < 5; i++) assert.equal((await x.ruf('offen', 'https://offen.example/')).status, 500); const n = x.gesehen.filter(g => g.host === 'zweite.example').length; assert.equal(await x.ruf('offen', 'https://offen.example/'), 'ausgang.pause'); assert.equal(await x.ruf('offen', 'https://zweite.example/'), 'ausgang.pause'); assert.equal(x.gesehen.filter(g => g.host === 'zweite.example').length, n)
})

test('Die eigene Adresse bleibt gesperrt, auch wenn ihr Name langsam oder gar nicht auflöst; feste Ziele warten nie darauf', async (t) => {
  const n = await netz(t, gut); let zeit = 1e12, wie = { ms: 300, adresse: '93.184.216.3' }, fragen = 0
  const neu = () => new Ausgang(lesen(ENV, fach), zieleLesen(fach.ziele), { ...n.mehr, uhr: () => zeit, aufloesen: async (name) => { if (name !== 'app.example') return n.mehr.aufloesen(name); fragen++; const w = wie; await new Promise(ok => setTimeout(ok, w.ms)); if (!w.adresse) throw Object.assign(new Error('stumm'), { code: w.code }); return [{ address: w.adresse, family: 4 }] } })
  const ruf = (a, name = 'offen') => a.abrufen(name === 'dienst' ? 'fest' : 'offen', { url: `https://${name}.example/`, person: 'p' }).then(r => r.status, e => e.schluessel); let a = neu()
  assert.deepEqual(await Promise.all([ruf(a), ruf(a), ruf(a, 'zweite')]), ['ausgang.adresse', 'ausgang.adresse', 200]); assert.equal(fragen, 1, 'eine Frage für alle')
  // Noch nie beantwortet: Offene Ziele gehen nicht, die späte Antwort gilt danach
  a = neu(); wie = { ms: 1300, adresse: '93.184.216.3' }; assert.equal(await ruf(a), 'ausgang.zu_langsam'); assert.equal(await ruf(a, 'dienst'), 200); await new Promise(ok => setTimeout(ok, 500)); assert.equal(await ruf(a), 'ausgang.adresse'); assert.equal(await ruf(a, 'zweite'), 200)
  // Bekannt, jetzt stumm: Es gelten die letzten, auch nach der Merkzeit
  zeit += 120_000; wie = { ms: 0, code: 'ESERVFAIL' }; assert.equal(await ruf(a), 'ausgang.adresse'); assert.equal(await ruf(a, 'zweite'), 200)
  a = neu(); assert.equal(await ruf(a, 'zweite'), 'ausgang.nicht_erreichbar', 'unbekannt'); a = neu(); wie = { ms: 0, code: 'ENOTFOUND' }; assert.equal(await ruf(a, 'zweite'), 200, 'den Namen gibt es nicht')
  const v6 = new Ausgang(lesen({ ...ENV, APP_URL: 'https://[2a00:1450::5]' }, fach), zieleLesen(fach.ziele), n.mehr); n.namen['boese.example'] = '2a00:1450::5'; assert.equal(await ruf(v6, 'boese'), 'ausgang.adresse')
})

test('Was beim Verarbeiten scheitert, bleibt sein eigener Fehler, auch nach der Frist, und zählt nicht für die Pause', async (t) => {
  const x = await aufbau(t); for (let i = 0; i < 6; i++) { const e = await x.a.strom('strom', { url: 'https://dienst.example/' }, async (s) => { for await (const d of s) void d; if (!i) await new Promise(ok => setTimeout(ok, 1200)); throw new Fehler(422, 'eigener') }).catch(e => e); assert.equal(e.schluessel, 'eigener') }
})

test('Leere Antwort, die sich gepackt nennt, ist leer: mit jedem Status, mit und ohne Länge', async (t) => {
  const x = await aufbau(t, (req, res) => { const [, status, art, laenge] = req.url.split('/'); res.writeHead(Number(status), { 'content-type': 'text/html', 'content-encoding': art, ...(laenge ? { 'content-length': 0 } : {}) }); if (!laenge) res.flushHeaders(); res.end() })
  for (const p of ['200/gzip/0', '201/gzip/0', '404/br/0', '410/gzip/0', '200/gzip/', '200/br/', '204/gzip/']) { const r = await x.ruf('fest', 'https://dienst.example/' + p); assert.deepEqual([r.status, r.daten?.length], [Number(p.slice(0, 3)), 0], p) }
})
