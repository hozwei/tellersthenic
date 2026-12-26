// Findet der Vergleich das Fehlen einer Regel des Geräts? Das Modell läuft je einmal ohne sie, das echte Gerät hat sie: Der erste Ablauf, der abweicht,
// gehört in geraet-modell.test.js. Regeln zu schritteMitVerworfenem (lauf.js) findet es nicht, die brauchen dessen Abläufe. node kern/test/modell/geraet-gegenprobe.js <Abläufe je Regel> [Regeln …]
import { readFileSync } from 'node:fs'
import { Abweichung, spurAufzeichnen, vergleichen } from './geraet-vergleich.js'

const [n = 300, ...nur] = process.argv.slice(2), text = readFileSync(new URL('./geraet.js', import.meta.url), 'utf8')
export const regeln = [...new Set([...text.matchAll(/R\.([gw]_[A-Za-z0-9_]+)/g)].map(m => m[1]))].filter(r => !nur.length || nur.includes(r))
for (const r of regeln) {
  let gefunden = null
  for (let s = 1; s <= Number(n) && !gefunden; s++) {
    let spuren
    try { ({ spuren } = spurAufzeichnen(s, 120, { [r]: 1, o_weiter: 1, o_ohne_z6: 1 })) } catch { continue } // Das Modell selbst kommt ohne die Regel nicht weiter
    try { await vergleichen(s, spuren) } catch (e) { if (!(e instanceof Abweichung)) { console.log(r, s, e.stack.slice(0, 300)); continue } gefunden = [s, e.message.split('\n')[0].slice(0, 130)] }
  }
  console.log(gefunden ? `${r}: ${gefunden[0]},  // ${gefunden[1]}` : `${r}: NICHT GEFUNDEN`)
}
