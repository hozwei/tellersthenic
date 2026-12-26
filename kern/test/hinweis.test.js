// Hinweise: Wer einen sieht und wer ihn erledigen kann, kommt aus einer Regel. Was sie nennen, solange es etwas zu beenden gibt, und dass ein
// Eindringling keinen verschwinden lässt, weder durch Abmelden noch durch weitere Anmeldungen, am selben Gerät oder an einem anderen.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { umgebung, anfrage, adminCookie, bereichSetzen, cookieHeisst, neueId, schnellesKonto, sitzungOeffnen, stroemeAbgleichen, totpCode, totpEinrichten } from './hilfe.js'
import { KONTEN, anbieter, anbieterEnv, anmeldungUeber } from './anbieter.js'
import { tokenHash } from '../server/hilfen.js'
import { kontoLoeschen } from '../server/konto.js'

let u, dienst, admin, nr = 0
const q = async (sql, w = []) => (await u.pool.query(sql, w)).rows, zahl = async (sql, w) => (await q(sql, w))[0].n
const neu = () => schnellesKonto(u, 'person' + (++nr))
/** roh: ohne die Automatik für den zweiten Faktor (hilfe.js). */
const ruf = (wer, methode, pfad, daten, roh = false) => anfrage(u.app, methode, '/api/v1' + pfad, { cookie: wer.cookie, roh, kopf: { 'x-forwarded-for': `10.${[...randomBytes(3)].join('.')}` }, ...(daten === undefined ? {} : { daten }) })
const gut = async (...a) => { const r = await ruf(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${r.body}`); return r.json }
const alle = async (wer) => { const r = await stroemeAbgleichen(u.app, wer.cookie, []); assert.equal(r.status, 200, r.body); return r.hinweise }
const hin = async (wer, art) => (await alle(wer)).filter(h => h.art === art).map(h => ({ darf: h.darf, ...h.angaben }))
/** Weitere Sitzung derselben Person, die vor so vielen Tagen begann. kennung: ihr Gerät. */
async function sitzung(wer, tage = 0, kennung = null) { const s = await sitzungOeffnen(u, wer.id); await q('UPDATE sitzung SET erstellt_am = now() - make_interval(days => $2), kennung = $3 WHERE token_hash = $1', [s.sitzung, tage, kennung]); return { ...wer, ...s } }
async function haushaltMit(a, b) { const [{ id }] = await gut(a, 'GET', '/haushalte'); await q(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [id, b.id]); await bereichSetzen(u.pool, a.id, 'blaetter'); return id }
const F = (empfaenger, mehr = {}) => ({ bereich: 'blaetter', zweck: 'sehen', empfaenger, textfassung: 2, ...mehr })
const erledigen = async (wer, id) => { const r = await ruf(wer, 'POST', `/hinweise/${id}/erledigt`); return [r.status, r.json.fehler] }, NEIN = [409, 'hinweis.noch_nicht'], JA = [200, undefined]
/** Kurzkennung der eigenen Sitzung, wie Hinweise und die Liste der Sitzungen sie nennen. */
const kurz = async (wer) => (await gut(wer, 'GET', '/ich/sitzungen')).find(s => s.aktuell).id
const beenden = (wer, id) => ruf(wer, 'DELETE', '/ich/sitzungen/' + id)
/** Neue Anmeldungen, wie diese Sitzung sie sieht: [darf, Sitzung], die neueste zuerst. */
const neueFuer = async (wer) => (await hin(wer, 'anmeldung.neu')).map(h => [h.darf, h.sitzung])
/** Eigenes Konto beim Anmeldedienst. rein(): Anmeldung an einem neuen Gerät; rein(wer): noch einmal an seinem. ereignisse(): wie oft es ein neues Gerät war. */
async function ueberDienst(name) {
  KONTEN[name] = { sub: name, name, preferred_username: name, groups: ['sport'] }
  const rein = async (wer = null) => { dienst.setze(name); const r = await anmeldungUeber(u.app, wer ? { sitzung: wer.geraet } : {}).finally(() => dienst.setze('anna')); assert.deepEqual([r.status, r.ort], [302, '/']); return { cookie: r.cookie, geraet: r.geraet ?? wer.geraet } }
  const erstes = await rein(), { id } = await gut(erstes, 'GET', '/ich')
  return { id, rein, erstes, ereignisse: () => zahl(`SELECT count(*)::int AS n FROM kontoereignis WHERE benutzer_id = $1 AND art = 'anmeldung.neu'`, [id]) }
}
/** Wartet, bis so viele Verbindungen auf eine Sperre warten. */
async function bisWartend(n) { for (let i = 0; i < 200; i++) { if (await zahl(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) >= n) return; await new Promise(r => setTimeout(r, 25)) } assert.fail(`es warten keine ${n}`) }
/** Führt fn aus, während eine andere Verbindung das gesperrt hält. */
async function gehalten(sperre, fn) { const s = await u.pool.connect(); try { await s.query('BEGIN'); await s.query(sperre); return await fn(() => s.query('COMMIT')) } finally { await s.query('ROLLBACK').catch(() => {}); s.release() } }

before(async () => { KONTEN.anna.groups = ['sport']; dienst = await anbieter(); u = await umgebung({ APP_PROXY: '127.0.0.1', ...anbieterEnv(dienst, 'sport') }); admin = { cookie: await adminCookie(u.app) } })
after(async () => { await u?.ende(); await dienst?.ende() })

test('Ein und dieselbe Regel: Erledigen geht genau bei denen, die mit darf erscheinen', async () => {
  const a = await neu(), dort = randomBytes(32), woanders = randomBytes(32), drittes = randomBytes(32), viertes = randomBytes(32), fuenftes = randomBytes(32)
  // ausloeser begann vor 5 Tagen, dazu ältere und jüngere Sitzungen, am selben Gerät und an einem anderen
  const ausloeser = await sitzung(a, 5, dort), wer = { ausloeser, 'älter': await sitzung(a, 9, woanders), 'älter ohne Kennung': await sitzung(a, 9), 'älter, selbes Gerät': await sitzung(a, 9, dort), 'jünger': await sitzung(a, 1, viertes), 'jünger, selbes Gerät': await sitzung(a, 1, dort), 'neu angemeldet am älteren Gerät': await sitzung(a, 1, fuenftes) }
  for (const [kennung, tage] of [[dort, 5], [viertes, 1], [fuenftes, 20]]) await q('INSERT INTO anmeldegeraet (token_hash, benutzer_id, erstellt_am, laeuft_ab) VALUES ($1, $2, now() - make_interval(days => $3), $4)', [kennung, a.id, tage, new Date(Date.now() + 864e5)])
  const lebt = (await gut(await sitzung(a), 'POST', '/ich/schluessel', { name: 'Uhr', art: 'geraet' })).schluessel.id; await q('DELETE FROM hinweis WHERE benutzer_id = $1', [a.id]); const faelle = new Map(), mit = await neu(), haushalt = await haushaltMit(a, mit)
  for (const art of ['anmeldung.neu', 'schluessel.neu', 'freigabe.neu', 'schluessel.laeuft_weiter', 'haushalt.neu']) for (const tage of [0, 8]) for (const da of [true, false]) for (const beginn of art.startsWith('haushalt') || art.endsWith('weiter') ? [false] : [true, false]) {
    if (da && art === 'freigabe.neu') continue
    const angaben = art === 'schluessel.neu' ? { schluessel: da ? lebt : neueId() } : art === 'schluessel.laeuft_weiter' ? { schluessel: da ? [lebt] : [neueId()] } : art === 'haushalt.neu' ? { haushalt, person: mit.id } : {}
    const [{ id }] = await q(`INSERT INTO hinweis (benutzer_id, art, angaben, am, sitzung_beginn, kennung) SELECT $1, $2, $3, now() - make_interval(days => $4), CASE WHEN $5 THEN s.erstellt_am END, CASE WHEN $5 THEN coalesce($6, s.kennung) END FROM sitzung s WHERE s.token_hash = $7 RETURNING id`, [a.id, art, angaben, tage, beginn, art === 'anmeldung.neu' && !da ? drittes : null, ausloeser.sitzung])
    faelle.set(id, `${art}, ${tage} Tage, ${da ? 'besteht' : 'beendet'}${beginn ? '' : ', ohne Auslöser'}`)
  }
  const kann = {}
  for (const [name, s] of Object.entries(wer)) {
    const zeigt = new Map((await alle(s)).map(h => [h.id, h.darf])); assert.ok([...zeigt.values()].every(d => typeof d === 'boolean'), name); kann[name] = new Set()
    for (const [id, was] of faelle) {
      const r = await ruf(s, 'POST', `/hinweise/${id}/erledigt`); await q('UPDATE hinweis SET erledigt_am = NULL WHERE id = $1', [id]); if (r.status === 200) kann[name].add(was)
      // Bei einem ohne Schutz ist ein beendeter gegenstandslos, er erscheint nirgends; sonst sind Anzeige und Erledigen dasselbe
      if (was.startsWith('schluessel.laeuft_weiter') && was.includes('beendet')) { assert.equal(zeigt.has(id), false, was); continue }
      assert.deepEqual([r.status, r.json.fehler], zeigt.get(id) ? [200, undefined] : [409, 'hinweis.noch_nicht'], `${name}: ${was}`)
    }
  }
  // Von wem welche: ältere jeden, auch nach einer neuen Anmeldung am alten Gerät, jüngere nach 7 Tagen Schlüssel und Freigabe. Der Auslöser und sein Gerät nie einen, auch keinen von einem dritten:
  // Zu ihm steht selbst noch einer offen
  const geschuetzt = (name) => [...kann[name]].filter(w => /\.neu, .*t$/.test(w)).sort(), alleNeuen = [...faelle.values()].filter(w => /\.neu, .*t$/.test(w)).sort(), spaet = alleNeuen.filter(w => !w.startsWith('anmeldung') && w.includes('8 Tage'))
  assert.deepEqual([alleNeuen.length, spaet.length], [10, 3]); for (const [name, soll] of Object.entries({ ausloeser: [], 'älter, selbes Gerät': [], 'jünger, selbes Gerät': [], 'jünger': spaet, 'älter': alleNeuen, 'älter ohne Kennung': alleNeuen, 'neu angemeldet am älteren Gerät': alleNeuen })) assert.deepEqual(geschuetzt(name), soll, name)
})

test('Neue Anmeldung: Abmelden und neu Anmelden am selben Gerät lässt den Hinweis nicht verschwinden, solange von dort jemand angemeldet ist', async () => {
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'lokal', anzeigename: 'Lokal' } }), id = json.benutzer.id, geraetVon = (r) => [].concat(r.headers['set-cookie'] || []).map(s => s.split(';')[0]).find(s => s.startsWith(cookieHeisst('g') + '='))
  let wort = json.passwort; const rein = async (geraet) => { const r = await ruf({ cookie: geraet }, 'POST', '/anmeldung', { name: 'lokal', passwort: wort }); assert.equal(r.status, 200, r.body); return { id, cookie: r.cookie, geraet: geraetVon(r) ?? geraet } }
  const wechseln = async (wer, neues) => { const r = await ruf(wer, 'POST', '/ich/passwort', { alt: wort, neu: neues }); assert.equal(r.status, 200, r.body); wort = neues; return { ...wer, cookie: r.cookie } }
  const erstes = await wechseln(await rein(), 'Eigenes-Passwort-3'), x = await rein(), juenger = await rein(), sitzungen = async (wer) => gut(wer, 'GET', '/ich/sitzungen'), eigene = async (wer) => (await sitzungen(wer)).find(s => s.aktuell).id, neue = (wer) => hin(wer, 'anmeldung.neu'), hinweise = () => zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [id])
  // Jeder nennt die Sitzung, die sich beenden lässt; über sich selbst sieht niemand einen
  assert.deepEqual((await neue(erstes)).map(h => [h.darf, h.sitzung]), [[true, await eigene(juenger)], [true, await eigene(x)]]); assert.deepEqual((await neue(juenger)).map(h => [h.darf, h.sitzung]), [[false, await eigene(x)]]); assert.deepEqual((await neue(x)).map(h => h.sitzung), [await eigene(juenger)])
  // Selbst abgemeldet: Er bleibt, überall
  await gut(x, 'POST', '/abmeldung', {}); assert.deepEqual((await neue(erstes)).map(h => [h.darf, h.sitzung]), [[true, await eigene(juenger)], [true, null]], 'woran noch etwas zu beenden ist, steht vorn'); assert.deepEqual((await neue(juenger)).map(h => [h.darf, h.sitzung]), [[false, null]])
  // Wieder da: Es ist dasselbe Gerät, ein zweiter Hinweis entsteht nicht, also gilt der alte weiter und nennt die neue Sitzung
  const y = await rein(x.geraet); assert.equal(await hinweise(), 2); assert.deepEqual((await neue(juenger)).map(h => [h.darf, h.sitzung]), [[false, await eigene(y)]]); assert.deepEqual((await neue(y)).map(h => h.sitzung), [await eigene(juenger)])
  // Zwei Sitzungen von dort: Nach dem Beenden der einen nennt er die andere
  const z = await rein(x.geraet); assert.deepEqual((await neue(juenger)).map(h => h.sitzung), [await eigene(z)]); await gut(juenger, 'DELETE', '/ich/sitzungen/' + await eigene(z)); assert.deepEqual((await neue(juenger)).map(h => h.sitzung), [await eigene(y)])
  // Ein neues Passwort oder ein neuer zweiter Faktor gibt eine neue Sitzung und beendet alle übrigen: Auch die gehört zum selben Gerät. Ein Gerät, zu dem
  // noch niemand „Das war ich“ gesagt hat, ist damit abgemeldet und zählt bei der nächsten Anmeldung wieder als neues
  const w = await wechseln(y, 'Eigenes-Passwort-4'), spaeter = await rein(juenger.geraet); assert.deepEqual((await neue(spaeter)).map(h => [h.darf, h.sitzung]), [[false, await eigene(w)]]); assert.equal(await hinweise(), 3)
  await gut(spaeter, 'DELETE', '/ich/sitzungen/' + await eigene(w)); assert.deepEqual(await neue(spaeter), [], 'von der Person beendet'); assert.deepEqual((await gut(spaeter, 'GET', '/zugriffe')).ereignisse.filter(e => e.art === 'anmeldung.neu').length, 4, 'in der Liste steht jede weiter')
  // Abgelaufen ist wie selbst abgemeldet; zurück kommt von dort nun niemand mehr ohne neuen Hinweis
  const v = await rein(x.geraet); assert.equal((await neue(spaeter)).length, 1); await q(`UPDATE sitzung SET laeuft_ab = now() WHERE encode(token_hash, 'hex') LIKE $1`, [await eigene(v) + '%']); assert.deepEqual((await neue(spaeter)).map(h => [h.darf, h.sitzung]), [[false, null]]); assert.equal(await hinweise(), 4)
})

test('Neue Anmeldung über den Anmeldedienst: dieselbe Kennung des Geräts, auch nach dem Einrichten eines zweiten Faktors bleibt sie', async () => {
  const eins = await anmeldungUeber(u.app), zwei = await anmeldungUeber(u.app), drei = await anmeldungUeber(u.app), kurz = async (cookie) => (await gut({ cookie }, 'GET', '/ich/sitzungen')).find(s => s.aktuell).id, nennt = async (r) => (await hin({ cookie: r.cookie }, 'anmeldung.neu')).map(h => h.sitzung)
  assert.deepEqual(await nennt(drei), [await kurz(zwei.cookie)]); assert.equal((await nennt(eins)).length, 2); assert.ok(zwei.geraet)
  const nochmal = await anmeldungUeber(u.app, { sitzung: `${zwei.cookie}; ${zwei.geraet}` }); assert.equal((await ruf({ cookie: zwei.cookie }, 'GET', '/ich')).status, 401); assert.deepEqual(await nennt(drei), [await kurz(nochmal.cookie)])
  // Zweiter Faktor: neue Sitzung, dieselbe Kennung
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'faktor', anzeigename: 'Faktor' } }), r = await ruf({}, 'POST', '/anmeldung', { name: 'faktor', passwort: json.passwort }), kennungen = () => q('SELECT s.kennung IS NOT NULL AS da, s.kennung = g.token_hash AS gleich FROM sitzung s JOIN anmeldegeraet g USING (benutzer_id) WHERE benutzer_id = $1', [json.benutzer.id])
  assert.deepEqual(await kennungen(), [{ da: true, gleich: true }]); assert.equal((await ruf(r, 'POST', '/ich/passwort', { alt: json.passwort, neu: 'Eigenes-Passwort-5' })).status, 200); assert.equal(await zahl('SELECT count(*)::int AS n FROM benutzer WHERE id = $1 AND totp_seit IS NOT NULL', [json.benutzer.id]), 1); assert.deepEqual(await kennungen(), [{ da: true, gleich: true }])
})

test('Zwei Anmeldungen eines Eindringlings: Keine erledigt etwas zur anderen, und wer sich selbst abmeldet, nimmt seinen Hinweis nicht mit', async () => {
  const p = await ueberDienst('paula'), s1 = await p.rein(), s2 = await p.rein(), ich = await p.rein(p.erstes)
  // Was die zweite anrichtet, erledigt die ältere erste nicht, auch nicht nach 7 Tagen
  await q('UPDATE sitzung SET frisch_am = now() WHERE benutzer_id = $1', [p.id]); const b = await neu(); await haushaltMit({ ...ich, id: p.id }, b); await gut(s2, 'POST', '/ich/schluessel', { name: 'Uhr', art: 'geraet' }); await gut(s2, 'PUT', '/freigaben', F(b.id))
  const zuZwei = (await alle(s1)).filter(x => x.art.endsWith('.neu')); assert.deepEqual(zuZwei.map(x => [x.art, x.darf]).sort(), [['anmeldung.neu', false], ['freigabe.neu', false], ['schluessel.neu', false]])
  for (const tage of [0, 8]) { await q(`UPDATE hinweis SET am = now() - make_interval(days => $2) WHERE benutzer_id = $1`, [p.id, tage]); for (const x of zuZwei) assert.deepEqual(await erledigen(s1, x.id), NEIN, `${x.art}, ${tage} Tage`) }
  assert.deepEqual(await neueFuer(ich), [[true, await kurz(s2)], [true, await kurz(s1)]], 'an ihrem alten Gerät neu angemeldet: Es zählt das Gerät')
  // Nach 30 Tagen gibt es den Hinweis zur ersten nicht mehr, sie zählt dann wie jede andere
  const [zurEinen, zurZweiten] = (await alle(ich)).filter(x => x.art === 'anmeldung.neu').reverse().map(x => x.id); await q(`UPDATE hinweis SET am = now() - interval '31 days' WHERE id = $1`, [zurEinen]); assert.deepEqual(await erledigen(s1, zurZweiten), JA); await q('UPDATE hinweis SET am = now(), erledigt_am = NULL WHERE benutzer_id = $1', [p.id])
  // Selbst abgemeldet: Die Person sieht es trotzdem
  await gut(s1, 'POST', '/abmeldung', {}); assert.deepEqual(await neueFuer(ich), [[true, await kurz(s2)], [true, null]]); await gut(s2, 'POST', '/abmeldung', {}); assert.deepEqual(await neueFuer(ich), [[true, null], [true, null]])
  // Einfacher: alle anderen abmelden und gehen
  const o = await ueberDienst('olga'), s = await o.rein(); await gut(s, 'POST', '/ich/sitzungen/andere-beenden'); await gut(s, 'POST', '/abmeldung', {}); const wieder = await o.rein(o.erstes); assert.deepEqual(await neueFuer(wieder), [[true, null]]); assert.equal(await o.ereignisse(), 2, 'ihr Gerät bleibt bekannt')
  await q(`INSERT INTO hinweis (benutzer_id, art, angaben) SELECT $1, 'x', jsonb_build_object('n', n) FROM generate_series(1, 60) n`, [o.id]); assert.equal((await alle(wieder))[0].art, 'anmeldung.neu', 'auch hinter vielen anderen verschwindet er nicht')
  // Ein Gerät, das selbst erst danach dazukam, sieht ihn auch, kann ihn aber nicht erledigen; hat die Person ihr Konto aufgeräumt, erfährt es davon nichts mehr
  const danach = await sitzung({ ...wieder, id: o.id }); assert.deepEqual(await neueFuer(danach), [[false, null]]); await q(`DELETE FROM hinweis WHERE benutzer_id = $1 AND art = 'x'`, [o.id])
  await gut(wieder, 'POST', '/ich/sitzungen/andere-beenden'); assert.deepEqual(await neueFuer(wieder), [[true, null]], 'zu erledigen bleibt er'); assert.deepEqual(await neueFuer(await sitzung({ ...wieder, id: o.id })), [])
})

test('Zwei Anmeldungen, die einander abmelden: Einer der beiden Hinweise bleibt immer', async () => {
  const p = await ueberDienst('petra')
  // Zugleich: Nur eine kommt durch, die andere gibt es dann schon nicht mehr
  const [a, b] = [await p.rein(), await p.rein()], [ka, kb] = [await kurz(a), await kurz(b)], beide = await gehalten(`SELECT 1 FROM benutzer WHERE id = '${p.id}' FOR UPDATE`, async (los) => { const l = [beenden(a, kb), beenden(b, ka)]; await Promise.race([bisWartend(2), Promise.all(l)]); await los(); return Promise.all(l) })
  assert.deepEqual(beide.map(r => r.status).sort(), [204, 401]); assert.deepEqual(await neueFuer(await p.rein(p.erstes)), [[true, beide[0].status === 204 ? ka : kb], [true, null]])
  // Zwei Sitzungen am selben Gerät: Endet eine davon, kennt der Server das Gerät weiter, solange von dort noch jemand angemeldet ist
  const o = await ueberDienst('oskar'), s1 = await o.rein(), s1b = await o.rein(s1), s2 = await o.rein(); assert.equal((await beenden(s2, await kurz(s1))).status, 204); assert.equal((await beenden(s1b, await kurz(s2))).status, 204); await gut(s1b, 'POST', '/abmeldung', {})
  assert.deepEqual(await neueFuer(await o.rein(o.erstes)), [[true, null], [true, null]], 'der zum selben Gerät und der, den der andere beendet hat')
  // Meldet sich jemand von dort gerade wieder an, während die Person das Gerät abmeldet, ist es schon ein neues
  const r = await ueberDienst('rosa'), x = await r.rein(), kx = await kurz(x), [ab, y] = await gehalten(`SELECT 1 FROM benutzer WHERE id = '${r.id}' FOR UPDATE`, async (los) => { const l = beenden(r.erstes, kx); await bisWartend(1); const m = r.rein(x); await bisWartend(2); await los(); return Promise.all([l, m]) })
  assert.equal(ab.status, 204); assert.equal(await r.ereignisse(), 3); assert.deepEqual(await neueFuer(r.erstes), [[true, await kurz(y)], [true, null]])
})

test('Gemeinsames Gerät: Kennungen, die der Server vergessen hat, verdrängen die der anderen Konten nicht', async () => {
  const a = await ueberDienst('tina'), b = await ueberDienst('udo'); let hier = await a.rein(), wer = hier; hier = await b.rein(hier)
  for (let i = 0; i < 6; i++) { assert.equal((await beenden(a.erstes, await kurz(wer))).status, 204); hier = wer = await a.rein(hier) }
  assert.equal(await a.ereignisse(), 8); assert.equal(await b.ereignisse(), 2); await b.rein(hier); assert.equal(await b.ereignisse(), 2)
})

test('Abgemeldetes fremdes Gerät: Der Server kennt es danach nicht mehr, die nächste Anmeldung von dort ist wieder eine neue', async () => {
  const p = await ueberDienst('pia'), x = await p.rein(), hinweis = async (wer) => (await alle(wer)).find(h => h.art === 'anmeldung.neu').id; assert.equal(await p.ereignisse(), 2)
  // Abmelden, dann erledigen; und umgekehrt
  assert.equal((await beenden(p.erstes, await kurz(x))).status, 204); assert.deepEqual(await erledigen(p.erstes, await hinweis(p.erstes)), JA); const y = await p.rein(x); assert.equal(await p.ereignisse(), 3); assert.deepEqual(await neueFuer(p.erstes), [[true, await kurz(y)]])
  assert.deepEqual(await erledigen(p.erstes, await hinweis(p.erstes)), JA); await p.rein(y); assert.equal(await p.ereignisse(), 3, '„Das war ich“: bekannt'); await gut(y, 'POST', '/abmeldung', {}); assert.equal((await beenden(p.erstes, (await gut(p.erstes, 'GET', '/ich/sitzungen')).find(s => !s.aktuell).id)).status, 204); const z = await p.rein(y); assert.equal(await p.ereignisse(), 4)
  // Auch Wochen später, wenn es den Hinweis nicht mehr gibt
  await q('DELETE FROM hinweis WHERE benutzer_id = $1', [p.id]); await beenden(p.erstes, await kurz(z)); const w = await p.rein(z); assert.equal(await p.ereignisse(), 5)
  // Eine abgelaufene Sitzung hält das Gerät nicht bekannt
  await q('UPDATE sitzung SET laeuft_ab = now() WHERE benutzer_id = $1 AND token_hash <> $2', [p.id, tokenHash(p.erstes.cookie.split('=')[1])]); const w2 = await p.rein(w); assert.equal((await beenden(p.erstes, await kurz(w2))).status, 204); Object.assign(w, await p.rein(w2)); assert.equal(await p.ereignisse(), 6)
  // „Alle anderen abmelden“ ebenso
  await gut(p.erstes, 'POST', '/ich/sitzungen/andere-beenden'); const v = await p.rein(w); assert.equal(await p.ereignisse(), 7)
  // Der Eindringling macht das Gerät der Person nicht zu einem fremden, und niemand das eigene
  assert.equal((await beenden(v, await kurz(p.erstes))).status, 204); const ich = await p.rein(p.erstes); await gut(v, 'POST', '/ich/sitzungen/andere-beenden'); const wieder = await p.rein(ich); assert.equal(await p.ereignisse(), 7); assert.deepEqual(await neueFuer(v), [])
  // Sich selbst abzumelden, auch über die Liste, macht nichts vergessen: Der Hinweis zu ihm bleibt
  assert.equal((await beenden(v, await kurz(v))).status, 204); assert.deepEqual((await neueFuer(wieder))[0], [true, null]); await p.rein(v); assert.equal(await p.ereignisse(), 7)
  // Sind alle Kennungen abgelaufen, ist die nächste wieder die erste: ein Ereignis, aber kein Hinweis
  await q('UPDATE anmeldegeraet SET laeuft_ab = now() WHERE benutzer_id = $1', [p.id]); await q('DELETE FROM hinweis WHERE benutzer_id = $1', [p.id]); await p.rein(wieder); assert.deepEqual([await p.ereignisse(), await zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [p.id])], [8, 0])
})

test('„Das war ich“: Danach zählt das Gerät wie jedes ältere und erledigt selbst, was später kommt', async () => {
  const p = await ueberDienst('resi'), x = await p.rein(), y = await p.rein(); assert.deepEqual(await neueFuer(x), [[false, await kurz(y)]]); const [zuY, zuX] = (await alle(p.erstes)).filter(h => h.art === 'anmeldung.neu').map(h => h.id)
  assert.deepEqual(await erledigen(x, zuY), NEIN); assert.deepEqual(await erledigen(p.erstes, zuX), JA); assert.deepEqual(await neueFuer(x), [[true, await kurz(y)]]); assert.deepEqual(await erledigen(x, zuY), JA); assert.deepEqual(await neueFuer(p.erstes), [])
})

test('Neues Passwort: Es meldet die übrigen Geräte ab, was die Person damit beendet, ist dort nur noch zu bestätigen; was ein Admin beendet hat, sieht sie auch', async () => {
  const bestaetigen = async (wer) => { const l = (await alle(wer)).filter(h => h.art === 'anmeldung.neu'); for (const h of l) assert.deepEqual(await erledigen(wer, h.id), JA); return l.map(h => h.angaben.sitzung) }
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'wechsel', anzeigename: 'Wechsel' } }), id = json.benutzer.id, rein = async (passwort) => { const r = await ruf({}, 'POST', '/anmeldung', { name: 'wechsel', passwort }); assert.equal(r.status, 200, r.body); return { id, cookie: r.cookie } }, wechseln = async (wer, alt, neues) => { const r = await ruf(wer, 'POST', '/ich/passwort', { alt, neu: neues }); assert.equal(r.status, 200, r.body); return { id, cookie: r.cookie } }
  const ich = await wechseln(await rein(json.passwort), json.passwort, 'Eigenes-Passwort-6'); await rein('Eigenes-Passwort-6'); assert.equal((await neueFuer(ich)).length, 1); const danach = await wechseln(ich, 'Eigenes-Passwort-6', 'Eigenes-Passwort-7'); assert.deepEqual(await bestaetigen(danach), [null])
  // Ein neuer zweiter Faktor ebenso
  await rein('Eigenes-Passwort-7'); assert.equal((await neueFuer(danach)).length, 1); const faktor = await totpEinrichten(u.app, danach.cookie, 'Eigenes-Passwort-7'); assert.deepEqual(await bestaetigen({ ...danach, cookie: faktor.cookie }), [null])
  // Setzt ein Admin das Passwort zurück, muss die Person zuerst ein neues wählen und erfährt trotzdem, dass jemand angemeldet war
  await rein('Eigenes-Passwort-7'); const { passwort } = await gut(admin, 'POST', `/benutzer/${id}/passwort`), neuer = await wechseln(await rein(passwort), passwort, 'Eigenes-Passwort-8'); assert.deepEqual(await neueFuer(neuer), [[false, null]])
})

test('Neues Passwort und neuer zweiter Faktor beantworten auch die Frage nach einem Gerät, das sich vorher selbst abgemeldet hat; nach einem Zurücksetzen durch einen Admin nicht', async () => {
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'selbstweg', anzeigename: 'S' } }), id = json.benutzer.id; let wort = json.passwort
  const rein = async () => { const r = await ruf({}, 'POST', '/anmeldung', { name: 'selbstweg', passwort: wort }); assert.equal(r.status, 200, r.body); return { id, cookie: r.cookie } }, wechseln = async (wer, neues) => { const r = await ruf(wer, 'POST', '/ich/passwort', { alt: wort, neu: neues }); assert.equal(r.status, 200, r.body); wort = neues; return { id, cookie: r.cookie } }
  await wechseln(await rein(), 'Eigenes-Passwort-3')
  // Ein fremdes Gerät, danach ein neues eigenes; das fremde geht von selbst. Bestätigen kann das jüngere es nie
  let ich = await rein(); const fremd = async () => { const x = await rein(), y = await rein(); await gut(x, 'POST', '/abmeldung', {}); return y }
  ich = await fremd(); assert.deepEqual((await neueFuer(ich)).filter(([, s]) => s === null), [[false, null]]); ich = await wechseln(ich, 'Eigenes-Passwort-4'); assert.deepEqual(await neueFuer(ich), [], 'neues Passwort')
  ich = await fremd(); assert.ok((await neueFuer(ich)).some(([, s]) => s === null)); ich = { id, cookie: (await totpEinrichten(u.app, ich.cookie, wort)).cookie }; assert.deepEqual(await neueFuer(ich), [], 'neuer zweiter Faktor')
  // Nach dem Zurücksetzen muss sie eines wählen und hat vorher nichts gesehen: Es bleibt stehen, bis sie selbst noch einmal wechselt
  await fremd(); wort = (await gut(admin, 'POST', `/benutzer/${id}/passwort`)).passwort; ich = await wechseln(await rein(), 'Eigenes-Passwort-5'); assert.ok((await neueFuer(ich)).some(([darf, s]) => !darf && s === null)); ich = await wechseln(ich, 'Eigenes-Passwort-6'); assert.deepEqual(await neueFuer(ich), [])
})

test('Hinweise zu einem Haushalt gelten nur, solange stimmt, was sie sagen', async () => {
  const a = await neu(), b = await neu(), arten = async (wer) => (await alle(wer)).map(h => h.art).sort(), [{ id: h }] = await gut(a, 'GET', '/haushalte'), rein = async (k = b, daten = {}) => { const { code } = await gut(a, 'POST', `/haushalte/${h}/einladungen`); await gut(k, 'POST', '/haushalte/beitreten', { code, ...daten }) }, raus = (k) => gut(k, 'POST', `/haushalte/${h}/austreten`, {}), rolle = (k, rolle) => gut(a, 'PATCH', `/haushalte/${h}/mitglieder/${k.id}`, { rolle })
  // Neu: Beide gehören dazu und können etwas miteinander tun
  await rein(); assert.deepEqual(await arten(a), ['haushalt.neu']); await raus(b); assert.deepEqual(await arten(a), [], 'gleich wieder ausgetreten'); await rein(); assert.deepEqual(await arten(a), ['haushalt.neu'], 'wieder da: einer')
  for (const [sql, zurueck] of [['UPDATE benutzer SET aktiv = false WHERE id = $1', 'UPDATE benutzer SET aktiv = true WHERE id = $1'], ['UPDATE haushalt_mitglied SET ruht = true WHERE benutzer_id = $1', 'UPDATE haushalt_mitglied SET ruht = false WHERE benutzer_id = $1']]) { await q(sql, [b.id]); assert.deepEqual(await arten(a), [], sql); await q(zurueck, [b.id]); assert.deepEqual(await arten(a), ['haushalt.neu']) }
  // Rolle: gemacht und gleich wieder genommen
  const c = await neu(); await rein(c); await q('DELETE FROM hinweis WHERE benutzer_id = ANY($1)', [[a.id, b.id, c.id]]); await rolle(b, 'verwalter'); assert.deepEqual([await arten(b), await arten(c)], [['haushalt.verwalter'], ['haushalt.verwalter']]); await rolle(b, 'mitglied'); assert.deepEqual([await arten(b), await arten(c)], [[], []])
  // Antrag: Wer ihn stellte, ist noch dabei und noch nicht Verwalter, und wer gefragt wird, darf es entscheiden
  const antrag = () => q(`INSERT INTO hinweis (benutzer_id, art, angaben) VALUES ($1, 'haushalt.antrag', $2)`, [a.id, { haushalt: h, haushalt_name: 'x', person: b.id, name: b.name }]); await antrag(); assert.deepEqual(await arten(a), ['haushalt.antrag'])
  const fragt = async () => (await arten(a)).includes('haushalt.antrag')
  await rolle(b, 'verwalter'); assert.equal(await fragt(), false, 'schon Verwalter'); await rolle(c, 'verwalter'); await rolle(b, 'mitglied'); assert.equal(await fragt(), true); await gut(c, 'PATCH', `/haushalte/${h}/mitglieder/${a.id}`, { rolle: 'mitglied' }); assert.equal(await fragt(), false, 'selbst nicht mehr Verwalter')
  await gut(c, 'PATCH', `/haushalte/${h}/mitglieder/${a.id}`, { rolle: 'verwalter' }); assert.equal(await fragt(), true); await raus(b); assert.equal(await fragt(), false, 'nicht mehr dabei')
  // Entfernt und wieder dabei; bestätigt und dann entfernt
  await rein(); await gut(a, 'DELETE', `/haushalte/${h}/mitglieder/${b.id}`); assert.deepEqual(await arten(b), ['haushalt.entfernt']); await rein(); assert.ok(!(await arten(b)).includes('haushalt.entfernt'), 'wieder dabei'); await gut(a, 'DELETE', `/haushalte/${h}/mitglieder/${b.id}`); assert.equal((await arten(b)).filter(x => x === 'haushalt.entfernt').length, 1, 'noch einmal entfernt: einer'); await rein()
  await q('DELETE FROM hinweis WHERE benutzer_id = $1', [b.id]); await q('UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = $1 AND benutzer_id = $2', [h, b.id]); await gut(a, 'POST', `/haushalte/${h}/bestaetigen`, { personen: [b.id] }); assert.deepEqual(await arten(b), ['haushalt.bestaetigt']); await raus(b); assert.deepEqual(await arten(b), [])
  // Was nicht mehr stimmt, nimmt auch keinem anderen den Platz
  await q(`INSERT INTO hinweis (benutzer_id, art, angaben) SELECT $1, 'haushalt.neu', jsonb_build_object('haushalt', $2::text, 'person', $3::text, 'n', n) FROM generate_series(1, 60) n`, [a.id, h, b.id]); await q('UPDATE hinweis SET am = now() - interval $$1 hour$$ WHERE benutzer_id = $1 AND angaben ->> $$n$$ IS NULL', [a.id]); assert.deepEqual(await arten(a), ['haushalt.verwalter'])
  // Wer selbst gegangen ist, wird zu niemandem dort mehr gefragt
  await q(`INSERT INTO hinweis (benutzer_id, art, angaben) VALUES ($1, 'haushalt.neu', $2)`, [a.id, { haushalt: h, haushalt_name: 'x', person: c.id, name: c.name }]); assert.ok((await arten(a)).includes('haushalt.neu')); await raus(a); assert.deepEqual(await arten(a), [])
})

test('„Darf für dich eintragen?“ ist beantwortet, sobald über die Person entschieden ist, gleich auf welcher Seite; wer es schon darf, wird nicht noch einmal erfragt', async () => {
  const a = await neu(), b = await neu(), c = await neu(), beitreten = async (k, h) => gut(k, 'POST', '/haushalte/beitreten', { code: (await gut(a, 'POST', `/haushalte/${h}/einladungen`)).code }), [{ id: h }] = await gut(a, 'GET', '/haushalte'), offen = async () => (await hin(a, 'haushalt.neu')).map(x => [x.name, !!x.erlaubt])
  const erlauben = (wer) => gut(a, 'PUT', '/freigaben', F(wer.id, { bereich: 'tagebuch', zweck: 'eintragen' })); await beitreten(b, h); await beitreten(c, h); assert.deepEqual((await offen()).sort(), [[b.name, false], [c.name, false]].sort())
  await gut(a, 'PUT', '/freigaben', F(c.id, { tage: 1 })); assert.equal((await offen()).length, 2, 'Ansehen ist eine andere Frage'); const f = await erlauben(b); assert.deepEqual(await offen(), [[c.name, false]], 'erlaubt')
  await gut(c, 'POST', `/haushalte/${h}/austreten`, {}); await beitreten(c, h); await q(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'tagebuch', 'eintragen', $2)`, [a.id, c.id]); assert.deepEqual(await offen(), [[c.name, false]])
  await gut(a, 'DELETE', '/freigaben/' + (await gut(a, 'GET', '/freigaben')).freigaben.find(x => x.zweck === 'eintragen' && x.empfaenger === c.id).id); assert.deepEqual(await offen(), [], 'genommen')
  // Ein zweiter gemeinsamer Haushalt: nur noch die Nachricht, und mit dem Widerruf ist auch die erledigt
  const { haushalt: zwei } = await gut(a, 'POST', '/haushalte', { name: 'Hütte' }); await beitreten(b, zwei); await beitreten(c, zwei); assert.deepEqual((await offen()).sort(), [[b.name, true], [c.name, false]].sort()); await gut(a, 'DELETE', '/freigaben/' + f.id); assert.deepEqual(await offen(), [[c.name, false]])
})

test('Wettlauf: Endet eine Sitzung, während ihr Hinweis entsteht, kennt er trotzdem ihren Beginn und ihr Gerät; ein Zurücksetzen beendet sie mit', async () => {
  /** Führt los aus, bis es beim Schreiben des Hinweises steht, dann dabei, und lässt es weiterlaufen. */
  const mitten = async (los, dabei) => { const s = await u.pool.connect(); try { await s.query('BEGIN'); await s.query('LOCK TABLE hinweis IN SHARE MODE'); const l = los(); await new Promise(r => setTimeout(r, 500)); const d = dabei(); await new Promise(r => setTimeout(r, 300)); await s.query('COMMIT'); return await Promise.all([l, d]) } finally { await s.query('ROLLBACK'); s.release() } }
  const eins = await anmeldungUeber(u.app), [{ id }] = await q(`SELECT benutzer_id AS id FROM oidc_identitaet WHERE subjekt = 'anna'`), offen = () => q(`SELECT sitzung_beginn IS NOT NULL AS beginn, kennung IS NOT NULL AS kennung FROM hinweis WHERE benutzer_id = $1 AND art = 'anmeldung.neu' AND am > now() - interval '1 hour'`, [id]); await q('DELETE FROM hinweis WHERE benutzer_id = $1', [id])
  const [zwei] = await mitten(() => anmeldungUeber(u.app), () => gut({ cookie: eins.cookie }, 'POST', '/ich/sitzungen/andere-beenden')); assert.equal(zwei.status, 302); assert.deepEqual(await offen(), [{ beginn: true, kennung: true }])
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'rennen', anzeigename: 'Rennen' } }), rein = () => ruf({}, 'POST', '/anmeldung', { name: 'rennen', passwort: json.passwort }); await rein()
  const [r] = await mitten(rein, () => gut(admin, 'POST', `/benutzer/${json.benutzer.id}/passwort`)); assert.equal(r.status, 200, r.body); assert.equal(await zahl('SELECT count(*)::int AS n FROM sitzung WHERE benutzer_id = $1', [json.benutzer.id]), 0, 'mit dem alten Passwort bleibt niemand drin')
})

test('Wettlauf: Setzt ein Admin das Passwort zurück oder schaltet das Konto ab, öffnet eine laufende Anmeldung mit dem alten keine Sitzung', async () => {
  const lokal = async (name) => { const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name, anzeigename: name } }); return { id: json.benutzer.id, name, passwort: json.passwort } }, rein = (p) => ruf({}, 'POST', '/anmeldung', { name: p.name, passwort: p.passwort }), sitzungen = (p) => zahl('SELECT count(*)::int AS n FROM sitzung WHERE benutzer_id = $1', [p.id])
  // Das Zurücksetzen hält schon das Konto, die Anmeldung hat das alte Passwort geprüft und wartet
  const a = await lokal('spaeter'), hinter = (p, methode, pfad, daten) => gehalten('LOCK TABLE verbindung IN SHARE MODE', async (los) => { const z = ruf(admin, methode, `/benutzer/${p.id}${pfad}`, daten); await bisWartend(1); const l = rein(p); await bisWartend(2); await los(); return [(await z).status, (await l).status, (await l).json.fehler, (await l).cookie] })
  assert.deepEqual(await hinter(a, 'POST', '/passwort'), [200, 401, 'anmeldung.falsch', undefined]); assert.equal(await sitzungen(a), 0)
  const b = await lokal('gesperrt'); assert.deepEqual(await hinter(b, 'PATCH', '', { aktiv: false }), [200, 401, 'anmeldung.falsch', undefined]); assert.equal(await sitzungen(b), 0)
  // Über den Anmeldedienst ebenso
  const o = await ueberDienst('ruth'), d = await gehalten(`UPDATE benutzer SET aktiv = false WHERE id = '${o.id}'`, async (los) => { dienst.setze('ruth'); const l = anmeldungUeber(u.app); await bisWartend(1); await los(); return l }); dienst.setze('anna'); assert.deepEqual([d.ort, d.cookie, d.geraet], ['/anmelden?fehler=oidc.deaktiviert', undefined, undefined])
  // Mit zweitem Faktor: Der Schritt aus der Zeit davor öffnet nichts mehr, auch wenn der Code schon geprüft ist
  const c = await lokal('faktorzwei'), erst = await rein(c), eigen = await ruf(erst, 'POST', '/ich/passwort', { alt: c.passwort, neu: 'Eigenes-Passwort-9' }); assert.equal(eigen.status, 200); c.passwort = 'Eigenes-Passwort-9'; const schritt = async () => { const r = await ruf({}, 'POST', '/anmeldung', { name: c.name, passwort: c.passwort }, true); assert.equal(r.json.zweiter_faktor, true, r.body); return [].concat(r.headers['set-cookie']).map(s => s.split(';')[0]).find(s => s.startsWith(cookieHeisst('z') + '=')) }
  const z = await schritt(), [codeR, resetR] = await gehalten('LOCK TABLE anmeldeversuch IN SHARE MODE', async (los) => { const l = ruf({ cookie: z }, 'POST', '/anmeldung/code', { code: totpCode(u.app, c.name) }); await bisWartend(1); const r = ruf(admin, 'POST', `/benutzer/${c.id}/passwort`); await bisWartend(2); await los(); return Promise.all([l, r]) })
  assert.deepEqual([resetR.status, codeR.status, codeR.json.fehler, codeR.cookie], [200, 401, 'anmeldung.schritt_abgelaufen', undefined]); assert.equal(await sitzungen(c), 0)
  // Hat das Zurücksetzen die Schritte schon gelöscht, entsteht zum alten Passwort auch kein neuer
  c.passwort = resetR.json.passwort; const [zuSpaet] = await gehalten('LOCK TABLE kontoereignis IN SHARE MODE', async (los) => { const r = ruf(admin, 'POST', `/benutzer/${c.id}/passwort`); await bisWartend(1); const l = ruf({}, 'POST', '/anmeldung', { name: c.name, passwort: c.passwort }, true); await bisWartend(2); await los(); return Promise.all([l, r]) })
  assert.deepEqual([zuSpaet.status, zuSpaet.json.fehler], [401, 'anmeldung.falsch']); assert.equal(await zahl('SELECT count(*)::int AS n FROM anmeldeschritt WHERE benutzer_id = $1', [c.id]), 0)
})

test('Wettlauf: Wer gerade sein eigenes Passwort ändert, behält keine Sitzung, wenn ein Admin es dabei zurücksetzt', async () => {
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'zugleich', anzeigename: 'Z' } }), id = json.benutzer.id, wer = await ruf({}, 'POST', '/anmeldung', { name: 'zugleich', passwort: json.passwort })
  // Die Änderung wartet beim Abmelden der übrigen, das Zurücksetzen dahinter auf das Konto
  const [w, z] = await gehalten('LOCK TABLE verbindung IN SHARE MODE', async (los) => { const l = ruf(wer, 'POST', '/ich/passwort', { alt: json.passwort, neu: 'Eigenes-Passwort-3' }, true); await bisWartend(1); const r = ruf(admin, 'POST', `/benutzer/${id}/passwort`); await bisWartend(2); await los(); return Promise.all([l, r]) })
  assert.deepEqual([w.status, z.status], [200, 200]); assert.equal(await zahl('SELECT count(*)::int AS n FROM sitzung WHERE benutzer_id = $1', [id]), 0, 'das Zurücksetzen kam danach')
})

test('Scheitert eine Anmeldung in der Datenbank, bleibt nichts von ihr: weder Gerätekennung noch Cookie, und die vorige Sitzung gilt weiter', async () => {
  const p = await ueberDienst('quirin'), da = async () => [await p.ereignisse(), await zahl('SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1', [p.id]), await zahl('SELECT count(*)::int AS n FROM anmeldegeraet WHERE benutzer_id = $1', [p.id])]
  const { json } = await anfrage(u.app, 'POST', '/api/v1/benutzer', { cookie: admin.cookie, daten: { name: 'scheitert', anzeigename: 'S' } }), lokal = (cookie) => ruf({ cookie }, 'POST', '/anmeldung', { name: 'scheitert', passwort: json.passwort }, true), vorige = p.erstes.cookie
  /** Anmeldung, die beim Schreiben des Hinweises abbricht. */
  const abgebrochen = (los) => gehalten('LOCK TABLE hinweis IN SHARE MODE', async (weiter) => { const l = los(); await bisWartend(1); await q(`SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`); const r = await l; await weiter(); return r })
  await lokal(); dienst.setze('quirin'); const oidc = await abgebrochen(() => anmeldungUeber(u.app, { sitzung: vorige })); dienst.setze('anna'); assert.deepEqual([oidc.status, oidc.cookie, oidc.geraet], [500, undefined, undefined]); assert.deepEqual(await da(), [1, 0, 1]); assert.equal((await ruf({ cookie: vorige }, 'GET', '/ich')).status, 200)
  const r = await abgebrochen(() => lokal(vorige)); assert.equal(r.status, 500); assert.deepEqual([].concat(r.headers['set-cookie'] ?? []), []); assert.equal((await ruf({ cookie: vorige }, 'GET', '/ich')).status, 200)
  // Der zweite Versuch meldet das neue Gerät wie jeder erste
  await p.rein(); assert.deepEqual(await da(), [2, 1, 2])
})

test('Neuer Schlüssel und weiterlaufende: mit Kennung, solange es sie gibt', async () => {
  const a = await neu(), aelter = await sitzung(a, 3), juenger = await sitzung(a), S = async (name, art = 'geraet') => (await gut(a, 'POST', '/ich/schluessel', { name, art })).schluessel.id, uhr = await S('Uhr')
  assert.deepEqual(await hin(juenger, 'schluessel.neu'), [{ darf: false, schluessel: uhr, name: 'Uhr', art: 'geraet' }]); await gut(a, 'POST', `/ich/schluessel/${uhr}/token`); assert.equal((await hin(aelter, 'schluessel.neu')).length, 1, 'erneuert: derselbe')
  // Gelöscht: Auf dem jüngeren Gerät erscheint er erst wieder, wenn es ihn erledigen kann
  await gut(a, 'DELETE', '/ich/schluessel/' + uhr); assert.deepEqual(await hin(aelter, 'schluessel.neu'), [{ darf: true, schluessel: null, name: 'Uhr', art: 'geraet' }]); assert.deepEqual(await hin(juenger, 'schluessel.neu'), [])
  await q(`UPDATE hinweis SET am = now() - interval '8 days' WHERE benutzer_id = $1`, [a.id]); assert.deepEqual(await hin(juenger, 'schluessel.neu'), [{ darf: true, schluessel: null, name: 'Uhr', art: 'geraet' }])
  // Nach dem Zurücksetzen laufen Geräte weiter: Genannt wird, was es noch gibt, zuletzt nichts mehr
  const [waage, band] = [await S('Waage'), await S('Band')]; await S('Chat', 'chat'); await q(`UPDATE benutzer SET passwort_hash = 'x' WHERE id = $1`, [a.id]); await gut(admin, 'POST', `/benutzer/${a.id}/totp-zuruecksetzen`); const s = await sitzung(a), laufen = async () => (await hin(s, 'schluessel.laeuft_weiter')).map(h => [h.darf, h.schluessel])
  await q('UPDATE benutzer SET totp_seit = NULL, passwort_hash = NULL WHERE id = $1', [a.id]); await gut(s, 'POST', '/ich/schluessel', { name: 'Danach', art: 'geraet' }); assert.deepEqual(await laufen(), [[true, [{ id: band, name: 'Band' }, { id: waage, name: 'Waage' }]]])
  await gut(s, 'DELETE', '/ich/schluessel/' + band); assert.deepEqual(await laufen(), [[true, [{ id: waage, name: 'Waage' }]]]); await gut(s, 'DELETE', '/ich/schluessel/' + waage); assert.deepEqual(await laufen(), [])
})

test('Neue Freigabe: Name und Beginn, wie die Person sie gab; beendet oder abgelaufen nur noch, wo er sich erledigen lässt', async () => {
  const a = await neu(), b = await neu(), h = await haushaltMit(a, b), aelter = await sitzung(a, 3), juenger = await sitzung(a), f = await gut(a, 'PUT', '/freigaben', F(b.id)), neue = (wer) => hin(wer, 'freigabe.neu')
  const soll = { freigabe: f.id, bereich: 'blaetter', zweck: 'sehen', empfaenger: b.id, empfaenger_name: b.name, ab: f.ab }; assert.deepEqual([await neue(aelter), await neue(juenger), await neue(a)], [[{ darf: true, ...soll }], [{ darf: false, ...soll }], []])
  // Abgelaufen, ruhend, wieder da
  for (const [sql, n] of [[`bis = now()`, 0], ['bis = NULL', 1], [`ruht_wegen = 'bereich'`, 1], ['ruht_wegen = NULL', 1]]) { await q(`UPDATE freigabe SET ${sql} WHERE id = $1`, [f.id]); assert.equal((await neue(juenger)).length, n, sql); assert.deepEqual((await neue(aelter)).map(x => x.freigabe), [n ? f.id : null], sql) }
  // Mit dem gemeinsamen Haushalt endet sie. Wie die Person danach heißt, steht nirgends
  await gut(b, 'POST', `/haushalte/${h}/austreten`, {}); await q(`UPDATE benutzer SET anzeigename = 'Neuer Name' WHERE id = $1`, [b.id]); assert.deepEqual(await neue(juenger), []); assert.deepEqual(await neue(aelter), [{ darf: true, ...soll, freigabe: null }]); assert.ok(!JSON.stringify([await alle(aelter), await gut(a, 'GET', '/freigaben')]).includes('Neuer Name'))
  // Mit dem Konto verschwindet der Name, nicht der Hinweis: Sonst nähme ein gelöschtes Konto die Spur mit
  await kontoLoeschen(u.pool, u.fach, b.id); assert.deepEqual(await neue(aelter), [{ darf: true, ...soll, freigabe: null, empfaenger: null, empfaenger_name: null }]); assert.equal(await zahl(`SELECT count(*)::int AS n FROM hinweis WHERE angaben::text LIKE '%' || $1 || '%' OR angaben::text LIKE '%' || $2 || '%'`, [b.id, b.name + '"']), 0)
  // An eine Verbindung: ihr Name
  const v = (await gut(admin, 'POST', '/verbindungen', { name: 'Hausanzeige', benutzer: [a.id] })).verbindung.id; await gut(admin, 'PATCH', '/verbindungen/' + v, { aktiv: true }); await gut(a, 'PUT', '/freigaben', { ...F(v), zweck: 'app' }); assert.deepEqual((await neue(juenger)).map(x => [x.empfaenger, x.empfaenger_name]), [[v, 'Hausanzeige']])
  await gut(admin, 'DELETE', '/verbindungen/' + v); assert.deepEqual(await neue(juenger), []); assert.equal((await neue(aelter)).length, 2)
})

test('Viele beendete verdrängen keinen, an dem noch etwas zu beenden ist', async () => {
  const a = await neu(), b = await neu(); await haushaltMit(a, b); const aelter = await sitzung(a, 3), bleibt = (await gut(a, 'POST', '/ich/schluessel', { name: 'x', art: 'geraet' })).schluessel.id
  await q(`UPDATE hinweis SET am = now() - interval '1 hour' WHERE benutzer_id = $1`, [a.id]); for (let i = 0; i < 55; i++) { const f = await gut(a, 'PUT', '/freigaben', F(b.id)); await gut(a, 'DELETE', '/freigaben/' + f.id) }
  // Dieselbe Freigabe immer wieder neu, während ihr Bereich aus ist oder nachdem sie kurz ablief, bleibt ein Hinweis
  await bereichSetzen(u.pool, a.id, 'spitzen', false); const S = F(b.id, { bereich: 'spitzen' }), spitzen = () => zahl(`SELECT count(*)::int AS n FROM hinweis WHERE benutzer_id = $1 AND angaben ->> 'bereich' = 'spitzen'`, [a.id]); for (let i = 0; i < 3; i++) await gut(a, 'PUT', '/freigaben', S); assert.equal(await spitzen(), 1)
  await bereichSetzen(u.pool, a.id, 'spitzen'); for (let i = 0; i < 3; i++) { await q(`UPDATE freigabe SET ruht_wegen = NULL, bis = now() - interval '1 second' WHERE geber = $1 AND bereich = 'spitzen'`, [a.id]); await gut(a, 'PUT', '/freigaben', S) } assert.equal(await spitzen(), 1); await q(`DELETE FROM hinweis WHERE benutzer_id = $1 AND angaben ->> 'bereich' = 'spitzen'`, [a.id])
  // Auch keinen ohne Schutz, so alt er ist: Danach steht der Schlüssel in zweien, als neuer und als einer, der nach dem Zurücksetzen weiterläuft
  await q(`INSERT INTO hinweis (benutzer_id, art, angaben, am) VALUES ($1, 'haushalt.entfernt', '{}', now() - interval '20 days'), ($1, 'schluessel.laeuft_weiter', $2, now() - interval '21 days')`, [a.id, { schluessel: [bleibt] }])
  const l = await alle(aelter); assert.equal(l.length, 50); assert.deepEqual(l.slice(0, 4).map(h => [h.art, h.angaben.schluessel ?? h.angaben.freigabe]), [['schluessel.neu', bleibt], ['schluessel.laeuft_weiter', [{ id: bleibt, name: 'x' }]], ['haushalt.entfernt', undefined], ['freigabe.neu', null]])
  // Nach 7 Tagen sieht auch eine jüngere die beendeten: ebenso
  await q(`UPDATE hinweis SET am = am - interval '8 days' WHERE benutzer_id = $1`, [a.id]); assert.deepEqual((await alle(await sitzung(a))).slice(0, 4).map(h => h.art), l.slice(0, 4).map(h => h.art))
})
