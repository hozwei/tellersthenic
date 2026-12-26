// Was im Bündel der App an jeden Browser geht, steht unter „dependencies“. Nur diese Pakete prüfen npm audit --omit=dev (CI, nachts)
// und der Image-Scan; devDependencies sind reine Werkzeuge.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

test('Pakete im Bündel der App stehen unter dependencies', async () => {
  const wurzel = new URL('../../', import.meta.url), pkg = JSON.parse(await readFile(new URL('package.json', wurzel), 'utf8'))
  const lock = JSON.parse(await readFile(new URL('package-lock.json', wurzel), 'utf8'))
  const r = await build({ entryPoints: [fileURLToPath(new URL('kern/test/probe/web/src/main.jsx', wurzel))], bundle: true, write: false, metafile: true, format: 'esm', target: 'es2022', jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.json': 'json' }, external: ['app:sprachen'], logLevel: 'silent' })
  const pakete = new Set(Object.keys(r.metafile.inputs).map(p => p.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))
  assert.ok(pakete.has('preact'), 'Metafile gelesen: ' + [...pakete])
  assert.deepEqual([...pakete].filter(n => !pkg.dependencies[n] || lock.packages['node_modules/' + n]?.dev).sort(), [], 'nur unter devDependencies, werden aber ausgeliefert')
})

test('Jede Datei der App im Kern lässt sich bündeln: Alle Importe und Namen gibt es, auch in Bausteinen, die die Probe nicht benutzt', async () => {
  const web = new URL('../web/', import.meta.url), dateien = (await readdir(web)).filter(n => /\.jsx?$/.test(n) && n !== 'sw.js')
  assert.ok(dateien.length > 20)
  const r = await build({ entryPoints: dateien.map(n => fileURLToPath(new URL(n, web))), outdir: 'aus', bundle: true, write: false, format: 'esm', target: 'es2022', jsx: 'automatic', jsxImportSource: 'preact', external: ['app:sprachen'], logLevel: 'silent' })
  assert.deepEqual(r.warnings.map(w => w.text), [])
})
