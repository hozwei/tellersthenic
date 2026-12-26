// Trägt die Pakete, die im Image laufen, aus package-lock.json in NENNUNGEN.md ein. Bricht bei einer Lizenz ab, die hier nicht steht.
// Aufruf: node werkzeuge/nennungen.mjs [--pruefen]   (--pruefen: nur vergleichen, Ende 1 bei Abweichung)
import { readFileSync, writeFileSync } from 'node:fs'

const datei = (n) => new URL('../' + n, import.meta.url)
const ERLAUBT = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0', '0BSD']
const MARKEN = /(<!-- PAKETE:ANFANG[^>]*-->)[\s\S]*?(<!-- PAKETE:ENDE -->)/

/** NENNUNGEN.md mit der Liste zu dieser Sperrdatei. */
export function eintragen(text, lock) {
  if (!MARKEN.test(text)) throw new Error('NENNUNGEN.md: Marken PAKETE fehlen')
  const pakete = Object.entries(lock.packages).filter(([k, v]) => k && !v.dev && !v.devOptional).map(([k, v]) => ({ name: k.replace(/^.*node_modules\//, ''), version: v.version, lizenz: v.license || '?' }))
  const fremd = pakete.filter(p => !ERLAUBT.includes(p.lizenz))
  if (fremd.length) throw new Error(`Lizenz prüfen und hier aufnehmen oder das Paket ersetzen: ${fremd.map(p => `${p.name} (${p.lizenz})`).join(', ')}`)
  const zeilen = [...new Set(pakete.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1)).map(p => `| [${p.name}](https://www.npmjs.com/package/${p.name}) | ${p.version} | ${p.lizenz} |`))]
  return text.replace(MARKEN, (_, von, bis) => [von, '| Paket | Version | Lizenz |', '|---|---|---|', ...zeilen, bis].join('\n'))
}
if (import.meta.main) {
  const alt = readFileSync(datei('NENNUNGEN.md'), 'utf8'), neu = eintragen(alt, JSON.parse(readFileSync(datei('package-lock.json'), 'utf8')))
  if (process.argv.includes('--pruefen')) { if (neu !== alt) { console.error('NENNUNGEN.md passt nicht zu package-lock.json: node werkzeuge/nennungen.mjs'); process.exitCode = 1 } } else writeFileSync(datei('NENNUNGEN.md'), neu)
}
