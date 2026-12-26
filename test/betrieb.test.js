// Image und CI, soweit es ohne Docker geht: Die Dateien, die das Dockerfile kopiert, genügen zum Bauen und zum Starten; Digests, Reihenfolge der CI, Aufräumen in
// GHCR; Lizenzliste. Den echten Lauf prüft die CI.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { befehlsUmgebung, frischeDb, einstellungen } from '../kern/test/hilfe.js'
import { bloecke } from '../kern/web/nennungen.js'
import { dateien, ersetzen, fundstellen, repository } from '../werkzeuge/basis-digests.mjs'
import { SIGNATUR_TAG, planen, zugriff } from '../werkzeuge/ghcr-aufraeumen.mjs'
import { eintragen } from '../werkzeuge/nennungen.mjs'
import { beschreibung } from '../werkzeuge/openapi.mjs'
import { MARKE } from '../marke.js'

const WURZEL = fileURLToPath(new URL('../', import.meta.url)), lesen = (p) => readFileSync(join(WURZEL, p), 'utf8'), h = (c) => 'sha256:' + c.repeat(64).slice(0, 64), docker = lesen('Dockerfile'), stufen = docker.split(/^FROM /m).slice(1)
const ausgelassen = lesen('.dockerignore').split('\n').filter(Boolean)
/** Kopiert wie eine Stufe des Dockerfiles, ohne was .dockerignore ausnimmt. */
function stufe(text, vorher = null) {
  const ziel = mkdtempSync(join(tmpdir(), 'app-image-')), weg = (p) => ausgelassen.includes(p) || (/^[^/]+\.md$/.test(p) && !ausgelassen.includes('!' + p))
  for (const [, von, was] of text.matchAll(/^COPY (--from=bau )?(.+)$/gm)) {
    const teile = was.split(' '), nach = teile.pop() ?? ''
    for (const t of teile) {
      const q = von ? join(vorher ?? '', t.replace('/app/', '')) : join(WURZEL, t), z = nach === './' ? join(ziel, t) : join(ziel, nach); assert.ok(existsSync(q), 'COPY ' + t); if (!von) assert.ok(!weg(t), '.dockerignore nimmt aus: ' + t)
      mkdirSync(dirname(z), { recursive: true }); cpSync(q, z, { recursive: true, filter: (p) => !!von || !weg(p.slice(WURZEL.length)) })
    }
  }
  symlinkSync(join(WURZEL, 'node_modules'), join(ziel, 'node_modules')); return ziel
}

test('Image: Was die Stufen kopieren, genügt zum Bauen, für Befehle und zum Starten; Tests und Werkzeuge sind nicht dabei', async (t) => {
  assert.equal(stufen.length, 2); const bau = stufe(stufen[0]); await promisify(execFile)(process.execPath, ['web/bauen.mjs'], { cwd: bau }); assert.ok(existsSync(join(bau, 'web/dist/index.html')))
  const laufzeit = stufe(stufen[1], bau); for (const p of ['kern/test', 'test', 'werkzeuge', 'kern/web', 'web/src', '.github', 'README.md']) assert.ok(!existsSync(join(laufzeit, p)), p); for (const p of ['LICENSE', 'NENNUNGEN.md', 'web/dist/index.html']) assert.ok(existsSync(join(laufzeit, p)), p)
  const db = await frischeDb(), e = await einstellungen(db.name), port = 18718; t.after(() => db.loeschen())
  const env = { ...process.env, NODE_ENV: 'production', TZ: 'Europe/Berlin', APP_URL: 'https://essen.example.org', APP_PORT: String(port), ...befehlsUmgebung(e), APP_ADMIN_NAME: 'vorname', APP_ADMIN_PASSWORT: '', APP_RAUCHTEST: join(laufzeit, 'rauchtest.json'), APP_ADRESSE: `http://127.0.0.1:${port}` }
  const befehl = async (...a) => (await promisify(execFile)(process.execPath, [join(laufzeit, 'server/befehl.js'), ...a], { env })).stdout.trim(), rauch = (was, mehr = {}) => promisify(execFile)(process.execPath, [join(WURZEL, 'werkzeuge/rauchtest.mjs'), was], { env: { ...env, ...mehr } })
  let log = '', s
  const starten = async () => { s = spawn(process.execPath, ['server/start.js'], { cwd: laufzeit, env }); s.stdout.on('data', d => { log += d }); s.stderr.on('data', d => { log += d }); for (let i = 0; i < 200; i++) { if (s.exitCode !== null) throw new Error(log); if (await fetch(env.APP_ADRESSE + '/api/v1/gesundheit').then(r => r.ok, () => false)) return; await new Promise(ok => setTimeout(ok, 100)) } throw new Error('startet nicht: ' + log) }
  const stoppen = async () => { if (s?.exitCode !== null) return; const ende = new Promise(ok => s.once('exit', ok)); s.kill('SIGTERM'); assert.equal(await ende, 0, log) }; t.after(() => s?.kill('SIGKILL'))
  // Derselbe Ablauf wie im Rauchtest der CI
  await starten(); const passwort = /Einmaliges Passwort: (\S+) /.exec(log)?.[1]; assert.ok(passwort, log); assert.equal(execFileSync('sed', ['-nE', /sed -nE '([^']*Passwort[^']*)'/.exec(lesen('.github/workflows/ci.yml'))?.[1] ?? ''], { input: log, encoding: 'utf8' }).trim(), passwort, 'so liest es auch die CI'); await rauch('vorher', { APP_ADMIN_PASSWORT: passwort }); const name = await befehl('sichern'); assert.match(name, /^hand-.*\.dump$/); await rauch('aendern'); await stoppen(); assert.match(await befehl('wiederherstellen', name), /Zurückgespielt/); await starten(); await rauch('nachher'); await stoppen()
  assert.equal(log.split('\n').filter(z => /"level":(50|60)/.test(z)).join('\n'), '')
})

test('Digests: gefunden in Dockerfile und Workflows, jede Schreibweise; Ersetzen und fremde Registries', () => {
  assert.equal(dateien()[0], 'Dockerfile'); const alle = dateien().flatMap(p => fundstellen(lesen(p)).map(f => `${f.name}:${f.tag}`)); for (const muss of ['node:26-alpine', 'moby/buildkit:v0.35.2', 'docker/buildkit-syft-scanner:1.13.0']) assert.ok(alle.includes(muss), muss)
  for (const p of dateien()) assert.equal((lesen(p).match(/@sha256:[0-9a-f]{64}/g) || []).length, fundstellen(lesen(p)).length, p); assert.equal(new Set(fundstellen(docker).map(f => f.digest)).size, 1, 'beide Stufen aus demselben Image')
  const a = h('a'), b = h('b'), text = `FROM node:26-alpine@${a} AS bau\n  driver-opts: image=moby/buildkit:v0.35.2@${a}\n  image: ghcr.io/o/p:1@${a}\n`; assert.deepEqual(fundstellen(text).map(f => `${f.name}:${f.tag}`), ['node:26-alpine', 'moby/buildkit:v0.35.2', 'ghcr.io/o/p:1'])
  const neu = ersetzen(text, new Map([['moby/buildkit:v0.35.2', b]])); assert.ok(neu.includes(`moby/buildkit:v0.35.2@${b}`) && neu.includes(`node:26-alpine@${a}`)); assert.equal(repository('node'), 'library/node'); assert.throws(() => repository('ghcr.io/o/p'), /Docker Hub/)
})

// Aufbau wie in GHCR: Index mit zwei Plattformen und zwei Herkunftsnachweisen; Signaturen unter dem Tag sha256-<digest>, auch die der Kinder
function ghcr() {
  const fassungen = [], manifeste = new Map(), bild = { mediaType: 'application/vnd.oci.image.manifest.v1+json', layers: [] }; let n = 0
  const neu = (m, tags = [], alt = 30) => { const d = h((++n).toString(16).padStart(2, '0')); manifeste.set(d, m); fassungen.push({ id: n, name: d, created_at: new Date(Date.UTC(2026, 11, 21) - alt * 864e5).toISOString(), tags }); return d }
  const signieren = (d, alt) => { const s = neu(bild, [], alt); neu({ manifests: [{ digest: s }] }, ['sha256-' + d.slice(7)], alt) }
  return { fassungen, manifeste, neu, image(tags, alt) { const kinder = [0, 1, 2, 3].map(() => neu(bild, [], alt)), index = neu({ manifests: kinder.map(digest => ({ digest })) }, tags, alt); for (const d of [index, ...kinder]) signieren(d, alt); return { index, kinder } } }
}
test('GHCR aufräumen: behält alles, was ein Tag braucht, und Junges; bricht bei Lücken ab, statt zu löschen', async () => {
  const g = ghcr(), rel = g.image(['0.1.0', 'latest'], 40), alt = g.image([], 40), main = g.image(['main'], 40), jung = g.image([], 2), kaputt = g.neu(null, [], 40), manifest = async (d) => { const m = g.manifeste.get(d); if (!m) throw new Error('404'); return m }, p = await planen(g.fassungen, manifest, { jetzt: Date.UTC(2026, 11, 21), mindestTage: 14 }), weg = new Set(p.entfernen.map(f => f.name)), signatur = (d) => g.fassungen.find(f => f.tags.includes('sha256-' + d.slice(7))).name
  for (const d of [rel, main].flatMap(x => [x.index, ...x.kinder])) assert.ok(p.behalten.has(d) && p.behalten.has(signatur(d)) && p.behalten.has(g.manifeste.get(signatur(d)).manifests[0].digest)); for (const d of [alt.index, ...alt.kinder]) assert.ok(weg.has(d) && weg.has(signatur(d))); assert.equal(weg.size, 15)
  for (const d of [jung.index, ...jung.kinder, kaputt]) assert.ok(!weg.has(d)); for (const f of p.entfernen) assert.ok(f.tags.every(x => SIGNATUR_TAG.test(x)))
  await assert.rejects(planen(g.fassungen, async (x) => { if (x === rel.kinder[1]) throw new Error('500'); return g.manifeste.get(x) }), /nicht lesbar/); const z = zugriff({ konto: 'Konto', paket: MARKE.technisch, token: 't', fetch: async () => Response.json({ type: 'User' }) }); assert.equal(z.repo, 'konto/' + MARKE.technisch)
})

test('Dockerfile: Laufzeit ohne Rechte und ohne Werkzeuge der Entwicklung, mit allem, was der Start braucht', () => {
  const l = stufen[1]; for (const z of ['RUN apk upgrade --no-cache && apk add --no-cache postgresql18-client tini tzdata', 'ENV NODE_ENV=production APP_SICHERUNG_ORDNER=/sicherung TZ=Europe/Berlin', 'USER node', 'EXPOSE 8080', 'VOLUME /sicherung', 'ENTRYPOINT ["/sbin/tini", "--"]', 'CMD ["node", "server/start.js"]']) assert.ok(l.split('\n').includes(z), z)
  assert.match(l, /^RUN npm ci --omit=dev /m); assert.match(l, /^RUN chmod 755 server\/befehl\.js && ln -s /m); assert.match(l, /mkdir -p \/sicherung && chown node:node \/sicherung && chmod 700 \/sicherung$/m); assert.match(l, /^HEALTHCHECK .*\$\{APP_PORT:-8080\}\/api\/v1\/gesundheit" .*\|\| exit 1$/m); assert.ok(l.indexOf('USER node') > l.lastIndexOf('RUN ')); for (const x of ['werkzeuge', 'kern/test', 'test', 'node_modules', '.git']) assert.ok(ausgelassen.includes(x), x); assert.ok(lesen('.gitignore').split('\n').includes('node_modules/'))
})

test('CI: Tests vor dem Bau, beide Plattformen ohne Emulation, erst Scan, Rauchtest und Signatur, dann die Tags; Actions über Commit', () => {
  const ci = lesen('.github/workflows/ci.yml'), bau = lesen('.github/workflows/plattform.yml'); assert.ok(!/setup-qemu-action|binfmt/.test(ci + bau)); assert.match(ci, /vorbereiten:\n {4}needs: \[tests, codeql\]/); assert.match(ci, /needs: \[zusammenfuehren, scannen, rauchtest\]/); assert.match(ci, /runner: \[ubuntu-24\.04, ubuntu-24\.04-arm\]/); assert.match(bau, /push-by-digest=true/); assert.match(bau, /provenance: mode=max/)
  const ver = ci.slice(ci.indexOf('  veroeffentlichen:')); assert.ok(ver.indexOf('cosign sign') < ver.indexOf('imagetools create')); for (const s of ['vorher', 'aendern', 'nachher']) assert.ok(ci.includes('node werkzeuge/rauchtest.mjs ' + s)); assert.ok(ci.indexOf('rauchtest.mjs vorher') < ci.indexOf('tellersthenic sichern') && ci.indexOf('rauchtest.mjs aendern') < ci.indexOf('wiederherstellen "$name"'))
  for (const n of readdirSync(join(WURZEL, '.github/workflows'))) for (const [, u] of lesen('.github/workflows/' + n).matchAll(/uses: (\S+)/g)) assert.match(u, /^\.\/|@[0-9a-f]{40}$/, n)
  const zeile = (z) => assert.ok(ci.split('\n').some(x => x.trim() === z), z); for (const z of ['- run: npm ci', '- run: npm test', 'run: npm run typen', 'run: npm audit --omit=dev --audit-level=moderate', 'cosign sign --yes --recursive "${BILD}@${DIGEST}"', 'docker buildx imagetools create "${args[@]}" "${BILD}@${DIGEST}"', 'docker compose run --rm -T tellersthenic tellersthenic wiederherstellen "$name"', 'docker compose stop tellersthenic']) zeile(z)
  const scan = ci.slice(ci.indexOf('\n  scannen:'), ci.indexOf('\n  rauchtest:')); assert.equal((scan.match(/^ {10}exit-code: "1"$/gm) || []).length, 2); assert.equal((ci.match(/uses: aquasecurity/g) || []).length, 2); assert.doesNotMatch(ci, /\|\| true|continue-on-error/); assert.match(ci, /tests:\n {4}runs-on: ubuntu-latest\n {4}timeout-minutes: \d+/); assert.match(JSON.parse(lesen('package.json')).scripts.test, /--test-timeout=\d+/)
  const gelesen = new Set([...lesen('kern/test/hilfe.js').matchAll(/process\.env\.(APP_[A-Z_]+)/g)].map(m => m[1])), gesetzt = [...ci.slice(0, ci.indexOf('\n  codeql:')).matchAll(/^ {6}(APP_[A-Z_]+):/gm)].map(m => m[1]); assert.ok(gesetzt.length >= 5); for (const v of gesetzt) assert.ok(gelesen.has(v), v)
})

test('Nennungen: passen zu package-lock.json, stehen auf der Seite und im Bündel; eine fremde Lizenz bricht ab', () => {
  const md = lesen('NENNUNGEN.md'), lock = JSON.parse(lesen('package-lock.json')); assert.equal(eintragen(md, lock), md, 'node werkzeuge/nennungen.mjs'); assert.throws(() => eintragen(md, { packages: { 'node_modules/x': { version: '1', license: 'GPL-3.0' } } }), /x \(GPL-3\.0\)/); assert.throws(() => eintragen('# ohne', lock), /Marken/)
  const b = bloecke(md), tabellen = b.filter(x => x.art === 'tabelle'); assert.equal(tabellen.length, (md.match(/^\|---/gm) || []).length); for (const x of tabellen) for (const z of x.zeilen) assert.equal(z.length, x.kopf.length, z.join(' | ')); assert.ok((tabellen.find(x => x.kopf[0] === 'Paket')?.zeilen.length ?? 0) > 50); assert.ok(!JSON.stringify(b).includes('<!--'))
  assert.ok(existsSync(join(WURZEL, 'web/dist')), 'vorher: node web/bauen.mjs'); const app = readdirSync(join(WURZEL, 'web/dist')).find(n => /^app\.[0-9a-f]{12}\.js$/.test(n)), js = lesen('web/dist/' + app); for (const muss of ['Permission is hereby granted', 'SIL OPEN FONT LICENSE', 'Jason Miller', 'Kazuhiko Arase', 'SecLists']) assert.ok(js.includes(muss), 'im Bündel: ' + muss)
})

test('Beschreibung der Schnittstelle: entsteht ohne Datenbank; im Repo liegt sie aktuell daneben', async () => {
  const text = await beschreibung(), d = JSON.parse(text); for (const p of ['/abgleich', '/auftraege/{id}', '/push/abo']) assert.ok(d.paths[p], p); assert.ok(Object.keys(d.paths).length > 50)
  if (existsSync(join(WURZEL, 'docs/openapi.json'))) assert.equal(lesen('docs/openapi.json'), text, 'node werkzeuge/openapi.mjs')
})
