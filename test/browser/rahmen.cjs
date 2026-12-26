// Rahmen der Browserprüfungen, die Abläufe durchspielen: Geräte und Seiten öffnen, warten, was dasteht, Konten und Einträge über die Schnittstelle, Teile
// einzeln laufen lassen, Ergebnis schreiben. Eine Prüfung ist module lauf(name, async (h) => …) und wird mit <adresse> <ergebnis.json> aufgerufen; sie
// startet nichts selbst (werkzeuge/pruefen.sh <motor> app). ENGINE=webkit|chromium, TEILE=fokus,uhr nur diese Teile.
const { writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { totp, browserStarten, ruf, kontoAnlegen } = require('../../kern/test/browser/hilfe.cjs')

const [url, ausgabe] = process.argv.slice(2), motor = process.env.ENGINE || 'webkit', nur = process.env.TEILE?.split(',')
const befunde = []
const pruefen = (ok, was, mehr = '') => { befunde.push({ ok: !!ok, was, ...(ok ? {} : { mehr }) }); if (!ok) console.log('FEHLER ' + was + ' | ' + (typeof mehr === 'string' ? mehr : JSON.stringify(mehr))) }
const gleich = (ist, soll, was) => pruefen(JSON.stringify(ist) === JSON.stringify(soll), was, { ist, soll })
const ZONE = 'Europe/Berlin', STUNDE = 3600_000

async function lauf(name, fn) {
  const browser = await browserStarten(motor)
  /** Ein Gerät. zustand: Sitzung eines anderen (die Daten kommen nicht mit, für die App ist es neu). */
  const geraet = async (zustand, mehr = {}) => { const c = await browser.newContext({ locale: 'de-DE', timezoneId: ZONE, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', storageState: zustand, ...mehr }); c.setDefaultTimeout(8000); return c }
  let knipst = 0
  /** Ein Bild neben das Ergebnis. WebKit fügt dafür ein Stylesheet ein, das die Sicherheitsregel der App ablehnt: Diese Meldung zählt solange nicht. */
  const bild = async (p, name) => { knipst++; await p.screenshot({ path: join(dirname(ausgabe), name + '.png') }).catch(() => {}); await p.waitForTimeout(50).catch(() => {}); knipst-- }
  const seite = async (c) => {
    const p = await c.newPage()
    // Bleibt immer an: Fällt die letzte Umleitung weg (unroute), schaltet Playwright das Abfangen ab, und eine Anfrage, die gerade darin steckt, kommt in Chromium nie an.
    // Ist es der Abgleich, hält er bis zu seiner Frist die Sperre für alle Fenster
    await p.route('**/nie-angefragt', r => r.continue())
    p.on('pageerror', e => pruefen(false, 'Fehler auf der Seite', e.message))
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|access control|cancelled|offline/i.test(m.text()) && !(knipst && /Refused to apply a stylesheet/.test(m.text()))) pruefen(false, 'Fehler in der Konsole', m.text()) })
    return p
  }
  /** Zu einer Adresse; danach hat die App sie gesehen. Zwei Wechsel in einem Zug fasste sie sonst zu einem zusammen, und die Seite dazwischen gäbe es nie. */
  const zu = async (p, hash) => { if (p.url().startsWith(url)) await p.evaluate(h => new Promise(ok => { if (location.hash === '#' + h) return ok(); addEventListener('hashchange', () => setTimeout(ok, 30), { once: true }); location.hash = h }), hash); else await p.goto(url + '/#' + hash) }
  /** Wartet, bis fn in der Seite zutrifft; sonst ein Befund mit dem, was dasteht. */
  const bis = async (p, was, fn, arg, frist = 8000) => { const ok = await p.waitForFunction(fn, arg, { timeout: frist }).then(() => true, () => false); pruefen(ok, was, ok ? '' : (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 500)); return ok }
  const steht = (p, was, wo, text) => bis(p, was, ([w, x]) => [...document.querySelectorAll(w)].some(e => e.checkVisibility() && e.textContent.replace(/\u00a0/g, ' ').includes(x)), [wo, text])
  const fehlt = (p, was, wo) => bis(p, was, w => ![...document.querySelectorAll(w)].some(e => e.checkVisibility()), wo)
  const fokus = (p, was, wahl, text = '') => bis(p, 'Fokus: ' + was, ([w, x]) => !!document.activeElement?.matches(w) && document.activeElement.textContent.includes(x), [wahl, text])
  /** Wartet auf etwas, das der Ablauf selbst meldet, etwa eine festgehaltene Anfrage. Ohne Frist hinge die Prüfung, wenn sie nie kommt. */
  const binnen = (was, versprechen, frist = 8000) => Promise.race([versprechen, new Promise((_, nein) => setTimeout(nein, frist, new Error('kam nicht: ' + was)))])
  const ruhig = (p) => p.waitForFunction(() => document.documentElement.dataset.abgleich === 'aktuell' && document.documentElement.dataset.offen === '0')
  const blattZu = async (p) => { await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]')) }
  /** Antwortet statt des Servers; ohne JSON wie die Sperrseite einer Firewall. */
  const statt = (status, json) => (r) => r.fulfill(json ? { status, json } : { status, contentType: 'text/html', body: '<h1>Gesperrt</h1>' })
  const gesendet = (p, ende) => { const l = []; p.on('request', r => { if (r.url().endsWith(ende)) l.push(r.method()) }); return l }
  const felder = (p) => p.locator('input[type=password]:visible')
  /** Eine Fassung einer Zeile, wie ein anderes Gerät sie schickt; vor: vor so vielen Millisekunden geändert. */
  const schicken = async (k, tabelle, id, daten, { basis = null, vor = 0 } = {}) => (await ruf(k.kontext, url, 'POST', '/abgleich', { anfrage: randomUUID(), stroeme: [], aenderungen: [{ tabelle, id, version_basis: basis, geaendert_geraet: new Date(Date.now() - vor).toISOString(), geloescht: false, daten }] })).ergebnisse[0]
  const lesen = async (k, tabelle) => (await ruf(k.kontext, url, 'POST', '/zeilen/lesen', { tabelle, alle: true })).zeilen
  /** Ein Profil ohne Angaben. Der erste Start ist durch: Sonst stünde er vor „Heute“, auch nach jeder Fassung, die eine Prüfung schickt. */
  const LEER = { geburtsjahr: null, volljaehrig: null, groesse_cm: null, geschlecht: null, zone: ZONE, anzeige: { start_fertig: true } }
  const startFertig = async (k) => { const [z] = await lesen(k, 'profil'); await schicken(k, 'profil', z.id, { ...LEER, zone: null }, { basis: z.version }) }

  let chef = null
  /** Der erste Admin, ohne den ersten Start; ohne eigenen Weg durch die Seiten meldet ihn die Schnittstelle an, einmal je Prüfung. Vor dem ersten Teil rufen: Was in einem Teil entsteht, schließt er. */
  const admin = async (c = null) => {
    if (c || chef) return (chef = c ?? chef)
    chef = await geraet(); chef.setDefaultTimeout(20000)
    const f = (...a) => ruf(chef, url, ...a)
    await f('POST', '/anmeldung', { name: 'chef', passwort: 'Start-Passwort-1' }); await f('POST', '/ich/passwort', { alt: 'Start-Passwort-1', neu: 'Eigenes-Passwort-2' })
    const { schluessel } = await f('POST', '/ich/totp/start', {}); await f('POST', '/ich/totp/bestaetigen', { code: totp(schluessel) }); await startFertig({ kontext: chef })
    return chef
  }
  /** Neues Konto mit eigenem Browser: {id, name, passwort, codes, kontext}. einstieg: Der erste Start steht noch bevor. */
  const konto = async (wie, { einstieg = false } = {}) => { const k = await kontoAnlegen(chef ?? await admin(), await geraet(), url, wie); if (!einstieg) await startFertig(k); return k }
  /** Nach der ersten Anmeldung eines Kontos, das nicht konto() angelegt hat: Der erste Start wird übersprungen, „Heute“ steht da. */
  const einstiegWeg = async (p) => { await p.waitForSelector('[data-kachel], [data-ueberspringen]'); if (await p.locator('[data-ueberspringen]').count()) await p.click('[data-ueberspringen]'); await p.waitForSelector('[data-kachel]') }
  const teil = async (name, fn) => {
    if (nur && !nur.includes(name)) return
    const offen = new Set(browser.contexts())
    try { await fn() } catch (e) { pruefen(false, name + ': Abbruch', e.stack.slice(0, 600)); for (const c of browser.contexts()) if (!offen.has(c)) for (const s of c.pages()) await bild(s, name) }
    for (const c of browser.contexts()) if (!offen.has(c)) await c.close()
  }

  try { await fn({ url, ausgabe, motor, browser, ZONE, STUNDE, LEER, totp, ruf, pruefen, gleich, geraet, seite, bild, zu, bis, steht, fehlt, fokus, binnen, ruhig, blattZu, statt, gesendet, felder, schicken, lesen, admin, konto, einstiegWeg, teil }) } catch (e) {
    pruefen(false, 'Abbruch', e.stack); for (const s of chef?.pages() || []) await bild(s, 'abbruch')
  }
  await browser.close()
  const schlecht = befunde.filter(b => !b.ok)
  writeFileSync(ausgabe, JSON.stringify({ motor, befunde }, null, 1))
  console.log(`${befunde.length - schlecht.length} von ${befunde.length} in Ordnung (${motor}, ${name})`)
  process.exit(schlecht.length ? 1 : 0)
}
module.exports = { lauf }
