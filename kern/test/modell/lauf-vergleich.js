// Viele zufällige Abläufe am echten Server: node kern/test/modell/lauf-vergleich.js <erste Saat> <Abläufe> [Schritte] [Regeln als JSON]
import { nachholen, spurAufzeichnen, umgebungBauen } from './vergleich.js'

const [von = 1, anzahl = 100, schritte = 120, regeln = '{}'] = process.argv.slice(2), u = await umgebungBauen()
let vorgaenge = 0, falsch = 0
const t0 = Date.now()
for (let s = Number(von); s < Number(von) + Number(anzahl) && falsch < 5; s++) {
  const { spur, verletzt } = spurAufzeichnen(s, Number(schritte), JSON.parse(regeln))
  if (verletzt && regeln === '{}') { console.log(`Saat ${s}: Das Modell verletzt ${verletzt.nr}: ${verletzt.was}`); falsch++; continue }
  try { vorgaenge += await nachholen(u, s, spur) } catch (e) { falsch++; console.log(e.name === 'Error' && e.constructor.name === 'Abweichung' ? e.message : `Saat ${s}: ${e.stack}`) }
}
console.log(`${anzahl} Abläufe, ${vorgaenge} Vorgänge, ${falsch} Abweichungen, ${((Date.now() - t0) / 1000).toFixed(1)} s`)
await u.ende()
process.exit(falsch ? 1 : 0)
