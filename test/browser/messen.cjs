// Messen im Browser, übernommen aus den Prüfwerkzeugen des Vorbilds: Raster und Abstände (messen), Farben und Lage aller Texte, Ränder und Zeichen
// (sammeln) und ihr Kontrast zu dem, was wirklich dahinter gezeichnet ist (rechnen, WCAG 1.4.3 und 1.4.11). Dazu
// das Bild der Bühne (landschaft), das blasse Land rechts am Rechner (ausblick) und ob man das erste Feld sieht (erstesFeld). Alle laufen in der Seite.

/** Maße der obersten Ebene, also des offenen Blatts oder der Seite. */
function messen() {
  const wurzel = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body, rund = (x) => Math.round(x * 10) / 10
  const lage = (e) => e.getBoundingClientRect(), da = (e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.nur-vorleser') && lage(e).width > 1
  const alle = (sel) => [...wurzel.querySelectorAll(sel)].filter(da), name = (e) => (e.getAttribute('aria-label') || e.closest('label')?.textContent || e.textContent || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
  // Formularzeilen: Kinder, deren Kästen sich in der Höhe überschneiden, stehen in einer Zeile
  const zeilen = []
  for (const r of alle('.felder, .paar, .wahl-zeile, .stellwerte, .daumen-paar')) {
    const reihen = []
    for (const k of [...r.children].filter(da)) {
      const e = k.matches('button, a, fieldset') ? k : k.querySelector('input, select, textarea, .steller'), b = lage(k)
      if (!e) continue
      const teil = { art: e.matches('button, a') ? 'knopf' : e.matches('input, select') ? 'feld' : 'sonst', text: name(k), unten: rund(lage(e.matches('.stellwert input') ? k : e).bottom), hoehe: rund(lage(e).height) }
      const reihe = reihen.find(z => b.top < z.unten - 1 && b.bottom > z.oben + 1)
      if (reihe) { reihe.teile.push(teil); reihe.oben = Math.min(reihe.oben, b.top); reihe.unten = Math.max(reihe.unten, b.bottom) } else reihen.push({ oben: b.top, unten: b.bottom, teile: [teil] })
    }
    zeilen.push(...reihen.map(z => z.teile))
  }
  // Nachbarn: der Abstand zweier Kästen mit Rand im selben Teil der Seite
  const teil = (e) => e.closest('.blatt-inhalt, .blatt-fuss, .kopfzeile, .buehne, .eingabe, .daumen, .weiteres'), eng = []
  const kaesten = alle('.feld :is(input, select, textarea), .hauptknopf, .nebenknopf, .umschalter, .schnellwahl label, .chips:not(.chips-woche) label, .steller button, .sucher').map(e => [e, lage(e)])
  kaesten.forEach(([a, x], i) => kaesten.slice(i + 1).forEach(([b, y]) => {
    const d = Math.max(y.left - x.right, x.left - y.right, y.top - x.bottom, x.top - y.bottom)
    if (d < 7.5 && teil(a) === teil(b) && !a.contains(b) && !b.contains(a)) eng.push(`${name(a)} | ${name(b)}: ${rund(d)} px`)
  }))
  // Ziele: bei Häkchen und Wahlen zählt die Beschriftung mit; Verweise im Satz sind ausgenommen
  const klein = alle('button, input, select, summary, .posten a, .werte a, .fussleiste a, .nebenknopf, .hauptknopf').filter(e => !e.closest('p')).map(e => [name(e), Math.max(lage(e).height, e.matches('input') && e.closest('label') ? lage(e.closest('label')).height : 0)]).filter(([, h]) => h < 43.5).map(([n, h]) => n + ': ' + rund(h) + ' px')
  const rollt = [...wurzel.querySelectorAll('.seite, .weiteres, .eingabe, .blatt-inhalt')], raus = [document.scrollingElement, ...rollt].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `${e.className || e.tagName}: ${e.scrollWidth} > ${e.clientWidth}`)
  // Spalten nebeneinander sind mindestens 19rem breit, sonst bräche mit großer Schrift fast jedes Wort
  for (const s of alle('.spalten')) for (const k of [...s.children].filter(da)) if (lage(k).width < Math.min(lage(s).width, 19 * parseFloat(getComputedStyle(document.documentElement).fontSize)) - 1) raus.push(`Spalte: nur ${rund(lage(k).width)} px breit`)
  // Menü: lesbar, und Zeichen und Wort bleiben im eigenen Feld, sonst liegen sie übereinander
  for (const a of alle('.fussleiste a')) {
    if (parseFloat(getComputedStyle(a).fontSize) < 9.5) raus.push(`Menü: ${name(a)} hat nur ${getComputedStyle(a).fontSize} Schrift`)
    const wort = document.createRange(), feld = lage(a); wort.selectNodeContents(a.lastChild)
    if ([...[...a.querySelectorAll('.symbol')].filter(da), wort].map(lage).some(x => x.left < Math.max(0, feld.left) - 1 || x.right > Math.min(innerWidth, feld.right) + 1)) raus.push(`Menü: ${name(a)} ragt aus seinem Feld`)
  }
  // Lange Namen: Im Knopf und in einer Auswahlzeile bleibt der Text in seinem Kasten, und eine Angabe aus einem Wort (eine Rolle) steht in einer Zeile
  const zeilenVon = (e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].filter(x => x.width > 1) }
  for (const e of alle('.hauptknopf, .nebenknopf, .zeilenwahl label > span')) if (zeilenVon(e).some(x => x.left < lage(e).left - 1 || x.right > lage(e).right + 1)) raus.push(`${name(e)}: Text ragt aus seinem Kasten`)
  for (const e of alle('.posten .angabe')) if (/^[^\s-]+$/.test(e.textContent.trim()) && zeilenVon(e).length > 1) raus.push(`Angabe „${e.textContent.trim()}“ ist getrennt`)
  const haupt = alle('.hauptknopf'), frei = () => haupt.every(e => { const r = lage(e), o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight + 0.5 && !!o && e.contains(o) })
  const anfang = frei(); for (const e of rollt) e.scrollTop = 1e6
  const ende = frei(); haupt[0]?.scrollIntoView({ block: 'center' })
  const erreichbar = frei(); for (const e of rollt) e.scrollTop = 0
  return { zeilen, eng, klein, raus, haupt: haupt.map(name), anfang, ende, erreichbar }
}

/** Die Landschaft: kein Kreis angeschnitten, und jeder Hügel, der Weg und die Kante gehen über die ganze Bühne. Ohne Platz für sie (eine Spalte: nur die Kante): null. */
function landschaft() {
  const buehne = document.querySelector('.buehne'), bild = buehne?.querySelector('.landschaft:not(.panorama)'), land = bild?.querySelector(':scope > g')
  const lage = (e) => e.getBoundingClientRect(), b = buehne && lage(buehne), breit = (e) => { const r = lage(e); return r.left <= b.left + 0.5 && r.right >= b.right - 0.5 }
  if (!bild || !lage(bild).height) return null
  if (!breit(bild.querySelector(':scope > .vorn'))) return false
  // Ist das Bild schmaler als die Bühne, zeichnet es daneben weiter. Die Lage der Hügel verrät nicht, wenn sie dort abgeschnitten sind
  if (lage(bild).left > b.left + 0.5 && getComputedStyle(bild).overflow !== 'visible') return false
  if (!land.getClientRects().length) return null
  const kreise = [...land.querySelectorAll('circle')], quer = [...land.querySelectorAll('[data-huegel] path, [stroke-dasharray]')]
  return kreise.length > 0 && kreise.every(k => lage(k).top >= b.top) && quer.length === 4 && quer.every(breit)
}

/** Bei zwei Spalten: Höhe des blassen Lands unter der rechten, in rem. null: Es steht nicht da. */
function ausblick() {
  const land = [...document.querySelectorAll('.seite, .weiteres')].map(e => getComputedStyle(e, '::after')).find(s => !['none', 'normal'].includes(s.content) && /svg/.test(s.maskImage || s.webkitMaskImage)), hoch = (land?.maskSize || land?.webkitMaskSize)?.match(/([\d.]+)px/)
  return hoch ? Math.round(hoch[1] / parseFloat(getComputedStyle(document.documentElement).fontSize) * 10) / 10 : null
}

/**
 * Ist das erste Feld des Inhalts (ohne Feld: der erste Knopf) ganz zu sehen und frei? wie: 'offen' so, wie die Seite gerade aufging (ein Feld mit
 * autofocus hat dann den Fokus), 'oben' ohne Fokus und ungerollt, 'fokus' nachdem es ihn bekam.
 */
async function erstesFeld(wie) {
  const e = document.querySelector('.weiteres :is(input:not([hidden]), select, textarea)') || document.querySelector('.weiteres :is(button, a[href])')
  if (wie === 'fokus') e.focus()
  if (wie === 'oben') { document.activeElement?.blur(); for (const x of document.querySelectorAll('.seite, .weiteres')) x.scrollTop = 0 }
  // WebKit rollt erst mit dem nächsten Bild zum Fokus
  await new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f)))
  if (wie === 'offen' && document.activeElement !== e) return false
  const r = e.getBoundingClientRect()
  return [r.top + 2, r.bottom - 2].every(y => e.contains(document.elementFromPoint(r.left + r.width / 2, y)))
}

/** Sichtbare Texte, Ränder und Zeichen des obersten Blatts oder der Seite, mit Farbe und Lage. */
function sammeln() {
  const wurzel = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body, liste = []
  const da = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('.nur-vorleser') && !e.closest(':disabled')
  const deckung = (e) => { let d = 1; for (; e; e = e.parentElement) d *= +getComputedStyle(e).opacity; return d }
  /** Ganz im Fenster und von nichts verdeckt (Leiste unten, Verlauf über dem Hauptknopf). */
  const frei = (e, r) => {
    if (r.width <= 1 || r.height <= 1 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return false
    // Ein Blatt endet vor dem Fenster: Was an seiner Kante abgeschnitten ist, steht auch nicht ganz da
    const blatt = e.closest('.blatt-inhalt')?.getBoundingClientRect(); if (blatt && (r.top < blatt.top || r.bottom > blatt.bottom)) return false
    const daumen = !e.closest('.daumen, dialog') && document.querySelector('main > .daumen'), verlauf = daumen && getComputedStyle(daumen).position === 'sticky' && daumen.getBoundingClientRect().top - parseFloat(getComputedStyle(daumen, '::before').height)
    if (verlauf && r.bottom > verlauf) return false
    const o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!o && (o.contains(e) || e.contains(o) || !!o.closest('label')?.contains(e))
  }
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.name || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
  const text = (e, farbe, rechtecke, was, d = 1) => {
    const s = getComputedStyle(e), gross = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700)
    for (const r of rechtecke) if (frei(e, r)) liste.push({ art: 'text', was, farbe, deckung: deckung(e) * d, soll: gross ? 3 : 4.5, lage: [r.left, r.top, r.width, r.height] })
  }
  const lauf = document.createTreeWalker(wurzel, NodeFilter.SHOW_TEXT), bereich = document.createRange()
  while (lauf.nextNode()) {
    const e = lauf.currentNode.parentElement
    if (!lauf.currentNode.data.trim() || !da(e)) continue
    bereich.selectNodeContents(lauf.currentNode)
    // Was mit „…“ gekürzt ist, reicht nur so weit wie sein Kasten
    const k = getComputedStyle(e).textOverflow === 'ellipsis' && e.getBoundingClientRect(), stellen = [...bereich.getClientRects()].map(r => (k ? new DOMRect(r.left, r.top, Math.min(r.right, k.right) - r.left, r.height) : r))
    text(e, e.closest('svg') ? getComputedStyle(e).fill : getComputedStyle(e).color, stellen, lauf.currentNode.data.trim().slice(0, 40))
  }
  for (const e of wurzel.querySelectorAll('input:not([type=checkbox], [type=radio]), select, textarea')) {
    if (!da(e)) continue
    const s = getComputedStyle(e), p = getComputedStyle(e, '::placeholder'), r = e.getBoundingClientRect(), innen = new DOMRect(r.left + 4, r.top + 4, r.width - 8, r.height - 8)
    if (e.value) text(e, s.color, [innen], 'Wert ' + e.value.slice(0, 30))
    // Die blasse Zahl im großen Zahlenfeld ist keine Angabe, sondern zeigt, dass noch keine da ist; der letzte Wert steht als Text darunter
    else if (e.placeholder && !e.closest('.stellwert')) text(e, p.color, [innen], 'Platzhalter ' + e.placeholder.slice(0, 30), +p.opacity)
  }
  // Im Suchfeld trägt die Hülle den Rand, im großen Zahlenfeld stehen Zahl und die Knöpfe darunter für sich
  const TEILE = '.feld :is(input, select, textarea), .titel-eingabe input, .sucher, .schalter input, .umschalter, .schnellwahl span, .chips span, .zw-marke, .steller button, .nebenknopf, .codetext, [aria-disabled=true]'
  for (const e of wurzel.querySelectorAll(TEILE + ', .halt-marke')) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect()
    if (!da(e) || !frei(e, r)) continue
    const seite = ['Top', 'Bottom'].find(x => parseFloat(s['border' + x + 'Width']) >= 1)
    liste.push({ art: 'rand', was: (e.className?.baseVal ?? e.className ?? e.tagName) + ' ' + name(e), farbe: seite ? s['border' + seite + 'Color'] : 'transparent', flaeche: s.backgroundColor, deckung: deckung(e), soll: 3, lage: [r.left, r.top, r.width, r.height] })
  }
  for (const e of wurzel.querySelectorAll('.symbol')) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect()
    if (da(e) && frei(e, r)) liste.push({ art: 'zeichen', was: 'Symbol in ' + name(e.closest('button, a, li, label, p') || e.parentElement), farbe: s.stroke, deckung: deckung(e), soll: 3, lage: [r.left, r.top, r.width, r.height] })
  }
  // Pfeile von Auswahlfeldern und Aufklappzeilen sind Hintergrundbilder: der Ausschnitt am rechten Ende
  for (const e of wurzel.querySelectorAll('.feld select, summary')) {
    const r = e.getBoundingClientRect(), rechts = r.right - (e.matches('select') ? 13 : 0)
    if (da(e) && frei(e, r)) liste.push({ art: 'pfeil', was: 'Pfeil ' + name(e), soll: 3, lage: [rechts - 20, r.top + r.height / 2 - 10, 20, 20] })
  }
  return liste
}

/** Je Eintrag das schlechteste Verhältnis seiner Farbe zu den Bildpunkten dahinter (Randpunkte bis 3 % zählen nicht, bei Symbolen im Kreis die Ecken). */
async function rechnen({ png, liste, skala }) {
  const bild = new Image(); bild.src = 'data:image/png;base64,' + png; await bild.decode()
  const flaeche = (b, h) => Object.assign(document.createElement('canvas'), { width: b, height: h }).getContext('2d', { willReadFrequently: true })
  const c = flaeche(bild.width, bild.height), eins = flaeche(1, 1), farben = new Map(); c.drawImage(bild, 0, 0)
  const lesen = (f) => { if (!farben.has(f)) { eins.clearRect(0, 0, 1, 1); eins.fillStyle = f; eins.fillRect(0, 0, 1, 1); farben.set(f, [...eins.getImageData(0, 0, 1, 1).data]) } return farben.get(f) }
  const lum = (p) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]) }
  const verhaeltnis = (f, deckung, grund) => { const o = lesen(f), a = o[3] / 255 * deckung, x = lum([0, 1, 2].map(i => o[i] * a + grund[i] * (1 - a))), y = lum(grund); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const punkte = (x, y, b, h) => { const l = Math.max(0, Math.round(x * skala)), o = Math.max(0, Math.round(y * skala)); return c.getImageData(l, o, Math.max(1, Math.min(bild.width - l, Math.round(b * skala))), Math.max(1, Math.min(bild.height - o, Math.round(h * skala)))).data }
  return liste.map(e => {
    const [x, y, b, h] = e.lage, zahl = new Map(), rgb = (k) => [k >> 16, k >> 8 & 255, k & 255]; let n = 0
    // Text, Symbol und Pfeil: die Fläche selbst; Rand: ein Streifen drei Punkte außerhalb
    for (const d of e.art !== 'rand' ? [punkte(x, y, b, h)] : [punkte(x, y - 3, b, 1), punkte(x, y + h + 2, b, 1), punkte(x - 3, y, 1, h), punkte(x + b + 2, y, 1, h)])
      for (let i = 0; i < d.length; i += 4) { const k = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; zahl.set(k, (zahl.get(k) || 0) + 1); n++ }
    // Pfeil: die kräftigste Farbe des Bilds gegen die häufigste
    if (e.art === 'pfeil') { const g = lum(rgb([...zahl].sort((p, q) => q[1] - p[1])[0][0])); return { ...e, v: Math.round(Math.max(...[...zahl.keys()].map(k => { const f = lum(rgb(k)); return (Math.max(f, g) + 0.05) / (Math.min(f, g) + 0.05) })) * 100) / 100 } }
    const werte = [...zahl].map(([k, m]) => { const g = rgb(k); return [Math.max(verhaeltnis(e.farbe, e.deckung, g), e.flaeche ? verhaeltnis(e.flaeche, e.deckung, g) : 0), m] }).sort((p, q) => p[0] - q[0])
    let bis = 0
    return { was: e.was, art: e.art, soll: e.soll, v: Math.round(werte.find(([, m]) => (bis += m) >= n * (e.art === 'zeichen' ? 0.2 : 0.03))[0] * 100) / 100 }
  })
}

module.exports = { messen, landschaft, ausblick, erstesFeld, sammeln, rechnen }
