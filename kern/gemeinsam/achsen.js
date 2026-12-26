// Achsen für Kurven: runde Teilstriche, die den Wertebereich umschließen.

/** Zahl in deutscher Schreibweise, höchstens zwei Stellen nach dem Komma. */
export function zahlDe(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return ''
  return String(Math.round(Number(v) * 100) / 100).replace('.', ',')
}

/** Teilstriche zwischen min und max, ungefähr n Abschnitte in Schritten von 1, 2 oder 5 (mal Zehnerpotenz). */
export function achse(min, max, n = 4) {
  const ab0 = min >= 0 // gemessene Größen: keine Achse unter 0
  if (min === max) { const d = Math.abs(min) || 1; min -= d / 2; max += d / 2 }
  // Mindestspanne, damit gerundete Beschriftungen (zwei Stellen) sich nicht wiederholen
  if (max - min < 0.1) { const m = (min + max) / 2; min = m - 0.05; max = m + 0.05 }
  if (ab0) { if (min < 0) min = 0 }
  const roh = (max - min) / n
  const p = 10 ** Math.floor(Math.log10(roh))
  const schritt = [1, 2, 5, 10].map(f => f * p).find(s => s >= roh)
  const a = Math.floor(min / schritt) * schritt, b = Math.ceil(max / schritt) * schritt
  const werte = []
  for (let x = a; x <= b + schritt / 2; x += schritt) werte.push(Math.round(x * 1e6) / 1e6)
  return { min: a, max: b, werte }
}
