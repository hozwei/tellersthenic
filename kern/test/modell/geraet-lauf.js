// Viele zufällige Abläufe am echten Gerät: node kern/test/modell/geraet-lauf.js <erste Saat> <Abläufe> [Schritte] [Regeln als JSON] [abbruch]
import { Abweichung, spurAufzeichnen, vergleichen } from './geraet-vergleich.js'

const [von = 1, anzahl = 100, schritte = 120, regeln = '{}', abbruch] = process.argv.slice(2)
let vorgaenge = 0, falsch = 0
const t0 = performance.now()
for (let s = Number(von); s < Number(von) + Number(anzahl) && falsch < 5; s++) {
  const { spuren, verletzt } = spurAufzeichnen(s, Number(schritte), JSON.parse(regeln))
  if (verletzt && regeln === '{}') { console.log(`Saat ${s}: Das Modell verletzt ${verletzt.nr}: ${verletzt.was}`); falsch++; continue }
  try { vorgaenge += await vergleichen(s, spuren, { abbruch: !!abbruch }) } catch (e) { falsch++; console.log(e instanceof Abweichung ? e.message : `Saat ${s}: ${e.stack}`) }
}
console.log(`${anzahl} Abläufe, ${vorgaenge} Vorgänge, ${falsch} Abweichungen, ${((performance.now() - t0) / 1000).toFixed(1)} s`)
process.exit(falsch ? 1 : 0)
