// Browserprüfung von „Was festgehalten und geteilt wird“: wer etwas sieht, freigeben auf Zeit und dauerhaft, die frische Anmeldung davor mit Passwort und über
// den Anmeldedienst, Hilfe holen, ändern und beenden, ausschalten und wieder einschalten, nach einer Sicherung, ohne Netz, gestörter Server, Zugriffe,
// löschen. Dazu Raster und Bilder der Zustände. Aufruf: freigaben.cjs <adresse> <ergebnis.json>; startet nichts selbst (rahmen.cjs).
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { messen, rechnen, sammeln } = require('./messen.cjs')

const FREIGABEN = '**/api/v1/freigaben', ZUGRIFFE = '**/api/v1/zugriffe', ZAEHLEN = '**/api/v1/bereiche/daten/zaehlen', TAG = 86400_000
/** Was über die Schnittstelle nicht geht (eine Anmeldung von vorhin, eine zurückgespielte Sicherung, Zugriffe von früher), direkt in der Testdatenbank. */
const sql = (text) => execFileSync('bash', ['-c', process.env.DB_ZAHL.replace(/ -c '.*'$/, ' -c "$SQL"')], { env: { ...process.env, SQL: text } }).toString().trim()

require('./rahmen.cjs').lauf('Freigaben', async ({ url, ausgabe, ruf, pruefen, gleich, geraet, seite, bild, zu, bis, steht, fehlt, fokus, binnen, ruhig, blattZu, statt, felder, schicken, lesen, admin, konto, teil, einstiegWeg }) => {
  const blatt = 'dialog[open]', haupt = blatt + ' .hauptknopf', chef = await admin()
  const anzeige = (id, anzeigename) => ruf(chef, url, 'PATCH', '/benutzer/' + id, { anzeigename })
  const neu = async (name) => { const k = await konto(name), n = name[0].toUpperCase() + name.slice(1); await anzeige(k.id, n); return { ...k, name: n, f: (...a) => ruf(k.kontext, url, ...a) } }
  /** Holt weitere Personen in den Haushalt der ersten. */
  const zusammen = async (wer, ...andere) => { const [h] = await wer.f('GET', '/haushalte'); for (const x of andere) { const { code } = await wer.f('POST', `/haushalte/${h.id}/einladungen`); await x.f('POST', '/haushalte/beitreten', { code, bisherigen_behalten: false }) } return h.id }
  const stand = (k) => k.f('GET', '/freigaben'), geben = (k, empfaenger, mehr = {}) => k.f('PUT', '/freigaben', { bereich: 'essen', zweck: 'sehen', empfaenger, textfassung: 1, ...mehr }), traegtEin = (k, empfaenger) => geben(k, empfaenger, { zweck: 'eintragen' })
  /** Nichts freigegeben, und der Bereich ist an: So beginnt jeder Teil. */
  const leeren = async (k) => { for (const f of (await stand(k)).freigaben) await k.f('DELETE', '/freigaben/' + f.id); for (const z of await lesen(k, 'bereich_einstellung')) if (!z.daten.an) await schicken(k, 'bereich_einstellung', z.id, { ...z.daten, an: true }, { basis: z.version }) }
  const wer = async (k) => (await stand(k)).freigaben.map(f => [f.empfaenger_name, f.zweck, f.bis ? Math.round((Date.parse(f.bis) - Date.now()) / TAG) : null, f.ruht])
  /** Die letzte Anmeldung ist länger her, als der Server es für Heikles erlaubt. */
  const alt = (k) => sql(`UPDATE sitzung SET frisch_am = now() - interval '11 minutes' WHERE benutzer_id = '${k.id}'`)
  const auf = async (k, hash = 'freigaben/essen', mehr) => { const p = await seite(mehr ? await geraet(await k.kontext.storageState(), mehr) : k.kontext); await p.goto(url + '/#' + hash); return p }
  const koerper = (p) => { const l = []; p.on('request', r => { if (r.method() === 'PUT' && r.url().endsWith('/freigaben')) l.push(r.postDataJSON()) }); return l }
  const waehle = (p, name, wert) => p.locator(`${blatt} label`, { has: p.locator(`input[name=${name}]`) }).filter({ hasText: wert }).first().click()
  /** Auf einem anderen Gerät: ein Bereich an oder aus, eine Freigabe zu Ende. Die Seite hier weiß noch nichts davon. */
  const dortSchalten = async (k, an) => { const [z] = await lesen(k, 'bereich_einstellung'); await schicken(k, 'bereich_einstellung', z?.id ?? randomUUID(), { bereich: 'essen', an, seit: null }, { basis: z?.version ?? null }) }
  const dortBeenden = async (k, person, zweck = 'sehen') => k.f('DELETE', '/freigaben/' + (await stand(k)).freigaben.find(f => f.empfaenger === person.id && f.zweck === zweck).id)
  /** Sieht jemand das Essen von k gerade? */
  const sieht = (wer, k) => wer.f('POST', '/personen/zeilen/lesen', { person: k.id, bereiche: ['essen'], von: tag(0), bis: tag(0) }).then(() => true, () => false)
  const antwort = (p, was, text) => steht(p, was, 'main h1', text), streifen = (p, was, text) => steht(p, was, '.streifen', text)
  /** Der Knopf mit „Erst …“ gilt für Playwright als gesperrt, für einen Finger nicht. */
  const erst = (p, wo = haupt) => p.click(wo, { force: true })
  /** Tag in so vielen Tagen, wie ihn ein Datumsfeld schreibt. */
  const tag = (n) => new Date(Date.now() + n * TAG).toLocaleDateString('sv', { timeZone: 'Europe/Berlin' })
  const lang = (n) => new Date(Date.now() + n * TAG).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long' })

  /** Kopfzeile und Menü, während alles ans Ende gerollt ist: [Dokument verschoben, Abstand oben, Abstand unten (oben, wo das Menü oben steht), hervorgehobene Menüpunkte]. */
  const rahmen = (p) => p.evaluate(() => {
    const rollt = [document.scrollingElement, document.body, ...document.querySelectorAll('.seite, .weiteres')], da = rollt.map(e => e.scrollTop); for (const e of rollt) e.scrollTop = 1e6
    const k = document.querySelector('.kopfzeile').getBoundingClientRect(), f = document.querySelector('.fussleiste').getBoundingClientRect(), oben = f.top < innerHeight / 2, aus = [document.scrollingElement.scrollTop + document.body.scrollTop, Math.round(k.top), oben ? Number(f.bottom > k.bottom + 1) : Math.round(f.bottom - innerHeight), document.querySelectorAll('.fussleiste [aria-current]').length]
    rollt.forEach((e, i) => { e.scrollTop = da[i] }); return aus
  })
  /** Bild je Ansicht: Kopfzeile und Menü stehen fest, nichts ragt hinaus, ist zu klein oder steht zu eng, und bei normaler Schrift ist alles zu lesen. haftet: Der Hauptknopf ist immer zu sehen, sonst rollt man zu ihm. */
  const ANSICHTEN = [['dunkel', 390, 844, 'dark', 1], ['hell', 390, 844, 'light', 1], ['schmal', 320, 568, 'light', 1], ['gross', 320, 568, 'light', 2], ['rechner', 1440, 900, 'dark', 1]]
  const OHNE_TEXT = '*, *::before, *::after, ::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important }', messer = await seite(await geraet())
  const zeigen = async (p, name, { haftet = true } = {}) => {
    const vorher = p.viewportSize()
    for (const [art, width, height, colorScheme, schrift] of ANSICHTEN) {
      await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.evaluate(n => { document.documentElement.style.setProperty('font-size', n * 100 + '%', 'important') }, schrift); await p.waitForTimeout(80)
      gleich(await rahmen(p), [0, 0, 0, 1], `${name}, ${art}: Kopfzeile und Menü stehen fest, ein Punkt ist hervorgehoben`)
      const m = await p.evaluate(messen); pruefen(!m.eng.length && !m.klein.length && !m.raus.length && m.haupt.length <= 1 && (schrift > 1 || (!haftet && height < 576) ? m.erreichbar : m.anfang && m.ende), `${name}, ${art}: Raster`, { eng: m.eng, klein: m.klein, raus: m.raus, haupt: m.haupt, sichtbar: [m.anfang, m.ende, m.erreichbar] })
      const mehr = await p.evaluate(() => { const d = document.querySelector('dialog[open]') || document; return Math.max(0, ...[...d.querySelectorAll('.blatt-inhalt, .seite, .weiteres')].map(e => e.scrollHeight - e.clientHeight)) })
      if (mehr) { await p.setViewportSize({ width, height: Math.min(height + mehr, 4000) }); await p.waitForTimeout(80) }
      await bild(p, name + '-' + art); if (schrift > 1) continue
      // Ohne Fokus: Sein Ring liegt am Rand des Felds, und markierter Text hat eigene Farben
      await p.evaluate(() => { globalThis.hatte = document.activeElement; hatte.blur() }); const liste = await p.evaluate(sammeln); await p.evaluate(r => { const s = [...document.styleSheets].find(x => x.href); s.insertRule(r, s.cssRules.length) }, OHNE_TEXT); await bild(p, 'kontrast'); const png = readFileSync(join(dirname(ausgabe), 'kontrast.png'), 'base64'); await p.evaluate(() => { const s = [...document.styleSheets].find(x => x.href); s.deleteRule(s.cssRules.length - 1); hatte.focus({ preventScroll: true }) })
      const r = await messer.evaluate(rechnen, { png, liste, skala: 1 }), schlecht = r.filter(x => x.v < x.soll).map(x => `${x.art} ${x.was}: ${x.v}`); pruefen(r.length > 5 && !schlecht.length, `${name}, ${art}: Kontrast (${r.length} geprüft)`, schlecht.slice(0, 8))
    }
    await p.evaluate(() => { document.documentElement.style.removeProperty('font-size') }); await p.emulateMedia({ colorScheme: 'dark' }); await p.setViewportSize(vorher)
  }

  const carla = await neu('carla'), ben = await neu('ben'), mia = await neu('mia'), jonas = await neu('jonas')
  await anzeige((await ruf(chef, url, 'GET', '/ich')).id, 'Petra'); await ruf(chef, url, 'PATCH', '/benutzer/' + jonas.id, { rolle: 'admin' })
  await zusammen(carla, ben, mia)

  await teil('ansehen', async () => {
    await leeren(carla); const p = await auf(carla, 'freigaben')
    await antwort(p, 'Übersicht: Niemand sieht etwas', 'In der App nur du'); await steht(p, 'Übersicht: Essen ist ab Werk an', '[data-bereich=essen]', 'EssenIn der App nur duan')
    gleich(await p.locator('[data-spaeter]').count(), 11, 'Was es noch nicht gibt, steht da und führt nirgendwohin'); gleich(await p.locator('[data-spaeter] :is(a, button, input)').count(), 0, 'und lässt sich nicht antippen')
    pruefen(!(await p.textContent('main')).includes('Unter „Konto“ kannst du erlauben'), 'Solange es nichts besonders Privates gibt, verweist nichts auf einen Haken, den es noch nicht gibt'); await steht(p, 'Was dazu kommt, steht trotzdem da', 'main', 'Besonders privat')
    await steht(p, 'Der Admin kann das Passwort zurücksetzen: Es steht da', '#server', 'Sie können aber dein Passwort zurücksetzen')
    await geben(carla, ben.id); await geben(carla, jonas.id, { hilfe: true, tage: 1 }); await traegtEin(carla, ben.id); await zu(p, 'mehr'); await zu(p, 'freigaben')
    await antwort(p, 'Übersicht: wer etwas sieht, mit Frist', 'Ben, und bis morgen Jonas'); await steht(p, 'und was sie sehen', '.buehne-text', 'Beide sehen nur dein Essen. Neue Bereiche sind aus'); await steht(p, 'Die Zeile sagt es auch', '[data-bereich=essen]', 'Ben sieht es, bis morgen auch Jonas')
    await zeigen(p, 'uebersicht'); await p.click('[data-bereich=essen]')
    await antwort(p, 'Bereich: wer es sieht', 'Ben, und bis morgen Jonas'); await steht(p, 'Dauerhaft', '#sehen li', 'BenDauerhaft'); await steht(p, 'Hilfe mit Uhrzeit', '#sehen li', 'JonasHilfe, bis morgen um ')
    await bis(p, 'Wer eintragen darf, ist angehakt, die andere nicht', () => { const l = [...document.querySelectorAll('[data-eintragen-lassen] label')]; return l.length === 2 && l.map(x => x.textContent + x.querySelector('input').checked).join() === 'Bentrue,Miafalse' })
    await steht(p, 'Der Coach kommt später', '[data-spaeter=coach]', 'Coach'); await steht(p, 'Noch hat niemand geschaut', '[data-zugriffe]', 'Noch niemand.')
    // Drei Tage lang geschaut, heute dreimal
    const schauen = () => ben.f('POST', '/personen/zeilen/lesen', { person: carla.id, bereiche: ['essen'], von: tag(-1), bis: tag(0) }); for (let i = 0; i < 3; i++) await schauen()
    sql(`INSERT INTO zugriff (geber, betrachter, bereich, tag, betrachter_name, anzahl, zuletzt) SELECT '${carla.id}', gen_random_uuid(), 'essen', current_date - n, CASE n WHEN 1 THEN 'Jonas' ELSE 'Ben' END, n, now() - make_interval(days => n) FROM generate_series(1, 4) n`)
    await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await steht(p, 'Zugriffe: heute dreimal', '[data-zugriffe] li', 'Benheute, 3-mal'); await steht(p, 'gestern einmal', '[data-zugriffe] li', 'Jonasgestern, einmal'); await steht(p, 'Ältere stehen hinter einer Zeile', '[data-mehr-zugriffe]', 'Ältere2')
    await zeigen(p, 'essen'); await p.click('[data-mehr-zugriffe]'); gleich(await p.locator('[data-aeltere] li').count(), 2, 'Das Blatt zeigt die übrigen'); await blattZu(p); await fokus(p, 'danach wieder auf der Zeile', '[data-mehr-zugriffe]')
    // Adressen
    for (const h of ['freigaben/ziele', 'freigaben/toString', 'freigaben/']) { await zu(p, h); await steht(p, `Unbekannter Bereich, #${h}: Übersicht`, '.frage', 'Wer sieht, was du einträgst?') }
    await zu(p, 'freigaben/essen'); await p.click('#sehen a[href="#freigaben/server"]'); await fokus(p, '„Warum?“ führt zum Abschnitt über den Betreiber', '#server h2', 'Wer trotzdem an deine Daten kommt')
    await bis(p, 'und er ist zu sehen', () => { const r = document.querySelector('#server h2').getBoundingClientRect(); return r.top >= document.querySelector('.kopfzeile').getBoundingClientRect().bottom - 1 && r.bottom < document.querySelector('.fussleiste').getBoundingClientRect().top })
    await p.goBack(); await antwort(p, 'Zurück führt wieder zum Bereich', 'Ben, und bis morgen Jonas')
  })

  await teil('allein', async () => {
    const lena = await neu('lena'), p = await auf(lena), gesendet = koerper(p)
    await antwort(p, 'Allein: In der App nur du', 'In der App nur du'); await steht(p, 'Allein: erst einladen', '[data-einladen]', 'Freigeben kannst du für Personen in deinem Haushalt'); await fehlt(p, 'Allein lässt sich für niemanden freigeben', '[data-fuer-jemanden]'); await fehlt(p, 'und niemand kann eintragen', '[data-eintragen-lassen]')
    await zeigen(p, 'essen-allein')
    await p.click('[data-hilfe]'); await steht(p, 'Hilfe: Anlass', blatt, 'Stimmt etwas mit deinen Einträgen zum Essen nicht?'); gleich(await p.locator(blatt + ' input[name=wer]:checked').count(), 0, 'Hilfe: Niemand ist vorgewählt'); gleich(await p.locator(blatt + ' input[name=dauer]:checked').inputValue(), '1', 'Hilfe: der kürzeste Zeitraum ist es')
    await steht(p, 'Hilfe: Der Knopf sagt, was fehlt', haupt, 'Erst eine Person wählen'); await zeigen(p, 'hilfe'); await erst(p); await fokus(p, '„Erst eine Person wählen“ führt zu den Personen', 'input[name=wer]'); gleich(gesendet, [], 'und schickt nichts')
    await waehle(p, 'wer', 'Jonas'); await waehle(p, 'dauer', '3 Tage'); await steht(p, 'Hilfe: Ende in Worten', blatt, 'Endet am ' + lang(3).replace(/ /g, ' ')); pruefen(!(await p.textContent('[data-ende]')).includes('prüft'), 'Hilfe braucht keine Prüfung')
    // Zweimal schnell getippt
    await p.locator(haupt).evaluate(e => { e.click(); e.click() }); await antwort(p, 'Hilfe gilt', `Bis ${lang(3)} Jonas`)
    gleich(gesendet.map(b => [b.hilfe, b.tage, 'bis' in b, b.empfaenger === jonas.id]), [[true, 3, false, true]], 'Ein Tipp, eine Freigabe, und die Dauer als Zahl von Tagen')
    await streifen(p, 'Der Streifen nennt es', 'Jonas sieht jetzt dein Essen'); await p.click('.streifen .textknopf'); await antwort(p, '„Rückgängig“ beendet sie wieder', 'In der App nur du'); gleich(await wer(lena), [], 'auch beim Server')
  })

  await teil('geben', async () => {
    await leeren(carla); await geben(carla, ben.id); const p = await auf(carla), gesendet = koerper(p)
    await p.click('[data-fuer-jemanden]'); await steht(p, 'Wer es schon sieht, steht nicht zur Wahl', blatt, 'Ben sieht es schon.'); gleich(await p.locator(blatt + ' input[name=wer]').count(), 1, 'nur Mia')
    gleich(await p.locator(blatt + ' input:checked').count(), 0, 'Nichts ist vorgewählt'); await waehle(p, 'wer', 'Mia'); await steht(p, 'Dann fehlt die Dauer', haupt, 'Erst wählen, wie lange'); await erst(p); await fokus(p, 'und der Knopf führt hin', 'input[name=dauer]')
    await waehle(p, 'dauer', 'Datum'); await steht(p, 'Dann der Tag', haupt, 'Erst den letzten Tag wählen'); await erst(p); await fokus(p, 'und der Knopf führt hin', 'input[name=tag]')
    for (const [n, prueft] of [[5, false], [6, false], [7, true], [30, true]]) { await p.fill('input[name=tag]', tag(n)); await bis(p, `Letzter Tag in ${n} Tagen: ${prueft ? 'mit' : 'ohne'} Ankündigung der Prüfung`, x => { const s = document.querySelector('dialog[open] [data-ende]')?.textContent || ''; return s.startsWith('Endet nach diesem Tag.') && s.includes('prüft die App gleich') === x }, prueft) }
    await p.fill('input[name=tag]', tag(-1)); await steht(p, 'Ein Tag in der Vergangenheit geht nicht', haupt, 'Erst den letzten Tag wählen')
    await waehle(p, 'dauer', '30 Tage'); await steht(p, '30 Tage: Ende in Worten', blatt, `Endet am ${lang(30)} um `); await steht(p, 'und die Prüfung', blatt, 'prüft die App gleich, ob du es bist.'); await steht(p, 'Was Mia dann sieht', '[data-sicht]', 'Was Mia dann sieht'); await steht(p, 'und was nicht', '[data-sicht]', 'wie viel Koffein und Alkohol darin steckt')
    await zeigen(p, 'freigeben')
    // Der Abgleich zeichnet neu, die Auswahl bleibt; ein Fehler steht im Blatt, die Auswahl auch danach
    const neuGezeichnet = p.waitForResponse(r => r.url().endsWith('/freigaben')); await p.evaluate(() => dispatchEvent(new Event('online'))); await binnen('die Freigaben nach dem Abgleich', neuGezeichnet); await p.waitForTimeout(200); await steht(p, 'Ein Abgleich dazwischen lässt die Auswahl stehen', haupt, 'Für Mia freigeben')
    await p.route(FREIGABEN, r => (r.request().method() === 'PUT' ? statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })(r) : r.continue())); await p.click(haupt); await steht(p, 'Ein Fehler steht über dem Knopf', blatt + ' .blatt-fuss .meldung', 'Interner Fehler.'); await steht(p, 'und die Auswahl steht noch', haupt, 'Für Mia freigeben'); await p.unroute(FREIGABEN)
    gleich(await wer(carla), [['Ben', 'sehen', null, false]], 'Es gilt nichts Halbes')
    // Ausgeführt, aber die Antwort ging verloren: Die Seite dahinter zeigt, was wirklich gilt
    await p.route(FREIGABEN, async (r) => { if (r.request().method() !== 'PUT') return r.continue(); await r.fetch(); return statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })(r) }); await p.click(haupt); await steht(p, 'Antwort verloren: Die Liste dahinter kommt neu', '#sehen li', 'MiaBis ' + lang(30)); await p.unroute(FREIGABEN); await blattZu(p); await dortBeenden(carla, mia); await p.evaluate(() => dispatchEvent(new Event('online'))); await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '30 Tage')
    // Das Blatt geschlossen, bevor die Antwort da ist: Der Fehler steht im Streifen, und niemand fragt noch nach einem Passwort
    for (const [was, status, json] of [['Fehler', 500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' }], ['frische Anmeldung', 403, { fehler: 'anmeldung.nicht_frisch', meldung: 'Bitte zuerst noch einmal das Passwort eingeben.' }]]) {
      let weiter; const halt = new Promise(ok => { weiter = ok }); await p.route(FREIGABEN, async (r) => { if (r.request().method() !== 'PUT') return r.continue(); await halt; return statt(status, json)(r) })
      const raus = p.waitForRequest(r => r.method() === 'PUT'); await p.click(haupt); await raus; await blattZu(p); weiter(); if (was === 'Fehler') await streifen(p, 'Geschlossen, dann ein Fehler: Der Streifen sagt es', 'Interner Fehler.'); else { await p.waitForTimeout(400); await fehlt(p, 'Geschlossen: Es geht kein Blatt mehr auf', blatt) }
      await p.unroute(FREIGABEN); await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '30 Tage')
    }
    // Ein anderes Blatt, das inzwischen offen ist, bleibt, wenn die erste Aktion fertig wird
    let los; const spaet = new Promise(ok => { los = ok }); await p.route(FREIGABEN, async (r) => { if (r.request().method() === 'PUT') await spaet; return r.continue() }); await waehle(p, 'dauer', '7 Tage'); const erste = p.waitForRequest(r => r.method() === 'PUT'); await p.click(haupt); await erste; await blattZu(p); await p.click('#sehen [data-freigabe]'); los()
    await steht(p, 'Freigegeben, obwohl das Blatt schon zu war', '#sehen li', 'Mia'); await steht(p, 'Das andere Blatt ist noch offen', blatt, 'Ben sieht dein Essen'); await p.unroute(FREIGABEN); await blattZu(p); await carla.f('DELETE', '/freigaben/' + (await stand(carla)).freigaben.find(f => f.empfaenger === mia.id).id); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen')
    await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); gesendet.length = 0
    await waehle(p, 'dauer', 'Datum'); await p.fill('input[name=tag]', tag(3)); await p.click(haupt); await antwort(p, 'Bis zu einem Tag', `Ben, und bis ${lang(3)} Mia`)
    const [b] = gesendet; gleich([b.tage, new Date(b.bis).toLocaleString('sv', { timeZone: 'Europe/Berlin' })], [undefined, tag(4) + ' 00:00:00'], 'Der letzte Tag zählt ganz mit, nach dem Kalender'); await steht(p, 'So steht er in der Zeile', '#sehen li', 'MiaBis ' + lang(3)); await fehlt(p, 'Für alle freigegeben: Die Zeile zum Freigeben fehlt', '[data-fuer-jemanden]')
    await fehlt(p, 'Das Blatt ist zu', blatt)
  })

  await teil('unbekannt', async () => {
    // Der Server weiß noch nicht, dass Essen wieder an ist: Bis dahin ginge nichts hinaus, also gibt die Seite auch nichts frei
    await leeren(carla); await dortSchalten(carla, false); const p = await auf(carla), sieben = async () => { await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '7 Tage'); await p.click(haupt) }; await antwort(p, 'Anderswo ausgeschaltet', 'Essen ist aus'); await ruhig(p)
    await p.route('**/api/v1/abgleich', statt(503, { fehler: 'abgleich.besetzt', meldung: 'Gerade überlastet.' })); await p.locator('input[name=fuehren]').evaluate(e => e.click()); await sieben(); await steht(p, 'Der Abgleich kommt nicht durch: Das Blatt sagt, warum es nicht geht', blatt + ' .meldung-fehler', 'Der Server weiß noch nicht, dass Essen wieder an ist.'); gleich(await wer(carla), [], 'und freigegeben ist nichts')
    await p.unroute('**/api/v1/abgleich'); await p.click(haupt); await streifen(p, 'Kommt er durch, gilt sie sofort', 'Mia sieht jetzt dein Essen'); gleich([await wer(carla), await sieht(mia, carla)], [[['Mia', 'sehen', 7, false]], true], 'auch beim Server')
    // Auf einem anderen Gerät ging Essen inzwischen aus: Die Freigabe ruht, und niemand behauptet etwas anderes
    await leeren(carla); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await antwort(p, 'wieder leer', 'In der App nur du'); await ruhig(p); await dortSchalten(carla, false); await sieben(); await streifen(p, 'Anderswo ausgeschaltet: Der Streifen sagt, dass sie ruht', 'Die Freigabe für Mia ruht noch'); gleich([await wer(carla), await sieht(mia, carla)], [[['Mia', 'sehen', 7, true]], false], 'so ist es auch'); await antwort(p, 'und die Seite zieht nach', 'Essen ist aus')
  })

  await teil('passwort', async () => {
    await leeren(carla); alt(carla); const p = await auf(carla), feld = blatt + ' input[name=passwort]', dreissig = async () => { await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '30 Tage'); await p.click(haupt); await steht(p, 'Länger als 7 Tage: erst die frische Anmeldung', blatt, 'Bist du es wirklich?') }
    await dreissig(); await steht(p, 'Das Blatt sagt, was gleich gilt und warum', blatt, `Mia soll dein Essen bis ${lang(30)} sehen. Weil das länger als 7 Tage ist, gib dein Passwort noch einmal ein.`); await steht(p, 'Ohne Passwort sagt es der Knopf', haupt, 'Erst das Passwort eingeben'); await erst(p); await fokus(p, 'und führt ins Feld', 'input[name=passwort]')
    await p.keyboard.press('Enter'); await p.fill(feld, 'falsch-falsch-1'); await p.click(haupt); await steht(p, 'Falsches Passwort', blatt + ' .meldung-fehler', 'Das Passwort stimmt nicht.'); gleich(await p.inputValue(feld), 'falsch-falsch-1', 'Es bleibt zum Verbessern stehen'); await zeigen(p, 'passwort')
    await blattZu(p); gleich(await wer(carla), [], 'Abgebrochen: Nichts ist freigegeben'); await fokus(p, 'Fokus wieder auf der Zeile', '[data-fuer-jemanden]')
    await dreissig(); gleich(await p.inputValue(feld), '', 'Das Passwort bleibt nirgends stehen'); await p.fill(feld, carla.passwort); await p.keyboard.press('Enter'); await antwort(p, 'Mit dem richtigen Passwort gilt die Freigabe', `Bis ${lang(30)} Mia`); gleich(await wer(carla), [['Mia', 'sehen', 30, false]], 'beim Server auch'); await streifen(p, 'Streifen', 'Mia sieht jetzt dein Essen')
    pruefen(!(await p.evaluate(() => JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)]))).includes(carla.passwort), 'und liegt nicht im Browser')
    // Gleich danach fragt niemand noch einmal; ohne Netz bleibt das Blatt
    await p.click('#sehen [data-freigabe]'); await p.click('[data-dauer]'); await waehle(p, 'dauer', 'Dauerhaft'); await p.click('[data-speichern]'); await streifen(p, 'In den 10 Minuten danach geht es ohne', 'Gespeichert'); await antwort(p, 'Jetzt dauerhaft', 'Mia')
    alt(carla); await leeren(carla); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await dreissig(); await p.fill(feld, carla.passwort); await carla.kontext.setOffline(true); await p.click(haupt); await steht(p, 'Ohne Netz steht es im Blatt', blatt + ' .meldung-netz', 'Keine Verbindung zum Server.'); await carla.kontext.setOffline(false)
    await p.click(haupt); await antwort(p, 'danach geht es weiter', `Bis ${lang(30)} Mia`)
  })

  await teil('dienst', async () => {
    // Ein Konto über den Anmeldedienst: Es entsteht mit der ersten Anmeldung dort
    const c = await geraet(undefined, { viewport: { width: 390, height: 844 } }), p = await seite(c), dienst = 'a[href="/api/v1/oidc/start"]'; await p.goto(url); await p.click(dienst); await p.click('#weiter'); await einstiegWeg(p)
    const f = (...a) => ruf(c, url, ...a), ich = await f('GET', '/ich'), k = { id: ich.id, kontext: c, f }; pruefen(ich.anbieter, 'Das Konto hat hier kein Passwort', ich); const nora = await neu('nora'); await zusammen(nora, k)
    const dreissig = async (wort = '30 Tage') => { await zu(p, 'mehr'); await zu(p, 'freigaben/essen'); await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Nora'); await waehle(p, 'dauer', wort); await p.click(haupt); await steht(p, 'Der Server verlangt eine frische Anmeldung, auch gleich nach einer stillen', blatt, 'Bist du es wirklich?') }
    await zu(p, 'freigaben'); await steht(p, 'Zur Verwaltung steht der Name des Dienstes da', '#server', `Wer die ${ich.anbieter} verwaltet, kann sich aber als du anmelden.`)
    await dreissig(); await steht(p, 'Ohne Passwortfeld', blatt, `Dafür öffnet sich ${ich.anbieter}. Danach geht es hier weiter.`); gleich(await p.locator(blatt + ' input').count(), 0, 'kein Feld'); await steht(p, 'Der Knopf führt zum Dienst', haupt, 'Neu anmelden'); await zeigen(p, 'nextcloud')
    // Der Dienst ist nicht erreichbar: Die App bleibt stehen
    await p.route('**/oidc/start?frisch=1', statt(502, { fehler: 'oidc.nicht_erreichbar', meldung: 'Der Anmeldedienst ist nicht erreichbar.' })); await p.click(haupt); await steht(p, 'Der Dienst ist nicht da: Es steht im Blatt, die App bleibt', blatt + ' .meldung-fehler', 'Der Anmeldedienst ist nicht erreichbar.'); await p.unroute('**/oidc/start?frisch=1')
    // Vom Dienst mit „Zurück“ wieder da, ohne dass die App neu geladen ist: Der Knopf geht wieder, und nichts bleibt gemerkt
    const gemerkt = () => p.evaluate(() => Object.keys(sessionStorage).filter(x => x.endsWith('.rueckkehr')).length)
    gleich(await gemerkt(), 0, 'und nichts ist gemerkt'); await p.route('**/oidc/start?frisch=1', r => (r.request().isNavigationRequest() ? r.fulfill({ status: 204 }) : r.continue())); await p.click(haupt); await bis(p, 'Unterwegs zum Dienst: Der Knopf ist beschäftigt', w => document.querySelector(w).getAttribute('aria-busy') === 'true' && Object.keys(sessionStorage).some(x => x.endsWith('.rueckkehr')), haupt)
    await p.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); await bis(p, 'Zurück aus dem Verlauf: Er geht wieder', w => !document.querySelector(w).hasAttribute('aria-busy'), haupt); gleich(await gemerkt(), 0, 'und nichts bleibt gemerkt'); await p.unroute('**/oidc/start?frisch=1')
    await p.click(haupt); await p.waitForSelector('#weiter'); gleich(await stand(k).then(s => s.freigaben.length), 0, 'Vor der Bestätigung gilt nichts')
    // Bis der Server gesagt hat, wer angemeldet ist, geschieht nach der Rückkehr nichts
    const vorab = koerper(p); let wirklich; const erstDann = new Promise(ok => { wirklich = ok }); await p.route('**/api/v1/ich', async (r) => { await erstDann; return r.continue() }); await p.click('#weiter'); await antwort(p, 'Zurück vom Dienst: Die Seite steht schon da', 'In der App nur du'); await p.waitForTimeout(500); gleich(vorab, [], 'aber freigegeben wird erst, wenn das Konto feststeht'); wirklich()
    await antwort(p, 'Zurück vom Dienst: dieselbe Stelle, und die Freigabe gilt', `Bis ${lang(30)} Nora`); await streifen(p, 'mit Streifen', 'Nora sieht jetzt dein Essen'); gleich([new URL(p.url()).hash, new URL(p.url()).pathname, await gemerkt()], ['#freigaben/essen', '/', 0], 'Adresse stimmt, nichts bleibt gemerkt'); gleich(await wer(k), [['Nora', 'sehen', 30, false]], 'einmal')
    await p.unroute('**/api/v1/ich'); await p.reload(); await antwort(p, 'Neu geladen geschieht nichts noch einmal', `Bis ${lang(30)} Nora`); await fehlt(p, 'kein Blatt', blatt)
    // Abgelehnt: ein anderes Konto beim Dienst. Der Weg dorthin ist abgekürzt, der Rückweg ist der des Servers
    const ablehnen = (r) => (r.request().isNavigationRequest() ? r.fulfill({ contentType: 'text/html', body: '<script>location.replace("/?fehler=oidc.nicht_bestaetigt")</script>' }) : r.continue()), frischAlt = () => sql(`UPDATE sitzung SET frisch_am = NULL WHERE benutzer_id = '${ich.id}'`)
    await leeren(k); frischAlt(); await dreissig('Dauerhaft'); await p.route('**/oidc/start?frisch=1', ablehnen); await p.click(haupt)
    await steht(p, 'Abgelehnt: Dieselbe Stelle sagt, warum', blatt + ' .meldung-fehler', 'mit demselben Konto noch einmal anmelden'); await steht(p, 'mit derselben Auswahl', blatt, 'Nora soll dein Essen dauerhaft sehen.'); gleich(await wer(k), [], 'Es gilt nichts'); gleich(new URL(p.url()).search, '', 'Die Adresse ist wieder sauber')
    await p.unroute('**/oidc/start?frisch=1'); await p.click(haupt); await p.click('#weiter'); await antwort(p, 'Von dort klappt es im zweiten Anlauf', 'Nora')
    // Während der Anmeldung endet die Freigabe, die sich ändern sollte, an einem anderen Gerät: Sie gilt danach nicht wieder
    await leeren(k); await geben(k, nora.id, { tage: 5 }); frischAlt(); await zu(p, 'mehr'); await zu(p, 'freigaben/essen'); await p.click('#sehen [data-freigabe]'); await p.click('[data-dauer]'); await waehle(p, 'dauer', 'Dauerhaft'); await p.click(haupt); await steht(p, 'Verlängern verlangt die Anmeldung', blatt, 'Bist du es wirklich?'); await p.click(haupt); await p.waitForSelector('#weiter'); await dortBeenden(k, nora); await p.click('#weiter')
    await steht(p, 'Zurück vom Dienst: Das Blatt sagt, dass sie beendet ist', blatt, 'Diese Freigabe ist inzwischen beendet.'); gleich(await wer(k), [], 'und sie gilt nicht wieder'); await blattZu(p)
    // Das Gemerkte gilt nur für dieses Konto und höchstens 15 Minuten; der Grund der Ablehnung steht trotzdem da
    await leeren(k); frischAlt()
    for (const [was, aendern] of [['ein anderes Konto', m => ({ ...m, konto: 'x' })], ['16 Minuten später', m => ({ ...m, am: m.am - 16 * 60_000 })]]) {
      await dreissig(); await p.route('**/oidc/start?frisch=1', (r) => (r.request().isNavigationRequest() ? r.fulfill({ contentType: 'text/html', body: '<h1 id="unterwegs">Unterwegs</h1>' }) : r.continue())); await p.click(haupt); await p.waitForSelector('#unterwegs'); gleich(await gemerkt(), 1, was + ': gemerkt')
      await p.evaluate(f => { const n = Object.keys(sessionStorage).find(x => x.endsWith('.rueckkehr')); sessionStorage.setItem(n, JSON.stringify(eval('(' + f + ')')(JSON.parse(sessionStorage.getItem(n))))) }, aendern.toString()).catch(e => pruefen(false, was, e.message))
      await p.unroute('**/oidc/start?frisch=1'); await p.goto(url + '/?fehler=oidc.nicht_bestaetigt'); await steht(p, was + ': Startseite statt der gemerkten Stelle', 'h1', 'Was gab es heute?'); await streifen(p, was + ': Der Grund steht im Streifen', 'mit demselben Konto noch einmal anmelden'); gleich(await gemerkt(), 0, was + ': Es ist verbraucht')
    }
    // Zurück vom Dienst, und nur die Freigabe kommt nicht an: Die Auswahl steht wieder da und der Grund dazu
    await dreissig(); await p.click(haupt); await p.waitForSelector('#weiter'); await p.route(FREIGABEN, r => (r.request().method() === 'PUT' ? r.abort() : r.continue())); await p.click('#weiter'); await steht(p, 'Zurück vom Dienst, nicht angekommen: Der Grund steht im Blatt', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await p.waitForTimeout(700); await steht(p, 'und bleibt', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await steht(p, 'mit der Auswahl', haupt, 'Für Nora freigeben'); gleich(await wer(k), [], 'es gilt nichts'); await p.unroute(FREIGABEN); await blattZu(p); await leeren(k); frischAlt()
    // Ebenso ohne Netz: Der Fehler ist jünger als der letzte Abgleich und steht da, bis wieder einer glückt
    await dreissig(); await p.click(haupt); await p.waitForSelector('#weiter'); let schon = false; await p.route(FREIGABEN, r => (schon ||= r.request().method() === 'PUT') ? r.abort() : r.continue()); await p.route('**/api/v1/abgleich', r => r.abort()); await p.click('#weiter'); await steht(p, 'Zurück vom Dienst, dann ohne Netz: Der Grund steht im Blatt', blatt + ' .meldung-netz', 'Keine Verbindung'); await p.waitForTimeout(500); await steht(p, 'und bleibt', blatt + ' .meldung-netz', 'Keine Verbindung')
    await p.unroute(FREIGABEN); await p.unroute('**/api/v1/abgleich'); await p.evaluate(() => dispatchEvent(new Event('online'))); await fehlt(p, 'Glückt der nächste, ist er weg', blatt + ' .meldung-netz'); await blattZu(p); await leeren(k); frischAlt()
    // Mit „Zurück“ beim Dienst umgekehrt: Die Auswahl steht wieder da, freigegeben ist nichts
    await dreissig(); await p.click(haupt); await p.waitForSelector('#weiter'); await p.goBack(); await steht(p, 'Selbst zurück: Die Auswahl steht noch', blatt, 'Nora'); gleich(await wer(k), [], 'und nichts gilt')
  })

  await teil('geschaut', async () => {
    await leeren(carla); await geben(carla, ben.id); await geben(carla, mia.id); sql(`DELETE FROM zugriff WHERE geber = '${carla.id}'`); gleich(await sieht(ben, carla), true, 'Ben hat geschaut, Mia nicht'); const p = await auf(carla), zuletzt = async (n) => { await p.click(`#sehen li:nth-child(${n}) button`); const x = await p.locator(blatt + ' li', { hasText: 'Zuletzt angesehen' }).textContent(); await blattZu(p); return x.replace(/\u00a0/g, ' ').replace(/\d\d:\d\d/, 'HH:MM') }
    await steht(p, 'geladen', '[data-zugriffe] li', 'Benheute'); gleich([await zuletzt(1), await zuletzt(2)], ['Zuletzt angesehenheute um HH:MM', 'Zuletzt angesehennoch nie'], 'Jede Freigabe nennt ihre Person, nicht die letzte überhaupt')
    // Ben heißt inzwischen anders, und Mia heißt wie er früher
    await anzeige(ben.id, 'Alfred'); await anzeige(mia.id, 'Ben'); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await steht(p, 'umbenannt', '#sehen li:first-child', 'Alfred'); gleich([await zuletzt(1), await zuletzt(2)], ['Zuletzt angesehenheute um HH:MM', 'Zuletzt angesehennoch nie'], 'Es zählt die Person, nicht ihr Name')
    await anzeige(ben.id, 'Ben'); await anzeige(mia.id, 'Mia')
  })

  await teil('eine', async () => {
    await leeren(carla); await geben(carla, ben.id); await traegtEin(carla, ben.id); await geben(carla, mia.id, { tage: 5 }); const p = await auf(carla), gesendet = koerper(p), zeile = (n) => p.locator('#sehen li button', { hasText: n })
    await ben.f('POST', '/personen/zeilen/lesen', { person: carla.id, bereiche: ['essen'], von: tag(0), bis: tag(0) }); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await zeile('Ben').click()
    await steht(p, 'Eine Freigabe: Satz', blatt + ' h2', 'Ben sieht dein Essen'); await steht(p, 'seit wann und wie lange', '[data-dauer]', 'Wie langeSeit heutedauerhaft'); await steht(p, 'wann zuletzt geschaut', blatt, 'Zuletzt angesehenheute um '); await zeigen(p, 'freigabe-ben')
    // Dauer ändern: Was gilt, ist gewählt
    await p.click('[data-dauer]'); gleich(await p.locator(blatt + ' input[name=dauer]:checked').inputValue(), 'immer', 'Dauer: Was gilt, ist gewählt'); await p.click('[data-speichern]'); await fehlt(p, 'Unverändert gespeichert schließt nur', blatt); gleich(gesendet, [], 'und schickt nichts')
    await zeile('Ben').click(); await p.click('[data-dauer]'); await waehle(p, 'dauer', '30 Tage'); pruefen(!(await p.textContent('[data-ende]')).includes('prüft'), 'Kürzer als bisher: keine Prüfung angekündigt'); await waehle(p, 'dauer', '7 Tage'); await zeigen(p, 'dauer'); await p.click('[data-speichern]'); await streifen(p, 'Kürzer geht ohne Prüfung', 'Gespeichert'); gleich(gesendet.map(b => [b.tage, b.empfaenger === ben.id, b.textfassung]), [[7, true, 1]], 'mit Tagen und der Fassung von damals'); await steht(p, 'Die Zeile stimmt', '#sehen li', 'BenBis ' + lang(7))
    pruefen(!(await p.locator(blatt).count()), 'Das Blatt ist zu')
    // Bis 7 Tage endet sofort, mit Rückweg: Zurück kommt sie, wie sie war
    sql(`UPDATE freigabe SET ab = now() - interval '9 days' WHERE geber = '${carla.id}' AND empfaenger = '${mia.id}'`)
    await zeile('Mia').click(); await p.click('[data-beenden]'); await streifen(p, 'Kurz: Es endet sofort', 'Mia sieht dein Essen nicht mehr'); await fehlt(p, 'Das Blatt ist zu', blatt); await fokus(p, 'Die Zeile ist weg: Fokus auf der Überschrift', '#sehen h2'); gleich((await wer(carla)).map(x => x[0]), ['Ben', 'Ben'], 'beim Server auch')
    gesendet.length = 0; await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ holt sie zurück', '#sehen li', 'MiaBis ' + lang(5)); gleich([gesendet.length, (await wer(carla)).filter(x => x[1] === 'sehen').map(x => x.slice(0, 3))], [0, [['Ben', 'sehen', 7], ['Mia', 'sehen', 5]]], 'dieselbe, keine neue'); await zeile('Mia').click(); await steht(p, 'mit ihrem Beginn', '[data-dauer]', 'Seit ' + lang(-9)); await blattZu(p)
    // Zu spät: Der Server holt sie nicht mehr zurück, und das steht da
    await zeile('Mia').click(); await p.click('[data-beenden]'); await streifen(p, 'noch einmal beendet', 'Mia sieht dein Essen nicht mehr'); sql(`UPDATE freigabe SET widerrufen_am = now() - interval '2 minutes' WHERE geber = '${carla.id}' AND empfaenger = '${mia.id}'`); await p.click('.streifen .textknopf'); await streifen(p, 'Zu spät: Es steht da', 'Das lässt sich nicht mehr zurückholen. Gib es neu frei.'); await geben(carla, mia.id, { tage: 5 })
    // Am anderen Gerät beendet, während hier das Blatt „Wie lange?“ offen ist: Speichern belebt sie nicht wieder
    await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await zeile('Mia').click(); await p.click('[data-dauer]'); await waehle(p, 'dauer', '7 Tage'); await dortBeenden(carla, mia); await p.click('[data-speichern]'); await steht(p, 'Anderswo beendet: Das Blatt sagt es', blatt, 'Freigabe für MiaDiese Freigabe ist inzwischen beendet. Willst du es später doch wieder erlauben, gibst du es neu frei.'); gleich([(await wer(carla)).filter(x => x[0] === 'Mia'), await sieht(mia, carla)], [[], false], 'und sie bleibt beendet'); await p.click(haupt); await fehlt(p, '„Fertig“ schließt', blatt); await fokus(p, 'Fokus auf der Überschrift', '#sehen h2')
    // Dasselbe, und das Blatt ist schon zu, wenn die Antwort kommt: Dann sagt es der Streifen
    await geben(carla, mia.id, { tage: 5 }); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await zeile('Mia').click(); await p.click('[data-dauer]'); await waehle(p, 'dauer', '7 Tage'); await dortBeenden(carla, mia); { let weiter; const halt = new Promise(ok => { weiter = ok }); await p.route(FREIGABEN, async (r) => { if (r.request().method() === 'PUT') await halt; return r.continue() }); const raus = p.waitForRequest(r => r.method() === 'PUT'); await p.click('[data-speichern]'); await raus; await blattZu(p); weiter() } await streifen(p, 'Schon geschlossen: Der Streifen sagt es', 'Diese Freigabe ist inzwischen beendet.'); await p.unroute(FREIGABEN); await geben(carla, mia.id, { tage: 5 })
    // Länger fragt vorher
    await geben(carla, ben.id); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await steht(p, 'wieder dauerhaft', '#sehen li', 'BenDauerhaft'); await zeile('Ben').click(); await p.click('[data-beenden]'); await steht(p, 'Dauerhaft: erst die Rückfrage', blatt, 'Ben sieht dein Essen dann sofort nicht mehr. Für dich eintragen darf Ben weiter.'); await zeigen(p, 'beenden')
    await p.click('[data-nein]'); await fehlt(p, 'Abbrechen schließt', blatt); gleich((await wer(carla)).length, 3, 'und beendet nichts')
    await zeile('Ben').click(); await p.click('[data-beenden]'); await p.route('**/api/v1/freigaben/*', x => x.abort()); await p.click('[data-ja]'); await steht(p, 'Kam nur diese Anfrage nicht an, sagt es das Blatt', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await p.waitForTimeout(800); await steht(p, 'auch nach dem nächsten Abgleich noch', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await p.unroute('**/api/v1/freigaben/*'); await p.locator('[data-ja]').evaluate(e => { e.click(); e.click() })
    await streifen(p, 'Danach endet sie', 'Ben sieht dein Essen nicht mehr'); await fokus(p, 'Fokus auf der Überschrift', '#sehen h2'); gleich((await wer(carla)).map(x => x.slice(0, 2)), [['Ben', 'eintragen'], ['Mia', 'sehen']], 'Eintragen darf Ben weiter')
    // Anderswo schon beendet: hier auch kein Fehler
    await zeile('Mia').click(); await steht(p, 'Mia offen', blatt, 'Mia sieht dein Essen'); const mias = (await stand(carla)).freigaben.find(f => f.empfaenger === mia.id); await carla.f('DELETE', '/freigaben/' + mias.id); await p.click('[data-beenden]'); await antwort(p, 'Schon anderswo beendet: kein Fehler', 'In der App nur du'); await streifen(p, 'sondern dasselbe Ergebnis', 'Mia sieht dein Essen nicht mehr'); await fehlt(p, 'und das Blatt ist zu', blatt)
    // Endet sie anderswo, während ihr Blatt offen ist, geht es zu
    await geben(carla, mia.id, { tage: 2 }); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await zeile('Mia').click(); await p.waitForSelector(blatt); await carla.f('DELETE', '/freigaben/' + (await stand(carla)).freigaben.find(f => f.empfaenger === mia.id).id); await p.evaluate(() => dispatchEvent(new Event('online'))); await fehlt(p, 'Anderswo beendet: Das offene Blatt geht zu', blatt); await fokus(p, 'Fokus auf der Überschrift', '#sehen h2')
    // Beendet, aber die neue Liste kommt nicht: Die Zeile ist trotzdem weg
    await geben(carla, mia.id, { tage: 2 }); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await zeile('Mia').click(); await p.route(FREIGABEN, statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await p.click('[data-beenden]'); await streifen(p, 'Beendet', 'Mia sieht dein Essen nicht mehr'); await fehlt(p, 'Kommt die Liste danach nicht, steht die Beendete trotzdem nicht mehr da', '#sehen [data-freigabe]'); await p.unroute(FREIGABEN)
  })

  await teil('verloren', async () => {
    // Nur eine Anfrage geht verloren, alles andere kommt durch. „hin“: Sie kommt nie an. „zurueck“: Der Server führt sie aus, und die Antwort fehlt
    const EINE = '**/api/v1/freigaben/*', KEINE = 'Der Server hat nicht geantwortet. Versuch es gleich noch einmal.', fuss = blatt + ' .blatt-fuss .meldung-fehler'
    const verlieren = async (p, methode, pfad, art) => { await p.unroute(pfad); await p.route(pfad, async (r) => { if (r.request().method() !== methode) return r.continue(); if (art === 'zurueck') await r.fetch(); return r.abort() }) }
    /** Der Satz steht da und bleibt, auch wenn der Abgleich danach glückt. */
    const bleibt = async (p, was, wo = fuss) => { await steht(p, was + ' kam nicht an: Es steht da', wo, KEINE); await p.waitForTimeout(700); await steht(p, was + ': auch nach dem nächsten Abgleich', wo, KEINE) }
    /** Gleicht ab, bis das andere Gerät hier angekommen ist: Ein Abgleich, der gerade läuft, weiß noch nichts davon. */
    const holt = async (p, wahl) => { for (let i = 0; i < 12 && !(await p.locator(wahl).count()); i++) { await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(500) } await p.waitForSelector(wahl); await ruhig(p) }
    const inListe = (p, was, name, da) => bis(p, was, ([n, x]) => [...document.querySelectorAll('#sehen [data-freigabe]')].some(e => e.textContent.includes(n)) === x, [name, da]), oeffnen = (p, name) => p.locator('#sehen [data-freigabe]', { hasText: name }).click()
    await leeren(carla); await geben(carla, ben.id); const p = await auf(carla)
    // Freigeben; Mia ist die Einzige, die noch zu wählen ist
    await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '3 Tage').catch(() => waehle(p, 'dauer', '7 Tage')); await verlieren(p, 'PUT', FREIGABEN, 'hin'); await p.click(haupt); await bleibt(p, 'Freigeben'); await steht(p, 'mit der Auswahl', haupt, 'Für Mia freigeben'); gleich((await wer(carla)).length, 1, 'und es gilt nichts')
    await verlieren(p, 'PUT', FREIGABEN, 'zurueck'); await p.click(haupt); await streifen(p, 'Nur die Antwort fehlte: Es ist gelungen', 'Mia sieht jetzt dein Essen'); await fehlt(p, 'Das Blatt ist zu', blatt); await p.unroute(FREIGABEN)
    await verlieren(p, 'DELETE', EINE, 'zurueck'); await p.click('.streifen .textknopf'); await inListe(p, '„Rückgängig“, und die Antwort fehlte: Sie ist weg', 'Mia', false); gleich((await wer(carla)).length, 1, 'auch beim Server'); await p.unroute(EINE)
    // Die Dauer ändern
    await geben(carla, mia.id, { tage: 5 }); await p.evaluate(() => dispatchEvent(new Event('online'))); await inListe(p, 'Mia wieder da', 'Mia', true); await oeffnen(p, 'Mia'); await p.click('[data-dauer]'); await waehle(p, 'dauer', '7 Tage'); await verlieren(p, 'PUT', FREIGABEN, 'hin'); await p.click('[data-speichern]'); await bleibt(p, 'Speichern'); gleich((await wer(carla)).find(x => x[0] === 'Mia')[2], 5, 'es bleibt bei 5 Tagen')
    await verlieren(p, 'PUT', FREIGABEN, 'zurueck'); await p.click('[data-speichern]'); await streifen(p, 'Die Antwort fehlte: gespeichert', 'Gespeichert'); await fehlt(p, 'Blatt zu', blatt); gleich((await wer(carla)).find(x => x[0] === 'Mia')[2], 7, 'jetzt sind es 7'); await p.unroute(FREIGABEN)
    // Beenden und zurückholen
    await oeffnen(p, 'Mia'); await verlieren(p, 'DELETE', EINE, 'hin'); await p.click('[data-beenden]'); await bleibt(p, 'Beenden'); gleich((await wer(carla)).length, 2, 'sie gilt noch'); await verlieren(p, 'DELETE', EINE, 'zurueck'); await p.click('[data-beenden]'); await inListe(p, 'Die Antwort fehlte: beendet', 'Mia', false); await fehlt(p, 'Blatt zu', blatt); await p.unroute(EINE)
    const HOLEN = '**/api/v1/freigaben/*/zurueckholen'; await verlieren(p, 'POST', HOLEN, 'zurueck'); await p.click('.streifen .textknopf'); await inListe(p, 'Zurückgeholt, und die Antwort fehlte: Sie ist wieder da', 'Mia', true); await p.waitForTimeout(300); pruefen(!/nicht geantwortet|Keine Verbindung/.test(await p.evaluate(() => document.querySelector('.streifen')?.textContent || '')), 'und der Streifen behauptet nichts anderes'); await p.unroute(HOLEN)
    // Wieder erlauben und alles beenden
    await dortSchalten(carla, false); await dortSchalten(carla, true); await holt(p, 'input[name=wieder]'); await p.locator('[data-wieder] label', { hasText: 'Ben sieht dein Essen' }).click(); await verlieren(p, 'POST', '**/api/v1/freigaben/bestaetigen', 'hin'); await p.click('[data-wieder-erlauben]'); await bleibt(p, 'Wieder erlauben', '.daumen .meldung-fehler'); gleich((await wer(carla)).filter(x => !x[3]).length, 0, 'alle ruhen noch')
    await verlieren(p, 'POST', '**/api/v1/freigaben/bestaetigen', 'zurueck'); await p.click('[data-wieder-erlauben]'); await streifen(p, 'Die Antwort fehlte: Der Streifen zählt nach dem Stand', '1 Freigabe wieder erlaubt'); await antwort(p, 'und die Seite zeigt es', 'Ben'); await p.unroute('**/api/v1/freigaben/bestaetigen')
    await dortSchalten(carla, false); await dortSchalten(carla, true); await holt(p, '[data-alles-beenden]'); await p.click('[data-alles-beenden]'); await verlieren(p, 'DELETE', EINE, 'hin'); await p.click('[data-ja]'); await bleibt(p, 'Alles beenden'); gleich((await wer(carla)).length, 2, 'beide ruhen noch')
    await p.unroute(EINE); let n = 0; await p.route(EINE, async (r) => { if (r.request().method() !== 'DELETE') return r.continue(); if (++n < 2) return r.continue(); await r.fetch(); return r.abort() }); await p.click('[data-ja]'); await streifen(p, 'Bei der letzten fehlte die Antwort: Alle sind beendet', 'Alle Freigaben beendet'); gleich(await wer(carla), [], 'beim Server ebenso'); await p.unroute(EINE)
  })

  await teil('aus', async () => {
    await leeren(carla); await geben(carla, ben.id); await geben(carla, jonas.id, { hilfe: true, tage: 1 }); await traegtEin(carla, ben.id); const p = await auf(carla), haken = 'input[name=fuehren]'; await antwort(p, 'an', 'Ben, und bis morgen Jonas'); await ruhig(p)
    sql(`UPDATE freigabe SET ab = now() - interval '9 days' WHERE geber = '${carla.id}' AND NOT hilfe`); await p.focus(haken); await p.keyboard.press('Space'); await antwort(p, 'Ausgeschaltet', 'Essen ist aus'); await streifen(p, 'Streifen mit Rückweg', 'Essen ist ausEinschalten'); await steht(p, 'Danach bekommt niemand etwas', '.buehne-text', 'In der App bekommt niemand etwas davon. Gespeichert ist noch alles.'); await fokus(p, 'Der Fokus bleibt auf dem Haken', haken)
    gleich((await wer(carla)).map(x => x[3]), [true, true, true], 'Beim Server ruhen alle'); gleich((await p.locator('[data-ruhen] li').allTextContents()).map(x => x.replace(/\u00a0/g, ' ').replace(/\d\d:\d\d/, 'HH:MM')), ['Ben sieht dein EssenDauerhaftruht', 'Jonas sieht dein EssenHilfe, bis morgen um HH:MMruht', 'Ben trägt für dich einDeinen Tag sieht dadurch niemandruht'], 'und stehen da')
    await fehlt(p, 'Freigeben geht jetzt nicht', '#sehen'); await fehlt(p, 'Eintragen auch nicht', '[data-eintragen-lassen]'); await zeigen(p, 'essen-aus')
    gleich((await lesen(carla, 'bereich_einstellung')).map(z => [z.daten.bereich, z.daten.an, z.daten.seit]), [['essen', false, null]], 'eine Zeile je Bereich')
    await zu(p, 'start'); await steht(p, '„Heute“ zeigt es nicht mehr', '.weiteres', 'Du hältst gerade nichts fest.'); await p.goBack(); await p.waitForSelector('[data-ruhen]')
    // Lässt sich nichts speichern, springt der Haken gleich zurück
    await ruhig(p); await p.waitForTimeout(1800); await ruhig(p)
    await p.evaluate(() => { globalThis.echt = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new Error('voll') } }); await p.locator(haken).evaluate(e => e.click()); await streifen(p, 'Nicht gespeichert: Der Streifen sagt es', 'konnte nicht gespeichert werden'); await bis(p, 'und der Haken zeigt, was gilt', w => !document.querySelector(w).checked, haken, 700); await p.evaluate(() => { IDBObjectStore.prototype.put = echt }); await p.click('.streifen[role=alert] .textknopf')
    // Wieder einschalten: die Frage
    await p.click(haken + ' ~ .zw-marke', { force: true }).catch(() => p.click(haken)); await antwort(p, 'Wieder an: erst die Frage', 'Welche Freigaben sollen wieder gelten?'); await steht(p, 'mit dem Grund', '.frage', 'Essen ist wieder an'); gleich(await p.locator('input[name=wieder]:checked').count(), 0, 'Nichts ist vorgewählt')
    await steht(p, 'Der Knopf sagt, was fehlt', '.daumen .hauptknopf', 'Erst etwas auswählen'); await zeigen(p, 'essen-ruht', { haftet: false }); await erst(p, '.daumen .hauptknopf'); await fokus(p, 'und führt hin', 'input[name=wieder]')
    await zu(p, 'freigaben'); await steht(p, 'Die Übersicht fragt auch', '[data-bereich=essen] .warnung', 'Sollen Ben und Jonas es wieder sehen?'); await antwort(p, 'und nennt niemanden', 'In der App nur du'); await p.goBack(); await p.waitForSelector('input[name=wieder]')
    const nimm = (text) => p.locator('[data-wieder] label', { hasText: text }).click()
    await nimm('Ben sieht dein Essen'); await p.route('**/api/v1/freigaben/bestaetigen', statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await p.click('[data-wieder-erlauben]'); await steht(p, 'Ein Fehler steht über den Knöpfen', '.daumen .meldung', 'Interner Fehler.'); gleich(await p.locator('input[name=wieder]:checked').count(), 1, 'und die Auswahl bleibt'); await p.unroute('**/api/v1/freigaben/bestaetigen')
    await p.click('[data-wieder-erlauben]'); await antwort(p, 'Was gewählt war, gilt wieder', 'Ben'); await streifen(p, 'Streifen', '1 Freigabe wieder erlaubt'); await fokus(p, 'Fokus auf der Antwort', 'main h1'); await steht(p, 'Der Rest ruht weiter', '#sehen li', 'JonasHilfe, bis morgen um '); await steht(p, 'und sagt es', '#sehen li', 'ruht'); gleich((await wer(carla)).filter(x => !x[3]).map(x => x.slice(0, 2)), [['Ben', 'sehen']], 'beim Server ebenso')
    // Dazwischen sah Ben nichts: Sie beginnt neu. Eintragen darf er gerade auch nicht, das ruht noch
    await p.locator('#sehen [data-freigabe]', { hasText: 'Ben' }).click(); await steht(p, 'Wieder erlaubt: seit heute', '[data-dauer]', 'Seit heute'); await p.click('[data-beenden]'); await steht(p, 'Beenden fragt', blatt, 'Ben sieht dein Essen dann sofort nicht mehr.'); pruefen(!(await p.textContent(blatt)).includes('eintragen darf'), 'Ruht das Eintragen, verspricht die Rückfrage es nicht', await p.textContent(blatt)); await blattZu(p)
    // Der Rest lässt sich einzeln erlauben oder beenden; beenden fragt auch dann
    await p.locator('#sehen li button', { hasText: 'Jonas' }).click(); await steht(p, 'Ruhende im Blatt', blatt, 'Sie ruht. Bis du sie wieder erlaubst, bekommt Jonas nichts.'); gleich(await p.locator('[data-dauer]').count(), 0, 'Ihre Dauer lässt sich nicht ändern: Danach gälte sie wieder'); await zeigen(p, 'freigabe-ruht'); await p.click('[data-erlauben]'); await antwort(p, 'einzeln wieder erlaubt', 'Ben, und bis morgen Jonas')
    // Der Server weiß noch nichts vom Einschalten: Vor dem Erlauben gleicht die App erst ab
    const aus = async () => { await p.locator(haken).evaluate(e => e.click()); await bis(p, 'Wieder aus, und alles ruht', () => document.querySelector('.buehne-text')?.textContent.startsWith('In der App bekommt niemand')); await ruhig(p) }
    await aus(); await p.route('**/api/v1/abgleich', statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await p.locator(haken).evaluate(e => e.click()); await p.waitForSelector('input[name=wieder]'); await nimm('Ben sieht dein Essen'); await p.waitForTimeout(300); await p.unroute('**/api/v1/abgleich'); await p.click('[data-wieder-erlauben]'); await antwort(p, 'Erst abgeglichen, dann erlaubt', 'Ben')
    // Der Streifen schaltet wieder ein, und dann fragt die Seite
    await aus(); await p.click('.streifen .textknopf'); await antwort(p, '„Einschalten“ im Streifen', 'Welche Freigaben sollen wieder gelten?'); gleich((await lesen(carla, 'bereich_einstellung')).length, 1, 'Es bleibt bei einer Zeile')
    await p.click('[data-alles-beenden]'); await steht(p, 'Alles beenden fragt', blatt, 'Alle Freigaben beenden?'); await ruhig(p); await p.waitForTimeout(1800); await ruhig(p) // danach lädt nichts mehr von selbst neu
    let n = 0; await p.route('**/api/v1/freigaben/*', r => (r.request().method() === 'DELETE' && ++n > 1 ? statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })(r) : r.continue())); await p.click('[data-ja]'); await steht(p, 'Halb gescheitert: Der Fehler steht im Blatt', blatt + ' .meldung-fehler', 'Interner Fehler.'); await bis(p, 'und dahinter steht nur noch, was es noch gibt', () => document.querySelectorAll('input[name=wieder]').length === 2); await p.unroute('**/api/v1/freigaben/*'); await p.click('[data-ja]'); await antwort(p, 'Danach sieht es niemand', 'In der App nur du'); await fokus(p, 'Fokus auf der Antwort', 'main h1'); gleich(await wer(carla), [], 'beim Server ist alles beendet')
  })

  await teil('anderswo', async () => {
    // Aus dem Streifen heraus, während schon eine andere Seite offen ist: Alle Seiten sagen dasselbe wie der Server
    await leeren(carla); await geben(carla, ben.id, { tage: 7 }); const p = await auf(carla), haken = 'input[name=fuehren]'; await antwort(p, 'geteilt', `Bis ${lang(7)} Ben`)
    for (const [seite, wo, davor, danach] of [['freigaben', 'main h1', 'In der App nur du', `Bis ${lang(7)} Ben`], ['haushalt', '[data-freigeben]', 'In der App sieht niemand etwas von dir', 'Dein Essen sieht Ben']]) {
      await zu(p, 'freigaben/essen'); await p.click('#sehen [data-freigabe]'); await p.click('[data-beenden]'); await streifen(p, 'beendet', 'Ben sieht dein Essen nicht mehr'); await zu(p, seite); await steht(p, `#${seite}: beendet`, wo, davor); await p.click('.streifen .textknopf'); await steht(p, `#${seite}: „Rückgängig“ im Streifen steht gleich da`, wo, danach); gleich(await sieht(ben, carla), true, 'so ist es auch beim Server')
    }
    await zu(p, 'freigaben/essen'); await p.click('[data-fuer-jemanden]'); await waehle(p, 'wer', 'Mia'); await waehle(p, 'dauer', '7 Tage'); await p.click(haupt); await streifen(p, 'gegeben', 'Mia sieht jetzt dein Essen'); await zu(p, 'freigaben'); await antwort(p, 'Beide stehen da', 'Ben und Mia'); await p.click('.streifen .textknopf'); await antwort(p, '„Rückgängig“ nach dem Freigeben ebenso', `Bis ${lang(7)} Ben`)
    // „Einschalten“ auf einer anderen Seite: Niemand sähe sonst, dass die Freigaben noch ruhen
    const aus = async () => { await zu(p, 'freigaben/essen'); await p.waitForSelector(haken); await p.locator(haken).evaluate(e => e.click()); await streifen(p, 'aus', 'Essen ist aus'); await ruhig(p); await zu(p, 'start'); await p.click('.streifen .textknopf') }
    await aus(); await streifen(p, 'Eingeschaltet auf „Heute“: Der Streifen sagt, was noch ruht', 'Essen ist wieder an. Deine Freigaben ruhen nochAnsehen'); await p.click('.streifen .textknopf'); await antwort(p, '„Ansehen“ führt zur Frage', 'Welche Freigaben sollen wieder gelten?')
    await leeren(carla); await zu(p, 'freigaben'); await aus(); await streifen(p, 'Ruht nichts, steht nur da, dass es an ist', 'Essen ist wieder an'); await ruhig(p); await p.waitForTimeout(400); pruefen(!(await p.textContent('.streifen')).includes('ruhen'), 'und nichts von Freigaben', await p.textContent('.streifen'))
  })

  await teil('sicherung', async () => {
    const rosa = await neu('rosa'), tim = await neu('tim'); const h = await zusammen(rosa, tim); await geben(rosa, tim.id); await traegtEin(rosa, tim.id); await geben(rosa, jonas.id, { hilfe: true, tage: 1 })
    sql(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE geber = '${rosa.id}'`); sql(`UPDATE haushalt_mitglied SET ruht = true WHERE haushalt_id = '${h}' AND benutzer_id = '${tim.id}'`)
    const p = await auf(rosa), nimm = (text) => p.locator('[data-wieder] label', { hasText: text }).click(); await antwort(p, 'Nach einer Sicherung dieselbe Frage', 'Welche Freigaben sollen wieder gelten?'); await steht(p, 'mit ihrem Grund', '.frage', 'Die App wurde aus einer Sicherung geholt'); await steht(p, 'und dem, was dazu noch fehlt', '[data-wieder]', 'Für Tim gilt es erst, wenn Tim auch in eurem Haushalt wieder bestätigt ist.')
    // Nur die Hilfe erlaubt: Tim ruht noch, und niemand soll jemanden einladen, der schon da ist
    await nimm('Jonas sieht dein Essen'); await p.click('[data-wieder-erlauben]'); await antwort(p, 'Nur Jonas', 'Bis morgen Jonas'); await steht(p, 'Tim ruht', '#sehen li', 'TimDauerhaftruht'); await fehlt(p, 'Eine ruhende Freigabe genügt: keine Einladung', '[data-einladen]'); sql(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE geber = '${rosa.id}'`); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen')
    await nimm('Tim sieht dein Essen'); await zeigen(p, 'essen-ruht-sicherung', { haftet: false }); await p.click('[data-wieder-erlauben]'); await antwort(p, 'Tim ist im Haushalt noch nicht bestätigt: Die Antwort nennt ihn nicht', 'In der App nur du'); await steht(p, 'Die Zeile sagt es', '#sehen li', 'TimDauerhaftgilt noch nicht'); await fehlt(p, 'Niemand soll jemanden einladen, der schon da ist', '[data-einladen]')
    await p.locator('#sehen li button', { hasText: 'Tim' }).click(); await steht(p, 'und das Blatt, warum', blatt, 'Tim ist im Haushalt noch nicht wieder bestätigt'); await blattZu(p)
    sql(`UPDATE haushalt_mitglied SET ruht = false WHERE haushalt_id = '${h}'`); await zu(p, 'freigaben'); await zu(p, 'freigaben/essen'); await antwort(p, 'Bestätigt: Jetzt sieht Tim es', 'Tim')
    // Rosa wartet selbst auf Bestätigung, Tim nicht: Dann hängt es an ihr
    const neuGeladen = async () => { await zu(p, 'freigaben'); await p.reload(); await zu(p, 'freigaben/essen') }, rosaRuht = (x) => sql(`UPDATE haushalt_mitglied SET ruht = ${x} WHERE haushalt_id = '${h}' AND benutzer_id = '${rosa.id}'`)
    sql(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE geber = '${rosa.id}'`); rosaRuht(true); await neuGeladen(); await steht(p, 'Wartet sie selbst, steht das da', '[data-wieder]', 'Für Tim gilt es erst, wenn du in eurem Haushalt wieder bestätigt bist.'); await nimm('Tim sieht dein Essen'); await p.click('[data-wieder-erlauben]'); await steht(p, 'Erlaubt, gilt aber noch nicht', '#sehen li', 'TimDauerhaftgilt noch nicht')
    await steht(p, 'Worauf es wartet, steht als Zeile da', '#sehen li a[href="#haushalt"]', 'Dein Haushalt wartet auf Bestätigung'); await fehlt(p, 'niemand soll jemanden einladen', '[data-einladen]'); await p.locator('#sehen li button', { hasText: 'Tim' }).click(); await steht(p, 'Das Blatt sagt es auch', blatt, 'Du bist im Haushalt noch nicht wieder bestätigt'); await zeigen(p, 'freigabe-haengt'); await p.click('[data-beenden]'); await steht(p, 'Beenden sagt nicht, dass er es „nicht mehr“ sieht: Er sieht es ja nicht', blatt, 'Freigabe beenden?Willst du es später doch wieder erlauben'); await blattZu(p); rosaRuht(false)
    // Tims Konto ist aus
    sql(`UPDATE benutzer SET aktiv = false WHERE id = '${tim.id}'`); await neuGeladen(); await steht(p, 'Konto ausgeschaltet: Die Zeile', '#sehen li', 'TimDauerhaftgilt gerade nicht'); await p.locator('#sehen li button', { hasText: 'Tim' }).click(); await steht(p, 'und das Blatt', blatt, 'Das Konto von Tim ist ausgeschaltet.'); await blattZu(p); sql(`UPDATE benutzer SET aktiv = true WHERE id = '${tim.id}'`)
  })

  await teil('kein_admin', async () => {
    // Wer hilft, verliert die Adminrolle: Seine Freigabe gilt nie wieder, zu tun bleibt nur, sie zu beenden
    const lena = await neu('leonie'), kurt = await neu('kurt'), rolle = (r) => ruf(chef, url, 'PATCH', '/benutzer/' + kurt.id, { rolle: r }); await rolle('admin'); await geben(lena, kurt.id, { hilfe: true, tage: 3 }); await rolle('benutzer'); const p = await auf(lena), auftritt = async (was) => {
      await steht(p, was + ': Die Zeile sagt es', '#sehen li', `KurtHilfe, bis ${lang(3)}gilt nicht mehr`); await steht(p, was + ': Einladen steht da', '[data-einladen]', 'Freigeben kannst du'); await p.locator('#sehen li button', { hasText: 'Kurt' }).click(); await steht(p, was + ': Das Blatt nennt den Grund', blatt, 'Sie gilt nicht mehr: Kurt ist kein Admin mehr und nicht in deinem Haushalt.'); gleich(await p.locator(':is([data-erlauben], [data-dauer], [data-sicht])').count(), 0, was + ': weder wieder erlauben noch ändern, und nichts darüber, was er dann sähe') }
    await antwort(p, 'Kein Admin mehr: Niemand sieht es', 'In der App nur du'); await auftritt('Kein Admin mehr'); await zeigen(p, 'freigabe-vorbei'); await blattZu(p)
    // Dasselbe nach einer Sicherung: Sie steht nicht zur Wahl
    sql(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE geber = '${lena.id}'`); await zu(p, 'freigaben'); await steht(p, 'Allein damit fragt niemand', '[data-bereich=essen]', 'EssenIn der App nur duan'); await zu(p, 'freigaben/essen'); await auftritt('Ruht dazu'); await blattZu(p)
    await geben(lena, jonas.id, { hilfe: true, tage: 1 }); sql(`UPDATE freigabe SET ruht_wegen = 'sicherung' WHERE geber = '${lena.id}'`); await zu(p, 'freigaben'); await steht(p, 'Die Übersicht fragt nur nach Jonas', '[data-bereich=essen]', 'Soll Jonas es wieder sehen?'); await zu(p, 'freigaben/essen'); await p.waitForSelector('input[name=wieder]'); gleich(await p.locator('[data-wieder] label').allTextContents().then(l => l.map(x => x.slice(0, 5))), ['Jonas'], 'Zur Wahl steht nur Jonas'); await p.locator('[data-wieder] [data-freigabe]', { hasText: 'Kurt' }).click(); await p.click('[data-beenden]'); await p.click('[data-ja]'); await fehlt(p, 'Beenden geht', blatt); gleich((await wer(lena)).map(x => x[0]), ['Jonas'], 'beim Server auch')
  })

  await teil('netz', async () => {
    await leeren(carla); await geben(carla, ben.id); await traegtEin(carla, ben.id); const c = await geraet(await carla.kontext.storageState()), p = await seite(c); await p.goto(url + '/#freigaben/essen'); await antwort(p, 'mit Netz', 'Ben'); await ruhig(p)
    await c.setOffline(true); await steht(p, 'Netz weg: Der letzte Stand bleibt, mit seiner Uhrzeit', '#sehen', 'Stand von heute um '); await antwort(p, 'auch in der Bühne', 'Ben'); await steht(p, 'Ändern geht nicht', '#sehen .meldung-netz', 'Freigeben, Beenden und Löschen geht nur mit Netz.'); gleich(await p.locator('#sehen li :is(button, a)').count(), 0, 'Die Zeilen führen nirgendwohin')
    await steht(p, 'Eintragen: nur ansehen', '[data-eintragen-lassen] li', 'Bendarf eintragen'); await steht(p, 'Zugriffe: nur mit Netz', '[data-zugriffe]', 'Siehst du nur mit Netz.'); await steht(p, 'Der Haken geht trotzdem', '[data-festhalten]', 'Du kannst es auch jetzt ausschalten.'); await zeigen(p, 'essen-ohne-netz')
    await p.locator('input[name=fuehren]').evaluate(e => e.click()); await antwort(p, 'Ohne Netz ausgeschaltet', 'Essen ist aus'); await steht(p, 'Die anderen wissen es noch nicht', '.buehne-text', 'Andere sehen es noch, bis du wieder Netz hast. Gespeichert ist noch alles.')
    pruefen(!/ruht/.test(await p.textContent('main')), 'Dann ruht auch noch nichts', await p.textContent('main')); await zu(p, 'freigaben'); await steht(p, 'Die Übersicht sagt es auch', '[data-bereich=essen]', 'EssenAndere sehen es noch, bis du wieder Netz hast.aus'); await p.goBack()
    // Die App neu geöffnet, weiter ohne Verbindung: Wer es sieht, weiß sie jetzt nicht mehr, dass es noch nicht ruht, schon
    await c.route('**/api/v1/**', x => x.abort()); await c.setOffline(false); const neu = await seite(c); await neu.goto(url + '/#freigaben/essen'); await antwort(neu, 'Neu geöffnet: immer noch aus', 'Essen ist aus'); const NOCH = 'Wem du es freigegeben hast, der sieht es noch, bis du wieder Netz hast.'; await steht(neu, 'und die anderen wissen es noch nicht', '.buehne-text', NOCH + ' Gespeichert ist noch alles.')
    pruefen(!/ruht/.test(await neu.textContent('main')), 'Nirgends steht, dass etwas ruht', await neu.textContent('main')); await steht(neu, 'Die Freigaben zeigt erst das Netz', '#ruhen', 'Deine FreigabenSiehst du nur mit Netz.'); await zeigen(neu, 'essen-aus-ohne-stand'); await zu(neu, 'freigaben'); await steht(neu, 'die Übersicht ebenso', '[data-bereich=essen]', 'Essen' + NOCH + 'aus'); await neu.close(); await c.setOffline(true); await c.unroute('**/api/v1/**')
    { gleich((await wer(carla)).map(x => x[3]), [false, false], 'Beim Server gilt sie noch') }
    await c.setOffline(false); await steht(p, 'Mit Netz: Danach bekommt niemand mehr etwas', '.buehne-text', 'In der App bekommt niemand etwas davon.'); gleich((await wer(carla)).map(x => x[3]), [true, true], 'beim Server auch')
    // Schon ohne Netz geöffnet: Die Freigaben kamen nie
    const q = await seite(c); await q.route('**/api/v1/**', x => x.abort()); await p.locator('input[name=fuehren]').evaluate(e => e.click()); await ruhig(p); await q.goto(url + '/#freigaben/essen'); await antwort(q, 'Nie geladen: Es steht nicht „nur du“ da', 'Das siehst du nur mit Netz'); for (const wo of ['#sehen', '[data-eintragen-lassen]', '[data-zugriffe]']) await steht(q, `Nie geladen: ${wo} sagt es`, wo, 'Siehst du nur mit Netz.')
    await fehlt(q, 'Löschen steht nicht da', '[data-loeschen]'); await zeigen(q, 'essen-ohne-stand'); await zu(q, 'freigaben'); await antwort(q, 'Übersicht ohne Stand', 'Das siehst du nur mit Netz'); await steht(q, 'mit dem, was trotzdem geht', '.buehne-text', 'Ein- und ausschalten kannst du trotzdem.'); gleich(await q.locator('[data-bereich=essen]').textContent(), 'Essenan', 'Die Zeile sagt nur an oder aus'); await zeigen(q, 'uebersicht-ohne-netz')
    await q.unroute('**/api/v1/**'); await q.evaluate(() => dispatchEvent(new Event('online'))); await bis(q, 'Kommt der Server zurück, steht der Stand da', () => /Welche|Ben|In der App/.test(document.querySelector('[data-bereich=essen]')?.textContent))
  })

  await teil('gestoert', async () => {
    await leeren(carla); const c = await geraet(await carla.kontext.storageState()), p = await seite(c); await p.goto(url + '/#mehr'); await ruhig(p)
    for (const [was, antwort_] of [['Serverfehler', statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })], ['Sperrseite', statt(403)], ['zu viele Anfragen', statt(429, { fehler: 'fehler.zu_viele', meldung: 'Zu viele Versuche. Bitte kurz warten.' })]]) {
      await p.route(FREIGABEN, antwort_); await p.route(ZUGRIFFE, antwort_); await p.reload(); await zu(p, 'freigaben/essen')
      await antwort(p, was + ': nicht „nur du“', 'Das lässt sich gerade nicht laden'); await steht(p, was + ': der Fehler mit einem Weg weiter', '#sehen', 'Nochmal'); pruefen(!/Noch niemand|nur du\b/.test(await p.textContent('main')), was + ': Nichts sieht aus wie leer', await p.textContent('main'))
      if (was === 'Serverfehler') await zeigen(p, 'essen-gestoert')
      await zu(p, 'freigaben'); await antwort(p, was + ': auch die Übersicht', 'Das lässt sich gerade nicht laden'); await zu(p, 'freigaben/essen'); await p.waitForSelector('#sehen [data-nochmal]'); await p.unroute(FREIGABEN); await p.unroute(ZUGRIFFE); await p.click('#sehen [data-nochmal]'); await antwort(p, was + ': „Nochmal“ holt es', 'In der App nur du'); await fokus(p, was + ': auf der Überschrift des Abschnitts', '#sehen h2'); await zu(p, 'mehr')
    }
    // Nur diese Antwort kommt nicht durch: Auch das ist „ohne Verbindung“, und ändern lässt sich dann nichts
    await p.route(FREIGABEN, x => x.abort()); await p.reload(); await zu(p, 'freigaben/essen'); await antwort(p, 'Nicht zu erreichen, obwohl das Gerät Netz meldet', 'Das siehst du nur mit Netz'); await steht(p, 'Der Haken sagt, dass andere es noch sähen', '[data-festhalten]', 'bis du wieder Netz hast'); await p.unroute(FREIGABEN); await zu(p, 'mehr')
    // Schon Geladenes bleibt bei einem Fehler stehen, mit seiner Uhrzeit
    await zu(p, 'freigaben/essen'); await antwort(p, 'geladen', 'In der App nur du'); await p.route(FREIGABEN, statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await p.evaluate(() => dispatchEvent(new Event('online'))); await steht(p, 'Ein Fehler beim Auffrischen: Der letzte Stand bleibt', '#sehen', 'Stand von heute um '); await antwort(p, 'die Antwort auch', 'In der App nur du')
  })

  await teil('loeschen', async () => {
    await leeren(carla); const p = await seite(carla.kontext), abgeschickt = []; p.on('request', r => { const x = r.url().replace(/^.*\/api\/v1/, ''); if (['/abgleich', '/bereiche/daten/loeschen'].includes(x)) abgeschickt.push(x) })
    // Kennt der Server die Frage nicht, steht nichts da, auch kein Fehler
    await p.route(ZAEHLEN, statt(404, { fehler: 'fehler.unbekannt', meldung: 'Nicht gefunden.' })); await p.goto(url + '/#freigaben/essen'); await antwort(p, 'geladen', 'In der App nur du'); await ruhig(p); await fehlt(p, 'Die Zahl gibt es nicht: kein Löschen', '[data-loeschen]'); await fehlt(p, 'und kein Fehler', 'main .meldung')
    // Kommt die Zahl erst später, steht auch die Zeile da, ohne dass jemand die Seite verlässt
    await p.unroute(ZAEHLEN); await p.route(ZAEHLEN, statt(200, { eintraege: 3, seit: tag(-1) })); await p.evaluate(() => dispatchEvent(new Event('online'))); await steht(p, 'Nach dem nächsten Abgleich ist die Zahl da', '[data-loeschen]', 'Alle Einträge zu „Essen“ löschen'); await p.click('[data-loeschen]'); await steht(p, 'Ohne Angabe zu den Sicherungen steht keine Frist da', blatt, 'steht alles noch eine Weile.'); await blattZu(p)
    await p.unroute(ZAEHLEN); await p.route(ZAEHLEN, statt(200, { eintraege: 0, seit: null })); await zu(p, 'mehr'); await zu(p, 'freigaben/essen'); await antwort(p, 'geladen', 'In der App nur du'); await p.waitForTimeout(300); await fehlt(p, 'Nichts eingetragen: nichts zu löschen', '[data-loeschen]')
    const gefragt = []; await p.unroute(ZAEHLEN); await p.route(ZAEHLEN, r => { gefragt.push(r.request().postDataJSON()); return statt(200, { eintraege: 412, seit: tag(-83), sicherungen: 14 })(r) }); await zu(p, 'mehr'); await zu(p, 'freigaben/essen'); await p.click('[data-loeschen]'); gleich(gefragt[0], { bereich: 'essen' }, 'Gefragt ist nach diesem Bereich, nicht in der Adresse')
    await steht(p, 'Löschen: was verschwindet', blatt, 'Alle deine Einträge, Gruppen und Pausentage verschwinden'); await steht(p, 'was bleibt', blatt, 'Rezepte und eigene Lebensmittel bleiben'); await steht(p, 'und wo es noch steht, und wie lange', blatt, 'In den Sicherungen des Servers steht alles noch eine Weile: in den nächtlichen 14 Tage, in einzelnen länger.'); await zeigen(p, 'loeschen')
    const L = '**/api/v1/bereiche/daten/loeschen'; await p.route(L, statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await p.click('[data-ja]'); await steht(p, 'Ein Fehler steht im Blatt', blatt + ' .meldung-fehler', 'Interner Fehler.'); await p.unroute(L)
    await p.route(L, r => r.abort()); await p.click('[data-ja]'); await steht(p, 'Löschen kam nicht an: Es steht da', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(700); await steht(p, 'und bleibt', blatt + ' .meldung-fehler', 'Der Server hat nicht geantwortet.'); await p.unroute(L)
    let leer = false; await p.unroute(ZAEHLEN); await p.route(ZAEHLEN, r => statt(200, leer ? { eintraege: 0, seit: null } : { eintraege: 412, seit: tag(-83) })(r)); await p.route(L, r => { leer = true; return r.abort() }); await p.click('[data-ja]'); await streifen(p, 'Nur die Antwort fehlte: Der Stand sagt, dass alles gelöscht ist', 'Alle Einträge zu „Essen“ sind gelöscht'); await p.unroute(L)
    leer = false; await zu(p, 'mehr'); await zu(p, 'freigaben/essen'); await p.click('[data-loeschen]')
    abgeschickt.length = 0; await p.locator('[data-ja]').evaluate(e => { e.click(); e.click() }); await streifen(p, 'Gelöscht', 'Alle Einträge zu „Essen“ sind gelöscht'); await fehlt(p, 'Die Zeile ist weg', '[data-loeschen]'); await fokus(p, 'Fokus auf der Antwort', 'main h1')
    gleich([abgeschickt[0], abgeschickt.filter(x => x.includes('loeschen')).length], ['/abgleich', 1], 'Vorher geht hinaus, was noch auf dem Gerät wartet, und gelöscht wird einmal')
  })

  await teil('tastatur', async () => {
    await leeren(carla); await geben(carla, ben.id, { tage: 3 }); const p = await auf(carla, 'freigaben/essen', { viewport: { width: 390, height: 844 } }), taste = process.env.ENGINE === 'webkit' ? 'Alt+Tab' : 'Tab'; await antwort(p, 'bereit', 'Ben')
    const bisZu = async (wahl) => { for (let i = 0; i < 40; i++) { if (await p.evaluate(w => !!document.activeElement?.matches(w), wahl)) return true; await p.keyboard.press(taste) } return false }
    pruefen(await bisZu('[data-fuer-jemanden]'), 'Mit der Tastatur zur Zeile'); await p.keyboard.press('Enter'); await p.waitForSelector(blatt); pruefen(await bisZu('input[name=wer]'), 'ins Blatt'); await p.keyboard.press('Space'); pruefen(await bisZu('input[name=dauer]'), 'zur Dauer'); await p.keyboard.press('Space'); pruefen(await bisZu('[data-geben]'), 'zum Knopf'); await p.keyboard.press('Enter')
    await antwort(p, 'Freigegeben ohne Zeiger', 'Ben und Mia'); await fehlt(p, 'Niemand ist mehr zu wählen, die Zeile ist weg', '[data-fuer-jemanden]'); await fokus(p, 'nicht im Leeren, sondern auf der Überschrift', '#sehen h2')
  })
})
