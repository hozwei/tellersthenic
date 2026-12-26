// Rechnen am Weg: ein Weg aus Strecken und Kehren als Punkte in gleichem Abstand, dazu sein Boden und ein Punkt darauf. Ohne Bausteine, damit
// Tests die Datei laden können.
const z = (x) => +x.toFixed(1)
/** Teile: ['ab', x, y], ['kehre', x, von y, bis y, Radius], ['bis', x, y]. Ergebnis: 261 Punkte, gleichmäßig nach Länge. */
export function bahn(...teile) {
  const p = []
  let [, x, y] = teile[0]
  const strecke = (x2, y2) => {
    for (let i = 0; i <= 60; i++) {
      const t = i / 60, u = 1 - t, a = .42 * (x2 - x)
      p.push([u ** 3 * x + 3 * u * u * t * (x + a) + 3 * u * t * t * (x2 - a) + t ** 3 * x2, u ** 3 * y + 3 * u * u * t * y + 3 * u * t * t * y2 + t ** 3 * y2])
    }
  }
  for (const [art, ...w] of teile.slice(1)) {
    if (art === 'bis') { strecke(...w); continue }
    const [bx, von, bis, r] = w, seite = Math.sign(bx - x)
    strecke(bx, von)
    for (let i = 1; i < 30; i++) { const a = Math.PI * i / 30; p.push([bx + seite * r * Math.sin(a), (von + bis) / 2 + (von - bis) / 2 * Math.cos(a)]) }
    x = bx; y = bis; p.push([x, y])
  }
  const q = p.filter((a, i) => !i || Math.hypot(a[0] - p[i - 1][0], a[1] - p[i - 1][1]) > 1e-6), l = [0], n = 260
  for (let i = 1; i < q.length; i++) l.push(l[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]))
  return Array.from({ length: n + 1 }, (_, k) => {
    const s = l.at(-1) * k / n
    let i = l.findIndex(x => x >= s - 1e-9)
    if (i < 1) i = 1
    const u = (s - l[i - 1]) / (l[i] - l[i - 1])
    return [0, 1].map(j => q[i - 1][j] + (q[i][j] - q[i - 1][j]) * u)
  })
}
export const linie = (p) => 'M' + p.map(([x, y]) => z(x) + ' ' + z(y)).join('L')
/** Punkt beim Anteil t (0 bis 1) des Wegs. */
export function punktBei(weg, t) {
  const i = Math.max(0, Math.min(1, t)) * (weg.length - 1), a = weg[Math.floor(i)], b = weg[Math.ceil(i)], u = i % 1
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
}
export const bisAnteil = (weg, t) => weg.slice(0, Math.round(Math.max(0, Math.min(1, t)) * (weg.length - 1)) + 1)
/** Der Boden des Wegs: ein Band, vorn breit, hinten schmal. */
export function boden(k, breit, schmal) {
  const y0 = k[0][1], y1 = k.at(-1)[1], l = [], r = []
  for (let i = 0; i < k.length; i++) {
    const a = k[Math.max(0, i - 1)], b = k[Math.min(k.length - 1, i + 1)], w = (schmal + (breit - schmal) * Math.max(0, (k[i][1] - y1) / (y0 - y1))) / 2, n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = -(b[1] - a[1]) / n * w, ny = (b[0] - a[0]) / n * w * .6
    l.push([k[i][0] + nx, k[i][1] + ny]); r.unshift([k[i][0] - nx, k[i][1] - ny])
  }
  return linie([...l, ...r]) + 'Z'
}

// Tagesweg: Der Wegweiser steht beim Tagesziel, dahinter geht der Weg ein Stück weiter. Davor liegt ein ebenes Stück: In breiten Fenstern ist links
// mehr Land zu sehen (bis 899 px mit einer Spalte), und der Weg soll bis an den Rand reichen.
const STRECKE = bahn(['ab', -24, 212], ['kehre', 446, 190, 164, 22], ['kehre', 236, 158, 138, 16], ['bis', 566, 100])
const ABSTAND = STRECKE[1][0] - STRECKE[0][0], VORLAUF = Math.ceil(980 / ABSTAND)
export const TAGESWEG = [...Array.from({ length: VORLAUF }, (_, i) => [STRECKE[0][0] - (VORLAUF - i) * ABSTAND, STRECKE[0][1]]), ...STRECKE]
const auf = (t) => (VORLAUF + t * (STRECKE.length - 1)) / (TAGESWEG.length - 1)
export const ZIEL = auf(.925)
/** Stelle auf dem Tagesweg für gegessen / Ziel: 0 am Anfang, 1 am Wegweiser, darüber bis knapp ans Ende. */
export const stelle = (anteil) => auf(anteil <= 1 ? .05 + Math.max(0, anteil) * .875 : .925 + Math.min(1, (anteil - 1) / .25) * .06)
