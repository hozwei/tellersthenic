// Echter OIDC-Ablauf gegen den Test-Anbieter (anbieter.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bestaetigt } from '../server/module/oidc.js'
import { KONTEN, anbieter, anbieterEnv, anmeldungUeber } from './anbieter.js'
import { umgebung, anfrage, adminCookie } from './hilfe.js'

test('OIDC: Konto nur mit Gruppe, Rolle Benutzer, keine Übernahme lokaler Konten', async (t) => {
  const a = await anbieter()
  const u = await umgebung(anbieterEnv(a, 'sport'))
  t.after(async () => { await u.ende(); await a.ende() })
  const { app, pool } = u

  assert.deepEqual((await anfrage(app, 'GET', '/api/v1/anmeldung/optionen')).json, { oidc: { name: 'Nextcloud' } })

  const r = await anmeldungUeber(app)
  assert.equal(r.status, 302)
  assert.equal(r.ort, '/')
  const ich = await anfrage(app, 'GET', '/api/v1/ich', { cookie: r.cookie })
  assert.equal(ich.json.name, 'anna')
  assert.equal(ich.json.rolle, 'benutzer')
  assert.equal(ich.json.lokal, false)
  assert.equal(ich.json.anbieter, 'Nextcloud', 'Dort ändert die Person ihr Passwort')
  assert.equal(ich.json.passwort_aendern, false)
  assert.equal(ich.json.totp_einrichten, false, 'Konto nur über OIDC braucht keinen zweiten Faktor')
  assert.equal((await anfrage(app, 'GET', '/api/v1/ich/konflikte', { cookie: r.cookie })).status !== 403, true)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM vorliebe WHERE id = $1', [ich.json.id])).rows[0].n, 1, 'beimAnlegen des Fachs läuft auch hier')
  // OIDC-Sitzung mit eigener harten Grenze (Vorgabe 14 Tage)
  const { rows: [sz] } = await pool.query(`SELECT art, round(extract(epoch FROM hart_bis - erstellt_am) / 86400) AS tage FROM sitzung WHERE benutzer_id = $1`, [ich.json.id])
  assert.deepEqual({ art: sz.art, tage: Number(sz.tage) }, { art: 'oidc', tage: 14 })

  // zweite Anmeldung: dasselbe Konto
  const r2 = await anmeldungUeber(app)
  assert.equal((await anfrage(app, 'GET', '/api/v1/ich', { cookie: r2.cookie })).json.id, ich.json.id)

  // ohne Gruppe: abgelehnt, kein Konto
  a.setze('otto')
  const r3 = await anmeldungUeber(app)
  assert.equal(r3.ort, '/anmelden?fehler=oidc.keine_gruppe')
  assert.equal(r3.cookie, undefined)

  // gleicher Name wie lokaler Admin: eigenes neues Konto, nie der Admin
  a.setze('chef')
  const r4 = await anmeldungUeber(app)
  const fremd = await anfrage(app, 'GET', '/api/v1/ich', { cookie: r4.cookie })
  assert.equal(fremd.json.name, 'chef-2')
  assert.equal(fremd.json.rolle, 'benutzer')

  // deaktiviert: keine Anmeldung mehr; Gruppe verlassen: ebenso
  const admin = await adminCookie(app)
  assert.equal((await anfrage(app, 'GET', '/api/v1/ich', { cookie: admin })).json.anbieter, null, 'ein Konto mit Passwort')
  await anfrage(app, 'PATCH', `/api/v1/benutzer/${fremd.json.id}`, { cookie: admin, daten: { aktiv: false } })
  assert.equal((await anmeldungUeber(app)).ort, '/anmelden?fehler=oidc.deaktiviert')
  a.setze('anna'); KONTEN.anna.groups = ['familie']
  assert.equal((await anmeldungUeber(app)).ort, '/anmelden?fehler=oidc.keine_gruppe')

  // Rückruf ohne gültiges Cookie
  const ohne = await app.inject({ method: 'GET', url: '/api/v1/oidc/rueckruf?code=x&state=y' })
  assert.equal(ohne.headers.location, '/anmelden?fehler=oidc.ablauf')

  const { rows } = await pool.query('SELECT count(*)::int AS n FROM oidc_identitaet')
  assert.equal(rows[0].n, 2)
})

test('OIDC: Nur eine verlangte neue Eingabe mit demselben Konto macht die Sitzung frisch, eine stille Anmeldung nie', async (t) => {
  KONTEN.anna.groups = ['sport']; const a = await anbieter(), u = await umgebung(anbieterEnv(a, 'sport'))
  t.after(async () => { await u.ende(); await a.ende() })
  const merken = new Map(), r = await anmeldungUeber(u.app, { merken }), frisch = async () => (await u.pool.query('SELECT count(*)::int AS n FROM sitzung WHERE frisch_am IS NOT NULL')).rows[0].n, schluessel = async (cookie) => (await anfrage(u.app, 'POST', '/api/v1/ich/schluessel', { cookie, daten: { name: 'x', art: 'geraet' } })).status
  assert.equal(await frisch(), 0); const still = await anmeldungUeber(u.app, { merken }); assert.equal(await frisch(), 0, 'der Anbieter hatte die Person noch angemeldet'); assert.equal(await schluessel(still.cookie), 403)
  const da = (await u.pool.query('SELECT count(*)::int AS n FROM sitzung')).rows[0].n, f = await anmeldungUeber(u.app, { sitzung: still.cookie, frisch: true, merken }); assert.deepEqual([f.ort, f.cookie], ['/', undefined], 'keine neue Sitzung'); assert.equal((await u.pool.query('SELECT count(*)::int AS n FROM sitzung')).rows[0].n, da)
  assert.equal(await frisch(), 1); assert.equal(await schluessel(still.cookie), 201); assert.equal(await schluessel(r.cookie), 403, 'nur diese Sitzung')
  // Ein anderes Konto beim Anbieter bestätigt nichts
  await u.pool.query('UPDATE sitzung SET frisch_am = NULL'); a.setze('chef'); assert.equal((await anmeldungUeber(u.app, { sitzung: still.cookie, frisch: true })).ort, '/?fehler=oidc.nicht_bestaetigt'); assert.equal(await frisch(), 0); assert.equal((await u.pool.query('SELECT count(*)::int AS n FROM oidc_identitaet')).rows[0].n, 1, 'und legt keines an')
  const ohne = await u.app.inject({ method: 'GET', url: '/api/v1/oidc/start?frisch=1' }); assert.equal(ohne.headers.location, '/anmelden')
  const start = await u.app.inject({ method: 'GET', url: '/api/v1/oidc/start?frisch=1', headers: { cookie: still.cookie } }), ziel = new URL(start.headers.location); assert.deepEqual([ziel.searchParams.get('prompt'), ziel.searchParams.get('max_age')], ['login', '0'])
})

test('OIDC: Bestätigt ist nur dasselbe Konto beim Start, beim Anbieter und in der Sitzung, und nur frisch', () => {
  const jetzt = Date.now() / 1000, gut = { konto: 'a', verlangt: 'a', sitzung: 'a', zeit: jetzt - 60 }
  assert.deepEqual([gut, { ...gut, zeit: null }].map(bestaetigt), [true, true]); for (const x of [{ konto: 'b' }, { verlangt: 'b' }, { sitzung: 'b' }, { konto: undefined, verlangt: undefined, sitzung: undefined }, { zeit: jetzt - 601 }]) assert.equal(bestaetigt({ ...gut, ...x }), false, JSON.stringify(x))
})
