// Browserprüfung von Kopfzeile und Menü, im Browser und als App vom Home-Bildschirm: Beide stehen auf jeder Seite ganz im Bild und bewegen sich nicht, nichts
// federt über das Ende hinaus, die Bühne schließt ohne Riss an die Kopfzeile an, oben haftet ein Element, von dem iOS die Farbe der Statusleiste nimmt, und
// genau ein Menüpunkt ist hervorgehoben. Die Hülle von iOS stellt hier kein Browser nach: Geprüft wird die Regel für display-mode: standalone mit den Höhen,
// die iOS dort meldet (Punkte eines iPhones mit 402 x 874). Aufruf: startbildschirm.cjs <adresse> <ergebnis.json>; startet nichts selbst (rahmen.cjs).

/** Einbau: Fenster (Breite, Höhe), 100lvh, 100dvh, Rand oben. Im Browser gilt die Regel für standalone nicht. */
const EINBAU = [
  ['im Browser', 390, 664, null], ['Browser mit kleiner Leiste', 390, 745, null],
  ['unter der Statusleiste', 402, 812, [874, 812, 0]], ['hinter der Statusleiste', 402, 874, [874, 874, 62]], ['dahinter, 100dvh zu niedrig', 402, 874, [874, 812, 62]], ['quer', 874, 402, [402, 402, 0]]
]
/** [Adresse, Menüpunkt, der dazu gehört]; „person“ steht für den Tag einer anderen Person, der ihre Kennung nennt. */
const SEITEN = [['start', 'start'], ['kueche', 'kueche'], ['eintragen', 'eintragen'], ['verlauf', 'verlauf'], ['mehr', 'mehr'], ['konto', 'mehr'], ['haushalt', 'mehr'], ['haushalt/beitreten', 'mehr'], ['freigaben', 'mehr'], ['freigaben/server', 'mehr'], ['freigaben/essen', 'mehr'], ['nicht-uebernommen', 'mehr'], ['benutzer', 'mehr'], ['sicherungen', 'mehr'], ['lizenzen', 'mehr'], ['angaben', 'mehr'], ['person', 'start'], ['gibt-es-nicht', 'start']]

const { antwortHolen } = require('../../kern/test/browser/hilfe.cjs')

require('./rahmen.cjs').lauf('Kopfzeile und Menü', async ({ url, ruf, pruefen, gleich, geraet, seite, bild, admin, konto, teil }) => {
  /** Die Regel für standalone gilt jetzt immer, mit festen Werten statt der Einheiten; ersatz: eine andere Regel zum Vergleich. werte null: ohne Regel. */
  const stellen = (p, werte, ersatz) => p.evaluate(([werte, ersatz]) => {
    const blatt = [...document.styleSheets].find(s => s.href), alt = [...blatt.cssRules].findIndex(x => x.cssText.includes('--geprueft')); if (alt >= 0) blatt.deleteRule(alt)
    if (!werte) return ''
    const [l, d, r] = werte, regel = [...blatt.cssRules].find(x => /display-mode:\s*standalone/.test(x.media?.mediaText || ''))
    const text = (ersatz || [...regel.cssRules].map(x => x.cssText).join(' ')).replaceAll('100lvh', l + 'px').replaceAll('100vh', l + 'px').replaceAll('100dvh', d + 'px').replaceAll(/env\(safe-area-inset-top[^)]*\)/g, r + 'px')
    blatt.insertRule('@media all { :root { --geprueft: 1 } ' + text + ' }', blatt.cssRules.length); return text
  }, [werte, ersatz])
  /** Wo Kopfzeile und Menü stehen, einmal oben und einmal ganz nach unten gerollt; schub: So weit lässt sich das Dokument verschieben. */
  const lage = (p) => p.evaluate(async () => {
    const $ = (s) => document.querySelector(s), r = (e) => e.getBoundingClientRect(), bild = () => new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f))), aus = {}
    for (const [wo, y] of [['unten', 1e6], ['oben', 0]]) {
      for (const e of [document.scrollingElement, document.body, ...document.querySelectorAll('.seite, .weiteres')]) e.scrollTop = y
      await bild(); const k = r($('.kopfzeile')), f = r($('.fussleiste'))
      aus[wo] = { schub: Math.round(document.scrollingElement.scrollTop + document.body.scrollTop), kopf: Math.round(k.top), menue: Math.round(f.bottom - innerHeight), inKopf: f.top >= k.top - 1 && f.bottom <= k.bottom + 1, links: Math.round(f.left), rechts: Math.round(innerWidth - f.right), breit: k.width >= innerWidth - 1 }
    }
    const k = $('.kopfzeile'), b = $('.buehne'), farbe = (e) => getComputedStyle(e).backgroundColor
    return { ...aus, riss: Math.round((r(b).top - r(k).bottom) * 10) / 10, farben: [farbe(k), getComputedStyle(b).backgroundImage.match(/rgba?\([^)]*\)|color\([^)]*\)/)?.[0] ?? farbe(b)], quer: document.documentElement.scrollWidth - innerWidth }
  })
  /** Was am iPhone federt: das Dokument, auch wenn es nicht scrollt, und jeder senkrechte Rollbereich ohne overscroll-behavior none (contain genügt nicht). */
  const federt = (p) => p.evaluate(() => {
    const probe = ['timer-seite', 'blatt-inhalt'].map(k => { const e = document.createElement('div'); e.className = k; document.body.append(e); return e })
    const wer = [document.documentElement, ...document.querySelectorAll('body *')].filter((e, i) => { const g = getComputedStyle(e); return (!i || (/auto|scroll/.test(g.overflowY) && g.overflowX !== 'auto')) && g.overscrollBehaviorY !== 'none' }).map(e => e.tagName.toLowerCase() + '.' + e.className)
    probe.forEach(e => e.remove()); return wer
  })
  /** Was oben haftet, geht über die ganze Breite, ist höher als 10 px und deckt; davon nimmt iOS die Farbe der Statusleiste. */
  const haftet = (p) => p.evaluate(() => {
    let e = document.elementFromPoint(innerWidth / 2, 4); while (e && !['fixed', 'sticky'].includes(getComputedStyle(e).position)) e = e.parentElement
    if (!e) return 'nichts'
    const b = e.getBoundingClientRect(), g = getComputedStyle(e), probe = document.body.appendChild(document.createElement('i')); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--held1'); const soll = getComputedStyle(probe).color; probe.remove()
    return [b.top <= 0, b.width >= innerWidth - 1, b.height > 10, g.backgroundColor === soll, !/rgba|transparent/.test(g.backgroundColor)].every(Boolean) ? 'deckt' : [b.top, b.width, b.height, g.backgroundColor, soll].join()
  })
  const hin = async (p, [h, punkt]) => { await p.evaluate(h => { location.hash = h }, h); await p.waitForFunction(([h, x]) => location.hash === '#' + h && document.querySelector('.fussleiste [aria-current]')?.getAttribute('href') === '#' + x && document.querySelector('main h1') && !document.querySelector('.laden'), [h, punkt]) }
  const chef = await admin()
  // Jemand, dessen Tag der Admin sehen darf: Über dem Menü steht dann der Streifen „Tag von …“
  const ben = await konto('ben'), { id: chefId } = await ruf(chef, url, 'GET', '/ich'); await ruf(ben.kontext, url, 'PUT', '/freigaben', { bereich: 'essen', zweck: 'sehen', empfaenger: chefId, hilfe: true, tage: 1, textfassung: 1 })
  for (const s of SEITEN) if (s[0] === 'person') s[0] = `person/${ben.id}/start`
  const wach = async (mehr) => { const p = await seite(await geraet(await chef.storageState(), { isMobile: true, hasTouch: true, ...mehr })); await p.goto(url); await p.waitForSelector('[data-kachel]'); return p }

  await teil('handy', async () => {
    const p = await wach()
    gleich(await p.locator('meta[name=apple-mobile-web-app-status-bar-style]').count(), 0, 'Keine Angabe zur Statusleiste, von der Apple abrät')
    for (const [name, b, h, werte] of EINBAU) {
      await p.setViewportSize({ width: b, height: h }); const regel = await stellen(p, werte), quer = b > h
      for (const s of SEITEN) {
        const wo = `${name}, #${s[0]}: `; await hin(p, s); const m = await lage(p)
        for (const x of ['oben', 'unten']) pruefen(!m[x].schub && !m[x].kopf && (quer ? m[x].inKopf : !m[x].menue) && m[x].links >= 0 && m[x].rechts >= 0, `${wo}Kopfzeile und Menü stehen ganz im Bild (${x})`, [m[x], regel])
        pruefen(Math.abs(m.riss) <= .5 && (quer || m.farben[0] === m.farben[1]), wo + 'Die Bühne schließt ohne Riss und in derselben Farbe an die Kopfzeile an', [m.riss, m.farben]); gleich(m.quer, 0, wo + 'Nichts lässt sich seitlich schieben')
        // Quer rollt die rechte Spalte für sich; über und unter ihr ist derselbe Grund, dort reißt nichts auf
        gleich((await federt(p)).filter(x => !(quer && x.startsWith('div.weiteres'))), [], wo + 'Nichts federt über das Ende hinaus'); if (!quer) gleich(await haftet(p), 'deckt', wo + 'Oben haftet die Kopfzeile, breit und deckend')
        gleich(await p.locator('.fussleiste [aria-current]').count(), 1, wo + 'Genau ein Menüpunkt ist hervorgehoben')
      }
      await bild(p, name.replace(/[^a-z0-9]+/gi, '-'))
    }
  })

  await teil('blatt', async () => {
    const p = await wach(); await p.setViewportSize({ width: 402, height: 812 }); await stellen(p, [874, 812, 0]); await hin(p, ['mehr', 'mehr']); await p.click('[data-abgleich-zeile]'); await p.waitForSelector('dialog[open]')
    gleich(await federt(p), [], 'Auch über einem offenen Blatt federt nichts'); await p.keyboard.press('Escape')
    // Von weit unten auf eine andere Seite: Kopfzeile und Menü bleiben, wo sie sind
    await hin(p, ['lizenzen', 'mehr']); await p.evaluate(() => { document.querySelector('.seite').scrollTop = 900 }); await hin(p, ['kueche', 'kueche']); const m = await lage(p); gleich([m.oben.kopf, m.oben.menue, m.oben.schub], [0, 0, 0], 'Nach dem Wechsel von einer weit gerollten Seite steht beides noch da')
  })

  await teil('hinweise', async () => {
    // Viele Hinweise machen „Heute“ lang; das Blatt der übrigen ist höher als das Fenster
    const p = await seite(await geraet(await chef.storageState(), { isMobile: true, hasTouch: true })), HINWEISE = Array.from({ length: 9 }, (_, i) => ({ id: '019b0000-0000-7000-8000-00000000000' + i, art: 'haushalt.neu', am: new Date().toISOString(), darf: true, angaben: { haushalt: chefId, haushalt_name: 'Zuhause', person: ben.id, name: 'Mia' } }))
    await p.route('**/api/v1/abgleich', async (r) => { const a = await antwortHolen(r); if (a) await r.fulfill({ response: a.antwort, json: { ...a.json, hinweise: HINWEISE } }).catch(() => {}) }); await p.goto(url); await p.waitForSelector('[data-weitere]')
    for (const [name, b, h, werte] of EINBAU) {
      if (b > h) continue
      await p.setViewportSize({ width: b, height: h }); await stellen(p, werte); const m = await lage(p); for (const x of ['oben', 'unten']) pruefen(!m[x].schub && !m[x].kopf && !m[x].menue, `${name}, Hinweise: Kopfzeile und Menü stehen ganz im Bild (${x})`, m[x])
      await p.click('[data-weitere]'); await p.waitForSelector('dialog[open]'); gleich(await federt(p), [], `${name}, Blatt der Hinweise: Nichts federt`); await p.evaluate(() => { document.querySelector('dialog[open] .blatt-inhalt').scrollTop = 1e6 }); const n = await lage(p); gleich([n.oben.kopf, n.oben.menue, n.oben.schub], [0, 0, 0], `${name}, Blatt der Hinweise gerollt: Beides steht noch da`); await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]'))
    }
  })

  await teil('erster-start', async () => {
    // Ohne Menü: Die Kopfzeile steht, die Knöpfe enden im Bild, und nach dem Überspringen ist das Menü da
    const k = await konto('nora', { einstieg: true }), p = await seite(await geraet(await k.kontext.storageState(), { isMobile: true, hasTouch: true })); await p.goto(url); await p.waitForSelector('input[name=bereich]')
    for (const [name, b, h, werte] of EINBAU) {
      await p.setViewportSize({ width: b, height: h }); await stellen(p, werte)
      for (const nr of [1, 2, 3]) {
        const wo = `${name}, #start/${nr}: `; await p.evaluate(n => { location.hash = 'start/' + n }, nr); await p.waitForFunction(n => document.querySelector('.kopfzeile').textContent.includes('Schritt ' + n) && document.querySelector('main h1'), nr); const m = await lage(p)
        for (const x of ['oben', 'unten']) pruefen(!m[x].schub && !m[x].kopf, `${wo}Die Kopfzeile steht (${x})`, m[x])
        pruefen(Math.abs(m.riss) <= .5 && (b > h || m.farben[0] === m.farben[1]), wo + 'Die Bühne schließt ohne Riss an die Kopfzeile an', [m.riss, m.farben]); gleich([m.quer, await p.locator('.fussleiste:visible').count()], [0, 0], wo + 'Nichts lässt sich seitlich schieben, und kein Menü ist zu sehen')
        gleich((await federt(p)).filter(x => !(b > h && x.startsWith('div.weiteres'))), [], wo + 'Nichts federt über das Ende hinaus'); if (b < h) { gleich(await haftet(p), 'deckt', wo + 'Oben haftet die Kopfzeile, breit und deckend'); pruefen(await p.evaluate(() => { const r = document.querySelector('.daumen').getBoundingClientRect(); return r.top > 0 && Math.abs(r.bottom - innerHeight) <= 1 }), wo + 'Die Knöpfe enden am unteren Rand') }
      }
    }
    await p.setViewportSize({ width: 402, height: 812 }); await stellen(p, [874, 812, 0]); await p.click('[data-ueberspringen]'); await p.waitForSelector('[data-kachel]'); const m = await lage(p); gleich([m.oben.kopf, m.oben.menue, m.oben.schub, await p.locator('.fussleiste [aria-current]').count()], [0, 0, 0, 1], 'Danach steht das Menü ganz im Bild, mit einem hervorgehobenen Punkt')
  })

  await teil('kopfhoehe', async () => {
    // Überall gleich hoch, auch schmal, mit großer Schrift, mit langen Namen und wenn das Zeichen für den Abgleich dazukommt: Sonst springt die Seite
    const k = await konto('maximiliane.musterfrau-oberhuber'), c = await geraet(await k.kontext.storageState(), { isMobile: true, hasTouch: true }), [eigener] = await ruf(k.kontext, url, 'GET', '/haushalte')
    await ruf(k.kontext, url, 'PATCH', '/haushalte/' + eigener.id, { name: 'Wohngemeinschaft Nordstraße 12' }); const { haushalt: zweiter } = await ruf(k.kontext, url, 'POST', '/haushalte', { name: 'Ferienwohnung am Chiemsee' })
    const HIER = [['start', 'start'], ['start/2025-09-24', 'start'], [`person/${ben.id}/start/2025-09-24`, 'start'], ...['mehr', 'konto', 'angaben', 'haushalt', 'haushalt/' + eigener.id, 'haushalt/' + zweiter, 'haushalt/beitreten', 'freigaben', 'freigaben/essen', 'nicht-uebernommen', 'lizenzen'].map(h => [h, 'mehr'])]
    const messen = (p) => p.evaluate(() => { const k = document.querySelector('.kopfzeile'), r = k.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize), s = k.querySelector('.stand')?.getBoundingClientRect(), t = k.querySelector(':scope > span'), titel = t.getBoundingClientRect(), text = document.createRange(); text.selectNodeContents(t); return { ganz: text.getBoundingClientRect().width <= titel.width + .01 || ![...k.querySelectorAll('.kopf-rechts > .leise')].some(e => e.getBoundingClientRect().width > 1), hoch: Math.round(r.height / rem * 100) / 100, zeichen: !!s && s.right <= innerWidth && s.left >= 0 && s.width >= 43, titel: titel.width > 20, quer: document.documentElement.scrollWidth - innerWidth } })
    for (const [breite, schrift] of [[320, 1], [360, 1], [390, 1], [360, 1.3], [390, 1.5], [320, 2]]) {
      const p = await seite(c); await p.setViewportSize({ width: breite, height: 700 }); await p.goto(url); await p.waitForSelector('[data-kachel]'); await p.evaluate(n => { const b = [...document.styleSheets].find(s => s.href); b.insertRule(`html{font-size:${n * 100}%!important}`, b.cssRules.length) }, schrift)
      for (const netz of [true, false]) {
        if (!netz) { await p.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); globalThis.fetch = () => Promise.reject(new TypeError('kein Netz')); dispatchEvent(new Event('offline')) }); await p.waitForSelector('.kopfzeile .stand') }
        const schief = []; for (const s of HIER) { await hin(p, s); const m = await messen(p); if (m.hoch !== 3.25 || m.zeichen === netz || !m.titel || !m.ganz || m.quer) schief.push([s[0].slice(0, 12), m]) }
        gleich(schief, [], `${breite} px, Schrift ${schrift * 100} %, ${netz ? 'mit' : 'ohne'} Netz: Die Kopfzeile ist auf jeder Seite gleich hoch, das Zeichen passt daneben, und der Titel kürzt sich erst, wenn rechts nichts mehr nachgibt`)
      }
      await bild(p, `kopf-${breite}-${schrift * 100}`); await p.close()
    }
    // Im ersten Start kürzt sich der Titel, nicht der Schritt
    const n = await konto('ole', { einstieg: true }), p = await seite(await geraet(await n.kontext.storageState(), { viewport: { width: 320, height: 700 } })); await p.goto(url); await p.waitForSelector('input[name=bereich]'); await p.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')) }); await p.waitForSelector('.kopfzeile .stand')
    gleich([(await messen(p)).hoch, await p.evaluate(() => { const e = document.querySelector('.kopf-rechts > .leise'); return [e.textContent, e.scrollWidth <= e.clientWidth] })], [3.25, ['Schritt 1 von 3', true]], 'Erster Start, 320 px ohne Netz: gleich hoch, und der Schritt steht ganz da')
    // Die Farbe der Statusleiste folgt der Kopfzeile, wo ein Browser sie noch aus der Seite nimmt
    const q = await wach(), farbe = () => q.evaluate(() => { const i = document.body.appendChild(document.createElement('i')), wert = (x) => { i.style.color = x; return getComputedStyle(i).color }, r = [wert(document.querySelector('meta[name=theme-color]').content), wert(getComputedStyle(document.documentElement).getPropertyValue('--held1'))]; i.remove(); return r })
    const heute = await farbe(); await hin(q, ['mehr', 'mehr']); const mehr = await farbe(); gleich([heute[0] === heute[1], mehr[0] === mehr[1], heute[0] === mehr[0]], [true, true, false], 'Die Farbe der Statusleiste wechselt mit dem Bereich')
  })

  await teil('gegenprobe', async () => {
    const p = await wach(); await p.setViewportSize({ width: 402, height: 812 }); await stellen(p, [874, 812, 0], 'body { height: 100vh }'); const m = await lage(p)
    gleich([m.unten.schub, m.oben.menue], [62, 62], 'Gegenprobe: 100vh schneidet das Menü um die Höhe der Statusleiste ab, und die Messung sieht es')
    await p.evaluate(() => { document.documentElement.style.overscrollBehavior = 'auto'; document.querySelector('.seite').style.overscrollBehavior = 'contain' }); gleich((await federt(p)).length, 2, 'Gegenprobe: Ohne die Regel federten Dokument und Seite')
  })

  await teil('rechner', async () => {
    const p = await wach({ isMobile: false, hasTouch: false })
    for (const [b, h] of [[900, 700], [1440, 900], [2560, 1300], [812, 375]]) {
      await p.setViewportSize({ width: b, height: h })
      for (const s of SEITEN) {
        await hin(p, s); const m = await lage(p), wo = `${b} x ${h}, #${s[0]}: `
        for (const x of ['oben', 'unten']) pruefen(!m[x].schub && !m[x].kopf && m[x].inKopf && m[x].links >= 0 && m[x].rechts >= 0, `${wo}Kopfzeile und Menü bleiben oben (${x})`, m[x])
        gleich([await p.locator('.fussleiste [aria-current]').count(), m.quer], [1, 0], wo + 'Ein Menüpunkt ist hervorgehoben, nichts lässt sich seitlich schieben')
      }
    }
  })

  await teil('anmelden', async () => {
    const p = await seite(await geraet(undefined, { viewport: { width: 402, height: 812 }, isMobile: true, hasTouch: true })); await p.goto(url); await p.waitForSelector('#anmelden'); await stellen(p, [874, 812, 0])
    gleich([await federt(p), await haftet(p)], [[], 'deckt'], 'Auch vor der Anmeldung federt nichts, und die Kopfzeile haftet')
    gleich(await p.evaluate(() => { document.scrollingElement.scrollTop = 999; return [document.scrollingElement.scrollTop, Math.round(document.querySelector('.kopfzeile').getBoundingClientRect().top)] }), [0, 0], 'Die Anmeldeseite lässt sich nicht verschieben')
  })
})
