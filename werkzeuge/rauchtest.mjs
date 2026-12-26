// Rauchtest gegen eine laufende Installation: anmelden mit dem Einmalpasswort und zweitem Faktor, Haushalt und Angaben anlegen; nach dem Sichern weiter
// ändern; nach dem Zurückspielen prüfen, dass Inhalte aus der Sicherung kommen und Rechte aus dem Stand davor. Ohne Pakete, nur mit Node.
// Aufruf: APP_ADMIN_PASSWORT=… node werkzeuge/rauchtest.mjs vorher      dann: sichern
//         node werkzeuge/rauchtest.mjs aendern                           dann: Dienst stoppen, wiederherstellen, starten
//         node werkzeuge/rauchtest.mjs nachher
//   APP_ADRESSE   wo der Server lauscht (Vorgabe http://127.0.0.1:8080)     APP_URL, APP_ADMIN_NAME  wie in compose.yaml
//   APP_RAUCHTEST Datei für den Zwischenstand (Vorgabe rauchtest.json im Ordner für Temporäres). Nur für Wegwerf-Installationen.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base32Lesen, hotp, schritt } from '../kern/server/totp.js'

const env = process.env, ADRESSE = env.APP_ADRESSE || 'http://127.0.0.1:8080', URL_APP = env.APP_URL || 'https://essen.example.org', NAME = env.APP_ADMIN_NAME || 'vorname', DATEI = env.APP_RAUCHTEST || join(tmpdir(), 'rauchtest.json')
const kekse = new Map()
async function ruf(methode, pfad, daten, soll = 200) {
  const r = await fetch(ADRESSE + '/api/v1' + pfad, { method: methode, headers: { origin: URL_APP, cookie: [...kekse].map(([k, w]) => `${k}=${w}`).join('; '), ...(daten === undefined ? {} : { 'content-type': 'application/json' }) }, body: daten === undefined ? undefined : JSON.stringify(daten) })
  for (const c of r.headers.getSetCookie()) { const [k, w] = c.split(';')[0].split(/=(.*)/s); if (w) kekse.set(k, w); else kekse.delete(k) }
  const text = await r.text()
  assert.equal(r.status, soll, `${methode} ${pfad}: ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}
/** Ein Code gilt nur einmal: notfalls der des nächsten Zeitschritts, den der Server auch annimmt, sonst warten. */
async function code(stand) {
  const n = Math.max(schritt(), (stand.schritt ?? 0) + 1)
  while (n > schritt() + 1) await new Promise(ok => setTimeout(ok, 500))
  stand.schritt = n
  return hotp(base32Lesen(stand.schluessel), n)
}
async function anmelden(stand) {
  const r = await ruf('POST', '/anmeldung', { name: NAME, passwort: stand.passwort })
  assert.equal(r.zweiter_faktor, true, 'der zweite Faktor gilt noch')
  return ruf('POST', '/anmeldung/code', { code: await code(stand) })
}
/** Das eigene Profil über den Abgleich lesen und die Größe setzen. */
async function profil(ich) { const { stroeme: [s] } = await ruf('POST', '/abgleich', { stroeme: [{ strom: 'ich:' + ich.id, seit: 0, bereinigt: 0 }], aenderungen: [] }); if (s.voll) return (await ruf('POST', '/abgleich', { stroeme: [{ strom: 'ich:' + ich.id, seit: 0, bereinigt: s.bereinigt }], aenderungen: [] })).stroeme[0].aenderungen.find(z => z.tabelle === 'profil'); return s.aenderungen.find(z => z.tabelle === 'profil') }
async function groesse(ich, groesse_cm) {
  const z = await profil(ich), { ergebnisse: [e] } = await ruf('POST', '/abgleich', { stroeme: [], anfrage: randomUUID(), aenderungen: [{ tabelle: 'profil', id: ich.id, version_basis: z.version, daten: { ...z.daten, groesse_cm }, geaendert_geraet: new Date().toISOString(), geloescht: false }] })
  assert.equal(e.status, 'ok', JSON.stringify(e))
}
const ereignisse = async () => (await ruf('GET', '/zugriffe')).ereignisse.map(x => `${x.art} ${x.am}`)
const haushalte = async () => (await ruf('GET', '/haushalte')).map(h => h.name).sort()

const schritte = {
  async vorher() {
    const stand = { passwort: 'Rauchtest-' + randomBytes(9).toString('base64url') }
    await ruf('POST', '/anmeldung', { name: NAME, passwort: env.APP_ADMIN_PASSWORT })
    await ruf('POST', '/ich/passwort', { alt: env.APP_ADMIN_PASSWORT, neu: stand.passwort })
    stand.schluessel = new URL((await ruf('POST', '/ich/totp/start', {})).uri).searchParams.get('secret')
    await ruf('POST', '/ich/totp/bestaetigen', { code: await code(stand) })
    await ruf('POST', '/haushalte', { name: 'Vorher', id: randomUUID() }, 201)
    await groesse(await ruf('GET', '/ich'), 171)
    stand.weg = (await ruf('POST', '/benutzer', { name: 'gehtweg', anzeigename: 'Geht weg' }, 201)).benutzer.id
    stand.kekse = [...kekse]
    return stand
  },
  async aendern(stand) {
    for (const [k, w] of stand.kekse) kekse.set(k, w)
    const ich = await ruf('GET', '/ich')
    await ruf('POST', '/haushalte', { name: 'Danach', id: randomUUID() }, 201)
    await groesse(ich, 180)
    assert.equal((await profil(ich)).daten.groesse_cm, 180)
    // Rechte nach der Sicherung: ein Konto verschwindet, eines kommt dazu
    await ruf('DELETE', '/benutzer/' + stand.weg, undefined, 204)
    await ruf('POST', '/benutzer', { name: 'kommtdazu', anzeigename: 'Kommt dazu' }, 201)
    stand.haushalte = await haushalte()
    stand.ereignisse = await ereignisse()
    stand.kekse = [...kekse]
    return stand
  },
  async nachher(stand) {
    for (const [k, w] of stand.kekse) kekse.set(k, w)
    await ruf('GET', '/ich', undefined, 401) // Sitzungen von vorher gelten nicht mehr
    kekse.clear()
    const ich = await anmelden(stand)
    assert.equal((await profil(ich)).daten.groesse_cm, 171, 'Inhalte kommen aus der Sicherung')
    assert.deepEqual(await haushalte(), stand.haushalte, 'Haushalte bleiben die des Standes vor dem Zurückspielen')
    assert.deepEqual((await ruf('GET', '/benutzer')).map(b => b.name).sort(), [NAME, 'kommtdazu'].sort(), 'Konten bleiben die des Standes vor dem Zurückspielen')
    const jetzt = await ereignisse()
    assert.ok(stand.ereignisse.length > 0 && stand.ereignisse.every(x => jetzt.includes(x)), 'was am Konto geschah, geht nicht verloren')
    // Und es geht weiter: schreiben und lesen
    await groesse(ich, 172)
    assert.equal((await profil(ich)).daten.groesse_cm, 172)
    return stand
  }
}
const was = process.argv[2]
if (!Object.hasOwn(schritte, was)) { console.error(`Aufruf: rauchtest.mjs ${Object.keys(schritte).join(' | ')}`); process.exit(2) }
writeFileSync(DATEI, JSON.stringify(await schritte[was](was === 'vorher' ? null : JSON.parse(readFileSync(DATEI, 'utf8')))), { mode: 0o600 })
console.log(`Rauchtest „${was}“ bestanden`)
