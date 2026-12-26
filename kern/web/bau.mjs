// Baut die App nach dist: Dateien mit Prüfsumme im Namen, index.html ohne. Das Fach ruft bauen(…) mit seinen Ordnern auf.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import { MARKE } from '../../marke.js'

const hier = fileURLToPath(new URL('.', import.meta.url))
/** Sprachdateien, die immer in die App kommen. */
export const KERNSPRACHEN = join(hier, 'sprachen')
const kurz = (b) => createHash('sha256').update(b).digest('hex').slice(0, 12)

/** Texte aus allen Ordnern je Sprache zusammen: {de: {…}}. Ein Schlüssel in zwei Ordnern bricht den Bau ab. */
export async function sprachenLesen(ordner) {
  const alle = {}
  for (const o of ordner) for (const n of (await readdir(o)).filter(n => /^[a-z]{2}(-[A-Z]{2})?\.json$/.test(n)).sort()) {
    const code = n.slice(0, -5), texte = JSON.parse(await readFile(join(o, n), 'utf8'))
    const doppelt = Object.keys(texte).filter(k => Object.hasOwn(alle[code] ?? {}, k))
    if (doppelt.length) throw new Error(`Sprachtext doppelt (${code}, ${o}): ${doppelt.join(', ')}`)
    alle[code] = { ...alle[code], ...texte }
  }
  return alle
}
/** esbuild-Plugin für das Modul „app:sprachen“ (sprache.js). */
export const sprachModul = (texte) => ({
  name: 'sprachen',
  setup(b) {
    b.onResolve({ filter: /^app:sprachen$/ }, () => ({ path: 'app:sprachen', namespace: 'sprachen' }))
    b.onLoad({ filter: /.*/, namespace: 'sprachen' }, () => ({ loader: 'js', contents: 'export default ' + JSON.stringify(texte) }))
  }
})

/**
 * @param {{web: string, einstieg: string, fassung: string, sprachen?: string[], dauerhaft?: string[]}} o
 *   web: Ordner mit index.html, manifest.webmanifest, icon.svg, stil.css, schrift/ und symbole/; Ergebnis in web/dist
 *   einstieg: main.jsx; fassung: Version der App; sprachen: Ordner des Fachs; dauerhaft: Pfade für Datenpakete (sw.js)
 */
export async function bauen({ web, einstieg, fassung, sprachen = [], dauerhaft = [] }) {
  const quelle = (n) => join(web, n), dist = resolve(web, 'dist'), ziel = (n) => join(dist, n)
  await rm(dist, { recursive: true, force: true })
  await mkdir(ziel('schrift'), { recursive: true })
  const texte = await sprachenLesen([KERNSPRACHEN, ...sprachen])
  const r = await build({
    entryPoints: [einstieg], bundle: true, format: 'esm', minify: true, write: false, target: 'es2022',
    jsx: 'automatic', jsxImportSource: 'preact', legalComments: 'eof', loader: { '.json': 'json' }, plugins: [sprachModul(texte)]
  })
  const js = r.outputFiles[0].contents
  const appName = `app.${kurz(js)}.js`
  await writeFile(ziel(appName), js)
  // Schriften: jede .woff2 mit Prüfsumme im Namen, im Stil ersetzt
  let css = await readFile(quelle('stil.css'), 'utf8')
  const schriften = []
  for (const n of (await readdir(quelle('schrift'))).sort()) {
    if (!n.endsWith('.woff2')) { await copyFile(quelle('schrift/' + n), ziel('schrift/' + n)); continue }
    const b = await readFile(quelle('schrift/' + n)), name = n.replace(/\.woff2$/, `.${kurz(b)}.woff2`)
    await writeFile(ziel('schrift/' + name), b)
    if (!css.includes(`./schrift/${n}`)) throw new Error(`Schrift ${n} kommt im Stil nicht vor`)
    css = css.replaceAll(`./schrift/${n}`, `/schrift/${name}`)
    schriften.push('/schrift/' + name)
  }
  const stilName = `stil.${kurz(css)}.css`
  await writeFile(ziel(stilName), css)
  await copyFile(quelle('icon.svg'), ziel('icon.svg'))
  // PNG-Symbole der installierten App: iOS nimmt kein SVG, Android braucht eines mit sicherer Zone
  await mkdir(ziel('symbole'), { recursive: true })
  for (const n of await readdir(quelle('symbole'))) if (n.endsWith('.png')) await copyFile(quelle('symbole/' + n), ziel('symbole/' + n))
  // iOS sucht das Bild für den Home-Bildschirm auch unter diesem festen Namen. Ein SVG gehört nicht ins Manifest: iOS kann es dort nicht
  // zeichnen und nimmt dann nur einen Buchstaben als Symbol (WebKit-Fehler 256429).
  await copyFile(quelle('symbole/apple-touch-icon.png'), ziel('apple-touch-icon.png'))
  await copyFile(quelle('manifest.webmanifest'), ziel('manifest.webmanifest'))
  const vorlage = await readFile(quelle('index.html'), 'utf8')
  for (const marke of ['%APP%', '%STIL%']) if (!vorlage.includes(marke)) throw new Error(`index.html ohne ${marke}`)
  const html = vorlage.replace('%APP%', appName).replace('%STIL%', stilName)
  await writeFile(ziel('index.html'), html)
  // Service Worker: legt die Seite und alle App-Dateien beim Einrichten ab; die Version ändert sich mit jeder App-Datei und mit jeder
  // Fassung der App: Die App startet mit der abgelegten Seite samt deren Kopfzeilen (CSP), eine neue Fassung legt sie neu ab.
  const kern = ['/', '/' + appName, '/' + stilName, ...schriften, '/icon.svg', '/manifest.webmanifest']
  const sw = (await readFile(join(hier, 'sw.js'), 'utf8')).replace("'@KERN@'", () => JSON.stringify(kern)).replace("'@DAUERHAFT@'", () => JSON.stringify(dauerhaft))
    .replace('@KURZ@', MARKE.kurz).replace('@NAME@', () => JSON.stringify(MARKE.name).slice(1, -1).replaceAll("'", "\\'")).replace('@VERSION@', kurz(Buffer.from(kern.join() + html + fassung + dauerhaft.join())))
  await writeFile(ziel('sw.js'), sw)
  // Texte zusätzlich gepackt ablegen (.br, .gz); der Server gibt die passende Fassung aus (kern/server/app.js, preCompressed). Gepackt wird
  // so nur einmal beim Bau, dafür mit der besten Stufe. Brotli bieten Browser nur über https an, gzip immer. Schriften sind schon gepackt.
  for (const name of (await readdir(dist, { recursive: true })).filter(n => /\.(js|css|html|svg|webmanifest|txt)$/.test(n))) {
    const roh = await readFile(ziel(name))
    await writeFile(ziel(name + '.br'), await promisify(brotliCompress)(roh, { params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT } }))
    await writeFile(ziel(name + '.gz'), await promisify(gzip)(roh, { level: 9 }))
  }
  console.log(`${dist}: ${appName} (${(js.length / 1024).toFixed(1)} KB), ${stilName}, Sprachen: ${Object.keys(texte).join(', ')}`)
}
