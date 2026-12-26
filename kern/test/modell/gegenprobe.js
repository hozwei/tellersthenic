// Findet der Vergleich das Fehlen einer Regel? Das Modell läuft je einmal ohne sie, der Server hat sie: Der erste Ablauf, der abweicht, gehört in
// abgleich-modell.test.js. node kern/test/modell/gegenprobe.js <Abläufe je Regel> [Regeln …]
import { readFileSync } from 'node:fs'
import { Abweichung, nachholen, spurAufzeichnen, umgebungBauen } from './vergleich.js'

const [n = 300, ...nur] = process.argv.slice(2), text = readFileSync(new URL('./server.js', import.meta.url), 'utf8')
const regeln = [...new Set([...text.matchAll(/R\.(g_[A-Za-z0-9_]+)/g)].map(m => m[1]))].filter(r => !nur.length || nur.includes(r))
const u = await umgebungBauen()
for (const r of regeln) {
  let gefunden = null
  for (let s = 1; s <= Number(n) && !gefunden; s++) {
    let spur
    try { ({ spur } = spurAufzeichnen(s, 120, { [r]: 1, o_weiter: 1 })) } catch { continue } // Das Modell selbst kommt ohne die Regel nicht weiter
    // Ohne Unterschied im Modell gibt es nichts zu vergleichen
    if (JSON.stringify(spur) === JSON.stringify(spurAufzeichnen(s, 120, { o_weiter: 1 }).spur)) continue
    try { await nachholen(u, s + '/' + r, spur) } catch (e) { if (!(e instanceof Abweichung)) { console.log(r, s, e.message.slice(0, 200)); continue } gefunden = [s, e.message.split('\n')[0].slice(0, 130)] }
  }
  console.log(gefunden ? `${r}: ${gefunden[0]},  // ${gefunden[1]}` : `${r}: NICHT GEFUNDEN`)
}
await u.ende()
