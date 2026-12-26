// Browserprüfung der Oberfläche: Anmelden bis Startseite wie eine neue Person, danach jede Seite und jedes Blatt hell und dunkel (Kontrast nach WCAG
// 1.4.3 und 1.4.11, gemessen am Bild), in Fenstergrößen von 320 bis 2560 px, mit großer und kleiner Schrift (Raster, Tippflächen, nichts ragt hinaus),
// ohne Netz, im Kontrastdesign, mit der Tastatur und auf Namen für Vorlesehilfen. Dazu seltene Zustände und Bausteine, die noch auf keiner Seite stehen.
// Aufruf: oberflaeche.cjs <adresse> <ergebnis.json>; startet nichts selbst (werkzeuge/pruefen.sh <motor> app). ENGINE=webkit|chromium, SEITEN=start,mehr, SKALA=2 für Bilder in doppelter Auflösung.
const { writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { totp, browserStarten, kontoAnlegen, ruf, antwortHolen } = require('../../kern/test/browser/hilfe.cjs')
const { messen, landschaft, ausblick, erstesFeld, sammeln, rechnen } = require('./messen.cjs')

const [url, ausgabe] = process.argv.slice(2), motor = process.env.ENGINE || 'webkit', aus = dirname(ausgabe), skala = Number(process.env.SKALA || 1), nur = process.env.SEITEN?.split(',')
const befunde = []
const pruefen = (ok, was, mehr = '') => { befunde.push({ ok: !!ok, was, ...(ok ? {} : { mehr }) }); if (!ok) console.log('FEHLER ' + was + ' | ' + (typeof mehr === 'string' ? mehr : JSON.stringify(mehr))) }
// klein: Handy mit Adressleiste des Browsers, geteilt: halber Bildschirm, zoom: 1280 x 1024 auf 400 % vergrößert, knapp: gerade noch eine Spalte, grenze: gerade zwei
const GROESSEN = {
  handy: [390, 844, true], schmal: [320, 568, true], klein: [360, 640, true], 'klein-flach': [360, 600, true], mittel: [480, 800, true], quer: [812, 375, true], 'quer-schmal': [667, 375, true], 'quer-flach': [740, 360, true], geteilt: [390, 420, true], zoom: [320, 256, false], fenster: [780, 900, false],
  tablet: [820, 1180, true], 'tablet-klein': [768, 1024, true], knapp: [899, 900, false], grenze: [900, 700, false], 'rechner-klein': [1024, 768, false], laptop: [1280, 640, false], rechner: [1440, 900, false], breit: [2560, 1300, false]
}
/** Grenzen aus stil.css: eine Spalte; bis 480 px Höhe steht dann keine Landschaft in der Bühne. Bei zwei Spalten füllt sie, was die Schrift übrig lässt. */
const einspaltig = (b, h) => b < 800 || (b < 900 && h > 480), ohneLand = (b, h, schrift) => h <= 480 * (einspaltig(b, h) ? 1 : schrift)
/** Höhe des blassen Lands rechts unten bei zwei Spalten, in rem. */
const AUSBLICK = 17, landRechts = async (p, wo) => { const hoch = await p.evaluate(ausblick); pruefen(hoch === AUSBLICK, wo + ': Land rechts unten', hoch) }
const weltVon = (gr, schrift = 1) => gr + (schrift === 1 ? '' : '-' + schrift * 100)
const tag = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv')
/** Ein Donnerstag vor mehr als einer Woche: die längste Frage der Startseite, mit Wochentag und Datum. */
const donnerstag = tag([-8, -9, -10, -11, -12, -13, -14].find(n => new Date(tag(n)).getUTCDay() === 4))
/** [Name, Adresse, woran sie zu erkennen ist (null: ein offenes Blatt), was dafür angetippt wird] */
const SEITEN = [
  ['start', 'start', '[data-kachel=essen]'], ['start-frueher', 'start/' + donnerstag, '[data-kachel=essen]'], ['kueche', 'kueche', 'h1'], ['eintragen', 'eintragen', 'h1'], ['verlauf', 'verlauf', 'h1'],
  ['mehr', 'mehr', '[data-abmelden]'], ['abgleich', 'mehr', null, '[data-abgleich-zeile]'], ['farben', 'mehr', null, '[data-farben]'],
  ['konto', 'konto', '[data-totp=ja]'], ['passwort', 'konto', null, '.posten button'], ['benutzer', 'benutzer', '[data-benutzer]'], ['benutzer-neu', 'benutzer', null, '.daumen .hauptknopf'], ['benutzer-blatt', 'benutzer', null, '[data-benutzer]'],
  ['haushalt', 'haushalt', '.daumen .hauptknopf'], ['beitreten', 'haushalt/beitreten', '#code'], ['nicht-uebernommen', 'nicht-uebernommen', '[data-abgleich-zeile]'], ['freigaben', 'freigaben', '[data-bereich=essen]'], ['freigaben-essen', 'freigaben/essen', '#sehen .posten'],
  ['sicherungen', 'sicherungen', '.daumen .hauptknopf'], ['lizenzen', 'lizenzen', '.lizenzen table'],
  ['start-1', 'start/1', 'input[name=bereich]'], ['start-2', 'start/2', '[data-angabe=geschlecht]'], ['start-zahl', 'start/2', null, '[data-angabe=geburtsjahr]'], ['start-3', 'start/3', 'input[name=zusammen]'], ['start-person', 'person', '[data-person=da]'],
  ['angaben', 'angaben', '[data-angabe=geschlecht]'], ['angaben-18', 'angaben', null, '[data-angabe=volljaehrig]'], ['angaben-zahl', 'angaben', null, '[data-angabe=groesse_cm]'], ['angaben-wahl', 'angaben', null, '[data-angabe=geschlecht]']
].filter(s => !nur || nur.includes(s[0]))
/** Wessen Sitzung eine Seite braucht, sonst die des ersten Admins: „neu“ hat den ersten Start noch vor sich, „gast“ hat Angaben gemacht und sieht den Tag einer anderen Person. */
const WER = { 'start-1': 'neu', 'start-2': 'neu', 'start-zahl': 'neu', 'start-3': 'neu', 'start-person': 'gast', angaben: 'gast', 'angaben-18': 'gast', 'angaben-zahl': 'gast', 'angaben-wahl': 'gast' }, wer = (s) => WER[s[0]] || 'chef'
/** Je Art ein Hinweis mit dem längsten Satz; die beiden ersten sind die, die am Handy offen stehen. */
const hinweis = (art, angaben, darf = true) => ({ id: randomUUID(), art, am: tag(-1) + 'T20:14:00Z', darf, angaben: { haushalt: randomUUID(), haushalt_name: 'Zuhause', person: randomUUID(), name: 'Mia', ...angaben } })
const ANMELDUNG = (sitzung, darf) => hinweis('anmeldung.neu', { geraet: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', sitzung }, darf), FREIGABE = hinweis('freigabe.neu', { freigabe: randomUUID(), bereich: 'essen', zweck: 'sehen', empfaenger_name: 'Ben', ab: tag(-3) + 'T10:00:00Z' })
const ARTEN = [ANMELDUNG('a1b2c3d4e5f60718'), FREIGABE, hinweis('haushalt.neu', {}), hinweis('schluessel.neu', { schluessel: randomUUID(), name: 'Sportuhr', art: 'geraet' }), hinweis('haushalt.entfernt', { haushalt_name: 'Ferienhaus', ziel_name: 'Haushalt von Carla', kopiert: 9, ausgelassen: 3 }), hinweis('haushalt.antrag', { name: 'Ben' }), hinweis('haushalt.verwalter', { name: 'Ben' }),
  hinweis('haushalt.bestaetigt', {}), hinweis('schluessel.laeuft_weiter', { schluessel: [{ id: randomUUID(), name: 'iPhone' }, { id: randomUUID(), name: 'Sportuhr' }] })]
/** Der echte Abgleich, nur mit diesen Hinweisen; was eine Antwort auslöst, gelingt. Jedes Fenster beginnt als neues Gerät: Gleiche Fragen beantwortet es aus dem Speicher, der Server lässt nur 120 Abgleiche in der Minute zu. */
const antworten = new Map(), mitHinweisen = (hinweise) => async (r) => {
  if (!r.request().url().endsWith('/abgleich')) return r.fulfill({ json: { ok: true } })
  const k = JSON.stringify(r.request().postDataJSON().stroeme); if (!antworten.has(k)) { const a = await antwortHolen(r); if (!a) return; antworten.set(k, a.json) } await r.fulfill({ json: { ...antworten.get(k), hinweise } }).catch(() => {})
}
const HINWEISE = /\/api\/v1\/(abgleich|hinweise\/.*)$/, schmal = (b, h) => !(b >= 900 && h >= 481)
/** Freigaben eines Haushalts zu dritt. */
const FREIGABEN = { json: { textfassung: 1, waehlbar: [['b', 'Ben', 'haushalt'], ['m', 'Mia', 'haushalt'], ['j', 'Jonas', 'admin']].map(([id, name, ueber]) => ({ id, name, ueber })), bereiche: [{ id: 'essen', name: 'Essen', an: true, empfindlich: false, zwecke: [{ zweck: 'sehen', felder: [] }] }],
  freigaben: [['b', 'Ben', null, false], ['j', 'Jonas', new Date(Date.now() + 864e5).toISOString(), true]].map(([empfaenger, empfaenger_name, bis, hilfe], i) => ({ id: String(i), bereich: 'essen', zweck: 'sehen', empfaenger, empfaenger_name, felder: null, mit_notizen: false, ab: tag(-3) + 'T12:00:00Z', bis, hilfe, ruht: false, ruht_wegen: null, textfassung: 1 })) } }
/** Lange Namen, wie sie über einen Anmeldedienst kommen: im Haushalt mit Rollen, in der Übersicht zweier Haushalte und beim Freigeben. */
const LANG = 'alexandra.mustermann@beispiel.de', LEUTE = [['c', 'Christina', 'verwalter'], ['m', 'Maximilian', 'mitglied'], ['s', LANG, 'mitglied']].map(([id, name, rolle]) => ({ id, name, rolle, seit: tag(-30) + 'T10:00:00Z', darf_ich_eintragen: false }))
const mitHaushalten = (n) => async (r) => { if (r.request().method() !== 'GET') return r.fallback(); const a = await antwortHolen(r); if (!a) return; const [h] = a.json; await r.fulfill({ json: [['h1', 'Zuhause'], ['h2', 'Ferienwohnung am Chiemsee']].slice(0, n).map(([id, name], i) => ({ ...h, id, name, vorgabe: !i, mitglieder: [...h.mitglieder, ...LEUTE], ruhende: [], antrag: null })) }) }
const LANGE_FREIGABEN = { json: { ...FREIGABEN.json, freigaben: [], waehlbar: [{ id: 's', name: LANG, ueber: 'haushalt' }] } }
/** Was der Server nur selten herbeiführt: [Seite wie oben, Anfrage, Antwort statt der seinen, nur in diesen Fenstern (Breite, Höhe)]. */
const ZUSTAENDE = [
  [['hinweise', 'start', '[data-hinweise]'], HINWEISE, mitHinweisen(ARTEN)], [['hinweise-weitere', 'start', null, '[data-weitere]'], HINWEISE, mitHinweisen(ARTEN), schmal], [['hinweis-juenger', 'start', '[data-hinweise]'], HINWEISE, mitHinweisen([ANMELDUNG('a1b2c3d4e5f60718', false)])],
  [['hinweis-abgemeldet', 'start', '[data-abgemeldet]', '[data-antwort=war_nicht]'], HINWEISE, mitHinweisen([ANMELDUNG(null)])], [['hinweis-frage', 'start', '.blatt-frage', '[data-antwort=freigabe]'], HINWEISE, mitHinweisen([FREIGABE])], [['hinweis-verbindungen', 'start', null, '[data-antwort=verbindungen]'], HINWEISE, mitHinweisen(ARTEN.slice(-1))],
  [['haushalt-namen', 'haushalt', '[data-mitglieder]'], '**/api/v1/haushalte', mitHaushalten(1)], [['haushalte-namen', 'haushalt', '[data-haushalte], .posten'], '**/api/v1/haushalte', mitHaushalten(2)], [['freigeben-namen', 'freigaben/essen', null, '[data-fuer-jemanden]'], '**/api/v1/freigaben', LANGE_FREIGABEN],
  [['freigaben-geteilt', 'freigaben/essen', '[data-freigabe]'], '**/api/v1/freigaben', FREIGABEN], [['freigaben-geben', 'freigaben/essen', null, '[data-fuer-jemanden]'], '**/api/v1/freigaben', FREIGABEN],
  [['ohne-daten', 'start', '[data-nochmal]'], '**/api/v1/abgleich', { status: 500, json: { fehler: 'fehler.intern', meldung: 'Interner Fehler.' } }],
  [['ueberstimmt', 'mehr', '[data-konflikte] li', '[data-abgleich-zeile]'], '**/api/v1/ich/konflikte', { json: ['server', 'geraet'].map((gewinner, i) => ({ id: String(i), tabelle: 'profil', zeile_id: '0', gewinner, unterlegen: { geburtsjahr: 1980, volljaehrig: true, groesse_cm: 181, geschlecht: 'm', zone: 'Europe/Berlin', anzeige: {} }, unterlegen_geloescht: false, unterlegen_geraet: null, erstellt_am: tag(-400 * i) + 'T12:00:00Z' })) }]
].filter(([s]) => !nur || nur.includes(s[0]))
/** Je Bauart eine Seite: Landschaft, Bühne mit Panorama, Liste in Spalten, Blatt mit Wahl, Blatt mit Feldern, Tabelle, ohne Menü mit zwei Knöpfen unten, Blatt mit großer Zahl. */
const AUSWAHL = SEITEN.filter(s => ['start', 'start-frueher', 'kueche', 'mehr', 'farben', 'benutzer-neu', 'lizenzen', 'start-3', 'start-zahl'].includes(s[0]))
/** Raster: [Größe, Schrift, Seiten]. Alle Seiten, wo es am ehesten eng wird, sonst die Auswahl. */
const RASTER = [
  ...[['handy', 1], ['schmal', 1], ['schmal', 2], ['quer', 1], ['tablet', 1], ['laptop', 1], ['rechner', 2]].map(x => [...x, SEITEN]),
  ...[['handy', 2], ['klein-flach', 1], ['mittel', 1], ['quer-schmal', 1], ['quer-flach', 1], ['geteilt', 1], ['zoom', 1], ['fenster', 1], ['tablet-klein', 1], ['quer', 2], ['grenze', 1.5], ['rechner-klein', 1], ['rechner-klein', 1.5], ['laptop', 2], ['rechner', 1], ['breit', 1]].map(x => [...x, AUSWAHL]),
  ['knapp', .75, AUSWAHL.filter(s => s[0].startsWith('start'))]
]
/** Pflichtseiten: [Größe, Schrift, Feld gleich zu sehen (sonst, sobald es den Fokus hat)]. */
const PFLICHT = [['handy', 1, true], ['handy', 2, true], ['schmal', 1, true], ['schmal', 2], ['klein', 1, true], ['klein-flach', 1, true], ['mittel', 1, true], ['knapp', .75, true], ['quer', 1, true], ['quer', 2], ['quer-schmal', 1, true], ['quer-flach', 1, true], ['geteilt', 1, true], ['zoom', 1], ['tablet', 1, true], ['laptop', 2, true], ['rechner', 1, true]]

/** Im Browser: Namen für Vorlesehilfen, Überschriften, Sprache. */
function vorlesen() {
  const wurzel = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body, da = (e) => e.checkVisibility({ visibilityProperty: true })
  const name = (e) => (e.getAttribute('aria-label') || document.getElementById(e.getAttribute('aria-labelledby'))?.textContent || [...(e.labels || [])].map(l => l.textContent).join(' ') || (e.matches('input, select, textarea') ? '' : e.textContent) || '').trim()
  return {
    ohneName: [...wurzel.querySelectorAll('a[href], button, input:not([hidden]), select, textarea, dialog, nav')].filter(e => da(e) && !name(e)).map(e => e.outerHTML.slice(0, 120)),
    h1: document.querySelectorAll('main h1').length, sprache: document.documentElement.lang, titel: document.title,
    bilder: [...wurzel.querySelectorAll('svg')].filter(e => da(e) && e.getAttribute('aria-hidden') !== 'true' && !e.getAttribute('aria-label')).length,
    platzhalter: (document.body.innerText + document.title).match(/undefined|NaN|\{\w+\}|\b(?:nav|heute|mehr|abgleich|farben|tabelle|hinweis|angaben|einstieg|bereich|fach|wissen)\.[a-z_]+/g)
  }
}

;(async () => {
  const browser = await browserStarten(motor)
  const kontext = async (gr, mehr = {}) => { const [width, height, mobil] = GROESSEN[gr]; const c = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin', viewport: { width, height }, deviceScaleFactor: skala, isMobile: mobil, hasTouch: mobil, bypassCSP: true, serviceWorkers: 'block', ...mehr }); c.setDefaultTimeout(20000); return c }
  const seite = async (c, wo) => { const p = await c.newPage(); p.on('pageerror', e => pruefen(false, wo + ': Fehler auf der Seite', e.message)); p.on('console', m => { if (m.type() === 'error' && !/401|Failed to load resource|access control|cancelled/i.test(m.text())) pruefen(false, wo + ': Fehler in der Konsole', m.text()) }); return p }
  const ruhig = (p) => p.evaluate(() => new Promise(f => { let u = setTimeout(f, 120); new MutationObserver(() => { clearTimeout(u); u = setTimeout(f, 120) }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); setTimeout(f, 2000) }))
  const pruefer = await (await browser.newContext()).newPage()
  /** Schrift des Browsers: Alle Maße hängen an ihr. */
  const schriftSetzen = (p, n) => p.evaluate(n => { let s = document.getElementById('schrift'); if (!s) { s = document.createElement('style'); s.id = 'schrift'; document.documentElement.append(s) } s.textContent = `html{font-size:${n * 100}%!important}` }, n)
  /** Bild und Kontrast aller Texte, Ränder und Zeichen; lang: in voller Länge, sonst nur, was im Fenster steht. */
  const farben = async (p, name, welt, lang = true) => {
    await ruhig(p)
    // Eine große Zahl ist beim Öffnen ihres Blatts markiert: Gemessen wird sie ohne Fokus, sonst zählte die Farbe der Markierung (den Rahmen prüft einstieg.cjs)
    await p.evaluate(() => { if (document.activeElement?.matches('.stellwert input')) document.activeElement.blur() })
    const { width, height } = p.viewportSize(), mehr = lang && await p.evaluate(() => { const b = [...document.querySelectorAll('dialog[open]')].at(-1); return Math.max(0, ...[...(b || document).querySelectorAll('.blatt-inhalt, .seite, .weiteres, .eingabe')].map(e => e.scrollHeight - e.clientHeight)) })
    if (mehr) { await p.setViewportSize({ width, height: Math.min(height + mehr, 5000) }); await ruhig(p) }
    await p.screenshot({ path: join(aus, `${name}-${welt}.png`) })
    const liste = await p.evaluate(sammeln), stil = await p.addStyleTag({ content: '*, *::before, *::after, ::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important } svg text { fill: transparent !important }' })
    const png = (await p.screenshot()).toString('base64')
    await stil.evaluate(e => e.remove()); if (mehr) await p.setViewportSize({ width, height })
    const r = await pruefer.evaluate(rechnen, { png, liste, skala }), schlecht = r.filter(x => x.v < x.soll).map(x => `${x.art} ${x.was}: ${x.v}`)
    pruefen(r.length > (lang ? 2 : 0) && !schlecht.length, `${welt} ${name}: Kontrast (${r.length} geprüft)`, schlecht.slice(0, 8))
    return r
  }
  /** knopf: Der Hauptknopf haftet, ist also zu sehen, ohne zu rollen; sonst rollt man zu ihm. Wer kleine Schrift wählt, bekommt kleine Tippflächen: nicht gemessen. */
  const masse = async (p, name, welt, knopf = true) => {
    await ruhig(p)
    if (await p.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)) < 16) return
    const m = await p.evaluate(messen), schief = m.zeilen.filter(z => z.length > 1 && Math.max(...z.map(t => t.unten)) - Math.min(...z.map(t => t.unten)) > 1)
    pruefen(!schief.length && !m.eng.length && !m.klein.length && !m.raus.length && m.haupt.length <= 1 && (knopf ? m.anfang && m.ende : m.erreichbar), `${welt} ${name}: Raster`, { schief, eng: m.eng, klein: m.klein, raus: m.raus, haupt: m.haupt, sichtbar: [m.anfang, m.ende, m.erreichbar] })
  }
  const auf = async (p, [, hash, da, ...klicks]) => {
    if (await p.locator('dialog[open]').count()) { await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]')) }
    if (p.url().startsWith(url)) await p.evaluate(h => { location.hash = h }, hash); else await p.goto(url + '/#' + hash)
    await p.waitForFunction(h => location.hash === '#' + h && !document.querySelector('main .laden'), hash)
    for (const k of klicks) await p.locator(k).first().click()
    await p.locator(da || 'dialog[open]').first().waitFor()
  }
  try {
    // 1 Anmelden wie eine neue Person, jede Pflichtseite geprüft
    const a = await kontext('handy', { colorScheme: 'dark' }), p = await seite(a, 'Anmelden'), felder = () => p.locator('input[type=password]:visible')
    /**
     * land: mit Landschaft in der Bühne; vorn: Das erste Feld steht vorn (beim Einrichten erst nach dem QR-Code, bei den Codes ist es ein Knopf);
     * oeffnen: öffnet eine Seite neu, die den Fokus selbst ins Feld gibt: Es muss in jeder Größe schon beim Aufgehen zu sehen sein.
     */
    const stufe = async (name, p, { land = false, vorn = true, oeffnen } = {}) => {
      for (const [colorScheme, wort] of [['light', 'hell'], ['dark', 'dunkel']]) { await p.emulateMedia({ colorScheme }); await p.evaluate(erstesFeld, 'oben'); await farben(p, name, 'handy-' + wort) }
      for (const [gr, schrift, gleich] of PFLICHT) {
        const [width, height] = GROESSEN[gr], welt = weltVon(gr, schrift)
        await p.setViewportSize({ width, height }); await schriftSetzen(p, schrift); await ruhig(p); await oeffnen?.()
        const zeigt = await p.evaluate(erstesFeld, oeffnen ? 'offen' : gleich && vorn ? 'oben' : 'fokus'), bild = await p.evaluate(landschaft)
        pruefen(zeigt && (bild ?? (!land || ohneLand(width, height, schrift))), `${welt} ${name}: erstes Feld und Landschaft`, { feld: zeigt, landschaft: bild }); await p.evaluate(erstesFeld, 'oben')
        if (!einspaltig(width, height)) await landRechts(p, `${welt} ${name}`)
        // In niedrigen Fenstern haftet der Knopf nicht, sonst verdeckte er die Felder
        await masse(p, name, welt, height >= 576 * schrift); await farben(p, name, welt, false)
      }
      await p.setViewportSize({ width: GROESSEN.handy[0], height: GROESSEN.handy[1] }); await schriftSetzen(p, 1)
    }
    await p.goto(url); await p.waitForSelector('#anmelden'); await stufe('anmelden', p, { land: true })
    await p.fill('input[autocomplete=username]', 'chef'); await felder().fill('falsch-falsch-1'); await p.click('button[form=anmelden]'); await p.waitForSelector('.meldung-fehler'); await stufe('anmelden-fehler', p, { land: true })
    await felder().fill('Start-Passwort-1'); await p.click('button[form=anmelden]'); await p.waitForSelector('#passwort'); await stufe('neues-passwort', p)
    for (const i of [0, 1]) await felder().nth(i).fill('Eigenes-Passwort-2')
    await p.click('button[form=passwort]'); await p.waitForSelector('.qr'); await stufe('zweiter-faktor', p, { vorn: false })
    const secret = await p.textContent('.schluessel')
    await p.fill('#totp input[inputmode=numeric]', totp(secret)); await p.click('button[form=totp]'); await p.waitForSelector('.codes'); await stufe('codes', p, { vorn: false })
    // Der erste Start: Antwort für Antwort bis „Heute“
    await p.click('.hauptknopf'); await p.waitForSelector('input[name=bereich]')
    for (const nr of [2, 3]) { await p.click('.daumen .hauptknopf'); await p.waitForFunction(n => location.hash === '#start/' + n && document.querySelector('.kopfzeile').textContent.includes('Schritt ' + n), nr) }
    await p.click('input[value=allein]'); await p.click('.daumen .hauptknopf'); await p.waitForSelector('[data-kachel=essen]')
    pruefen((await p.locator('.fussleiste a').allTextContents()).join() === 'Heute,Küche,Eintragen,Verlauf,Mehr', 'Fußleiste')
    await p.waitForFunction(() => document.documentElement.dataset.abgleich === 'aktuell')
    // Weitere Konten (WER): Der Gast tritt dem Haushalt von „anders“ bei und sieht dessen Tag
    const [neu, gast, anders] = await Promise.all(['nora', 'anna', 'bernadette'].map(async (name) => kontoAnlegen(a, await browser.newContext(), url, name))), als = (k, ...w) => ruf(k.kontext, url, ...w), [{ id: haushalt }] = await als(anders, 'GET', '/haushalte')
    await als(gast, 'POST', '/haushalte/beitreten', { code: (await als(anders, 'POST', `/haushalte/${haushalt}/einladungen`)).code }); await als(anders, 'PUT', '/freigaben', { bereich: 'essen', zweck: 'sehen', empfaenger: gast.id, textfassung: 1 })
    await als(gast, 'POST', '/abgleich', { anfrage: randomUUID(), stroeme: [], aenderungen: [{ tabelle: 'profil', id: gast.id, version_basis: 1, geaendert_geraet: new Date().toISOString(), geloescht: false, daten: { geburtsjahr: Number(tag(0).slice(0, 4)) - 18, volljaehrig: null, groesse_cm: 172, geschlecht: 'w', zone: 'Europe/Berlin', anzeige: { start_fertig: true } } }] })
    for (const s of SEITEN) if (s[1] === 'person') s[1] = `person/${anders.id}/start`
    const zustaende = { chef: await a.storageState(), neu: await neu.kontext.storageState(), gast: await gast.kontext.storageState() }, zustand = zustaende.chef
    /** Je Person ein eigener Browser derselben Größe: Ergebnis {fuer(Seite) → Fenster, zu()}. */
    const fenster = (gr, welt, mehr = {}) => { const da = {}; return { fuer: async (s) => da[wer(s)] ??= await seite(await kontext(gr, { ...mehr, storageState: zustaende[wer(s)] }), welt), zu: async () => { for (const q of Object.values(da)) await q.context().close() } } }
    const b = await kontext('handy', { colorScheme: 'dark' }), e = await seite(b, 'Code eingeben')
    await e.goto(url); await e.fill('input[autocomplete=username]', 'chef'); await e.locator('input[type=password]:visible').fill('Eigenes-Passwort-2'); await e.click('button[form=anmelden]'); await e.waitForSelector('#code')
    pruefen(await e.evaluate(erstesFeld, 'offen'), 'Der Code lässt sich gleich eintippen')
    const wechseln = async () => { const vorher = await e.textContent('h1'); await e.locator('.stillknopf').first().click(); await e.waitForFunction(x => document.querySelector('h1').textContent !== x, vorher) }, oeffnen = async () => { await wechseln(); await wechseln() }
    await stufe('code', e, { land: true, oeffnen }); await wechseln(); await stufe('code-ersatz', e, { land: true, oeffnen }); await b.close()

    // 2 Bedienung: Kachel, Tag in der Adresse, Unbekanntes, Farben, Tastatur
    pruefen(/^Guten (Morgen|Tag|Abend), /.test(await p.textContent('.buehne .frage')) && await p.textContent('h1') === 'Was gab es heute?', 'Gruß und Frage', await p.textContent('.buehne'))
    await p.click('[data-kachel=essen]'); await p.waitForFunction(() => location.hash === '#eintragen'); pruefen(true, 'Die Kachel führt zum Eintragen')
    const frage = async (h) => { await p.evaluate(h => { location.hash = h }, h); await p.waitForFunction(h => location.hash === '#' + h, h); await ruhig(p); return p.textContent('h1') }
    pruefen(await frage('start/' + tag(-1)) === 'Was gab es gestern?', 'Gestern über die Adresse'); await p.click('[data-kachel=essen]'); pruefen(p.url().endsWith('#eintragen/' + tag(-1)), 'Der Tag bleibt beim Eintragen', p.url())
    for (const h of ['start/2026-02-31', 'start/' + tag(3), 'gibtsnicht', 'person/x/start']) pruefen(await frage(h) === 'Was gab es heute?', 'Heute statt „' + h + '“')
    await auf(p, ['', 'mehr', null, '[data-farben]']); const grund = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor), dunkel = await grund()
    await p.click('input[name=farben][value=hell]'); const hell = await grund(); await p.reload(); await p.waitForSelector('[data-farben]')
    pruefen(hell !== dunkel && await grund() === hell && /Hell/.test(await p.textContent('[data-farben]')), '„Hell“ gilt sofort und nach dem Neuladen', [dunkel, hell])
    await p.click('[data-farben]'); await p.click('input[name=farben][value=geraet]'); pruefen(await grund() === dunkel, '„Wie das Gerät“ stellt zurück'); await p.keyboard.press('Escape')
    await p.waitForFunction(() => !document.querySelector('dialog[open]')); pruefen(await p.evaluate(() => document.activeElement?.matches('[data-farben]')), 'Nach dem Blatt steht der Fokus wieder auf seiner Zeile')
    // Ist die Sitzung inzwischen beendet, steht auf der Anmeldeseite der Grund
    await a.clearCookies(); await p.reload(); await p.locator('[data-abgelaufen]').waitFor(); await stufe('anmelden-abgelaufen', p, { land: true })
    await a.close()

    // 3 Jede Seite: Kontrast hell und dunkel, Vorlesen
    const buehnen = {}
    for (const farbe of ['light', 'dark']) for (const gr of ['handy', 'rechner']) {
      const welt = `${gr}-${farbe === 'dark' ? 'dunkel' : 'hell'}`, f = fenster(gr, welt, { colorScheme: farbe })
      for (const s of SEITEN) {
        const q = await f.fuer(s); await auf(q, s); await farben(q, s[0], welt)
        if (gr === 'handy' && farbe === 'light') { const v = await q.evaluate(vorlesen); pruefen(!v.ohneName.length && v.h1 === 1 && v.sprache === 'de' && / · Tellersthenic$/.test(v.titel) && !v.bilder && !v.platzhalter, s[0] + ': Vorlesen', v) }
        if (['start', 'kueche', 'eintragen', 'verlauf', 'mehr'].includes(s[0])) (buehnen[welt] ??= []).push(await q.evaluate(() => getComputedStyle(document.querySelector('.kopfzeile')).backgroundColor))
      }
      if (!nur) pruefen(new Set(buehnen[welt]).size === 5, welt + ': fünf Bereiche, fünf Farben', buehnen[welt])
      await f.zu()
    }
    for (const [s, anfrage, antwort, passt] of ZUSTAENDE) for (const [gr, schrift, farbe] of [...['light', 'dark'].flatMap(f => [['handy', 1, f], ['rechner', 1, f]]), ['schmal', 1], ['schmal', 2], ['klein-flach', 1], ['quer', 1], ['quer-schmal', 1], ['zoom', 1], ['tablet', 1], ['laptop', 2]]) {
      if (passt && !passt(...GROESSEN[gr])) continue
      const welt = weltVon(gr, schrift) + (farbe ? { light: '-hell', dark: '-dunkel' }[farbe] : ''), c = await kontext(gr, { colorScheme: farbe, storageState: zustand }), q = await seite(c, welt)
      // Den Abgleich beantwortet der Speicher von oben, außer der Zustand handelt davon: Der Server lässt nur 120 in der Minute zu
      await c.route('**/api/v1/abgleich', mitHinweisen([])); await c.route(anfrage, r => (typeof antwort === 'function' ? antwort(r) : r.fulfill(antwort))); await auf(q, s); await schriftSetzen(q, schrift); await farben(q, s[0], welt, !!farbe)
      // Am Handy haftet der Knopf; bei zwei Spalten steht er unter der Frage, mit großer Schrift muss man zu ihm rollen
      const [width, height] = GROESSEN[gr]; await masse(q, s[0], welt, einspaltig(width, height) || height >= 576 * schrift)
      pruefen(await q.evaluate(landschaft) ?? (s[1] !== 'start' || ohneLand(width, height, schrift)), `${welt} ${s[0]}: Landschaft ganz im Bild`)
      await c.close()
    }

    // 4 Raster in allen Größen und mit großer Schrift; auf „Heute“ dazu der Kontrast über der Landschaft
    for (const [gr, schrift, seiten] of RASTER) {
      const welt = weltVon(gr, schrift), [width, height] = GROESSEN[gr], f = fenster(gr, welt)
      for (const s of seiten) {
        const q = await f.fuer(s); await auf(q, s); await schriftSetzen(q, schrift)
        // Im ersten Start haften die beiden Knöpfe nur, wo daneben Platz ist, und bei zwei Spalten stehen sie unter der langen Frage; unter einem Feld ebenso
        await masse(q, s[0], welt, (wer(s) !== 'neu' && s[0] !== 'beitreten') || height >= 576 * schrift)
        if (!einspaltig(width, height)) await landRechts(q, `${welt} ${s[0]}`)
        if (einspaltig(width, height) && height <= 480) {
          // Im ersten Start hat die Frage zwei Zeilen und eine davor: Bei 256 px Höhe fehlen dem Drittel 3 px
          const unten = await q.evaluate(() => document.querySelector('.buehne').getBoundingClientRect().bottom); pruefen(unten <= height * (wer(s) === 'neu' ? .68 : 2 / 3), `${welt} ${s[0]}: Unter der Bühne bleibt ein Drittel des Fensters`, unten)
        }
        if (s[0].startsWith('start')) { await farben(q, s[0], welt, false); if (einspaltig(width, height)) pruefen(await q.evaluate(landschaft) ?? ohneLand(width, height, schrift), `${welt} ${s[0]}: Landschaft ganz im Bild`) } else await q.screenshot({ path: join(aus, `${s[0]}-${welt}.png`) })
        if (s[0] === 'kueche') { const staende = await q.evaluate(() => { const b = document.querySelector('.panorama')?.getBoundingClientRect(); return b?.width ? [...document.querySelectorAll('[data-marktstand]')].map(m => m.getBoundingClientRect()).map(m => m.left >= b.left && m.right <= b.right) : null }); pruefen(!staende || (staende.length === 2 && !staende.includes(false)), welt + ': Marktstände ganz im Bild', staende) }
      }
      await f.zu()
    }

    // 5 Ohne Netz ist das Zeichen in der Kopfzeile auf jedem Bereich zu erkennen; ebenso die Pfeile von Auswahl und Aufklappzeile in der Bühne
    if (!nur) {
      const c = await kontext('handy', { storageState: zustand }), q = await seite(c, 'Ohne Netz')
      await auf(q, SEITEN[0]); await c.setOffline(true)
      for (const s of SEITEN.filter(s => ['start', 'kueche', 'eintragen', 'verlauf', 'mehr'].includes(s[0]))) {
        await auf(q, s); await q.locator('.stand .symbol').waitFor()
        await q.evaluate(() => document.querySelector('.buehne').insertAdjacentHTML('beforeend', '<label class="feld">Auswahl<select><option>Eins</option></select></label><details><summary>Aufklappen</summary></details>'))
        const r = await farben(q, s[0] + '-ohne-netz', 'handy'), name = await q.locator('.stand').getAttribute('aria-label')
        pruefen(r.some(x => x.was === 'Symbol in ' + name) && r.filter(x => x.art === 'pfeil').length === 2, s[0] + ': Zeichen ohne Netz und Pfeile gemessen', r.map(x => x.was))
      }
      await c.close()
    }

    // 6 Kontrastdesign: Farben entfallen, die Wahl zeigt allein das Häkchen (WebKit kennt es nicht und zeichnet wie sonst)
    if (!nur) {
      const c = await kontext('handy', { storageState: zustand, forcedColors: 'active' }), q = await seite(c, 'Kontrastdesign')
      await auf(q, ['', 'mehr', null, '[data-farben]']); await ruhig(q); await q.screenshot({ path: join(aus, 'farben-kontrastdesign.png') })
      const zeilen = await q.evaluate(() => [...document.querySelectorAll('.zeilenwahl label')].map(l => [l.querySelector('input').checked, l.querySelector('.symbol').checkVisibility({ visibilityProperty: true, opacityProperty: true })]))
      pruefen(zeilen.length === 3 && zeilen.every(([an, haken]) => an === haken), 'Kontrastdesign: nur die gewählte Zeile hat ein Häkchen', zeilen)
      await c.close()
    }

    // 7 Die Uhr über der ganzen Seite: große Zahl, der Pegel folgt --rest, Ruhe und Ende haben eine eigene Farbe, in Kopfzeile und Bühne
    if (!nur) for (const [gr, px] of [['handy', 152], ['rechner', 208]]) {
      const c = await kontext(gr, { storageState: zustand }), q = await seite(c, 'Uhr'); await auf(q, SEITEN.find(s => s[0] === 'kueche'))
      const uhr = async (klasse) => { await q.evaluate(klasse => {
        document.querySelector('dialog.timer')?.remove()
        document.body.insertAdjacentHTML('beforeend', `<dialog class="timer" aria-label="Uhr"><header class="kopfzeile"><span>Uhr</span></header><div class="timer-seite"><section class="buehne buehne-uhr ${klasse}" style="--rest:.6"><div class="pegel"></div><p class="ansage timer-wort">Kochen</p><p class="uhr"><span>8:30</span></p><p class="uhr-danach">danach <b>Abgießen</b></p></section></div></dialog>`)
        document.querySelector('dialog.timer').showModal()
      }, klasse); await farben(q, 'uhr' + (klasse && '-' + klasse), gr); return q.evaluate(() => { const g = (sel) => document.querySelector('dialog.timer ' + sel), s = getComputedStyle(g('.uhr')); return { px: parseFloat(s.fontSize), dick: +s.fontWeight, pegel: g('.pegel').clientHeight / g('.buehne').clientHeight, kopf: getComputedStyle(g('.kopfzeile')).backgroundColor, buehne: getComputedStyle(g('.buehne')).background } }) }
      const laeuft = await uhr(''), ruhe = await uhr('buehne-ruhe'), bereit = await uhr('buehne-bereit')
      pruefen(Math.abs(laeuft.px - px) < 1 && laeuft.dick === 800 && Math.abs(laeuft.pegel - .6) < .1 && ['kopf', 'buehne'].every(teil => new Set([laeuft, ruhe, bereit].map(x => x[teil])).size === 3), gr + ': Uhr', { laeuft, ruhe, bereit })
      await c.close()
    }

    // 8 Nur mit der Tastatur: jedes Ziel bekommt einen sichtbaren Fokus, keine Falle
    const f = fenster('rechner', 'Tastatur'), taste = motor === 'webkit' ? 'Alt+Tab' : 'Tab'
    for (const s of SEITEN.filter(s => s[2])) {
      const q = await f.fuer(s); await auf(q, s); await q.evaluate(() => { document.activeElement?.blur(); globalThis.besucht = [] })
      const ziele = await q.evaluate(() => [...document.querySelectorAll('a[href], button, input, select, textarea, summary')].filter((e, i, l) => e.checkVisibility({ visibilityProperty: true }) && !e.disabled && (e.type !== 'radio' || l.findIndex(x => x.name === e.name) === i)).length) // eine Auswahl ist ein Halt
      for (let i = 0; i < Math.min(ziele + 2, 60); i++) { await q.keyboard.press(taste); await q.evaluate(() => { const e = document.activeElement; if (e && e !== document.body) { const st = getComputedStyle(e); besucht.push([e.outerHTML.slice(0, 90), st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) >= 2]) } }) }
      const b = await q.evaluate(() => besucht), verschieden = new Set(b.map(x => x[0])).size
      pruefen(verschieden >= Math.min(ziele, 58) * .9 && b.every(x => x[1]), s[0] + ': Tastatur', { ziele, verschieden, ohneRing: b.filter(x => !x[1]).slice(0, 3) })
    }
    await f.zu()
  } catch (e) { pruefen(false, 'Abbruch', e.stack); for (const c of browser.contexts()) for (const s of c.pages()) { await s.screenshot({ path: join(aus, 'abbruch.png') }).catch(() => {}); console.log(s.url(), (await s.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 400)) } }
  await browser.close()
  const schlecht = befunde.filter(b => !b.ok)
  writeFileSync(ausgabe, JSON.stringify({ motor, befunde }, null, 1))
  console.log(`${befunde.length - schlecht.length} von ${befunde.length} in Ordnung (${motor})`)
  process.exit(schlecht.length ? 1 : 0)
})()
