// Baut die Probe-Oberfläche nach kern/test/probe/web/dist.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bauen } from '../../web/bau.mjs'

const hier = (pfad) => fileURLToPath(new URL(pfad, import.meta.url))
const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'))
await bauen({ web: hier('./web/'), einstieg: hier('./web/src/main.jsx'), fassung: version, sprachen: [hier('./web/sprachen/')], dauerhaft: ['/api/v1/probe/daten/'] })
