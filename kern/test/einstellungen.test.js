import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lesen, EinstellungsFehler } from '../server/einstellungen.js'

const G = { APP_GEHEIM_SCHLUESSEL: 'x'.repeat(32) }

test('APP_GEHEIM_SCHLUESSEL ist Pflicht, mindestens 32 Zeichen', () => {
  assert.throws(() => lesen({ APP_URL: 'https://a.de' }), (err) => err instanceof EinstellungsFehler && /APP_GEHEIM_SCHLUESSEL/.test(err.message))
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_GEHEIM_SCHLUESSEL: 'x'.repeat(31) }), /32 Zeichen/)
  assert.equal(lesen({ APP_URL: 'https://a.de', ...G }).geheimSchluessel, G.APP_GEHEIM_SCHLUESSEL)
})

test('APP_URL ist Pflicht und ohne Pfad', () => {
  assert.throws(() => lesen({}), EinstellungsFehler)
  assert.throws(() => lesen({ APP_URL: 'ftp://x' }), /https/)
  assert.throws(() => lesen({ APP_URL: 'https://x.de/sport' }), /ohne Pfad/)
  const e = lesen({ APP_URL: 'https://essen.example.org/', ...G })
  assert.equal(e.url, 'https://essen.example.org')
  assert.equal(e.sicher, true)
  assert.equal(e.sicherung.anzahl, 14)
  assert.equal(e.oidc, null)
})

test('Zahlen und Uhrzeit werden geprüft', () => {
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_DB_PORT: 'abc' }), /APP_DB_PORT/)
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_SICHERUNG_UHRZEIT: '25:00' }), /HH:MM/)
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_SICHERUNG_ANZAHL: '0', ...G }), /ANZAHL/)
})

test('Proxy nur, wenn angegeben', () => {
  assert.deepEqual(lesen({ APP_URL: 'https://a.de', ...G }).proxy, [])
  assert.deepEqual(lesen({ APP_URL: 'https://a.de', APP_PROXY: '192.0.2.20, 10.0.0.0/8', ...G }).proxy, ['192.0.2.20', '10.0.0.0/8'])
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_PROXY: 'alle' }), /APP_PROXY/)
})

test('OIDC braucht alle Angaben', () => {
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_OIDC_AUSSTELLER: 'https://cloud.example' }), /APP_OIDC_CLIENT_ID.*APP_OIDC_GRUPPE.*SECRET/)
  const e = lesen({ APP_URL: 'https://a.de', APP_OIDC_AUSSTELLER: 'https://c', APP_OIDC_CLIENT_ID: 'id', APP_OIDC_CLIENT_SECRET: 's', APP_OIDC_GRUPPE: 'essen', ...G })
  assert.equal(e.oidc.gruppenClaim, 'groups')
  assert.equal(e.oidc.name, 'Nextcloud')
})

test('Secret-Datei ohne Leserecht: Abbruch mit der UID des Dienstes', { skip: process.getuid?.() === 0 && 'als root ist jede Datei lesbar' }, async (t) => {
  const ordner = await mkdtemp(join(tmpdir(), 'app-geheim-')), datei = join(ordner, 'db_passwort')
  t.after(() => rm(ordner, { recursive: true, force: true }))
  await writeFile(datei, 'geheim\n')
  assert.equal(lesen({ APP_URL: 'https://a.de', APP_DB_PASSWORT_DATEI: datei, ...G }).db.password, 'geheim')
  await chmod(datei, 0o000)
  assert.throws(() => lesen({ APP_URL: 'https://a.de', APP_DB_PASSWORT_DATEI: datei, ...G }), (err) => err instanceof EinstellungsFehler
    && err.message.includes(`nicht lesbar (EACCES; der Dienst läuft als UID ${process.getuid()}`))
})

test('Falsche Angaben brechen den Start ab, bevor etwas angelegt ist: Netze des Proxys, Zeitzone, OIDC ohne Aussteller', () => {
  const l = (x) => () => lesen({ APP_URL: 'https://a.de', ...G, ...x })
  for (const p of ['0.0.0.0/0', '::/0', '10.0.0.0/33', '10.0.0', '300.1.1.1', ':::', 'fd00::/200', '10.0.0.0/8/8']) assert.throws(l({ APP_PROXY: p }), (e) => e instanceof EinstellungsFehler && /APP_PROXY/.test(e.message), p)
  const vorher = process.env.TZ; for (const TZ of ['Europe/Berln', 'europe/berlin', '+02:00', 'Mitteleuropa']) assert.throws(l({ TZ }), (e) => e instanceof EinstellungsFehler && e.message.includes(`TZ: Mit der Zeitzone „${TZ}“`), TZ); for (const TZ of ['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC', 'Etc/GMT+5', ':Europe/Berlin', '']) l({ TZ })(); assert.equal(process.env.TZ, vorher)
  const o = { APP_OIDC_CLIENT_ID: 'i', APP_OIDC_GRUPPE: 'g', APP_OIDC_CLIENT_SECRET: 's' }; for (const x of [o, { APP_OIDC_GRUPPE: 'g' }, { APP_OIDC_CLIENT_ID: 'i' }, { APP_OIDC_CLIENT_SECRET: 's' }, { APP_OIDC_CLIENT_SECRET_DATEI: '/x' }]) assert.throws(l(x), /APP_OIDC_AUSSTELLER fehlt/); assert.throws(l({ ...o, APP_OIDC_AUSSTELLER: 'cloud.example.org' }), /mit https:\/\//)
  const u = { ...o, APP_OIDC_AUSSTELLER: 'http://c', APP_OIDC_UNSICHER_HTTP: 'ja' }; assert.equal(l(u)().oidc.unsicherHttp, true); assert.throws(l({ ...u, NODE_ENV: 'production' }), /mit https:\/\//, 'im Image nie'); assert.throws(l({ ...u, APP_OIDC_UNSICHER_HTTP: undefined }), /mit https:\/\//); assert.equal(l({ ...u, APP_OIDC_AUSSTELLER: 'https://c', NODE_ENV: 'production' })().oidc.unsicherHttp, false)
  const v = l({})(); assert.deepEqual([v.port, v.sicherung.uhrzeit, v.sicherung.anzahl, v.sitzung.oidcTage], [8080, '03:15', 14, 14])
})
