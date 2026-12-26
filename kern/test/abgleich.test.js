// Offline-Abgleich im Server: Schreiben, Idempotenz, Konflikte ohne Verlust, fremde Daten, Grabsteine, Seiten, Regeln des Fachs, Versionen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { umgebung, anfrage, adminCookie, konto, schnellesKonto, abgleichen, korb, neueId, INHALT } from './hilfe.js'
import { GRENZEN } from '../server/abgleich.js'
import { transaktion } from '../server/db.js'

const T0 = Date.parse('2026-12-20T10:00:00Z')
const z = (s) => new Date(T0 + s * 1000).toISOString()
const eintrag = (tabelle, id, daten, o = {}) => ({ tabelle, id, daten, geaendert_geraet: z(0), ...o })
const kurz = (r) => r.ergebnisse.map(e => e.fehler ?? e.status)
/** Zeilen einer Tabelle aus einer Antwort. */
const von = (r, tabelle) => r.aenderungen.filter(a => a.tabelle === tabelle)

test('Abgleich: schreiben, doppelt senden, Konflikte, fremde Daten, Löschen', async (t) => {
  const u = await umgebung()
  t.after(() => u.ende())
  const { app, pool } = u
  const admin = await adminCookie(app), anna = await konto(app, admin, 'anna'), bert = await konto(app, admin, 'bert')
  const ab = (wer, seit, aenderungen, rest) => abgleichen(app, wer.cookie, aenderungen, { seit, ...rest })

  await t.test('Rechte und Herkunft', async () => {
    const daten = korb()
    assert.equal((await anfrage(app, 'POST', '/api/v1/abgleich', { daten })).status, 401)
    assert.equal((await anfrage(app, 'POST', '/api/v1/abgleich', { cookie: anna.cookie, origin: 'https://boese.example', daten })).status, 403)
    assert.equal((await ab(anna, 0, [{ tabelle: 'unbekannt', id: neueId() }])).status, 400)
    assert.equal((await ab(anna, 0, [{ tabelle: 'benutzer', id: neueId() }])).status, 400, 'nur Tabellen des Abgleichs')
  })

  const notiz = neueId(), kasten = neueId(), ding = neueId(), blatt = neueId()
  const erst = [
    // Abhängige Zeile vor ihrem Ziel gesendet: Der Server ordnet selbst.
    eintrag('ding', ding, INHALT.ding(kasten, { menge: 3 })), eintrag('kasten', kasten, INHALT.kasten()),
    eintrag('notizbuch', notiz, INHALT.notizbuch({ text: 'erste', zahl: 12.5 })), eintrag('tagblatt', blatt, INHALT.tagblatt())
  ]
  let stand, version
  await t.test('Erster Abgleich legt alles an und bringt mit, was das Konto von Anfang an hat', async () => {
    const r = await ab(anna, 0, erst)
    assert.equal(r.status, 200, r.body)
    assert.deepEqual(kurz(r), ['ok', 'ok', 'ok', 'ok'])
    assert.deepEqual(r.aenderungen.map(a => a.tabelle).sort(), ['ding', 'kasten', 'notizbuch', 'summe', 'tagblatt', 'vorliebe'])
    assert.equal(r.mehr, false)
    const n = von(r, 'notizbuch')[0]
    assert.deepEqual(n.daten, { ...INHALT.notizbuch({ text: 'erste', zahl: 12.5 }), merkmale: null, zuerst_fertig_am: null })
    assert.equal(n.version, n.aenderung_nr, 'Version ist die Nummer des letzten inhaltlichen Schreibens'); version = n.version
    assert.equal(von(r, 'vorliebe')[0].id, anna.id)
    stand = r.stand; assert.equal(stand, Math.max(...r.aenderungen.map(a => a.aenderung_nr)))
  })

  await t.test('Dieselbe Änderung zweimal gesendet ändert nichts', async () => {
    const r = await ab(anna, stand, erst)
    assert.deepEqual(kurz(r), ['ok', 'ok', 'ok', 'ok'])
    assert.equal(r.aenderungen.length, 0, 'keine neue Änderungsnummer'); assert.equal(r.stand, stand); assert.equal(r.konflikte, 0)
    assert.equal((await ab(anna, stand, [erst[0], erst[0]])).status, 400, 'gleiche Kennung in einer Anfrage')
  })

  await t.test('Ältere App ohne ein späteres Feld (optional): Der gespeicherte Wert bleibt, bei neuen Zeilen gilt die Vorgabe', async () => {
    const { zahl, ...ohne } = INHALT.notizbuch({ text: 'erste' })
    const r = await ab(anna, stand, [eintrag('notizbuch', notiz, ohne, { version_basis: version }), eintrag('notizbuch', neueId(), { ...ohne, datum: '2026-11-01' })])
    assert.deepEqual(kurz(r), ['ok', 'ok']); assert.deepEqual(r.ergebnisse.map(e => e.zeile.daten.zahl), [12.5, null])
    assert.equal(von(r, 'notizbuch').length, 1, 'die vorhandene Zeile ist unverändert')
  })

  await t.test('Änderung auf bekannter Version, dann gleichzeitige Änderungen', async () => {
    const n = (text) => INHALT.notizbuch({ text, zahl: 12.5 })
    const r = await ab(anna, stand, [eintrag('notizbuch', notiz, n('zwei'), { version_basis: version, geaendert_geraet: z(300) })])
    assert.equal(r.ergebnisse[0].status, 'ok'); const v2 = r.ergebnisse[0].zeile.version; assert.ok(v2 > version)
    // Gerät A (später) und Gerät B (früher) kennen beide nur v2.
    assert.equal((await ab(anna, 0, [eintrag('notizbuch', notiz, n('A'), { version_basis: v2, geaendert_geraet: z(500) })])).ergebnisse[0].status, 'ok')
    const b = await ab(anna, 0, [eintrag('notizbuch', notiz, n('B'), { version_basis: v2, geaendert_geraet: z(400) })])
    assert.deepEqual([b.ergebnisse[0].status, b.ergebnisse[0].gewinner, b.ergebnisse[0].zeile.daten.text], ['konflikt', 'server', 'A'], 'spätere Gerätezeit gewinnt')
    const c = await ab(anna, 0, [eintrag('notizbuch', notiz, n('C'), { version_basis: v2, geaendert_geraet: z(600) })])
    assert.deepEqual([c.ergebnisse[0].status, c.ergebnisse[0].gewinner, c.ergebnisse[0].zeile.daten.text], ['konflikt', 'geraet', 'C'])
    assert.equal(c.konflikte, 2)
    const k = (await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json
    assert.deepEqual(k.map(x => [x.gewinner, x.unterlegen.text]).sort(), [['geraet', 'A'], ['server', 'B']])
    assert.deepEqual((await pool.query('SELECT DISTINCT strom FROM abgleich_konflikt')).rows, [{ strom: 'ich:' + anna.id }])
    assert.equal((await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: bert.cookie })).json.length, 0)
    await anfrage(app, 'POST', '/api/v1/ich/konflikte/gesehen', { cookie: bert.cookie, daten: { ids: k.map(x => x.id) } })
    assert.equal((await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json.length, 2, 'fremde lassen sich nicht wegklicken')
    await anfrage(app, 'POST', '/api/v1/ich/konflikte/gesehen', { cookie: anna.cookie, daten: { ids: k.map(x => x.id) } })
    assert.equal((await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: anna.cookie })).json.length, 0)
  })

  await t.test('Fremde Daten: nicht lesen, nicht überschreiben, nicht anhängen', async () => {
    const r = await ab(bert, 0, [
      eintrag('notizbuch', notiz, INHALT.notizbuch(), { version_basis: 99 }), eintrag('ding', neueId(), INHALT.ding(kasten)), eintrag('vorliebe', anna.id, INHALT.vorliebe()),
      { tabelle: 'tagblatt', id: blatt, geloescht: true }])
    assert.deepEqual(kurz(r), Array(4).fill('abgleich.fremd')); assert.ok(r.ergebnisse.every(e => e.zeile === null), 'ohne Zeile')
    assert.deepEqual(r.aenderungen.map(a => a.tabelle), ['vorliebe'], 'Bert sieht nur Eigenes')
    const a = await ab(anna, 0, [])
    assert.equal(von(a, 'tagblatt')[0].geloescht, false); assert.equal(von(a, 'notizbuch').find(x => x.id === notiz).daten.text, 'C')
    assert.equal(kurz(await ab(bert, 0, [eintrag('vorliebe', neueId(), INHALT.vorliebe())]))[0], 'abgleich.fremd', 'feste Kennung: nur die der Person')
  })

  await t.test('Daten eines anderen Kontos auf dem Gerät werden nicht übernommen', async () => {
    const r = await ab(bert, 0, [eintrag('kasten', neueId(), INHALT.kasten())], { benutzer_id: anna.id })
    assert.equal(r.status, 409); assert.equal(r.fehler, 'abgleich.anderes_konto')
    assert.equal(von(await ab(bert, 0, []), 'kasten').length, 0)
  })

  await t.test('Löschen, was der Server nie hatte (ohne Netz begonnen und verworfen), ist in jeder Tabelle erledigt', async () => {
    const t = ['notizbuch', 'kasten', 'ding', 'tagblatt']
    const r = await ab(anna, 0, t.map(tabelle => ({ tabelle, id: neueId(), version_basis: null, daten: null, geloescht: true, geaendert_geraet: z(5) })))
    assert.deepEqual(r.ergebnisse.map(x => [x.tabelle, x.fehler ?? x.status, x.zeile]), t.map(x => [x, 'ok', null]))
  })

  await t.test('Fehler betreffen nur den Eintrag: Schema, Bezug, Regel des Fachs, Tabelle nur zum Lesen, zu tiefes JSON', async () => {
    const N = INHALT.notizbuch, tief = Array.from({ length: 5000 }).reduce(w => ({ a: w }), 1)
    const r = await ab(anna, 0, [
      eintrag('notizbuch', neueId(), N({ mehr: 1 })), eintrag('notizbuch', neueId(), N({ titel: '   ' })), eintrag('notizbuch', neueId(), N({ datum: '2026-02-30' })),
      eintrag('notizbuch', neueId(), N({ fertig_am: '2026-11-30T10:00:00.000Z' })), eintrag('ding', neueId(), INHALT.ding(neueId())),
      eintrag('summe', neueId(), { datum: '2026-12-01', anzahl: 9, zahl: 9 }), { tabelle: 'notizbuch', id: neueId(), daten: null }, eintrag('vorliebe', anna.id, { worte: [tief], farbe: null }),
      eintrag('notizbuch', neueId(), N({ datum: '2026-10-01', titel: 'gut' }))])
    assert.equal(r.status, 200, r.body)
    assert.deepEqual(kurz(r), ['abgleich.schema', 'abgleich.schema', 'abgleich.schema', 'abgleich.schema', 'abgleich.bezug_fehlt', 'abgleich.schema', 'abgleich.schema', 'abgleich.schema', 'ok'])
  })

  await t.test('NUL in Text oder JSON und andere Datenfehler der Datenbank betreffen nur den Eintrag', async () => {
    const n = (text) => eintrag('notizbuch', neueId(), INHALT.notizbuch({ datum: '2026-09-01', text }))
    const v = von(await ab(anna, 0, []), 'vorliebe')[0].version
    // Ohne Prüfung bräche PostgreSQL mit 22021 (Text) bzw. 22P05 (JSON) die ganze Transaktion ab; das Gerät sendete denselben Teil immer wieder.
    const r = await ab(anna, 0, [n('a\u0000b'), eintrag('vorliebe', anna.id, INHALT.vorliebe({ worte: ['x\u0000'] }), { version_basis: v }), n('gut')])
    assert.equal(r.status, 200, r.body); assert.deepEqual(kurz(r), ['abgleich.schema', 'abgleich.schema', 'ok'])
    // Rückfall: Jeder Datenfehler der Datenbank (SQLSTATE-Klasse 22) lehnt nur den Eintrag ab
    await pool.query(`CREATE FUNCTION probe_datenfehler() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.text = 'probe' THEN RAISE EXCEPTION 'probe' USING ERRCODE = '22023'; END IF; RETURN NEW; END $$`)
    await pool.query('CREATE TRIGGER probe_datenfehler BEFORE INSERT OR UPDATE ON notizbuch FOR EACH ROW EXECUTE FUNCTION probe_datenfehler()')
    try { assert.deepEqual(kurz(await ab(anna, 0, [n('probe'), n('auch gut')])), ['abgleich.schema', 'ok']) }
    finally { await pool.query('DROP TRIGGER probe_datenfehler ON notizbuch; DROP FUNCTION probe_datenfehler()') }
  })

  await t.test('Schlüssel: Ein zweites Gerät mit eigener Kennung trifft dieselbe Zeile, auch einen Grabstein', async () => {
    const T = (stufe) => INHALT.tagblatt({ datum: '2026-12-05', stufe })
    const a = await ab(anna, 0, [eintrag('tagblatt', neueId(), T(1))]), b = await ab(anna, 0, [eintrag('tagblatt', neueId(), T(3), { geaendert_geraet: z(10) })])
    const [x, y] = [a.ergebnisse[0], b.ergebnisse[0]]
    assert.deepEqual([x.status, y.status, y.zeile.id, y.zeile.daten.stufe], ['ok', 'konflikt', x.zeile.id, 3])
    // Auf einen anderen, freien Tag verschieben und zurück
    let v = y.zeile.version
    for (const datum of ['2026-12-06', '2026-12-05']) { const e = (await ab(anna, 0, [eintrag('tagblatt', x.zeile.id, INHALT.tagblatt({ datum }), { version_basis: v })])).ergebnisse[0]; assert.deepEqual([e.status, e.zeile.id, e.zeile.daten.datum], ['ok', x.zeile.id, datum]); v = e.zeile.version }
    await ab(anna, 0, [{ tabelle: 'tagblatt', id: x.zeile.id, geloescht: true, version_basis: v, geaendert_geraet: z(20) }])
    const vorher = (await ab(anna, 0, [])).konflikte
    const c = await ab(anna, 0, [eintrag('tagblatt', neueId(), T(2), { geaendert_geraet: z(15) })])
    assert.deepEqual([c.ergebnisse[0].status, c.ergebnisse[0].zeile.id, c.ergebnisse[0].zeile.geloescht, c.konflikte], ['ok', x.zeile.id, false, vorher], 'Tag wieder benutzt, kein Konflikt')
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM tagblatt WHERE benutzer_id = $1 AND datum = '2026-12-05'`, [anna.id])).rows[0].n, 1)
  })

  await t.test('Löschen als Grabstein, Wiederherstellen, spätere Änderung gewinnt gegen das Löschen', async () => {
    const id = neueId(), a = (await ab(anna, 0, [eintrag('kasten', id, INHALT.kasten())])).ergebnisse[0].zeile
    const weg = await ab(anna, a.version, [{ tabelle: 'kasten', id, geloescht: true, version_basis: a.version, geaendert_geraet: z(100) }])
    assert.deepEqual(weg.aenderungen.map(x => [x.id, x.geloescht]), [[id, true]])
    const spaet = await ab(anna, 0, [eintrag('kasten', id, INHALT.kasten({ name: 'doch' }), { version_basis: a.version, geaendert_geraet: z(200) })])
    assert.deepEqual([spaet.ergebnisse[0].status, spaet.ergebnisse[0].gewinner, spaet.ergebnisse[0].zeile.geloescht, spaet.ergebnisse[0].zeile.daten.name], ['konflikt', 'geraet', false, 'doch'])
    const frueh = await ab(anna, 0, [{ tabelle: 'kasten', id, geloescht: true, version_basis: a.version, geaendert_geraet: z(150) }])
    assert.deepEqual([frueh.ergebnisse[0].status, frueh.ergebnisse[0].gewinner, frueh.ergebnisse[0].zeile.geloescht], ['konflikt', 'server', false])
  })

  await t.test('Seiten: höchstens so viele Zeilen je Antwort, zusammen genau der Bestand', async () => {
    const alle = (await ab(anna, 0, [])).aenderungen.map(a => a.id + a.tabelle), vorher = GRENZEN.seite, gesehen = []
    GRENZEN.seite = 3
    try {
      let seit = 0, r
      do { r = await ab(anna, seit, []); assert.ok(r.aenderungen.length <= 3); gesehen.push(...r.aenderungen.map(a => a.id + a.tabelle)); seit = r.stand } while (r.mehr)
    } finally { GRENZEN.seite = vorher }
    assert.ok(alle.length > 6); assert.deepEqual(gesehen, alle)
  })
})

test('Regeln des Fachs: nachziehen, übergehen, Spalten des Servers, Folgen nach dem Korb', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, admin = await adminCookie(app), anna = await konto(app, admin, 'anna'), bert = await konto(app, admin, 'bert')
  const ab = (aenderungen, seit = 0) => abgleichen(app, anna.cookie, aenderungen, { seit }), N = INHALT.notizbuch
  const summe = async (tag) => { const s = (await ab([])).aenderungen.find(a => a.tabelle === 'summe' && a.daten.datum === tag); return s && [s.daten.anzahl, s.daten.zahl] }
  const a = neueId(), b = neueId()

  let r = await ab([eintrag('notizbuch', a, N({ titel: '  viel   Platz ', zahl: 2 })), eintrag('notizbuch', b, N({ zahl: 3 }))])
  assert.equal(r.ergebnisse[0].zeile.daten.titel, 'viel Platz', 'pruefen zieht Felder nach')
  assert.deepEqual(await summe('2026-12-01'), [2, 5], 'danach rechnet einmal nach dem ganzen Korb')
  assert.equal(r.aenderungen.filter(x => x.tabelle === 'summe').length, 1)
  assert.ok(!('intern' in r.aenderungen.find(x => x.tabelle === 'summe').daten) && !r.body.includes('gerechnet aus'), 'nurServer geht nie hinaus')
  assert.match((await pool.query('SELECT intern FROM summe WHERE benutzer_id = $1', [anna.id])).rows[0].intern, /gerechnet aus 2/)

  // Wechsel des Tages: alter und neuer Tag werden neu gerechnet; ohne Wirkung auf den Wert schreibt danach nichts
  const v = r.ergebnisse[1].zeile.version
  r = await ab([eintrag('notizbuch', b, N({ datum: '2026-12-02', zahl: 3 }), { version_basis: v, geaendert_geraet: z(10) })])
  assert.deepEqual([await summe('2026-12-01'), await summe('2026-12-02')], [[1, 2], [1, 3]])
  const stand = r.stand
  r = await ab([eintrag('notizbuch', b, N({ datum: '2026-12-02', zahl: 3, text: 'nur Text' }), { version_basis: r.ergebnisse[0].zeile.version, geaendert_geraet: z(20) })], stand)
  assert.deepEqual(r.aenderungen.map(x => x.tabelle), ['notizbuch'])
  await ab([{ tabelle: 'notizbuch', id: b, geloescht: true, version_basis: r.ergebnisse[0].zeile.version, geaendert_geraet: z(30) }])
  assert.deepEqual(await summe('2026-12-02'), [0, null], 'leer bleibt leer, nicht 0')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM summe WHERE benutzer_id = $1', [bert.id])).rows[0].n, 0)

  // Übergehen: Die Fassung des Servers bleibt, das Ergebnis ist ok
  const va = (await ab([])).aenderungen.find(x => x.id === a).version
  r = await ab([eintrag('notizbuch', a, N({ titel: 'Übergehen' }), { version_basis: va }), eintrag('notizbuch', neueId(), N({ titel: 'Übergehen' }))])
  assert.deepEqual(r.ergebnisse.map(e => [e.status, e.zeile?.daten.titel ?? null]), [['ok', 'viel Platz'], ['ok', null]])

  // zusatz: setzt der Server einmal; was das Gerät dafür mitschickt, zählt nicht
  const F1 = '2026-12-03T10:00:00.000Z', F2 = '2026-12-04T10:00:00.000Z'
  r = await ab([eintrag('notizbuch', a, N({ zahl: 2, fertig_am: F1, zuerst_fertig_am: F2 }), { version_basis: va, geaendert_geraet: z(40) })])
  assert.deepEqual([r.ergebnisse[0].status, r.ergebnisse[0].zeile.daten.zuerst_fertig_am], ['ok', F1])
  r = await ab([eintrag('notizbuch', a, N({ zahl: 2, fertig_am: F2 }), { version_basis: r.ergebnisse[0].zeile.version, geaendert_geraet: z(50) })])
  assert.deepEqual([r.ergebnisse[0].zeile.daten.fertig_am, r.ergebnisse[0].zeile.daten.zuerst_fertig_am], [F2, F1])
})

test('Listen bei gleichzeitiger Änderung: alles aus beiden Fassungen, gleich wer gewinnt', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app } = u, admin = await adminCookie(app), d = await konto(app, admin, 'dora'), V = INHALT.vorliebe
  const senden = (daten, v, s, rest) => abgleichen(app, d.cookie, [{ tabelle: 'vorliebe', id: d.id, version_basis: v, daten: V(daten), ...(s === undefined ? {} : { geaendert_geraet: z(s) }), ...rest }]).then(r => ({ ...r.ergebnisse[0], aenderungen: r.aenderungen }))
  const v0 = (await abgleichen(app, d.cookie)).aenderungen[0].version
  const v1 = (await senden({ farbe: 'Tablet' }, v0, 3900)).zeile.version
  // Handy hat ohne Netz früher ein Wort eingetragen: Der Server gewinnt, das Wort bleibt
  let r = await senden({ worte: ['Nuss'], farbe: 'Handy' }, v0, 3600)
  assert.deepEqual([r.status, r.gewinner, r.zeile.daten.worte, r.zeile.daten.farbe], ['konflikt', 'server', ['Nuss'], 'Tablet'])
  assert.ok(r.zeile.version > v1, 'neue Version und Nummer: andere Geräte bekommen es')
  assert.equal(r.zeile.geaendert_geraet, z(3900), 'die Gerätezeit der Serverfassung bleibt')
  const k = (await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: d.cookie })).json
  assert.deepEqual(k.map(x => [x.gewinner, x.unterlegen.farbe, x.unterlegen.worte]), [['server', 'Handy', ['Nuss']]])
  // Ohne Gerätezeit (der Server gewinnt immer): ebenso; kennt er schon alles, entsteht keine neue Fassung
  r = await senden({ worte: ['Ei'] }, v0); assert.deepEqual(r.zeile.daten.worte, ['Ei', 'Nuss'])
  assert.equal((await senden({ worte: ['Nuss'], farbe: 'alt' }, v0)).zeile.version, r.zeile.version)
  // Das Gerät gewinnt: Kommt etwas vom Server dazu, nennt die Antwort den Server, sonst überschriebe ein offenes Formular die Ergänzung still
  r = await senden({ worte: ['Milch'], farbe: 'neu' }, v0, 5000)
  assert.deepEqual([r.status, r.gewinner, r.zeile.daten.worte, r.zeile.daten.farbe], ['konflikt', 'server', ['Ei', 'Milch', 'Nuss'], 'neu'])
  assert.equal((await senden({ worte: ['Ei', 'Milch', 'Nuss'], farbe: 'x' }, v0, 6000)).gewinner, 'geraet')
  // Mit passender Version gilt die Liste wie gesendet: Bewusst Entferntes kommt nicht zurück
  const v = (await senden({ worte: ['Ei', 'Milch', 'Nuss'], farbe: 'y' }, v0, 7000)).zeile.version
  r = await senden({ worte: ['Ei'], farbe: 'y' }, v, 8000); assert.deepEqual([r.status, r.zeile.daten.worte], ['ok', ['Ei']])
  // In einen Grabstein kommt nichts dazu
  const g = await abgleichen(app, d.cookie, [{ tabelle: 'vorliebe', id: d.id, geloescht: true, version_basis: r.zeile.version, geaendert_geraet: z(9000) }])
  r = await senden({ worte: ['Soja'] }, v, 9500); assert.ok(g.ergebnisse[0].zeile.geloescht); assert.deepEqual(r.zeile.daten.worte, ['Soja'])
})

test('Jede Spalte für sich: Verschiedenes von zwei Geräten bleibt beides, von demselben gilt das Spätere, und aufgehoben wird nur, was verloren ging', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, V = INHALT.vorliebe, NICHTS = { farbe: null, form: null }
  /** Frisches Konto. senden(Werte, Zeiten je Spalte in s, Gerätezeit in s, Version, auf der es aufbaut). */
  const neu = async (name) => {
    const k = await schnellesKonto(u, name), v0 = (await abgleichen(app, k.cookie)).aenderungen.find(z => z.tabelle === 'vorliebe').version
    const senden = async (daten, zeiten, s, basis = v0) => { const r = await abgleichen(app, k.cookie, [eintrag('vorliebe', k.id, { ...V(), ...daten, gesetzt: Object.fromEntries(Object.entries(zeiten).map(([n, x]) => [n, typeof x === 'number' ? z(x) : x])) }, { version_basis: basis, geaendert_geraet: z(s) })]), e = r.ergebnisse[0], d = e.zeile?.daten; return { status: e.fehler ?? e.status, gewinner: e.gewinner, version: e.zeile?.version, jetzt: d && [d.farbe, d.form], daten: d, konflikte: r.konflikte } }
    return { ...k, v0, senden, alt: async () => (await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: k.cookie })).json.map(x => [x.gewinner, x.unterlegen.farbe, x.unterlegen.form]) }
  }
  // Zwei Geräte, zwei Angaben, in beiden Reihenfolgen: gleich, wessen Zeile die spätere ist
  for (const [name, s] of [['frueher', 200], ['spaeter', 50]]) {
    const k = await neu(name); await k.senden({ farbe: 'rot' }, { farbe: 100 }, 100); const r = await k.senden({ form: 'rund' }, { form: s }, s)
    assert.deepEqual([r.status, r.gewinner, r.jetzt, r.konflikte], ['konflikt', 'server', ['rot', 'rund'], 0], name); assert.deepEqual(r.daten.gesetzt, { farbe: z(100), form: z(s) })
    assert.equal((await pool.query('SELECT geaendert_geraet FROM vorliebe WHERE id = $1', [k.id])).rows[0].geaendert_geraet.toISOString(), z(Math.max(100, s)))
  }
  // Dieselbe Angabe: Es zählt ihre eigene Zeit, nicht die der Zeile. Die andere steht unter den Konflikten
  const a = await neu('dieselbe'), v = (await a.senden({ farbe: 'rot' }, { farbe: 100 }, 100)).version; await a.senden({ farbe: 'rot', form: 'rund' }, { farbe: 100, form: 500 }, 500, v)
  let r = await a.senden({ farbe: 'blau' }, { farbe: 300 }, 300); assert.deepEqual([r.jetzt, r.konflikte], [['blau', 'rund'], 1]); assert.deepEqual(await a.alt(), [['geraet', 'rot', 'rund']])
  r = await a.senden({ farbe: 'grau' }, { farbe: 200 }, 900); assert.deepEqual([r.jetzt, r.gewinner, r.konflikte], [['blau', 'rund'], 'server', 2]); assert.deepEqual((await a.alt())[0], ['server', 'grau', 'rund'])
  assert.deepEqual([(await a.senden({ farbe: 'gleichzeitig' }, { farbe: 300 }, 950)).jetzt, (await a.alt()).length], [['blau', 'rund'], 3], 'bei Gleichstand gilt der Server')
  // Herausgenommenes kommt mit einer älteren Fassung nicht zurück; dasselbe von beiden ist kein Verlust, und Bekanntes schreibt nichts
  const b = await neu('heraus'), w = (await b.senden({ farbe: 'rot' }, { farbe: 100 }, 100)).version; await b.senden(NICHTS, { farbe: 200 }, 200, w)
  r = await b.senden({ farbe: 'rot', form: 'eckig' }, { farbe: 100, form: 400 }, 400, w); assert.deepEqual(r.jetzt, [null, 'eckig'])
  const c = await neu('beide'); await c.senden({ farbe: 'rot' }, { farbe: 100 }, 100); r = await c.senden({ farbe: 'rot' }, { farbe: 90 }, 300); assert.deepEqual([r.jetzt, r.konflikte], [['rot', null], 0])
  const vor = r.version; r = await c.senden({ farbe: 'rot' }, { farbe: 80 }, 50); assert.deepEqual([r.status, r.version, r.konflikte], ['konflikt', vor, 0], 'nichts Neues, keine neue Version')
  // Fehlte ihm ein Wort aus der Liste, hat das unterlegene Gerät es vielleicht herausgenommen
  const d = await neu('worte'); await d.senden({ worte: ['Nuss'] }, { worte: 100 }, 100); r = await d.senden({ farbe: 'rot' }, { farbe: 50 }, 50); assert.deepEqual([r.daten.worte, r.jetzt, r.konflikte], [['Nuss'], ['rot', null], 1])
  r = await (await neu('wort')).senden({ worte: ['Nuss'], farbe: 'rot' }, { worte: 100, farbe: 100 }, 100); assert.equal(r.konflikte, 0)
  // Ohne Zeiten entscheidet die Zeile, und verloren ist, was da stand
  const e = await neu('ohne'); await e.senden({ farbe: 'rot' }, {}, 100); r = await e.senden({ form: 'rund' }, {}, 200); assert.deepEqual([r.jetzt, r.konflikte], [[null, 'rund'], 1])
  // Eine Uhr, die vorgeht, gewinnt nicht für immer; unbekannte Spalten fallen weg, Unlesbares lehnt nur den Eintrag ab
  const f = await neu('uhr'); r = await f.senden({ farbe: 'rot' }, { farbe: new Date(Date.now() + 864e5).toISOString(), nix: 5, gesetzt: 5 }, 100); assert.deepEqual(Object.keys(r.daten.gesetzt), ['farbe']); assert.ok(Date.parse(r.daten.gesetzt.farbe) < Date.now() + 5000)
  for (const zeit of ['0001-01-01T00:00:00Z', 'gestern', null]) assert.equal((await f.senden({ farbe: 'x' }, { farbe: zeit }, 200, r.version)).status, 'abgleich.schema', String(zeit))
})

test('Versionen aus der Nummernfolge: jenseits von 32 Bit, zwei Ausnahmen des Auslösers', async (t) => {
  const u = await umgebung(); t.after(() => u.ende())
  const { app, pool } = u, admin = await adminCookie(app), anna = await konto(app, admin, 'anna')
  await pool.query(`SELECT setval('aenderung_nr_folge', 3000000000)`)
  const id = neueId()
  let r = await abgleichen(app, anna.cookie, [eintrag('kasten', id, INHALT.kasten())])
  let k = r.ergebnisse[0].zeile
  assert.deepEqual([k.version, k.aenderung_nr, typeof k.version, r.stand], [3000000001, 3000000001, 'number', 3000000001])
  r = await abgleichen(app, anna.cookie, [eintrag('kasten', id, INHALT.kasten({ name: 'zwei' }), { version_basis: k.version, geaendert_geraet: z(1) })], { seit: r.stand })
  k = r.ergebnisse[0].zeile
  assert.deepEqual([r.ergebnisse[0].status, k.version, r.aenderungen.length], ['ok', 3000000002, 1])

  const mit = (art, sql) => transaktion(pool, async (c) => { await c.query(`SELECT set_config('abgleich.schreiben', $1, true)`, [art]); await c.query(sql, [id]) })
  const lage = async () => { const { rows: [x] } = await pool.query('SELECT aenderung_nr, version, name FROM kasten WHERE id = $1', [id]); return [Number(x.aenderung_nr), Number(x.version), x.name] }
  await mit('nur_nummer', `UPDATE kasten SET name = 'ergänzt' WHERE id = $1`)
  assert.deepEqual(await lage(), [3000000003, 3000000002, 'ergänzt'], 'neue Nummer, alte Version')
  r = await abgleichen(app, anna.cookie, [eintrag('kasten', id, INHALT.kasten({ name: 'drei' }), { version_basis: k.version, geaendert_geraet: z(2) })])
  assert.equal(r.ergebnisse[0].status, 'ok', 'stößt mit keiner Eingabe zusammen')
  const vorher = await lage()
  await mit('still', `UPDATE kasten SET name = 'still' WHERE id = $1`)
  assert.deepEqual(await lage(), [vorher[0], vorher[1], 'still'])
  await assert.rejects(mit('falsch', `UPDATE kasten SET name = 'x' WHERE id = $1`), /abgleich\.schreiben/)
  await pool.query(`UPDATE kasten SET name = 'normal' WHERE id = $1`, [id])
  const nachher = await lage(); assert.ok(nachher[0] > vorher[0] && nachher[0] === nachher[1], 'die Ausnahme gilt nur in ihrer Transaktion')
})
