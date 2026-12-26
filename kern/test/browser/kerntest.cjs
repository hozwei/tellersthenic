// Browserprüfung des Kerns mit der Probe-Oberfläche. Aufruf: kerntest.cjs <adresse der app> <ergebnis.json>; startet nichts selbst (werkzeuge/pruefen.sh).
// Braucht playwright (NODE_PATH) und in ENGINE webkit oder chromium. DB_ZAHL: Befehl, der die Zahl der bekannten Geräte ausgibt.
const { writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { execFileSync } = require('node:child_process')
const { createECDH, randomUUID } = require('node:crypto')
const { totp, browserStarten, ruf, kontoAnlegen } = require('./hilfe.cjs')

const [url, ausgabe] = process.argv.slice(2), motor = process.env.ENGINE || 'webkit'
const befunde = []
const pruefen = (ok, was, mehr = '') => { befunde.push({ ok: !!ok, was, ...(ok ? {} : { mehr: String(mehr) }) }); console.log((ok ? 'ok    ' : 'FEHLER ') + was + (ok ? '' : ' | ' + mehr)) }
/** Ein Befehl in der Datenbank der Prüfung, für das, was sonst Tage dauert. */
const sql = (befehl) => execFileSync('bash', ['-c', process.env.DB_ZAHL.replace(/-c '.*'$/, `-c "${befehl}"`)]).toString().trim()
const geraete = () => Number(execFileSync('bash', ['-c', process.env.DB_ZAHL]).toString().trim())

;(async () => {
  const browser = await browserStarten(motor)
  const neu = async () => { const c = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 } }); c.setDefaultTimeout(20000); return c }
  const seite = async (c) => {
    const p = await c.newPage()
    p.on('pageerror', e => pruefen(false, 'Fehler auf der Seite', e.message))
    // Für ein Bild fügt Playwright selbst einen Stil ein; den lehnt die CSP der App ab, und das ist richtig so.
    p.on('console', m => { if (m.type() === 'error' && !(knipst && /apply a stylesheet|inline style/i.test(m.text())) && !/401|Failed to load resource|offline|access control checks|cancelled/i.test(m.text())) pruefen(false, 'Fehler in der Konsole', m.text()) })
    return p
  }
  let knipst = false
  const bild = async (p, name) => { knipst = true; await p.screenshot({ path: join(dirname(ausgabe), name + '.png') }); await p.waitForTimeout(50); knipst = false }
  const inhalt = (p, muster, ms) => p.waitForFunction(m => new RegExp(m).test(document.body.innerText), muster, ms ? { timeout: ms } : undefined)
  const abgeglichen = (p) => p.waitForFunction(() => document.documentElement.dataset.abgleich === 'aktuell' && document.documentElement.dataset.offen === '0')
  const passwortfelder = (p) => p.locator('input[type=password]:visible')
  // Kleine Helfer für Besonders Privates und „Nicht übernommen“
  const steht = (p, was, wahl, text) => p.waitForFunction(([w, t]) => [...document.querySelectorAll(w)].some(e => e.checkVisibility() && e.textContent.replace(/\u00a0/g, ' ').includes(t)), [wahl, text], { timeout: 8000 }).then(() => pruefen(true, was), async () => pruefen(false, was, (await p.evaluate(() => (document.querySelector('dialog[open]') || document.body).innerText)).replace(/\s+/g, ' ').slice(0, 400)))
  const zahl = (p, was, wahl, n) => p.waitForFunction(([w, n]) => document.querySelectorAll(w).length === n, [wahl, n], { timeout: 8000 }).then(() => pruefen(true, was), async () => pruefen(false, was, await p.locator(wahl).count()))
  const fokus = (p, was, wahl) => p.waitForFunction(w => document.activeElement?.matches(w), wahl, { timeout: 4000 }).then(() => pruefen(true, 'Fokus: ' + was), async () => pruefen(false, 'Fokus: ' + was, await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))))
  const zu = (p, hash) => p.evaluate(h => { location.hash = h }, hash), blattZu = (p) => p.waitForFunction(() => !document.querySelector('dialog[open]'))
  const abgleichen = async (p) => { await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(150); await abgeglichen(p) }
  const lager = (p, name) => p.evaluate(n => new Promise(ok => { indexedDB.databases().then(([d]) => { const r = indexedDB.open(d.name); r.onsuccess = () => { r.result.transaction([n]).objectStore(n).getAll().onsuccess = (e) => { r.result.close(); ok(e.target.result) } } }) }), name)
  const amServer = async (k, tabelle) => (await ruf(k.kontext, url, 'POST', '/zeilen/lesen', { tabelle, alle: true })).zeilen

  /** Der Haken „Auch ohne Netz auf diesem Gerät“ und das Ausschalten, wenn noch etwas nur hier liegt. */
  async function privat(admin) {
    const k = await kontoAnlegen(admin, await neu(), url, 'pia'), p = await seite(k.kontext), haken = '[data-privat] input', blatt = 'dialog[open]', knopf = '[data-ausschalten]'
    await p.goto(url + '/#konto'); await steht(p, 'Besonders privat: nennt, was dazugehört', '[data-privat]', 'Geheimes'); await abgeglichen(p); const strom = async () => (await lager(p, 'stroeme')).some(x => x.strom.startsWith('empfindlich:')), an = () => p.locator(haken).isChecked(), hat = (was, soll) => p.waitForFunction(([w, s]) => document.querySelector(w).checked === s, [haken, soll], { timeout: 8000 }).then(() => pruefen(true, was), () => pruefen(false, was))
    pruefen(!(await an()) && !(await strom()), 'ab Werk liegt nichts davon auf dem Gerät'); await p.click(haken); await steht(p, 'Eingeschaltet: Der Streifen sagt, was geschieht', '.streifen', 'Besonders Privates kommt auf dieses Gerät'); await hat('und der Haken steht', true); await abgeglichen(p); pruefen(await strom(), 'Strom liegt auf dem Gerät')
    await p.click('.streifen .textknopf'); await hat('„Rückgängig“ schaltet wieder aus', false); pruefen(!(await strom()), 'und nimmt alles vom Gerät')
    // Ohne Netz zwei Einträge, dann ausschalten
    await p.click(haken); await hat('wieder an', true); await abgeglichen(p); const netz = (da) => p.evaluate(d => { globalThis.echtesFetch ??= fetch; globalThis.fetch = d ? echtesFetch : () => Promise.reject(new TypeError('kein Netz')); Object.defineProperty(navigator, 'onLine', { value: d, configurable: true }); dispatchEvent(new Event('online')) }, da)
    await netz(false); await p.evaluate(async () => { const tag = (n) => new Date(Date.now() - n * 864e5).toLocaleDateString('sv'); for (const [stufe, n] of [[2, 0], [3, 1]]) await probe.speichern('geheimnis', probe.uuid7(), { datum: tag(n), stufe, notiz: null }) }); await p.waitForSelector('.kopfzeile .stand')
    await p.click(haken); await steht(p, 'Ausschalten mit Offenem: Das Blatt nennt es', blatt, 'nur diese 2 Einträge sind noch nicht dort'); await steht(p, 'jeden mit Inhalt und Zeit', blatt + ' li', 'Geheimes: Stufe 2Heute um '); await steht(p, 'ohne Netz geht das Übertragen nicht', knopf, 'Erst mit dem Netz verbinden'); await bild(p, '08-ausschalten'); pruefen(await an(), 'Der Haken steht noch, solange nichts entschieden ist')
    await p.click(blatt + ' li >> nth=0 >> button'); await steht(p, 'Verwerfen gilt erst mit dem Knopf', blatt + ' li', 'Wird verworfen'); await fokus(p, 'bleibt auf demselben Knopf', blatt + ' li:first-child button'); await p.click(blatt + ' li >> nth=1 >> button'); await steht(p, 'Alles verworfen: Das geht auch ohne Netz', knopf, 'Verwerfen und ausschalten')
    await p.click(blatt + ' li >> nth=1 >> button'); await steht(p, '„Doch behalten“ holt zurück', knopf, 'Erst mit dem Netz verbinden'); await p.keyboard.press('Escape'); await blattZu(p); await fokus(p, 'nach dem Blatt wieder auf dem Haken', haken); pruefen(await an() && (await lager(p, 'korb')).length === 2, 'Schließen lässt alles, wie es ist'); await p.waitForTimeout(100); pruefen(!Object.keys((await lager(p, 'meta')).find(m => m.k === 'wartet')?.w || {}).length, 'nichts wird weiter zurückgehalten')
    // Kommt das Netz zurück, solange das Blatt offen ist, geht nur hinaus, was bleiben soll
    await p.click(haken); await p.waitForSelector(blatt + ' li'); await p.click(blatt + ' li >> nth=0 >> button'); await steht(p, 'wieder gewählt', blatt + ' li', 'Wird verworfen'); await netz(true); await zahl(p, 'Netz zurück bei offenem Blatt: Was bleiben soll, wird übertragen', blatt + ' li', 1); await steht(p, 'was verworfen werden soll, nicht', knopf, 'Verwerfen und ausschalten')
    await p.click(knopf); await blattZu(p); await hat('Danach ist ausgeschaltet', false); pruefen(!(await strom()) && !/geheimnis/.test(JSON.stringify([await lager(p, 'zeilen'), await lager(p, 'korb'), await lager(p, 'meta')])), 'nichts davon liegt noch auf dem Gerät'); const dort = (await amServer(k, 'geheimnis')).map(z => z.daten.stufe); pruefen(dort.join() === '3', 'beim Server ist nur, was bleiben sollte', dort)
    // Gewählt, während er schon unterwegs ist: Das Blatt sagt, dass er beim Server liegt
    await p.click(haken); await hat('zwischendurch an', true); await abgeglichen(p); await p.evaluate(() => { const halt = new Promise(ok => { globalThis.freigeben = ok }); globalThis.fetch = async (u, o) => { const a = await echtesFetch(u, o); if (String(u).endsWith('/abgleich') && JSON.parse(o.body).aenderungen.length) { globalThis.unterwegs = true; await halt } return a } }); await p.evaluate(() => { probe.speichern('geheimnis', probe.uuid7(), { datum: probe.heute(), stufe: 1, notiz: null }); return new Promise(ok => setTimeout(() => { dispatchEvent(new Event('online')); ok() }, 100)) }); await p.waitForFunction(() => globalThis.unterwegs)
    await p.click(haken); await p.click(blatt + ' li button'); await steht(p, 'unterwegs gewählt', blatt + ' li', 'Wird verworfen'); await p.evaluate(() => { freigeben(); globalThis.fetch = echtesFetch }); await steht(p, 'War er schon unterwegs, sagt es das Blatt', blatt + ' .meldung', '„Geheimes: Stufe 1“ war schon unterwegs und liegt jetzt auf dem Server.'); await steht(p, 'Dann ist nur noch auszuschalten', knopf, 'Ausschalten'); await p.click(knopf); await blattZu(p); await hat('und danach ist aus', false)
    // Was der Server ablehnt, hält das Ausschalten auf; der Weg führt zu „Nicht übernommen“
    await p.click(haken); await hat('noch einmal an', true); await abgeglichen(p); await p.evaluate(() => probe.speichern('geheimnis', probe.uuid7(), { datum: probe.heute(), stufe: 99, notiz: null })); await p.waitForTimeout(1700); await abgeglichen(p)
    await p.click(haken); await steht(p, 'Abgelehntes hält das Ausschalten auf, mit Grund', blatt + ' li', 'So lässt sich der Eintrag nicht speichern'); await steht(p, 'und der Knopf sagt, was fehlt', knopf, 'Erst über „Geheimes“ entscheiden'); await p.click(knopf, { force: true }); await fokus(p, '„Erst …“ führt zu diesem Eintrag', blatt + ' [data-klemmt] a')
    await p.keyboard.press('Enter'); await p.waitForSelector('[data-abgelehnt]'); await steht(p, '„Ansehen“ führt zu „Nicht übernommen“', '[data-abgelehnt]', 'Stufe 99Geheimes · So lässt sich der Eintrag nicht speichern'); await zu(p, 'konto'); await p.click(haken); await p.click(blatt + ' li button'); await p.click(knopf); await blattZu(p); await hat('Verworfen und ausgeschaltet', false); pruefen(!(await lager(p, 'abgelehnt')).length, 'auch das Abgelehnte ist weg')
    await k.kontext.close()
  }

  /** Derselbe Haken, wenn etwas schiefgeht: verlorene Antwort, gestörter Server oder Speicher, neu geladen, ein zweites Fenster, „Rückgängig“ von anderswo. */
  async function privatGestoert(admin) {
    const k = await kontoAnlegen(admin, await neu(), url, 'rosa'), p = await seite(k.kontext), q = await seite(k.kontext), haken = '[data-privat] input', blatt = 'dialog[open]', knopf = '[data-ausschalten]', wahl = blatt + ' li button', abgelehnt = '[data-abgelehnt]'
    const hat = (s, was, soll) => s.waitForFunction(([w, x]) => document.querySelector(w)?.checked === x, [haken, soll], { timeout: 8000 }).then(() => pruefen(true, was), () => pruefen(false, was)), an = async (was = 'wieder an') => { await p.click(haken); await hat(p, was, true); await abgeglichen(p) }
    const legen = (n) => p.evaluate(n => probe.speichern('geheimnis', probe.uuid7(), { datum: new Date(Date.now() - (n % 90) * 864e5).toLocaleDateString('sv'), stufe: n > 9 ? n : (n - 1) % 4 + 1, notiz: 'n' + n }), n), dort = async (was, soll) => { const da = (await amServer(k, 'geheimnis')).map(z => z.daten.notiz.slice(1)).sort().join(); pruefen(da === soll, was, da) }
    /** art: null wie immer; „aus“ kein Netz; „weg“ der Server führt Einträge aus, und die Antwort geht verloren; „halt“ sie kommt erst nach freigeben(); 500 der Abgleich ist gestört. */
    const netz = (art) => p.evaluate(a => { globalThis.echtesFetch ??= fetch; const halt = new Promise(ok => { globalThis.freigeben = ok }); Object.defineProperty(navigator, 'onLine', { value: a !== 'aus', configurable: true })
      globalThis.fetch = async (u, o) => { const mit = String(u).endsWith('/abgleich') && JSON.parse(o.body).aenderungen.some(e => !e.nachsehen); if (a === 'aus') throw new TypeError('kein Netz'); if (a === 500 && mit) return Response.json({ fehler: 'fehler.intern', meldung: 'Interner Fehler.' }, { status: 500 }); if (a === 'halt' && mit) await halt; const r = await echtesFetch(u, o); if (a === 'weg' && mit) throw new TypeError('Antwort verloren'); return r } }, art)
    const versuch = async () => { await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForFunction(() => document.documentElement.dataset.abgleich === 'fehler') }, kaputt = (ablage) => p.evaluate(n => { const o = IDBObjectStore.prototype; globalThis.echtesPut ??= o.put; o.put = function (...a) { if (this.name === n) throw new Error('gestört'); return echtesPut.apply(this, a) } }, ablage)
    await p.goto(url + '/#konto'); await abgeglichen(p); await an('eingeschaltet')
    // Der Server hat ihn, die Antwort ging verloren: Das Gerät fragt nach und sagt, wo er liegt. Den Inhalt schickt es nicht noch einmal
    await netz('weg'); await legen(1); await versuch(); await p.click(haken); await steht(p, 'Antwort verloren: Das Blatt behauptet nicht, der Eintrag sei noch nicht dort', blatt, 'Was hier steht, ist vielleicht noch nicht dort.'); await steht(p, 'und sagt es beim Eintrag', blatt + ' li', 'Vielleicht schon auf dem Server')
    pruefen(await p.locator(wahl).getAttribute('aria-label') === 'Verwerfen, Geheimes: Stufe 1', 'Vorlesehilfen nennen, was der Knopf verwirft'); await p.click(wahl); await steht(p, 'auch gewählt', blatt + ' li', 'Wird verworfen · Vielleicht schon auf dem Server'); await bild(p, '08-ausschalten-vielleicht'); await netz(null); await p.click(knopf); await blattZu(p)
    await steht(p, 'Mit Netz holt das Gerät Gewissheit, und der Streifen sagt sie', '.streifen', '„Geheimes: Stufe 1“ war schon unterwegs und liegt jetzt auf dem Server.'); await hat(p, 'Danach ist aus', false); await dort('und dort liegt er wirklich', '1')
    // Ohne Netz bleibt es beim Vielleicht, und das Ausschalten geht trotzdem
    await an(); await netz('weg'); await legen(2); await versuch(); await netz('aus'); await p.click(haken); await p.click(wahl); await steht(p, 'Ohne Netz: vielleicht schon dort', blatt + ' li', 'Vielleicht schon auf dem Server'); await p.click(knopf); await blattZu(p); await hat(p, 'Verwerfen geht auch dann', false); await netz(null)
    // Der Abgleich ist gestört: Der Fehler steht im Blatt. Solange übertragen wird, ändert ein Tipp nichts mehr an der Wahl
    await an(); await netz(500); await legen(3); await versuch(); await p.click(haken); await p.click(knopf); await steht(p, 'Übertragen gescheitert: Der Grund steht im Blatt', blatt + ' .meldung-fehler', 'Interner Fehler.'); await hat(p, 'es bleibt an', true)
    await netz('halt'); await p.click(knopf); await p.waitForSelector(knopf + '[aria-busy]'); await p.click(wahl); await p.waitForTimeout(100); pruefen(!/Wird verworfen/.test(await p.textContent(blatt)), 'Während des Übertragens lässt sich nichts mehr umentscheiden'); await p.evaluate(() => { freigeben() }); await blattZu(p); await hat(p, 'dann übertragen und aus', false); await dort('Was bleiben sollte, ist dort', '1,2,3')
    // Einer davon wird erst beim Übertragen abgelehnt
    await an(); await netz(500); await legen(99); await versuch(); await p.click(haken); await p.waitForSelector(blatt + ' li'); await netz(null); await p.click(knopf); await steht(p, 'Beim Übertragen abgelehnt: Das Blatt sagt es', blatt + ' .meldung-fehler', 'Nicht alles ließ sich übertragen.'); pruefen(await p.locator(blatt + ' li a').getAttribute('aria-label') === 'Ansehen, Geheimes: Stufe 99', 'Auch „Ansehen“ nennt den Eintrag')
    // Verworfen, dann ausgeschaltet: „Rückgängig“ geht nicht mehr und sagt es
    await p.click(blatt + ' li a'); await p.click(abgelehnt); await p.click('[data-verwerfen]'); await zahl(p, 'verworfen', abgelehnt, 0); await zu(p, 'konto'); await p.click(haken); await hat(p, 'Nichts ist mehr offen: gleich aus', false); await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ danach sagt, dass es nicht mehr geht', '.streifen', 'Das lässt sich nicht mehr zurückholen')
    // „Rückgängig“ am Haken von einer anderen Seite aus, und es liegt schon etwas nur hier
    await an(); await netz('aus'); await zu(p, 'notizen'); await legen(4); await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ von anderswo: Das Konto öffnet sich mit dem Blatt dazu', blatt, 'Geheimes: Stufe 4'); pruefen(await p.evaluate(() => location.hash) === '#konto', 'auf der Seite „Konto“')
    // Das Gerät kann nicht schreiben, im Blatt, beim Haken und beim „Rückgängig“ von anderswo
    await kaputt('meta'); await p.click(wahl); await steht(p, 'Wählen gescheitert: Der Satz steht im Blatt', blatt + ' .meldung-fehler', 'Auf diesem Gerät konnte nicht gespeichert werden'); await kaputt(null); await p.keyboard.press('Escape'); await blattZu(p); await netz(null); await abgleichen(p); await p.click(haken); await hat(p, 'alles übertragen: gleich aus', false)
    await kaputt('stroeme'); await p.click(haken); await steht(p, 'Umlegen gescheitert: Der Satz steht beim Haken', '[data-privat] .meldung-fehler', 'Auf diesem Gerät konnte nicht gespeichert werden'); await hat(p, 'und er bleibt aus', false); await kaputt(null)
    await an(); await zu(p, 'notizen'); await kaputt('meta'); await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ von anderswo gescheitert: Der Streifen sagt es, wo man gerade ist', '.streifen', 'Auf diesem Gerät konnte nicht gespeichert werden'); await kaputt(null); await zu(p, 'konto'); await hat(p, 'Der Haken steht noch', true); await p.click(haken); await hat(p, 'und lässt sich danach wegnehmen', false)
    // Im offenen Blatt gewählt und die App neu geladen: Der Eintrag geht hinaus
    await an(); await netz('aus'); await legen(5); await p.click(haken); await p.click(wahl); await steht(p, 'gewählt', blatt + ' li', 'Wird verworfen'); await p.waitForTimeout(100); await p.reload(); await p.waitForSelector(haken); await abgeglichen(p); await dort('Neu geladen, ohne zu entscheiden: Der Eintrag wartet nicht, er wird übertragen', '1,2,3,4,5')
    // Zwei Fenster: Solange das Blatt offen ist, schickt ihn auch das andere nicht, und es weiß, warum
    await netz('aus'); await legen(6); await p.click(haken); await p.click(wahl); await steht(p, 'im ersten Fenster gewählt', blatt + ' li', 'Wird verworfen'); await q.goto(url + '/#nicht-uebernommen'); await q.waitForFunction(() => document.documentElement.dataset.abgleich === 'aktuell' && document.documentElement.dataset.offen === '1'); await q.click('[data-abgleich-zeile]')
    await steht(q, 'Das zweite sagt, warum der Eintrag wartet', '[data-haengen]', 'Diese Einträge willst du in einem anderen Fenster vielleicht verwerfen.'); await bild(q, '08-wartet-auf-anderes-fenster'); await q.click('[data-abgleichen]'); await q.waitForTimeout(500); await dort('„Jetzt abgleichen“ ändert daran nichts', '1,2,3,4,5'); await q.keyboard.press('Escape'); await blattZu(q)
    await zu(q, 'konto'); await q.click(haken); await q.click(wahl); await steht(q, 'auch dort gewählt', blatt + ' li', 'Wird verworfen'); await q.click(knopf); await hat(q, 'Im zweiten verworfen und ausgeschaltet', false); await hat(p, 'Das erste weiß es', false); await blattZu(p); pruefen(await p.locator('.streifen').count() === 0, 'und behauptet nicht, der Eintrag liege auf dem Server'); await dort('Er liegt nirgends', '1,2,3,4,5'); await netz(null)
    // Abgelehntes im ersten Fenster gewählt, im zweiten verworfen
    await an(); await legen(99); await p.waitForTimeout(1700); await abgeglichen(p); await p.click(haken); await p.click(wahl); await zu(q, 'nicht-uebernommen'); await q.click(abgelehnt); await q.click('[data-verwerfen]'); await zahl(q, 'im zweiten Fenster verworfen', abgelehnt, 0)
    await steht(p, 'Das offene Blatt im ersten merkt es und behauptet nichts', blatt, 'Hier ist nichts mehr offen.'); pruefen(!/liegt jetzt auf dem Server/.test(await p.textContent(blatt)), 'auch nicht im Hinweis'); await steht(p, 'und der Knopf schaltet nur noch aus', knopf, 'Ausschalten'); await p.click(knopf); await blattZu(p); await hat(p, 'aus', false)
    // Die Antwort ging verloren, danach noch einmal geändert: Verworfen ist nur die Änderung, und der Streifen sagt, dass die frühere Fassung beim Server liegt
    await an(); await netz('weg'); await legen(7); await versuch(); const [{ id: noch }] = await lager(p, 'korb'); await p.evaluate(id => probe.speichern('geheimnis', id, { datum: new Date(Date.now() - 7 * 864e5).toLocaleDateString('sv'), stufe: 4, notiz: 'n8' }), noch); await p.click(haken); await p.click(wahl); await steht(p, 'Danach geändert und gewählt', blatt + ' li', 'Geheimes: Stufe 4Wird verworfen · Vielleicht schon auf dem Server')
    await netz(null); await p.click(knopf); await blattZu(p); await steht(p, 'Eine frühere Fassung liegt beim Server: Der Streifen sagt es', '.streifen', 'Von „Geheimes“ war eine frühere Fassung schon unterwegs. Sie liegt jetzt auf dem Server.'); await hat(p, 'zuletzt aus', false); await dort('und dort steht wirklich die frühere', '1,2,3,4,5,7')
    await k.kontext.close()
  }

  /** Was der Server aus Haushalten und beim Eintragen für andere ablehnt, mit allen Wegen, die es dafür gibt. */
  async function nichtUebernommen(admin) {
    const k = await kontoAnlegen(admin, await neu(), url, 'cleo'), b = await kontoAnlegen(admin, await neu(), url, 'bodo'), f = (wer, ...w) => ruf(wer.kontext, url, ...w), eintrag = '[data-abgelehnt]', blatt = 'dialog[open]', haupt = blatt + ' .hauptknopf'
    const [eigener] = await f(k, 'GET', '/haushalte'), { code } = await f(k, 'POST', `/haushalte/${eigener.id}/einladungen`, {}); await f(b, 'POST', '/haushalte/beitreten', { code, eintragen: [k.id], mitnehmen: false, bisherigen_behalten: false }); const { haushalt: fort } = await f(k, 'POST', '/haushalte', { name: 'Ferienhaus' }), { haushalt: huette } = await f(k, 'POST', '/haushalte', { name: 'Hütte' })
    const p = await seite(k.kontext); await p.goto(url + '/#nicht-uebernommen'); await steht(p, 'Nicht übernommen: anfangs nichts', 'h1', 'Nein, nichts'); await abgeglichen(p)
    // Drei Einträge, die der Server erst annahm und dann nicht mehr
    const ids = await p.evaluate(async ([eigener, fort]) => { const u = () => probe.uuid7(), [weg, curry] = [u(), u()], z = (titel) => ({ titel, kuerzel: null, inhalt: null, bild_id: null }); await probe.speichern('zettel', weg, z('Suppe'), { haushalt_id: eigener }); await probe.speichern('zettel', curry, z('Curry'), { haushalt_id: fort }); return { weg, curry } }, [eigener.id, fort])
    await abgleichen(p); await p.waitForTimeout(1700); await abgeglichen(p); pruefen((await lager(p, 'abgelehnt')).length === 0, 'Zettel in beiden Haushalten sind beim Server')
    await p.evaluate(() => { globalThis.echtesFetch ??= fetch; globalThis.fetch = () => Promise.reject(new TypeError('kein Netz')) })
    await p.evaluate(async ({ weg, curry, bodo }) => { const z = (titel) => ({ titel, kuerzel: 'neu', inhalt: null, bild_id: null }); await probe.speichern('zettel', weg, z('Suppe')); await probe.speichern('zettel', curry, z('Curry')); await probe.speichern('gabe', probe.uuid7(), { an_benutzer_id: bodo, datum: probe.heute(), text: 'Auflauf für bodo' }) }, { ...ids, bodo: b.id })
    await f(k, 'POST', `/haushalte/${fort}/austreten`, { mitnehmen: false }); const frei = (await f(b, 'GET', '/freigaben')).freigaben; for (const x of frei) await f(b, 'DELETE', '/freigaben/' + x.id)
    const [z] = await amServerIn(k, eigener.id); await f(k, 'POST', '/abgleich', { anfrage: crypto.randomUUID(), stroeme: [], aenderungen: [{ tabelle: 'zettel', id: z.id, haushalt_id: eigener.id, version_basis: z.version, daten: null, geaendert_geraet: new Date().toISOString(), geloescht: true }] }); await f(k, 'DELETE', `/haushalte/${eigener.id}/papierkorb`)
    await p.evaluate(() => { globalThis.fetch = echtesFetch }); await abgleichen(p); await zahl(p, 'Was nicht ging, steht da, sobald der Server es sagt', eintrag, 3)
    for (const [was, grund] of [['Suppe', 'Zettel · Inzwischen endgültig gelöscht'], ['Curry', 'Zettel · Du gehörst nicht mehr zu „Ferienhaus“'], ['Auflauf für bodo', 'Gabe · Du darfst für bodo nicht eintragen']]) await steht(p, `Grund in Worten: ${was}`, eintrag, was + grund)
    await bild(p, '09-nicht-uebernommen'); const auf = async (was) => { await p.locator(eintrag, { hasText: was }).click(); await p.waitForSelector(blatt) }
    // Aus dem verlassenen Haushalt: in einen anderen legen, keiner ist vorgewählt
    await auf('Curry'); await steht(p, 'Verlassener Haushalt: Die Wahl steht gleich da', haupt, 'Erst einen Haushalt wählen'); await steht(p, 'mit wem man dort ist', blatt + ' label', 'Mit bodo'); await steht(p, 'oder allein', blatt + ' label', 'Dort bist du allein'); pruefen(await p.locator(blatt + ' input:checked').count() === 0, 'keiner ist vorgewählt')
    await p.click(haupt, { force: true }); await fokus(p, '„Erst …“ führt zur Wahl', 'input[name=wohin]'); await p.locator(blatt + ' label', { hasText: 'Mit bodo' }).click(); await abgleichen(p); pruefen(await p.locator(blatt + ' input:checked').count() === 1, 'Die Wahl übersteht einen Abgleich'); await p.click(haupt); await zahl(p, 'In den anderen Haushalt gelegt', eintrag, 2); await steht(p, 'Der Streifen sagt, wo er liegt', '.streifen', '„Curry“ liegt jetzt in „' + eigener.name + '“'); await fokus(p, 'danach auf einem anderen Eintrag', eintrag)
    // Endgültig gelöscht: am alten Platz wieder anlegen oder anderswo
    await auf('Suppe'); await steht(p, 'Endgültig gelöscht: am alten Platz wieder anlegen', haupt, `Wieder in „${eigener.name}“ legen`); await p.click('[data-woanders]'); await blattZu(p); await zahl(p, 'oder in den einzigen anderen, ohne zu wählen', eintrag, 1)
    // Ohne Erlaubnis: noch einmal versuchen, wenn sie wieder da ist
    await auf('Auflauf'); await steht(p, 'Wer es erlauben kann, steht im Blatt', blatt, 'Erlauben kann es nur bodo'); await p.click(haupt); await blattZu(p); await p.waitForTimeout(1700); await abgeglichen(p); await zahl(p, 'Ohne Erlaubnis kommt er wieder hierher', eintrag, 1)
    const { textfassung } = await f(b, 'GET', '/freigaben'); await f(b, 'PUT', '/freigaben', { bereich: 'tagebuch', zweck: 'eintragen', empfaenger: k.id, textfassung }); await abgleichen(p); await auf('Auflauf'); await p.click(haupt); await blattZu(p); await steht(p, 'Dann ist nichts mehr zu entscheiden', 'h1', 'Nein, nichts'); await p.waitForTimeout(1700); await abgeglichen(p)
    const eigene = (await amServerIn(k, eigener.id)).map(z => z.daten.titel), inHuette = (await amServerIn(k, huette)).map(z => z.daten.titel), gaben = (await amServer(k, 'gabe')).map(z => z.daten.text); pruefen(JSON.stringify([eigene, inHuette, gaben]) === JSON.stringify([['Curry'], ['Suppe'], ['Auflauf für bodo']]), 'Am Ende liegt alles beim Server, wo es hin sollte', JSON.stringify([eigene, inHuette, gaben])); pruefen((await lager(p, 'abgelehnt')).length === 0, 'und nichts mehr hier')
    // Eine abgelehnte Löschung: Der Eintrag ist noch da, und das Blatt redet vom Löschen
    const q = await seite(b.kontext); await q.goto(url + '/#nicht-uebernommen'); await q.waitForSelector('[data-abgleich-zeile]'); await abgleichen(q); await q.evaluate(id => probe.loeschen('zettel', id), (await amServerIn(b, eigener.id))[0].id); await q.waitForTimeout(1700); await steht(q, 'Fremdes gelöscht: Die Liste nennt die Löschung', eintrag, 'CurryZettel, gelöscht · Dafür fehlen dir in „' + eigener.name + '“ die Rechte')
    await q.click(eintrag); await steht(q, 'Das Blatt auch', blatt + ' h2', 'Curry, gelöscht'); await steht(q, 'und dass der Eintrag noch da ist', blatt, 'Gelöscht ist der Eintrag damit nicht.'); const wann = await q.locator(blatt + ' dt').last().textContent(), knoepfe = (await q.locator(blatt + ' .blatt-fuss button').allTextContents()).join(); await bild(q, '09-abgelehnte-loeschung'); pruefen(wann === 'Gelöscht' && knoepfe === 'Nicht löschen,Noch einmal löschen', 'Werte und Knöpfe sagen, worum es geht', wann + ' | ' + knoepfe)
    await q.click(haupt); await steht(q, 'Noch einmal: Der Streifen spricht vom Löschen', '.streifen', 'Das Löschen von „Curry“ geht noch einmal an den Server'); await q.waitForTimeout(1700); await q.click(eintrag); await q.click('[data-verwerfen]'); await steht(q, 'Nicht löschen: „verworfen“ klänge, als sei er weg', '.streifen', '„Curry“ wird nicht gelöscht'); pruefen((await amServerIn(b, eigener.id)).length === 1, 'und er ist beim Server')
    await k.kontext.close(); await b.kontext.close()
  }
  const amServerIn = async (k, haushalt) => (await ruf(k.kontext, url, 'POST', '/zeilen/lesen', { tabelle: 'zettel', haushalt_id: haushalt, alle: true })).zeilen

  try {
    // 1 Anmeldung lokal: Einmalpasswort ersetzen, zweiten Faktor einrichten, Codes sichern
    const a = await neu(), p = await seite(a)
    await p.goto(url); await p.waitForSelector('#anmelden'); await bild(p, '01-anmelden')
    await p.fill('input[autocomplete=username]', 'chef'); await passwortfelder(p).fill('Start-Passwort-1'); await p.click('button[form=anmelden]')
    await p.waitForSelector('#passwort'); await bild(p, '02-passwort')
    pruefen(await passwortfelder(p).count() === 2, 'Pflichtseite fragt nicht noch einmal nach dem Einmalpasswort')
    for (const i of [0, 1]) await passwortfelder(p).nth(i).fill('Eigenes-Passwort-2')
    await p.click('button[form=passwort]')
    await p.waitForSelector('.qr'); await bild(p, '03-zweiter-faktor')
    const secret = await p.textContent('.schluessel')
    let schritt = Math.floor(Date.now() / 30000)
    await p.fill('#totp input[inputmode=numeric]', totp(secret, schritt)); await p.click('button[form=totp]')
    await p.waitForSelector('.codes'); const codes = await p.locator('.codes code').allTextContents()
    pruefen(codes.length === 10, 'zehn Wiederherstellungscodes', codes.length); await p.click('.hauptknopf')
    await p.waitForSelector('[data-summe]'); await abgeglichen(p); await bild(p, '04-start')
    pruefen((await p.locator('.fussleiste a').allTextContents()).join() === 'Heute,Notizen,Mehr', 'Fußleiste aus dem Fach')

    // 2 Schreiben, Abgleich, Folge vom Server
    await p.click('a[href="#notizen"] >> nth=0'); await inhalt(p, 'Noch keine Notizen')
    await p.fill('#notiz input', 'Erste Notiz'); await p.click('button[form=notiz]'); await p.waitForSelector('[data-anzahl="1"]')
    await p.waitForTimeout(1700); await abgeglichen(p)
    await p.click('.fussleiste a >> nth=0'); await p.waitForSelector('[data-summe="1"]')
    pruefen(true, 'Notiz abgeglichen, Summe vom Server zurück')

    // 3 Ohne Netz: Neu laden startet aus der Ablage, Eintragen geht, danach kommt es an
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise(ok => { const f = () => (navigator.serviceWorker.controller ? ok() : setTimeout(f, 50)); f() })))
    if (motor === 'chromium') { // WebKit lädt bei gekapptem Netz in Playwright auch vom Service Worker nichts
      await a.setOffline(true); await p.goto(url + '/#notizen'); await p.reload(); await p.waitForSelector('[data-anzahl="1"]'); pruefen(true, 'startet ohne Netz')
      await a.setOffline(false)
    }
    await p.evaluate(() => { globalThis.echtesFetch = fetch; globalThis.fetch = () => Promise.reject(new TypeError('kein Netz')) })
    await p.click('a[href="#notizen"] >> nth=0')
    await p.fill('#notiz input', 'Ohne Netz'); await p.click('button[form=notiz]'); await p.waitForSelector('[data-anzahl="2"]'); await p.waitForSelector('.kopfzeile .stand')
    pruefen(await p.evaluate(() => document.documentElement.dataset.offen) === '1', 'Eintrag wartet auf dem Gerät, die Kopfzeile zeigt „ohne Netz“')
    await p.evaluate(() => { globalThis.fetch = echtesFetch; dispatchEvent(new Event('online')) }); await abgeglichen(p)
    await p.click('.fussleiste a >> nth=0'); await p.waitForSelector('[data-summe="2"]'); pruefen(true, 'Eintrag ohne Netz kommt danach an')

    // 4 Löschen mit „Rückgängig“
    await p.click('a[href="#notizen"] >> nth=0'); await p.click('[data-notiz] >> nth=0'); await p.waitForSelector('[data-anzahl="1"]')
    await p.click('.streifen .textknopf'); await p.waitForSelector('[data-anzahl="2"]'); pruefen(true, 'Rückgängig holt die Zeile zurück')
    await p.waitForTimeout(1700); await abgeglichen(p)
    const ablagen = () => p.evaluate(() => new Promise(ok => { indexedDB.databases().then(([d]) => { const r = indexedDB.open(d.name); r.onsuccess = () => { const namen = [...r.result.objectStoreNames], t = r.result.transaction(namen), aus = {}; for (const n of namen) t.objectStore(n).getAll().onsuccess = (e) => { aus[n] = e.target.result }; t.oncomplete = () => { r.result.close(); ok(aus) } } }) }))
    const da = await ablagen(), meta = Object.fromEntries(da.meta.map(m => [m.k, m.w]))
    pruefen(!da.korb.length && !da.abgelehnt.length && !meta.unterwegs?.length && !Object.keys(meta.wartet || {}).length, 'nichts abgelehnt oder hängen geblieben', JSON.stringify(da))
    pruefen(da.stroeme.length === 2 && da.stroeme.every(x => !x.unvollstaendig) && meta.haushalte?.length === 1, 'eigener Strom und der des Haushalts vollständig, ohne Schalter kein empfindlicher', JSON.stringify([da.stroeme, meta.haushalte]))

    // Der Hook mit wechselndem Zeitraum: ältere Tage vom Server, nie die Zeilen der vorigen Frage
    const tag = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv')
    await p.evaluate(async ([alt, aelter]) => { const u = (n) => '019b0000-0000-7000-8000-00000000000' + n, e = (n, datum, text) => ({ tabelle: 'tagebuch', id: u(n), version_basis: null, geaendert_geraet: new Date().toISOString(), geloescht: false, daten: { datum, text, zettel_id: null } })
      const r = await fetch('/api/v1/abgleich', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anfrage: u(9), stroeme: [], aenderungen: [e(1, alt, 'alt'), e(2, aelter, 'aelter')] }) }); if (!r.ok) throw new Error(await r.text()) }, [tag(-20), tag(-40)])
    const zeitraum = async (von, bis, text) => { await p.evaluate(h => { location.hash = h }, `zeitraum/${von}/${bis}`); await p.waitForFunction(([v, t]) => { const h = document.querySelector('[data-stand=da]'); return h?.textContent === v && h.dataset.zeilen === t }, [von, text]) }
    await zeitraum(tag(-25), tag(-15), 'alt'); await zeitraum(tag(-45), tag(-35), 'aelter'); await zeitraum(tag(-45), tag(-15), 'alt,aelter'); await zeitraum(tag(-45), tag(-41), '')
    const gezeichnet = await p.evaluate(() => globalThis.bilder)
    pruefen(!gezeichnet.some(b => b === `${tag(-45)} da alt` || (b.startsWith(tag(-25)) && b.includes('aelter'))) && gezeichnet.length < 25, 'wechselnder Zeitraum zeigt nie die Zeilen des vorigen', gezeichnet.join(' | '))

    // 5 Seiten des Kerns
    for (const [name, text] of [['konto', 'Zweiter Faktor'], ['lizenzen', 'Preact'], ['benutzer', 'Wer darf hinein'], ['verbindungen', 'Noch keine Verbindung'], ['sicherungen', 'Sicherung']]) {
      await p.goto(url + '/#' + name); await inhalt(p, text); await bild(p, '05-' + name); pruefen(true, 'Seite ' + name)
    }
    await p.click('.daumen .hauptknopf'); await inhalt(p, 'KB'); pruefen(await p.locator('a[download]').count() === 0, 'Sicherungen lassen sich nicht herunterladen')
    await p.goto(url + '/#gibtsnicht'); await p.waitForSelector('[data-summe]'); pruefen(true, 'Unbekannte Adresse führt zur Startseite')
    pruefen(!/Kellersth|undefined|\{\w+\}/.test(await p.evaluate(() => document.body.innerText + document.title)), 'keine Platzhalter')

    // 5b Freigaben mit mehreren Bereichen, wie sie erst ein fertiges Fach hat: Notizen, einzelne Felder, Empfindliches, Verbindungen
    const passt = (was, wo, muster) => p.waitForFunction(([w, m]) => [...document.querySelectorAll(w)].some(e => e.checkVisibility() && new RegExp(m).test(e.textContent.replace(/\u00a0/g, ' '))), [wo, muster]).then(() => pruefen(true, was)), zu = (h) => p.goto(url + '/#' + h), f = (...x) => ruf(a, url, ...x), berta = await kontoAnlegen(a, await neu(), url, 'berta')
    const [zuhause] = await f('GET', '/haushalte'); await ruf(berta.kontext, url, 'POST', '/haushalte/beitreten', { code: (await f('POST', `/haushalte/${zuhause.id}/einladungen`)).code })
    await zu('freigaben'); await passt('Übersicht: ab Werk an und aus', 'main', 'Blätteraus.*Spitzenaus.*TagebuchIn der App nur duan.*Farbenkommt später.*Besonders privatLiegt nur auf dem Server.*Unter „Konto“.*Geheimesaus.*Träumekommt später')
    await p.click('[data-bereich=blaetter]'); await passt('Ein Bereich, der ab Werk aus ist', 'main h1', 'Blätter sind aus'); await p.locator('input[name=fuehren]').evaluate(e => e.click()); await passt('Eingeschaltet, noch nie freigegeben: keine Frage', 'main h1', '^In der App nur du$'); pruefen(!await p.locator('[data-eintragen-lassen]').count(), 'Eintragen steht nur bei Bereichen, in denen es geht')
    await p.click('[data-fuer-jemanden]'); await passt('Felder, wie der Server sie nennt', '[data-sicht]', 'Im EinzelnenTag, Titel, Zahl, .*Nicht dabeiDeine Notizen, Spitzen und Geheimes'); pruefen(!/Text/.test(await p.textContent('[data-sicht]')), 'Notizen gehen nicht mit'); pruefen(!await p.locator('input[name=notizen]').isChecked(), 'und der Haken dazu ist nicht vorgewählt')
    await p.locator('input[name=notizen]').evaluate(e => e.click()); await passt('Mit Haken stehen sie da', '[data-sicht]', 'Dazu deine Notizen\\..*Text'); for (const n of ['wer', 'dauer']) await p.locator(`input[name=${n}]`).first().evaluate(e => e.click()); await bild(p, '05-freigeben-notizen'); await p.click('[data-geben]'); await passt('Freigegeben', 'main h1', '^Bis .* berta$')
    pruefen((await f('GET', '/freigaben')).freigaben.some(x => x.bereich === 'blaetter' && x.mit_notizen && x.textfassung === 2), 'mit Notizen und der Fassung, deren Text dastand'); await f('PUT', '/freigaben', { bereich: 'tagebuch', zweck: 'sehen', empfaenger: berta.id, textfassung: 2 })
    const { verbindung } = await f('POST', '/verbindungen', { name: 'Werkbank', benutzer: [(await f('GET', '/ich')).id] }); await f('PATCH', '/verbindungen/' + verbindung.id, { aktiv: true }); await f('PUT', '/freigaben', { bereich: 'blaetter', zweck: 'app', empfaenger: verbindung.id, textfassung: 2 }); await ruf(berta.kontext, url, 'POST', '/personen/zeilen/lesen', { person: (await f('GET', '/ich')).id, bereiche: ['tagebuch'], von: '2026-01-01', bis: '2026-01-02' })
    await zu('freigaben'); await passt('Zwei Bereiche geteilt', 'main h1', '^berta sieht einen Teil davon$'); await passt('Die Verbindung steht dabei', '.buehne-text', 'Werkbank bekommt Blätter\\. Alles andere siehst in der App nur du\\.'); await passt('und in ihrer Zeile', '[data-bereich=blaetter]', 'berta sieht es bis .*, Werkbank bekommt es'); await passt('Wer zuletzt geschaut hat', 'main', 'Zuletzt angesehenberta: Tagebuch, heute um '); await bild(p, '05-freigaben')
    await zu('freigaben/blaetter'); await p.locator('[data-freigabe]', { hasText: 'Werkbank' }).click(); await passt('Eine Verbindung lässt sich beenden', 'dialog[open] h2', 'Werkbank bekommt deine Blätter'); await p.click('[data-beenden]'); await passt('erst nach der Rückfrage', 'dialog[open]', 'Werkbank bekommt deine Blätter dann sofort nicht mehr'); await p.click('[data-ja]'); await passt('Dann ist sie weg', '.streifen', 'Werkbank bekommt deine Blätter nicht mehr')
    await zu('freigaben/geheim'); await passt('Empfindliches sagt, wo es liegt', '[data-festhalten]', 'Liegt nur auf dem Server')
    // Ändern gibt nie mehr hinaus, als gewählt ist: Notizen, Felder und die Fassung von damals bleiben, wie sie sind. Gemessen wird, was berta danach bekommt
    const ichId = (await f('GET', '/ich')).id, gestern = tag(-1), bekommt = async () => { const { notizbuch: [z] } = (await ruf(berta.kontext, url, 'POST', '/personen/zeilen/lesen', { person: ichId, bereiche: ['blaetter'], von: gestern, bis: gestern })).zeilen; return Object.keys(z.daten).filter(k => z.daten[k] !== null).sort().join() }
    const gib = (mehr) => f('PUT', '/freigaben', { bereich: 'blaetter', zweck: 'sehen', empfaenger: berta.id, textfassung: 1, ...mehr }), blattDauer = async () => { await zu('freigaben'); await zu('freigaben/blaetter'); await p.locator('#sehen [data-freigabe]', { hasText: 'berta' }).click(); await p.click('[data-dauer]') }, speichern = async () => { const da = p.waitForResponse(r => r.url().endsWith('/freigaben') && r.request().method() === 'PUT'); await p.click('[data-speichern]'); return (await da).status() }, frisch = (vor) => sql(`UPDATE sitzung SET frisch_am = now() - interval '${vor} minutes' WHERE benutzer_id = '${ichId}'`), gleich = (was, ist, soll) => pruefen(JSON.stringify(ist) === JSON.stringify(soll), was, JSON.stringify(ist))
    await f('POST', '/abgleich', { anfrage: randomUUID(), stroeme: [], aenderungen: [{ tabelle: 'notizbuch', id: randomUUID(), version_basis: null, geaendert_geraet: new Date().toISOString(), geloescht: false, daten: { datum: gestern, titel: 'Mit Notiz', text: 'nur mit Haken', zahl: 7, fertig_am: new Date().toISOString() } }] })
    const { bis: ende } = await gib({ tage: 20, mit_notizen: true }); gleich('mit Notizen, Fassung 1', await bekommt(), 'datum,fertig_am,text,titel,zahl'); await blattDauer(); pruefen(await p.locator('input[name=notizen]').isChecked(), 'Der Haken „Notizen“ zeigt, was gilt'); frisch(11)
    await p.locator('input[name=notizen]').evaluate(e => e.click()); pruefen(!/prüft/.test(await p.textContent('[data-ende]')), 'Notizen wegnehmen kündigt keine Prüfung an'); gleich('Es geht auch lange nach der Anmeldung, ohne sich noch einmal anzumelden', await speichern(), 200); gleich('Die Notizen sind weg, sonst bleibt alles', await bekommt(), 'datum,fertig_am,titel,zahl'); gleich('auch das Ende, auf die Minute', (await f('GET', '/freigaben')).freigaben.find(x => x.bereich === 'blaetter').bis, ende)
    await blattDauer(); await p.locator('input[name=dauer][value="7"]').evaluate(e => e.click()); gleich('kürzer', await speichern(), 200); gleich('Eine andere Dauer bringt kein Feld einer späteren Fassung dazu', [await bekommt(), (await f('GET', '/freigaben')).freigaben.find(x => x.bereich === 'blaetter').textfassung], ['datum,fertig_am,titel,zahl', 1])
    frisch(0); await gib({ tage: 20, felder: ['notizbuch.titel'] }); await blattDauer(); await p.locator('input[name=dauer][value="7"]').evaluate(e => e.click()); gleich('kürzer', await speichern(), 200); gleich('und gewählte Felder bleiben die gewählten', await bekommt(), 'datum,titel'); await berta.kontext.close()
    // Alles löschen, während ein Eintrag noch auf dem Gerät wartet: Danach stünde er sonst wieder da
    await zu('freigaben/tagebuch'); await p.waitForSelector('[data-loeschen]'); await p.evaluate(() => { globalThis.echtesFetch ??= fetch; globalThis.geloescht = 0; globalThis.fetch = (u, o) => { if (String(u).endsWith('/daten/loeschen')) globalThis.geloescht++; return String(u).endsWith('/abgleich') ? Promise.resolve(Response.json({ fehler: 'abgleich.besetzt', meldung: 'Gerade überlastet.' }, { status: 503 })) : echtesFetch(u, o) } })
    await p.evaluate(() => probe.speichern('tagebuch', probe.uuid7(), { datum: probe.heute(), text: 'wartet noch', zettel_id: null })); await p.click('[data-loeschen]'); await p.click('[data-ja]'); await passt('Wartet noch etwas, löscht die App nicht und sagt es', 'dialog[open] .meldung-fehler', '1 Eintrag wartet noch auf diesem Gerät und käme nach dem Löschen wieder'); pruefen(await p.evaluate(() => globalThis.geloescht) === 0 && (await amServer({ kontext: a }, 'tagebuch')).length === 2, 'Beim Server ist noch alles da'); await bild(p, '05-loeschen-wartet')
    await p.evaluate(() => { globalThis.fetch = echtesFetch }); await p.click('[data-ja]'); await passt('Kommt er an, geht es', '.streifen', 'Alle Einträge zu „Tagebuch“ sind gelöscht'); await p.waitForTimeout(1700); await abgeglichen(p); gleich('und nichts kommt zurück', [(await amServer({ kontext: a }, 'tagebuch')).length, (await lager(p, 'zeilen')).filter(z => z.tabelle === 'tagebuch').length], [0, 0])

    // 6 Abmelden löscht alles vom Gerät, neue Anmeldung mit Code
    const angemeldet = geraete()
    await p.goto(url + '/#mehr'); await p.click('[data-abmelden]')
    await p.waitForSelector('#anmelden')
    const rest = await p.evaluate(async () => ({ db: indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : [], merker: Object.keys(localStorage) }))
    pruefen(rest.db.length === 0 && rest.merker.length === 0, 'nach dem Abmelden liegt nichts mehr auf dem Gerät', JSON.stringify(rest))
    await p.fill('input[autocomplete=username]', 'chef'); await passwortfelder(p).fill('Eigenes-Passwort-2'); await p.click('button[form=anmelden]')
    await p.waitForSelector('#code'); await bild(p, '06-code')
    while (Math.floor(Date.now() / 30000) <= schritt) await p.waitForTimeout(500) // jeder Code gilt einmal
    await p.fill('#code input', totp(secret)); await p.click('button[form=code]')
    await p.waitForSelector('[data-summe="2"]'); pruefen(true, 'Anmeldung mit Code, Daten kommen zurück')
    pruefen(geraete() === angemeldet, 'dieselbe Gerätekennung nach der zweiten Anmeldung', geraete() - angemeldet)
    await privat(a); await privatGestoert(a); await nichtUebernommen(a)
    await a.close()

    // 7 Über den Anmeldedienst (fremde Seite): Konto entsteht, zweite Anmeldung am selben Gerät ergibt kein neues Gerät
    const vorher = geraete(), o = await neu(), q = await seite(o)
    const dienst = async (q) => { await q.goto(url); await q.waitForSelector('a[href="/api/v1/oidc/start"]'); await q.click('a[href="/api/v1/oidc/start"]'); await q.waitForURL(u => u.hostname === '127.0.0.1' || !!u.port && u.href.startsWith(url + '/#') || u.href === url + '/'); if (await q.locator('#weiter').count()) await q.click('#weiter'); await q.waitForSelector('[data-summe]') }
    await dienst(q); await inhalt(q, 'Konto carla'); pruefen(geraete() === vorher + 1, 'Anmeldung über den Dienst: ein neues Gerät', geraete() - vorher)
    const kennung = (await o.cookies()).find(c => c.name.endsWith('g') && c.httpOnly && c.expires > Date.now() / 1000 + 300 * 86400)
    pruefen(kennung?.sameSite === 'Lax', 'Gerätekennung ist SameSite=Lax', JSON.stringify(kennung && { ...kennung, value: '…' }))
    await q.goto(url + '/#mehr'); await q.click('[data-abmelden]'); await q.waitForSelector('#anmelden')
    await dienst(q); pruefen(geraete() === vorher + 1, 'zweite Anmeldung am selben Gerät: kein neues', geraete() - vorher)

    // Meldungen: Nach einer neuen Anmeldung legt die App das Abo selbst neu an, Abmelden löst es. Der Push-Dienst des Browsers ist nachgebaut
    const g = await neu(), punkt = (() => { const k = createECDH('prime256v1'); k.generateKeys(); return k.getPublicKey('base64url') })(); await g.addInitScript((p256dh) => {
      const dienst = { getSubscription: async () => (localStorage.pruefabo ? abo(localStorage.pruefabo) : null), subscribe: async (o) => { localStorage.pruefabo = [...new Uint8Array(o.applicationServerKey.buffer ?? o.applicationServerKey)].join(); return abo(localStorage.pruefabo) } }, abo = (s) => ({ options: { applicationServerKey: Uint8Array.from(s.split(','), Number).buffer }, unsubscribe: async () => { delete localStorage.pruefabo }, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/pruefung', keys: { p256dh, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } }) })
      if (!globalThis.ServiceWorkerRegistration) return
      Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => dienst, configurable: true }); globalThis.PushManager ??= class {}; globalThis.Notification ??= class {}; Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true })
    }, punkt)
    const w = await seite(g), gesetzt = () => w.waitForResponse(r => r.url().endsWith('/push/abo') && r.request().method() === 'PUT', { timeout: 15000 }).then(r => r.status(), e => e.message), merker = () => w.evaluate(() => Object.keys(localStorage).filter(k => k.includes('.geraet.push.') || k === 'pruefabo').length); await dienst(w); pruefen(await merker() === 0, 'ohne eingeschaltete Meldungen kein Abo')
    await w.evaluate(async () => { const { id } = await (await fetch('/api/v1/ich')).json(), k = Object.keys(localStorage).find(k => k.endsWith('.ich')).split('.')[0]; localStorage.setItem(`${k}.geraet.push.${id}`, '["wecker"]') }); let put = gesetzt(); await w.reload(); gleich('Abo beim Start erneuert', await put, 200)
    await g.clearCookies(); await w.reload(); await w.waitForSelector('a[href="/api/v1/oidc/start"]'); gleich('Endet die Sitzung von selbst, bleibt der Merker', await merker(), 2); put = gesetzt(); await dienst(w); gleich('Abo nach neuer Anmeldung neu angelegt', await put, 200)
    await w.goto(url + '/#mehr'); await w.click('[data-abmelden]'); await w.waitForSelector('#anmelden'); await w.waitForFunction(() => !localStorage.pruefabo, null, { timeout: 5000 }).catch(() => {}); gleich('Abmelden löst das Abo und vergisst den Merker', await merker(), 0); await g.close()
    await o.close()

    // 8 Haushalt: was jemand angelegt hat und was davon mitkommt. Haushaltstabellen hat hier nur das Probe-Fach
    const chef = await neu(); await ruf(chef, url, 'POST', '/anmeldung', { name: 'chef', passwort: 'Eigenes-Passwort-2' }); await ruf(chef, url, 'POST', '/anmeldung/code', { code: codes[0] })
    const person = async (name) => { const k = await kontoAnlegen(chef, await neu(), url, name), sagt = (...x) => ruf(k.kontext, url, ...x); return { ...k, sagt, haus: async () => (await sagt('GET', '/haushalte'))[0].id, zeilen: async (h, tabelle) => (await sagt('POST', '/zeilen/lesen', { tabelle, haushalt_id: h, alle: true })).zeilen } }
    const zettel = (titel) => ({ titel, kuerzel: null, inhalt: null, bild_id: null }), korb = (artikel) => ({ artikel, text: null, erledigt_am: null, anteile: [] })
    const legen = async (k, haushalt, tabelle, daten) => { const id = randomUUID(), r = await k.sagt('POST', '/abgleich', { anfrage: randomUUID(), stroeme: [], aenderungen: [{ tabelle, id, haushalt_id: haushalt, version_basis: null, geaendert_geraet: new Date().toISOString(), geloescht: false, daten }] }); if (r.ergebnisse[0].status !== 'ok') throw new Error(JSON.stringify(r)); return id }
    const anna = await person('anna'), ben = await person('ben'), bei = await ben.haus(), eigen = await anna.haus(); await ben.sagt('PATCH', '/haushalte/' + bei, { name: 'Bei Ben' })
    const code = async (k, h) => (await k.sagt('POST', `/haushalte/${h}/einladungen`)).code, steht = async (s, was, wo, text) => pruefen(await s.waitForFunction(([w, x]) => [...document.querySelectorAll(w)].some(e => e.checkVisibility() && e.textContent.replace(/\u00a0/g, ' ').includes(x)), [wo, text], { timeout: 8000 }).then(() => true, () => false), was, (await s.evaluate(() => document.body.innerText)).slice(0, 700))
    const waehlen = (s, frage, nr) => s.click(`${frage} label:nth-of-type(${nr})`), haupt = '.daumen .hauptknopf', blatt = 'dialog[open]', zahl = async (k, h, tabelle, wer) => (await k.zeilen(h, tabelle)).filter(z => z.erstellt_von === wer.id && !z.geloescht).length
    await legen(anna, eigen, 'randnotiz', { zettel_id: await legen(anna, eigen, 'zettel', zettel('eins')), text: 'dazu' }); await legen(anna, eigen, 'zettel', zettel('zwei')); await legen(anna, eigen, 'korbzeile', korb('Milch'))
    const c1 = await code(ben, bei), s = await seite(anna.kontext), u = await seite(anna.kontext)
    // Lässt sich auf dem Gerät nicht lesen, was mitkäme, fragt und warnt die Seite trotzdem, nur ohne Zahl
    await u.addInitScript(() => { const g = IDBIndex.prototype.getAll; IDBIndex.prototype.getAll = function (k, ...r) { if (['zettel', 'randnotiz'].includes(k)) throw new Error('nicht lesbar'); return g.call(this, k, ...r) } }); await u.goto(url + '/#haushalt/beitreten'); await u.fill('#code input', c1); await u.click(haupt); await steht(u, 'Nicht zu zählen heißt nicht „nichts“: Die Frage steht da', '#mitnehmen', 'Bei „Ja“ bekommt „Bei Ben“ eine Kopie deiner Rezepte und eigenen Lebensmittel.'); for (const f of ['#mitnehmen', '#behalten']) await waehlen(u, f, 2); await steht(u, 'und die Warnung auch', '.meldung-fehler[data-verlust]', 'Deine Rezepte, eigenen Lebensmittel und die Einkaufsliste gehen verloren.'); await u.close()
    await s.goto(url + '/#haushalt/beitreten'); await abgeglichen(s); await s.fill('#code input', c1); await s.click(haupt)
    await steht(s, 'Beitreten: Die App zählt, was mitkäme', '#mitnehmen', 'Du hast 2 Zettel und 1 Randnotiz. Bei „Ja“ bekommt „Bei Ben“ eine Kopie.'); await steht(s, 'zwei Fragen sind offen', haupt, 'Erst 2 Fragen beantworten')
    await s.click(haupt, { force: true }); pruefen(await s.evaluate(() => !!document.activeElement.closest('#mitnehmen')), 'ein Tipp darauf führt zur ersten'); await waehlen(s, '#behalten', 2); await steht(s, 'eine fehlt noch', haupt, 'Erst über deine Rezepte entscheiden'); await steht(s, 'Bis dahin steht da, was in keinem Fall mitkommt', '[data-verlust]:not(.meldung-fehler)', 'Deine Einkaufsliste kommt nicht mit.')
    await waehlen(s, '#mitnehmen', 2); await steht(s, 'Zweimal nein: was verloren geht', '.meldung-fehler[data-verlust]', '2 Zettel, 1 Randnotiz und die Einkaufsliste gehen verloren.'); await bild(s, '08-beitreten'); await waehlen(s, '#mitnehmen', 1); await steht(s, 'Mitgenommen bleibt nur die Liste zurück', '[data-verlust]:not(.meldung-fehler)', 'Deine Einkaufsliste kommt nicht mit.')
    await waehlen(s, '#behalten', 1); pruefen(await s.locator('[data-verlust]').count() === 0, 'Bleibt der Haushalt, geht nichts verloren'); await waehlen(s, '#behalten', 2)
    // Eben noch angelegt und nicht übertragen: Es kommt trotzdem mit
    // Der Abgleich scheitert in der Seite selbst: Mit einem Service Worker davor sieht Playwright in WebKit die Anfragen nicht
    const gestoert = (x, ja) => x.evaluate(ja => { globalThis.echtesFetch ??= fetch; globalThis.fetch = ja ? async (u, o) => (String(u).endsWith('/abgleich') ? Response.json({ fehler: 'fehler.intern', meldung: 'Interner Fehler.' }, { status: 500 }) : echtesFetch(u, o)) : echtesFetch }, ja), NOCH = 'Noch nicht alles, was du dort angelegt hast, ist übertragen, und es käme nicht mit.'; await gestoert(s, true)
    await s.evaluate(async (z) => { await speichern('zettel', crypto.randomUUID(), z) }, zettel('eben')); await steht(s, 'Eben Angelegtes zählt gleich mit', '#mitnehmen', 'Du hast 3 Zettel und 1 Randnotiz.')
    // Kommt der Abgleich gerade nicht durch, geht der Wechsel nicht hinaus: Der Server kopiert nur, was er schon hat
    await s.click(haupt); await steht(s, 'Beitreten mit „Ja“, solange noch etwas nur hier liegt: der Satz dazu', '.daumen .meldung-fehler', NOCH); pruefen((await anna.sagt('GET', '/haushalte')).length === 1, 'und nichts ist geschehen'); await gestoert(s, false); await s.click(haupt); await steht(s, 'beigetreten', '.streifen', 'Du bist jetzt in „Bei Ben“')
    pruefen(await zahl(ben, bei, 'zettel', anna) === 3 && await zahl(ben, bei, 'randnotiz', anna) === 1 && await zahl(ben, bei, 'korbzeile', anna) === 0, 'Drei Zettel und die Notiz sind mitgekommen, auch der eben erst angelegte', JSON.stringify(await ben.zeilen(bei, 'zettel')))
    // Entfernen: Gezählt wird alles, auch was das Gerät nicht mehr hält
    await legen(anna, bei, 'korbzeile', korb('Brot')); await legen(anna, bei, 'korbzeile', korb('Alt')); sql(`UPDATE korbzeile SET datum = current_date - 30, abschluss_id = uuidv7(), erledigt_am = now() WHERE artikel = 'Alt'`)
    const b = await seite(ben.kontext); const auf = async () => { await b.click(`[data-mitglied="${anna.id}"]`); await b.click('[data-entfernen]'); await b.waitForSelector(blatt + ' [data-ja]') }
    await b.goto(url + '/#haushalt'); await abgeglichen(b); await b.route('**/nie-angefragt', r => r.continue()); await b.route('**/api/v1/zeilen/lesen', r => r.fulfill({ status: 500, json: { fehler: 'fehler.intern', meldung: 'Interner Fehler.' } })); await auf(); await steht(b, 'Nicht zu zählen: Die Frage steht ohne Zahl da', blatt + ' .zeilenwahl', 'angelegt hatOhne Haken bleibt alles da.')
    await b.keyboard.press('Escape'); await b.unroute('**/api/v1/zeilen/lesen'); await auf(); await steht(b, 'Entfernen nennt alles, was sie angelegt hat, auch Älteres', blatt + ' .zeilenwahl', '3 Zettel, 1 Randnotiz und 2 Korbzeilen. Ohne Haken bleibt alles da.'); await steht(b, 'und dass sie Kopien bekommt', blatt, 'Selbst angelegte Rezepte und Lebensmittel bekommt anna als Kopie, dazu einen Hinweis in der App.'); await bild(b, '08-entfernen')
    pruefen(!await b.locator(blatt + ' input').isChecked(), 'Gelöscht wird nur mit Haken'); await b.check(blatt + ' input'); await b.click(blatt + ' [data-ja]'); await steht(b, 'entfernt', '.streifen', 'anna gehört nicht mehr dazu'); const neues = await anna.haus()
    pruefen(await zahl(ben, bei, 'zettel', anna) === 0 && await zahl(ben, bei, 'korbzeile', anna) === 0 && await zahl(anna, neues, 'zettel', anna) === 3, 'Mit Haken ist es hier weg, und sie hat ihre Kopien')
    // Austreten: mitnehmen in den eigenen, der bleibt
    await ben.sagt('POST', '/haushalte/beitreten', { code: await code(anna, neues) }); await legen(ben, neues, 'zettel', zettel('von Ben')); await legen(ben, neues, 'korbzeile', korb('Butter')); await b.goto(url + '/#haushalt/' + neues); await b.reload(); await abgeglichen(b); await b.click('[data-austreten]')
    await steht(b, 'Austreten: Die App zählt nur Eigenes', '#rezepte', 'Du hast 1 Zettel angelegt. Bei „Ja“ bekommst du eine Kopie.'); await steht(b, 'und fragt danach', blatt + ' .hauptknopf', 'Erst über deine Rezepte entscheiden'); await waehlen(b, '#rezepte', 1); pruefen(!/wieder einen eigenen/.test(await b.textContent(blatt)) && await b.locator('[data-verlust]').count() === 0, 'Die Kopie geht in den eigenen Haushalt, ein neuer entsteht nicht', await b.textContent(blatt))
    const eben = (titel) => b.evaluate(([z, h]) => speichern('zettel', crypto.randomUUID(), z, { haushalt_id: h }), [zettel(titel), neues]); await gestoert(b, true); await eben('gerade noch'); await b.click(blatt + ' .hauptknopf'); await steht(b, 'Auch der Austritt wartet, bis alles übertragen ist', blatt + ' .meldung-fehler', NOCH); await gestoert(b, false); await eben('und noch einer')
    await b.click(blatt + ' .hauptknopf'); await steht(b, 'ausgetreten', '.streifen', 'Du gehörst nicht mehr zu'); const kopiert = (await ben.zeilen(bei, 'zettel')).filter(z => z.erstellt_von === ben.id).map(z => z.daten.titel).sort(); pruefen(kopiert.join() === 'gerade noch,und noch einer,von Ben', 'Die Kopien liegen im eigenen Haushalt, auch von eben erst Angelegtem', kopiert)
    // Allein in einem von zweien: auflösen, ohne mitzunehmen
    const { haushalt: zweiter } = await ben.sagt('POST', '/haushalte', { name: 'Zweiter' }); await legen(ben, zweiter, 'zettel', zettel('einzeln')); await b.goto(url + '/#haushalt/' + zweiter); await b.reload(); await abgeglichen(b); await b.click('[data-austreten]'); await steht(b, 'Auflösen fragt danach', '#rezepte', 'Du hast 1 Zettel angelegt.')
    await waehlen(b, '#rezepte', 2); await steht(b, 'Ein einzelner geht verloren, eine leere Liste nennt niemand', '.meldung-fehler[data-verlust]', '1 Zettel geht verloren.'); await waehlen(b, '#rezepte', 1); pruefen(await b.locator('[data-verlust]').count() === 0, 'Mitgenommen geht nichts verloren')
    // Kommt jemand in den anderen dazu, gibt es keinen Ort für Kopien mehr: keine Frage, nur die Warnung
    await b.keyboard.press('Escape'); await anna.sagt('POST', '/haushalte/beitreten', { code: await code(ben, bei) }); await b.reload(); await abgeglichen(b); await b.click('[data-austreten]'); await steht(b, 'Kein Ort für Kopien: gleich die Warnung', '.meldung-fehler[data-verlust]', '1 Zettel geht verloren.'); pruefen(await b.locator('#rezepte').count() === 0, 'und keine Frage'); await steht(b, 'austreten geht', blatt + ' .hauptknopf', 'Austreten')
    for (const k of [chef, anna.kontext, ben.kontext]) await k.close()
  } catch (e) { pruefen(false, 'Abbruch', e.stack); for (const c of browser.contexts()) for (const s of c.pages()) { await bild(s, 'abbruch').catch(() => {}); console.log(s.url(), (await s.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 600)) } }
  await browser.close()
  const schlecht = befunde.filter(b => !b.ok)
  writeFileSync(ausgabe, JSON.stringify({ motor, befunde }, null, 2))
  console.log(`${befunde.length - schlecht.length} von ${befunde.length} in Ordnung (${motor})`)
  process.exit(schlecht.length ? 1 : 0)
})()
