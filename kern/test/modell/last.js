// Lastlauf: mehrere Serverprozesse, 16 Geräte in zwei Haushalten, dazu wechselnde Mitgliedschaften und Erlaubnisse. Jedes Gerät führt seine
// Ströme nur aus den Antworten nach; am Ende muss sein Bestand dem der Datenbank gleichen, sonst hat es eine Nummer übersprungen. Ein Auslöser
// meldet jedes Schreiben, dessen Besitzer nicht gesperrt ist.
//   node kern/test/modell/last.js <Sekunden> <Serverprozesse>          wie im Test
//   node kern/test/modell/last.js <Sekunden> 1 warten                  misst, ob jemand andere aufhält: eine Person mit vollen Körben, 20 Geräte im selben Haushalt
import { sperrenUeberwachen } from './ohne-sperre.js'
import { fork } from 'node:child_process'
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { INHALT, URL_APP, umgebung } from '../hilfe.js'
import { pool as neuerPool } from '../../server/db.js'
import { bauen } from '../../server/app.js'
import { lesen } from '../../server/einstellungen.js'
import { cookieName, tokenHash } from '../../server/hilfen.js'
import { personAnlegen } from '../../server/person.js'
import { transaktion } from '../../server/db.js'
import { mitgliedschaftBeenden } from '../../server/haushalt.js'
import { alsAndereAnfrage, haushalt, mitSperren, person } from '../../server/sperren.js'
import { fach as probe } from '../probe/server/fach.js'
import { fachLesen } from '../../server/fach.js'

const DATEI = fileURLToPath(import.meta.url)
const schlaf = (ms) => new Promise(r => setTimeout(r, ms))
const wahl = (l) => l[randomInt(l.length)]

if (process.send && process.argv[2] === 'server') {
  const fach = fachLesen(probe), e = lesen(JSON.parse(process.env.LAST_UMGEBUNG || '{}'), fach), pool = neuerPool(e.db), app = await bauen(e, pool, fach, { logger: false })
  process.send(await app.listen({ port: 0, host: '127.0.0.1' }))
  process.on('disconnect', () => process.exit(0))
}

/** @param {{sekunden?: number, prozesse?: number, warten?: boolean}} [o] */
export async function lastlauf({ sekunden = 6, prozesse = 2, warten = false } = {}) {
  const u = await umgebung({ APP_PROXY: '127.0.0.1' }), { pool, fach } = u, d = u.e.db, kinder = []
  const env = { APP_URL: URL_APP, APP_DB_HOST: d.host, APP_DB_PORT: String(d.port), APP_DB_NAME: d.database, APP_DB_BENUTZER: d.user, ...(d.password ? { APP_DB_PASSWORT: d.password } : {}), APP_GEHEIM_SCHLUESSEL: 'nur-fuer-tests-'.repeat(3), APP_PROXY: '127.0.0.1' }
  const r = { fehler: [], ohneSperre: [], luecken: [], geschrieben: 0, geprueft: 0, abgelehnt: 0, besetzt: 0 }
  try {
    // Acht Personen, je vier in einem Haushalt; angemeldet ohne Umweg über Passwörter
    const personen = []
    for (let i = 0; i < 8; i++) {
      const id = await transaktion(pool, (c) => personAnlegen(c, fach, { name: 'last' + i, anzeigename: 'Last ' + i })), token = randomBytes(32).toString('base64url')
      await pool.query(`INSERT INTO sitzung (token_hash, benutzer_id, art, hart_bis, laeuft_ab) VALUES ($1, $2, 'oidc', now() + interval '1 day', now() + interval '1 day')`, [tokenHash(token), id])
      personen.push({ id, cookie: cookieName(u.e) + '=' + token, h: (await pool.query('SELECT haushalt_id AS id FROM haushalt_mitglied WHERE benutzer_id = $1', [id])).rows[0].id })
    }
    const H = [personen[0].h, personen[4].h]
    for (const [i, p] of personen.entries()) if (i % 4) await pool.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [H[i >> 2], p.id])
    for (const a of personen) for (const b of personen) if (a !== b) await pool.query(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'tagebuch', 'eintragen', $2)`, [a.id, b.id])
    await sperrenUeberwachen(pool, fach)

    const adressen = await Promise.all(Array.from({ length: prozesse }, () => new Promise((ok, f) => { const k = fork(DATEI, ['server'], { env: { ...process.env, LAST_UMGEBUNG: JSON.stringify(env) } }); kinder.push(k); k.once('message', ok); k.once('error', f); k.once('exit', (c) => f(new Error('Server endete mit ' + c))) })))
    const senden = async (p, daten, pfad = '/abgleich', methode = 'POST') => {
      const a = await fetch(wahl(adressen) + '/api/v1' + pfad, { method: methode, headers: { cookie: p.cookie, origin: URL_APP, 'content-type': 'application/json', 'x-forwarded-for': `10.${randomBytes(3).join('.')}` }, ...(daten ? { body: JSON.stringify(daten) } : {}) })
      if (a.status === 200) return a.json()
      if ([429, 503].includes(a.status)) { r.besetzt++; return null }
      throw new Error(`${pfad}: ${a.status} ${(await a.text()).slice(0, 200)}`)
    }
    const eintrag = (p, i) => {
      const tag = '2026-12-0' + (1 + randomInt(5)), jetzt = new Date().toISOString(), basis = { id: randomUUID(), geaendert_geraet: jetzt }
      return [
        () => ({ ...basis, tabelle: 'tagebuch', daten: INHALT.tagebuch({ datum: tag, text: 'Text ' + i }) }),
        () => ({ ...basis, tabelle: 'tagblatt', daten: INHALT.tagblatt({ datum: tag, stufe: 1 + randomInt(4) }) }),
        () => ({ ...basis, tabelle: 'gabe', daten: INHALT.gabe(wahl(personen).id, { datum: tag, text: 'für dich ' + i }) }),
        () => ({ ...basis, tabelle: 'geheimnis', daten: INHALT.geheimnis({ datum: tag, notiz: String(i) }) }),
        () => ({ ...basis, tabelle: 'zettel', haushalt_id: p.h2, daten: INHALT.zettel({ titel: 'Zettel ' + i, kuerzel: wahl([null, 'a', 'b']) }) }),
        () => ({ ...basis, tabelle: 'korbzeile', haushalt_id: p.h2, daten: INHALT.korbzeile({ artikel: wahl(['milch', 'brot', 'salz']), anteile: [{ schluessel: wahl(['x', 'y', 'z']), menge: i % 9, am: jetzt }] }) })
      ][randomInt(6)]()
    }
    for (const [i, p] of personen.entries()) p.h2 = H[i >> 2]

    /** Ein Gerät: hält seine Ströme allein aus den Antworten. */
    const geraet = (p) => ({ p, stroeme: new Map(), zeilen: new Map(), anfrage: null })
    const runde = async (g, aenderungen) => {
      const { p } = g
      for (const s of ['ich:' + p.id, 'empfindlich:' + p.id]) if (!g.stroeme.has(s)) g.stroeme.set(s, { strom: s, seit: 0, bereinigt: 0 })
      const daten = g.anfrage ?? { stroeme: [...g.stroeme.values()], aenderungen, ...(aenderungen.length ? { anfrage: randomUUID() } : {}) }
      const a = await senden(p, daten)
      if (!a) { if (aenderungen.length || g.anfrage) g.anfrage = daten; return true } // später dieselbe noch einmal
      if (randomInt(20) === 0 && !g.anfrage && aenderungen.length) { g.anfrage = daten; return true } // Antwort verloren
      g.anfrage = null
      r.geschrieben += a.ergebnisse.filter(x => x.status !== 'abgelehnt').length; r.abgelehnt += a.ergebnisse.filter(x => x.status === 'abgelehnt').length
      let mehr = false
      for (const s of a.stroeme) {
        const da = g.stroeme.get(s.strom)
        if (!da) continue
        if (s.voll) { g.stroeme.set(s.strom, { strom: s.strom, seit: 0, bereinigt: s.bereinigt }); g.zeilen.delete(s.strom); mehr = true; continue }
        if (!g.zeilen.has(s.strom)) g.zeilen.set(s.strom, new Map())
        for (const x of s.aenderungen) if (x.geloescht) g.zeilen.get(s.strom).delete(x.id); else g.zeilen.get(s.strom).set(x.id, x.aenderung_nr)
        g.stroeme.set(s.strom, { strom: s.strom, seit: s.stand, laden_bis: s.laden_bis, bereinigt: s.bereinigt }); mehr ||= s.mehr
      }
      const meine = new Set(a.haushalte.filter(h => !h.ruht).map(h => 'h:' + h.id))
      for (const s of [...g.stroeme.keys()]) if (s.startsWith('h:') && !meine.has(s)) { g.stroeme.delete(s); g.zeilen.delete(s) }
      for (const s of meine) if (!g.stroeme.has(s)) { g.stroeme.set(s, { strom: s, seit: 0, bereinigt: 0 }); mehr = true }
      return mehr
    }
    const bis = Date.now() + sekunden * 1000

    if (warten) {
      // Person 0 schickt volle Körbe, 20 Geräte ihres Haushalts lesen, Unbeteiligte arbeiten normal, dazu eine leere Abfrage als Maß für den Rechner
      const zeiten = { unbeteiligt: [], haushalt: [], anmeldung: [], leer: [] }, messen = async (n, fn) => { const t = performance.now(); await fn(); zeiten[n].push(performance.now() - t) }
      const schleife = async (fn, pause) => { while (Date.now() < bis) { await fn(); await schlaf(pause) } }, geraete = Array.from({ length: 20 }, (_, i) => geraet(personen[1 + i % 3])), andere = [4, 5, 6, 7].map(i => geraet(personen[i]))
      let i = 0
      await Promise.all([
        ...[0, 1].map(() => schleife(() => senden(personen[0], { stroeme: [], anfrage: randomUUID(), aenderungen: Array.from({ length: 300 }, () => eintrag(personen[0], ++i)) }), 0)),
        ...geraete.map(g => schleife(() => messen('haushalt', () => runde(g, [])), 300)), ...andere.map(g => schleife(() => messen('unbeteiligt', () => runde(g, [eintrag(g.p, ++i)])), 100)),
        schleife(() => messen('anmeldung', () => fetch(adressen[0] + '/api/v1/anmeldung', { method: 'POST', headers: { origin: URL_APP, 'content-type': 'application/json', 'x-forwarded-for': `10.${randomBytes(3).join('.')}` }, body: JSON.stringify({ name: 'gibtsnicht' + randomInt(1e9), passwort: 'falsches-Passwort-1' }) }).then(x => x.text())), 500),
        schleife(() => messen('leer', () => pool.query('SELECT 1')), 50)
      ])
      return { ...r, zeiten: Object.fromEntries(Object.entries(zeiten).map(([n, l]) => { l.sort((a, b) => a - b); const p = (x) => Math.round(l[Math.min(l.length - 1, Math.floor(l.length * x))] * 100) / 100; return [n, { anzahl: l.length, median: p(0.5), p99: p(0.99), hoechstens: p(1) }] })) }
    }

    const geraete = [...personen, ...personen].map(geraet)
    let i = 0
    await Promise.all([
      ...geraete.map(async (g) => { while (Date.now() < bis) { await runde(g, Array.from({ length: randomInt(6) }, () => eintrag(g.p, ++i))).catch(e => r.fehler.push(e.message)); if (r.fehler.length > 5) return } }),
      // Nebenher: Erlaubnis geben und entziehen, austreten und wieder beitreten
      alsAndereAnfrage(async () => { while (Date.now() < bis) {
        const a = wahl(personen), b = wahl(personen.filter(x => x !== a))
        await mitSperren(pool, { besitzer: () => [person(a.id), person(b.id)] }, async (c) => {
          const { rowCount } = await c.query('UPDATE freigabe SET widerrufen_am = now() WHERE geber = $1 AND empfaenger = $2::text AND widerrufen_am IS NULL', [a.id, b.id])
          if (!rowCount) await c.query(`INSERT INTO freigabe (geber, bereich, zweck, empfaenger) VALUES ($1, 'tagebuch', 'eintragen', $2)`, [a.id, b.id])
        }).catch(e => { if (e.status !== 503) r.fehler.push(e.message) })
        const p = personen[[1, 2, 3, 5, 6, 7][randomInt(6)]]
        await mitSperren(pool, { besitzer: () => [person(p.id), haushalt(p.h2)] }, async (c) => {
          if ((await c.query('SELECT 1 FROM haushalt_mitglied WHERE haushalt_id = $1 AND benutzer_id = $2', [p.h2, p.id])).rowCount) await mitgliedschaftBeenden(c, p.h2, p.id)
          else await c.query(`INSERT INTO haushalt_mitglied (haushalt_id, benutzer_id, rolle) VALUES ($1, $2, 'mitglied')`, [p.h2, p.id])
        }).catch(e => { if (e.status !== 503) r.fehler.push(e.message) })
        await schlaf(40)
      } })
    ])
    // Ruhe: Jedes Gerät gleicht ab, bis nichts mehr kommt, danach alle noch einmal
    for (let n = 0; n < 2; n++) for (const g of geraete) for (let k = 0; (await runde(g, [])) && k < 200; k++);
    for (const g of geraete) for (const [strom, st] of g.stroeme) {
      const [art, id] = strom.split(':'), da = g.zeilen.get(strom) ?? new Map(), soll = new Map()
      for (const t of fach.abgleich.imStrom(art)) for (const x of (await pool.query(`SELECT id, aenderung_nr FROM ${t.name} WHERE ${t.besitzer} = $1 AND geloescht_am IS NULL`, [id])).rows) soll.set(x.id, Number(x.aenderung_nr))
      r.geprueft += soll.size
      for (const [k, n] of soll) if (da.get(k) !== n) r.luecken.push(`${strom}: ${k} ist ${n}, auf dem Gerät ${da.get(k)} (Stand ${st.seit})`)
      for (const k of da.keys()) if (!soll.has(k)) r.luecken.push(`${strom}: ${k} zu viel`)
    }
    r.ohneSperre = (await pool.query('SELECT DISTINCT tabelle, left(was, 200) AS was FROM last_ohne_sperre LIMIT 5')).rows
    return r
  } finally { for (const k of kinder) { k.removeAllListeners('exit'); k.kill() } await u.ende() }
}

if (process.argv[1] === DATEI && !process.send) {
  const [s = 60, p = 2, warten] = process.argv.slice(2)
  console.log(JSON.stringify(await lastlauf({ sekunden: Number(s), prozesse: Number(p), warten: warten === 'warten' }), null, 1))
}
