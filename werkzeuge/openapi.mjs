// Schreibt die Beschreibung der Schnittstelle (OpenAPI 3.1) aus den Schemas der Routen, ohne Datenbank.
// Aufruf: node werkzeuge/openapi.mjs [ziel]   (Vorgabe: docs/openapi.json). Dasselbe Dokument liefert der laufende Server unter /api/v1/openapi.json.
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lesen } from '../kern/server/einstellungen.js'
import { VERSION, bauen } from '../kern/server/app.js'
import { fachLesen } from '../kern/server/fach.js'
import { dokument } from '../kern/server/openapi.js'
import { fach as roh } from '../server/fach.js'

export async function beschreibung() {
  // Beim Bauen fragt der Server die Datenbank nicht
  const fach = fachLesen(roh), pool = /** @type {any} */ ({ query: async () => { throw new Error('ohne Datenbank') } })
  const app = await bauen(lesen({ APP_URL: 'https://essen.example.org', APP_GEHEIM_SCHLUESSEL: 'nur-fuer-die-beschreibung-der-schnittstelle', APP_SICHERUNG_ORDNER: tmpdir() }, fach), pool, fach, { logger: false })
  await app.ready()
  const d = dokument(app.routen, VERSION, fach)
  await app.close()
  return JSON.stringify(d, null, 2) + '\n'
}
if (import.meta.main) {
  const ziel = resolve(process.argv[2] || join(fileURLToPath(new URL('../', import.meta.url)), 'docs/openapi.json')), text = await beschreibung()
  mkdirSync(dirname(ziel), { recursive: true })
  writeFileSync(ziel, text)
  console.log(`${ziel}: ${Object.keys(JSON.parse(text).paths).length} Pfade, Version ${VERSION}`)
}
