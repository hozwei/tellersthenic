// Baut die App nach web/dist.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bauen } from '../kern/web/bau.mjs'

const hier = (pfad) => fileURLToPath(new URL(pfad, import.meta.url))
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
await bauen({ web: hier('./'), einstieg: hier('./src/main.jsx'), fassung: version, sprachen: [hier('./sprachen/')] })
