// compose.yaml, Doku und marke.js passen zusammen (ohne Docker prüfbar; den Start mit Docker prüft der Rauchtest der CI).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lesen as einstellungenLesen } from '../kern/server/einstellungen.js'
import { MARKE } from '../marke.js'

const lesen = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), roh = lesen('compose.yaml'), compose = roh.split('\n').filter(z => !/^\s*#/.test(z)).join('\n'), T = MARKE.technisch
const dienst = (name) => { const i = compose.indexOf(`\n  ${name}:\n`), j = compose.slice(i + 1).search(/\n(?:  )?[a-z][a-z_-]*:(?: |\n)/); assert.ok(i > 0, name); return compose.slice(i, i + 1 + j + 1) }

test('Einrichtungsskript nimmt das Passwort aus POSTGRES_PASSWORD, nicht aus der Secret-Datei; die Rolle der App ist kein Superuser', () => {
  const anfang = compose.indexOf('  db_rolle:\n    content: |'); assert.ok(anfang > 0, 'Skript db_rolle')
  const skript = compose.slice(anfang, compose.indexOf('\nsecrets:', anfang))
  // Es läuft als postgres (UID 70); die Secret-Datei gehört UID 1000 und ist für postgres nicht lesbar
  assert.doesNotMatch(skript, /\/run\/secrets/); assert.match(skript, /-v pw="\$\$POSTGRES_PASSWORD"/); assert.match(skript, /if \[ -z "\$\$POSTGRES_PASSWORD" \]; then [^\n]*exit 1; fi/)
  assert.match(skript, new RegExp(`CREATE ROLE ${T} LOGIN PASSWORD :'pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;`)); assert.match(skript, /ALTER ROLE postgres PASSWORD NULL;/); for (const x of ['DATABASE', 'SCHEMA public']) assert.ok(skript.includes(`ALTER ${x}${x === 'DATABASE' ? ' ' + T : ''} OWNER TO ${T};`), x)
})

test('Secret-Dateien: nie im Repo oder im Image, alle nötigen im Schnellstart', () => {
  const alle = [...roh.matchAll(/^[ #]*file: \.\/([\w.-]+)$/gm)].map(m => m[1]).sort(), noetig = [...compose.matchAll(/^ {4}file: \.\/([\w.-]+)$/gm)].map(m => m[1]).sort()
  assert.deepEqual(alle, ['db_passwort.txt', 'geheim_schluessel.txt', 'oidc_secret.txt']); assert.deepEqual(noetig, ['db_passwort.txt', 'geheim_schluessel.txt'])
  for (const d of alle) for (const f of ['.gitignore', '.dockerignore']) assert.ok(lesen(f).split('\n').includes(d), `${d} fehlt in ${f}`)
  for (const readme of ['README.md', 'README.en.md']) for (const d of noetig) { assert.ok(lesen(readme).includes(`openssl rand -base64 32 > ${d}`), `${readme}: ${d}`); assert.match(lesen(readme), new RegExp(`chown 1000:1000 [^\\n]*${d.replace('.', '\\.')}`)) }
  assert.doesNotMatch(compose, /PASSWORT: (?!\/)|SCHLUESSEL: (?!\/)/, 'kein Geheimnis im Klartext')
})

test('Datenbank: Fehler ohne DETAIL im Log, nur im internen Netz, dieselbe Hauptversion wie die Werkzeuge im Image', () => {
  const db = dienst('db'); assert.match(db, /^ {4}command: \["postgres", "-c", "log_error_verbosity=terse"\]$/m); assert.match(db, /networks:\n {6}- intern\n/); assert.doesNotMatch(db, /aussen|ports:/); assert.match(compose, /intern:\n {4}internal: true/)
  for (const m of [/target: \/docker-entrypoint-initdb\.d\/10-rolle\.sh\n {8}mode: 0555/, /db-daten:\/var\/lib\/postgresql$/m, /^ {4}restart: unless-stopped$/m, /POSTGRES_PASSWORD_FILE: \/run\/secrets\/db_passwort/, /pg_isready/]) assert.match(db, m)
  assert.equal(/image: postgres:(\d+)-alpine/.exec(db)?.[1], /postgresql(\d+)-client/.exec(lesen('Dockerfile'))?.[1])
})

test('App: schreibgeschützt, ohne Rechte, mit Grenzen; TZ und Weg nach draußen sind gesetzt', () => {
  const app = dienst(T); for (const m of [/read_only: true/, /cap_drop:\n {6}- ALL/, /no-new-privileges:true/, /mem_limit:/, /pids_limit:/, /tmpfs:\n {6}- \/tmp/, /TZ: \S+/, /- aussen/, /max-size:/, /"127\.0\.0\.1:8080:8080"/, /^ {4}restart: unless-stopped$/m, /condition: service_healthy/, /^ {6}- sicherung:\/sicherung$/m, /APP_PROXY: \d/, /APP_DB_PASSWORT_DATEI: \/run\/secrets\/db_passwort\n/, /APP_GEHEIM_SCHLUESSEL_DATEI: \/run\/secrets\/geheim_schluessel\n/, /secrets:\n {6}- db_passwort\n {6}- geheim_schluessel\n/]) assert.match(app, m)
})

test('Namen in Compose, Dockerfile und Workflows kommen aus marke.js; kein Name und kein Vorsatz des Vorbilds', () => {
  assert.match(compose, new RegExp(`^name: ${T}$`, 'm')); assert.match(compose, new RegExp(`image: ghcr\\.io/[a-z0-9-]+/${T}:latest`)); assert.match(compose, new RegExp(`POSTGRES_DB: ${T}`)); assert.match(lesen('Dockerfile'), new RegExp(`ln -s /app/server/befehl\\.js /usr/local/bin/${T}\\b`))
  assert.ok(lesen('server/befehl.js').startsWith('#!/usr/bin/env node\n'), 'als Befehl aufrufbar'); assert.equal(JSON.parse(lesen('package.json')).name, T); assert.equal(MARKE.quelle, compose.replace(/[\s\S]*image: ghcr\.io\/([^:]+):latest[\s\S]*/, 'https://github.com/$1'))
  for (const p of ['compose.yaml', 'Dockerfile', '.dockerignore', '.gitignore', '.github/workflows/ci.yml', '.github/workflows/nachts.yml', '.github/workflows/plattform.yml', '.github/workflows/aufraeumen.yml']) assert.doesNotMatch(lesen(p), /kellersthenic|\bKS_|totp_schluessel/i, p)
})

test('Jede Umgebungsvariable steht in beiden READMEs und umgekehrt; die in compose.yaml gibt es', () => {
  const quelle = lesen('kern/server/einstellungen.js'), gelesen = new Set([...quelle.matchAll(/\benv\.(APP_[A-Z_]+)|geheim\(env, '(APP_[A-Z_]+)'|zahl\(env, '(APP_[A-Z_]+)'/g)].map(m => m[1] ?? m[2] ?? m[3])); assert.ok(gelesen.size > 20)
  const ohneDatei = (t, muster) => new Set([...t.matchAll(muster)].map(m => m[1].replace(/_DATEI$/, '')))
  for (const readme of ['README.md', 'README.en.md']) assert.deepEqual([...ohneDatei(lesen(readme).replace(/```[\s\S]*?```/g, ''), /`(APP_[A-Z_]+)(?::[^`]*)?`/g)].sort(), [...gelesen].sort(), readme)
  for (const v of ohneDatei(roh, /^[ #]+(APP_[A-Z_]+):/gm)) assert.ok(gelesen.has(v), v)
})

test('Vorgaben in den READMEs stimmen mit dem Code; Befehle gibt es', () => {
  const e = einstellungenLesen({ APP_URL: 'https://a.de', APP_GEHEIM_SCHLUESSEL: 'x'.repeat(32) }), soll = { APP_PORT: e.port, APP_SICHERUNG_UHRZEIT: e.sicherung.uhrzeit, APP_SICHERUNG_ANZAHL: e.sicherung.anzahl, APP_OIDC_SITZUNG_TAGE: e.sitzung.oidcTage }, befehl = lesen('kern/server/befehl.js')
  for (const readme of ['README.md', 'README.en.md']) { const t = lesen(readme); for (const [v, w] of Object.entries(soll)) assert.ok(t.includes(`| \`${v}\` | \`${w}\` |`), `${readme}: ${v}`); const liste = [...t.matchAll(/^\| (`[a-z-]+[^|]*`) \|/gm)].flatMap(m => [...m[1].matchAll(/`([a-z-]+)/g)].map(x => x[1])); assert.ok(liste.length >= 8); for (const b of liste) assert.ok(befehl.includes(`case '${b}'`), b) }
})
