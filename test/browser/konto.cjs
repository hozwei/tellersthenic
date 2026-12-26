// Browserprüfung von „Konto“ und „Nicht übernommen“: angemeldete Geräte abmelden, was am Konto zuletzt geschah, Anmeldung mit Passwort und über den
// Anmeldedienst, ohne Netz; Abgelehntes ansehen, noch einmal versuchen, verwerfen und zurückholen. Dazu beide Seiten in mehreren Größen, hell und dunkel.
// Haushalte und besonders Privates hat diese App noch nicht: Diese Wege prüft kern/test/browser/kerntest.cjs. Aufruf: konto.cjs <adresse> <ergebnis.json>;
// startet nichts selbst (rahmen.cjs).
const { randomUUID } = require('node:crypto')
const { messen, sammeln, rechnen } = require('./messen.cjs')

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'
const SITZUNGEN = '**/api/v1/ich/sitzungen', ZUGRIFFE = '**/api/v1/zugriffe', ABGLEICH = '**/api/v1/abgleich', INTERN = { fehler: 'fehler.intern', meldung: 'Interner Fehler.' }
const zeilen = '[data-sitzungen] .eintraege li', abmelden = '[data-sitzungen] .eintraege button', blatt = 'dialog[open]', eintraege = '[data-abgelehnt]'

require('./rahmen.cjs').lauf('Konto', async ({ url, ZONE, STUNDE, LEER, ruf, pruefen, gleich, geraet, seite, bild, zu, bis, steht, fehlt, fokus, ruhig, blattZu, statt, gesendet, felder, lesen, admin, konto, teil, einstiegWeg, totp }) => {
  const chef = await admin()
  /** Dasselbe Konto an einem weiteren Gerät. */
  const weiteres = async (k, userAgent, code) => { const c = await geraet(undefined, { userAgent }); await ruf(c, url, 'POST', '/anmeldung', { name: k.name, passwort: k.passwort }); await ruf(c, url, 'POST', '/anmeldung/code', { code: k.codes[code] }); return c }
  const text = (p, wo) => p.evaluate(w => [...document.querySelectorAll(w)].map(e => e.innerText.replace(/\u00a0/g, ' ').replace(/\s*\n\s*/g, ' | ').trim()), wo)
  /** Legt Abgelehntes in den Speicher des Geräts, wie es nach einer Antwort des Servers dort liegt, und lädt die Seite neu. */
  const ablegen = async (p, k, liste) => {
    await p.evaluate(async ([id, liste]) => { const [{ name }] = await indexedDB.databases(); await new Promise((ok, f) => { const r = indexedDB.open(name); r.onerror = f; r.onsuccess = () => {
      const t = r.result.transaction(['abgelehnt', 'meta'], 'readwrite'); t.onerror = f; t.oncomplete = () => { r.result.close(); ok() }; t.objectStore('meta').put({ k: 'nr', w: 2000 })
      liste.forEach((x, i) => t.objectStore('abgelehnt').put({ nr: 900 + i, id, strom: 'ich:' + id, haushalt_id: null, haushalt: null, version: null, geaendert_geraet: '2026-12-23T18:10:00.000Z', geloescht: false, erstellt_von: null, zeit: '2026-12-23T18:12:00.000Z', ...x }))
    } }) }, [k.id, liste]); await p.reload()
  }
  const PROFIL = (daten, mehr = {}) => ({ tabelle: 'profil', daten: { ...LEER, ...daten }, fehler: 'abgleich.schema', ...mehr }), BEREICH = { tabelle: 'bereich_einstellung', id: randomUUID(), daten: { bereich: 'essen', an: false, seit: null }, version: 3, fehler: 'abgleich.entfernt' }
  /** Eine Seite dieses Kontos mit drei abgelehnten Einträgen. */
  const mitAbgelehntem = async (name, liste = [PROFIL({ groesse_cm: 181 }), BEREICH, PROFIL({ geburtsjahr: 1980 }, { fehler: 'abgleich.grenze' })], mehr = {}) => {
    const k = await konto(name), p = await seite(Object.keys(mehr).length ? await geraet(await k.kontext.storageState(), mehr) : k.kontext); await p.goto(url + '/#nicht-uebernommen'); await steht(p, 'Nicht übernommen, leer: Die Frage hat eine Antwort', 'h1', 'Nein, nichts'); await ruhig(p)
    if (liste.length) { await ablegen(p, k, liste); await p.waitForSelector(eintraege) }
    return { k, p }
  }

  await teil('geraete', async () => {
    const k = await konto('carla'); await weiteres(k, FIREFOX, 0); await weiteres(k, IPAD, 1); await weiteres(k, FIREFOX, 2)
    const p = await seite(k.kontext), geschickt = []; p.on('request', r => { if (/sitzungen\/./.test(r.url())) geschickt.push(r.method()) }); await p.goto(url + '/#konto'); await p.waitForSelector(zeilen)
    const da = await text(p, zeilen); gleich([da.length, /^\S.* \| dieses Gerät · mit Passwort$/.test(da[0]), da.slice(1).every(x => /^(Firefox · Windows|Safari · iPad) \| zuletzt heute, \d\d:\d\d · mit Passwort \| Gerät abmelden$/.test(x))], [4, true, true], 'Dieses Gerät zuerst und ohne Knopf, dann jedes andere mit Namen und wann zuletzt'); await bild(p, 'konto-geraete')
    gleich(await p.locator(abmelden).first().getAttribute('aria-label'), 'Gerät abmelden, ' + da[1].split(' | ')[0], 'Vorlesehilfen nennen, welches Gerät der Knopf abmeldet')
    // Fehler: Die Zeile bleibt, der Satz steht im selben Abschnitt; zweimal getippt geht es einmal hinaus
    await p.route(SITZUNGEN + '/*', async (r) => { await p.waitForTimeout(150); await statt(500, INTERN)(r) }); await p.locator(abmelden).first().dblclick(); await steht(p, 'Abmelden gescheitert: Der Satz steht bei den Geräten', '[data-sitzungen] .meldung-fehler', 'Interner Fehler.'); gleich([geschickt.splice(0), (await text(p, zeilen)).length], [['DELETE'], 4], 'Ein Tipp, eine Anfrage, und das Gerät steht noch da')
    // Gelungen, aber die Liste kommt nicht nach: Das Gerät ist trotzdem weg
    await p.unroute(SITZUNGEN + '/*'); await p.route(SITZUNGEN, statt(500, INTERN)); await p.locator(abmelden).first().focus(); await p.keyboard.press('Enter'); await bis(p, 'Abgemeldet: Es verschwindet, auch wenn die neue Liste nicht kommt', w => document.querySelectorAll(w).length === 3, zeilen); await fokus(p, 'nach dem Abmelden auf dem nächsten Gerät', abmelden)
    await steht(p, 'und die Seite sagt, dass sich die Liste nicht laden ließ', '[data-sitzungen] .meldung-fehler', 'Interner Fehler.'); await p.unroute(SITZUNGEN)
    // Ein anderes Gerät war schneller, während die Anfrage läuft: Davor könnte die Liste es schon wissen
    await p.route(SITZUNGEN + '/*', async (r) => { await ruf(k.kontext, url, 'DELETE', '/ich/sitzungen/' + r.request().url().split('/').pop()); await r.continue() }); await p.locator(abmelden).first().click()
    await bis(p, 'Die Sitzung war schon zu Ende: Sie verschwindet ohne Fehler', w => document.querySelectorAll(w).length === 2 && !document.querySelector('[data-sitzungen] .meldung-fehler'), zeilen); await bis(p, '„Alle anderen Geräte abmelden“ steht erst ab zwei anderen da', () => !document.querySelector('[data-sitzungen] > .nebenknopf')); await p.unroute(SITZUNGEN + '/*')
    await p.locator(abmelden).click(); await bis(p, 'Das letzte andere ist weg', w => document.querySelectorAll(w).length === 1, zeilen); await fokus(p, 'danach auf der Überschrift der Geräte', '[data-sitzungen] h2', 'Angemeldete Geräte')
    await weiteres(k, IPAD, 3); await weiteres(k, FIREFOX, 4); await zu(p, 'mehr'); await zu(p, 'konto'); await p.waitForSelector('[data-sitzungen] > .nebenknopf'); await p.click('[data-sitzungen] > .nebenknopf'); await bis(p, 'Alle anderen abgemeldet: Dieses bleibt', w => document.querySelectorAll(w).length === 1, zeilen); gleich((await ruf(k.kontext, url, 'GET', '/ich/sitzungen')).length, 1, 'auch beim Server'); await fokus(p, 'danach auf der Überschrift', '[data-sitzungen] h2')
    gleich([await p.locator('[data-privat]').count(), await p.locator('h1').textContent()], [0, 'carla'], 'Ohne besonders Privates in der App steht der Abschnitt nicht da'); await steht(p, 'Mit Passwort: was Admins können', 'main', 'Sie können aber dein Passwort zurücksetzen und sich als du anmelden. Das steht dann unter „Zuletzt an deinem Konto“.')
  })

  await teil('offen', async () => {
    // Die Seite bleibt offen, während anderswo etwas geschieht: Nach dem nächsten Abgleich stimmt sie
    const k = await konto('karla'), p = await seite(k.kontext), stoss = (s) => s.evaluate(() => dispatchEvent(new Event('online'))), nur = (was, n) => bis(p, was, ([w, n]) => document.querySelectorAll(w).length === n, [zeilen, n]); await p.goto(url + '/#konto'); await p.waitForSelector(zeilen); await ruhig(p)
    await weiteres(k, EDGE, 0); await stoss(p); await steht(p, 'Ein neues Gerät steht da, ohne die Seite zu verlassen, mit dem Namen seines Browsers', zeilen, 'Edge · Windows'); await bis(p, 'und unter „Zuletzt“ auch', () => document.querySelectorAll('[data-zuletzt] li').length === 2); await steht(p, 'Der dort benutzte Wiederherstellungscode zählt nicht mehr', '[data-totp]', 'Noch 9 Wiederherstellungscodes.')
    await p.route(SITZUNGEN + '/*', async (r) => { await p.waitForTimeout(400); await r.continue() }); await p.click(abmelden); await bis(p, 'Solange es abgemeldet wird, sagt es der Knopf', w => document.querySelector(w)?.getAttribute('aria-busy') === 'true', abmelden); await nur('dann ist es weg', 1)
    // Ein neues Passwort meldet alle anderen ab. Das steht da, auch wenn die neue Liste nicht kommt
    await weiteres(k, FIREFOX, 1); await stoss(p); await nur('Wieder ein anderes', 2); await p.route(SITZUNGEN, statt(500, INTERN)); await p.getByRole('button', { name: 'Passwort ändern' }).click(); for (const [i, w] of [k.passwort, 'Neues-Passwort-9', 'Neues-Passwort-9'].entries()) await felder(p).nth(i).fill(w); await p.click('button[form=passwort]'); k.passwort = 'Neues-Passwort-9'
    await steht(p, 'Neues Passwort', '.streifen', 'Passwort gespeichert.'); await nur('Danach steht nur noch dieses Gerät da', 1); await p.unroute(SITZUNGEN); gleich((await ruf(k.kontext, url, 'GET', '/ich/sitzungen')).length, 1, 'wie beim Server')
    await weiteres(k, FIREFOX, 2); await stoss(p); await nur('Noch eines', 2); await p.click('[data-totp]'); await p.getByRole('button', { name: 'Neu einrichten' }).click(); await felder(p).fill(k.passwort); await p.click('button[form=totp]'); await p.fill('#totp input[inputmode=numeric]', totp(await p.textContent('.schluessel'))); await p.click('button[form=totp]'); await p.waitForSelector('.codes'); await p.click(blatt + ' .hauptknopf')
    await nur('Ein neuer zweiter Faktor meldet sie ebenso ab', 1)
    // Verwaltung: Konten, die ein anderer Admin anlegt, und was deren Personen einrichten
    const s = await seite(chef); await s.goto(url + '/#benutzer'); await s.waitForSelector('[data-benutzer=karla]'); const { benutzer } = await ruf(chef, url, 'POST', '/benutzer', { name: 'levi', anzeigename: 'levi' }); await stoss(s); await steht(s, 'Benutzer: Ein neues Konto steht nach dem nächsten Abgleich da', '[data-benutzer=levi]', 'ohne zweiten Faktor'); await ruf(chef, url, 'DELETE', '/benutzer/' + benutzer.id)
    // Ein Konto löschen verspricht nicht mehr, als geschieht
    await s.click('[data-benutzer=karla]'); await s.locator('dialog[open] .gefahr').first().click(); await steht(s, 'Konto löschen: Die Frage sagt, was bleibt', '.blatt-frage', 'Was karla für sich eingetragen hat, verschwindet aus der App. Rezepte und Lebensmittel, die andere mitnutzen, bleiben ohne Namen im Haushalt. In den Sicherungen des Servers steht alles noch eine Weile.'); await s.keyboard.press('Escape'); await s.keyboard.press('Escape'); await blattZu(s)
    await zu(s, 'sicherungen'); await ruf(chef, url, 'POST', '/sicherungen'); await stoss(s); await bis(s, 'Sicherungen: Eine neue ebenso', () => document.querySelectorAll('.eintraege li').length === 1); await s.close()
  })

  await teil('zuletzt', async () => {
    const k = await konto('dora'), p = await seite(k.kontext), z = '[data-zuletzt] li', vor = (tage, uhr) => { const tag = new Date(Date.now() - tage * 24 * STUNDE).toLocaleDateString('sv', { timeZone: ZONE }); return new Date(`${tag}T${uhr}:00${new Date(tag + 'T12:00:00Z').toLocaleString('en', { timeZone: ZONE, timeZoneName: 'longOffset' }).match(/[+-]\d\d:\d\d/)[0]}`).toISOString() }
    await p.goto(url + '/#konto'); await steht(p, 'Die erste Anmeldung steht da, vom Server', z, 'Neue Anmeldung'); await steht(p, 'mit Uhrzeit', z, 'heute, ')
    const e = [['anmeldung.neu', null, vor(1, '22:14')], ['passwort.zurueckgesetzt', 'Jonas', vor(3, '09:00')], ['totp.zurueckgesetzt', 'Befehl im Container', vor(4, '09:00')], ['noch.unbekannt', null, vor(5, '09:00')], ['freigabe.neu', null, vor(6, '09:00')], ['schluessel.neu', null, vor(7, '09:00')], ['anmeldung.neu', null, vor(400, '09:00')]].map(([art, von, am]) => ({ art, von, am }))
    await p.route(ZUGRIFFE, statt(200, { zugriffe: [], ereignisse: e })); await zu(p, 'mehr'); await zu(p, 'konto'); await p.waitForSelector('[data-aeltere]'); const da = await text(p, z), TAG = '\\d+\\. [A-Zä]+[a-zä]+( \\d{4})?'
    const soll = ['Neue Anmeldung \\| gestern, 22:14', 'Passwort zurückgesetzt \\| Von Jonas \\| ' + TAG, 'Zweiter Faktor zurückgesetzt \\| Direkt am Server \\| ' + TAG, 'Änderung an deinem Konto \\| ' + TAG, 'Neue Freigabe \\| ' + TAG, 'Ältere \\| 2']
    gleich(da.map((x, i) => new RegExp('^' + soll[i] + '$').test(x)), soll.map(() => true), 'Was, von wem und wann, das Neueste zuerst; mehr als fünf stehen hinter „Ältere“: ' + da.join(' ## '))
    await p.click('[data-aeltere]'); await p.waitForSelector(blatt); gleich([await p.locator(blatt + ' li').count(), new RegExp('Neue Verbindung').test(await p.textContent(blatt))], [7, true], '„Ältere“ zeigt alle'); await bild(p, 'konto-aeltere'); await blattZu(p); await fokus(p, 'nach dem Blatt wieder auf „Ältere“', '[data-aeltere]')
    for (const [name, antwort, satz] of [['Fehler des Servers', statt(500, INTERN), 'Interner Fehler.'], ['Sperrseite', statt(403), 'Der Server antwortet gerade nicht richtig'], ['zu viele Anfragen', statt(429, { fehler: 'fehler.zu_viele', meldung: 'Zu viele Anfragen.' }), 'Zu viele Anfragen.']]) { await p.unroute(ZUGRIFFE); await p.route(ZUGRIFFE, antwort); await zu(p, 'mehr'); await zu(p, 'konto'); await steht(p, `Nicht geladen (${name}) sieht nicht aus wie „nichts“`, '[data-zuletzt] .meldung', satz); gleich((await p.textContent('[data-zuletzt]')).includes('Noch nichts'), false, name + ': auch nicht daneben') }
    await p.unroute(ZUGRIFFE); await p.route(ZUGRIFFE, statt(200, { zugriffe: [], ereignisse: [] })); await zu(p, 'mehr'); await zu(p, 'konto'); await steht(p, 'Leer ist leer', '[data-zuletzt]', 'Noch nichts.')
  })

  await teil('anbieter', async () => {
    const c = await geraet(), p = await seite(c); await p.goto(url); await p.click('a[href="/api/v1/oidc/start"]'); await p.waitForSelector('#weiter, [data-kachel], [data-ueberspringen]'); if (await p.locator('#weiter').count()) await p.click('#weiter'); await einstiegWeg(p)
    const { anbieter } = await ruf(c, url, 'GET', '/ich'); pruefen(!!anbieter, 'Der Server nennt den Anmeldedienst', anbieter); await zu(p, 'konto'); await p.waitForSelector(zeilen)
    await steht(p, 'Über den Anmeldedienst: Passwort und zweiter Faktor sind dort', 'main', `Du meldest dich über ${anbieter} an. Passwort und zweiten Faktor änderst du dort.`); gleich([await p.locator('[data-totp]').count(), /Passwort ändern/.test(await p.textContent('main'))], [0, false], 'Zeilen dafür gibt es hier nicht')
    gleich(/ \| dieses Gerät · über (.*)$/.exec((await text(p, zeilen))[0])?.[1], anbieter, 'Das Gerät nennt den Dienst'); await steht(p, 'Was dessen Admins können', 'main', `Wer die ${anbieter} verwaltet, kann sich aber als du anmelden. Ein neues Gerät steht dann unter „Zuletzt an deinem Konto“.`); await bild(p, 'konto-anbieter')
  })

  await teil('ohne-netz', async () => {
    const k = await konto('emma'), p = await seite(k.kontext); await p.goto(url + '/#konto'); await p.waitForSelector(zeilen); await ruhig(p); await k.kontext.setOffline(true)
    await steht(p, 'Ohne Netz: Geräte', '[data-sitzungen] .meldung-netz', 'Ansehen und Abmelden geht nur mit Netz.'); await steht(p, 'Ohne Netz: was am Konto geschah', '[data-zuletzt] .meldung-netz', 'Ansehen geht nur mit Netz.'); gleich([await p.locator(abmelden).count(), await p.locator('main [data-abmelden]').count()], [0, 1], 'Andere abmelden geht nicht, sich selbst schon'); await bild(p, 'konto-ohne-netz')
    await k.kontext.setOffline(false); await p.waitForSelector(zeilen); await fehlt(p, 'Ist das Netz wieder da, stehen die Geräte von selbst da', '.meldung-netz')
    await p.click('main [data-abmelden]'); await p.waitForSelector('#anmelden'); pruefen(true, 'Abmelden führt zur Anmeldeseite')
  })

  await teil('leer', async () => {
    const { p } = await mitAbgelehntem('frida', []); await steht(p, 'Wann etwas hier landet', 'main', 'Du hast für eine Person eingetragen, die dir das nicht mehr erlaubt.'); await bild(p, 'nicht-leer')
    await p.click('[data-abgleich-zeile]'); await steht(p, '„Abgleich“ öffnet sich gleich hier', blatt, 'Noch nicht gesendet'); await blattZu(p); await fokus(p, 'nach dem Blatt wieder auf der Zeile', '[data-abgleich-zeile]')
    gleich(await p.locator('.fussleiste [aria-current]').getAttribute('href'), '#mehr', 'Der Menüpunkt ist „Mehr“'); await zu(p, 'mehr'); await zu(p, 'nicht-uebernommen'); await steht(p, 'Noch einmal geöffnet', 'h1', 'Nein, nichts'); await fokus(p, 'Die Überschrift hat ihn, auch wenn die Einträge erst danach gelesen sind', 'h1', 'Nein, nichts')
  })

  await teil('entscheiden', async () => {
    const { k, p } = await mitAbgelehntem('greta'); await ruhig(p); gleich(await text(p, eintraege), ['Größe 181 cm, Zeitzone Europe/Berlin | Angaben · So lässt sich der Eintrag nicht speichern', 'Essen aus | Was festgehalten wird · Inzwischen endgültig gelöscht', 'Geburtsjahr 1980, Zeitzone Europe/Berlin | Angaben · Mehr Einträge dieser Art passen nicht. Lösche zuerst etwas'], 'Jeder mit Inhalt, Art und Grund')
    await steht(p, 'Die Zahl steht oben', '.frage', '3 Einträge wurden nicht übernommen'); await bild(p, 'nicht-liste')
    // Das Blatt: Werte einzeln, wann, was geht
    await p.locator(eintraege).first().click(); await p.waitForSelector(blatt); gleich([(await text(p, blatt + ' dl > div')).slice(0, 2), await text(p, blatt + ' .blatt-fuss button')], [['Größe | 181 cm', 'Zeitzone | Europe/Berlin'], ['Verwerfen', 'Noch einmal versuchen']], 'Das Blatt zeigt die Werte und was geht'); await steht(p, 'und wann es eingetragen wurde', blatt, 'Mi., 23. Dezember'); await bild(p, 'nicht-blatt')
    await blattZu(p); await fokus(p, 'Schließen ohne Entscheidung: zurück auf der Zeile', '[data-abgelehnt="900"]'); gleich(await p.locator(eintraege).count(), 3, 'und nichts ist weg')
    // Verwerfen gilt sofort, der Fokus geht zum nächsten, „Rückgängig“ führt zurück
    await p.keyboard.press('Enter'); await p.click('[data-verwerfen]'); await steht(p, 'Verworfen: Der Streifen sagt es', '.streifen', '„Größe 181 cm, Zeitzone Europe/Berlin“ verworfen'); await bis(p, 'Der Eintrag ist weg', w => document.querySelectorAll(w).length === 2 && !document.querySelector('dialog[open]'), eintraege); await fokus(p, 'nach dem Verwerfen auf dem nächsten Eintrag', '[data-abgelehnt="901"]')
    await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(300); await ruhig(p); await p.click('.streifen .textknopf'); await bis(p, '„Rückgängig“ holt ihn zurück, auch nach einem Abgleich', w => document.querySelectorAll(w).length === 3, eintraege); await fokus(p, 'danach auf dem Zurückgeholten', '[data-abgelehnt="900"]')
    // Ohne Netz noch einmal versuchen: liegt im Korb und kommt danach an
    await k.kontext.setOffline(true); await p.locator(eintraege).first().click(); await p.click(blatt + ' .hauptknopf'); await steht(p, 'Noch einmal versuchen geht ohne Netz', '.streifen', 'geht noch einmal an den Server'); await bis(p, 'und wartet auf dem Gerät', () => document.documentElement.dataset.offen === '1'); gleich(await p.locator(eintraege).count(), 2, 'Hier steht er nicht mehr')
    // Für dieselbe Zeile wartet nun etwas: Der andere geht erst danach
    await p.locator('[data-abgelehnt="902"]').click(); await p.click(blatt + ' .hauptknopf'); await steht(p, 'Eine neuere Änderung wartet noch: Das Blatt sagt es', blatt + ' .meldung-fehler', 'Eine neuere Änderung daran ist noch nicht übertragen.'); gleich(await p.locator(eintraege).count(), 2, 'und der Eintrag bleibt'); await blattZu(p)
    await k.kontext.setOffline(false); await p.evaluate(() => dispatchEvent(new Event('online'))); await ruhig(p); const s = (await lesen(k, 'profil'))[0]; gleich(s.daten.groesse_cm, 181, 'Mit Netz kommt er an')
    // Wieder anlegen, dann der letzte: danach steht die leere Seite da
    await p.locator('[data-abgelehnt="901"]').click(); await steht(p, 'Endgültig gelöscht: Es lässt sich wieder anlegen', blatt + ' .hauptknopf', 'Wieder anlegen'); await p.click(blatt + ' .hauptknopf'); await bis(p, 'Wieder angelegt', w => document.querySelectorAll(w).length === 1, eintraege); await ruhig(p); await steht(p, 'Einer steht in der Einzahl', '.frage', '1 Eintrag wurde nicht übernommen')
    await p.waitForTimeout(1700); await ruhig(p); gleich((await lesen(k, 'bereich_einstellung')).map(x => x.daten.an), [false], 'und es ist beim Server'); await p.locator(eintraege).click(); await p.click('[data-verwerfen]'); await steht(p, 'Der letzte verworfen: nichts mehr zu entscheiden', 'h1', 'Nein, nichts'); await fokus(p, 'dann auf der Überschrift der Seite', 'h1', 'Nein, nichts')
    await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ geht auch von dort', 'h1', 'Was soll damit passieren?'); await fokus(p, 'auf dem Zurückgeholten', '[data-abgelehnt="902"]')
  })

  await teil('gestoert', async () => {
    const { k, p } = await mitAbgelehntem('hanna'), q = await seite(k.kontext); await q.addInitScript(() => { delete globalThis.BroadcastChannel }); await q.goto(url + '/#nicht-uebernommen'); await q.waitForSelector(eintraege); await ruhig(p)
    // Ein anderes Fenster war schneller, eines mit einer älteren Fassung der App: Es meldet nichts
    await p.bringToFront(); await p.locator(eintraege).first().click(); await p.waitForSelector(blatt); await q.locator(eintraege).first().click(); await q.click('[data-verwerfen]'); await bis(q, 'Im anderen Fenster verworfen', w => document.querySelectorAll(w).length === 2, eintraege)
    await p.click(blatt + ' .hauptknopf'); await bis(p, 'Schon entschieden: Das Blatt schließt sich, und die Liste stimmt', w => document.querySelectorAll(w).length === 2 && !document.querySelector('dialog[open]'), eintraege); await q.close()
    // Sonst merkt es die offene Seite von selbst, ohne den Kanal beim Zurückkommen
    const r = await seite(k.kontext); await r.goto(url + '/#nicht-uebernommen'); await r.locator(eintraege).first().click(); await r.click('[data-verwerfen]'); await bis(p, 'In einem anderen Fenster verworfen: Hier verschwindet es auch', w => document.querySelectorAll(w).length === 1, eintraege); await r.click('.streifen .textknopf'); await bis(p, 'und kommt mit „Rückgängig“ zurück', w => document.querySelectorAll(w).length === 2, eintraege); await r.close()
    const still = (nr, weg) => p.evaluate(async ([nr, weg]) => { const [{ name }] = await indexedDB.databases(); await new Promise(ok => { indexedDB.open(name).onsuccess = (e) => { const d = e.target.result, t = d.transaction(['abgelehnt'], 'readwrite'), a = t.objectStore('abgelehnt'); if (weg) a.delete(nr); else a.getAll().onsuccess = (x) => a.put({ ...x.target.result[0], nr }); t.oncomplete = () => { d.close(); ok() } } }) }, [nr, weg])
    await still(990); await p.waitForTimeout(100); gleich(await p.locator(eintraege).count(), 2, 'Niemand hat etwas gemeldet'); await p.evaluate(() => dispatchEvent(new Event('focus'))); await bis(p, 'beim Zurückkommen steht es da', w => document.querySelectorAll(w).length === 3, eintraege); await still(990, true); await p.evaluate(() => dispatchEvent(new Event('focus'))); await bis(p, 'ebenso, was fehlt', w => document.querySelectorAll(w).length === 2, eintraege)
    // Das Gerät kann nicht schreiben, danach nicht lesen
    const kaputt = (was) => p.evaluate(w => { const o = IDBObjectStore.prototype; globalThis.echt ??= { getAll: o.getAll, delete: o.delete, put: o.put }; for (const f of ['getAll', 'delete', 'put']) o[f] = function (...a) { if (f === w && this.name === 'abgelehnt') throw new Error('gestört'); return echt[f].apply(this, a) } }, was)
    await kaputt('delete'); await p.locator(eintraege).first().click(); await p.click('[data-verwerfen]'); await steht(p, 'Verwerfen gescheitert: Der Satz steht im Blatt', blatt + ' .meldung-fehler', 'Auf diesem Gerät konnte nicht gespeichert werden'); await kaputt(null); await blattZu(p); gleich(await p.locator(eintraege).count(), 2, 'und der Eintrag ist noch da')
    await p.locator(eintraege).first().click(); await p.click('[data-verwerfen]'); await bis(p, 'verworfen', w => document.querySelectorAll(w).length === 1, eintraege); await kaputt('put'); await p.click('.streifen .textknopf'); await steht(p, '„Rückgängig“ scheitert am Speicher: Der Streifen sagt es', '.streifen', 'Auf diesem Gerät konnte nicht gespeichert werden'); await kaputt(null)
    await kaputt('getAll'); await zu(p, 'mehr'); await zu(p, 'nicht-uebernommen'); await steht(p, 'Nicht lesbar ist nicht „nichts“', 'h1', 'Das lässt sich gerade nicht feststellen'); await kaputt(null); await p.click('.daumen .hauptknopf'); await p.waitForSelector(eintraege); pruefen(true, '„Nochmal“ liest es')
  })

  await teil('abgelehnt', async () => {
    // Vom Server bis auf die Seite: Er nimmt die Zeitzone nicht an, die das neue Gerät still setzt
    const k = await konto('ida'), p = await seite(k.kontext), [zeile] = await lesen(k, 'profil')
    await p.route(ABGLEICH, async (r) => { const b = r.request().postDataJSON(), { aenderungen, anfrage, ...rest } = b; if (!aenderungen.length) return r.continue(); const a = await r.fetch({ postData: JSON.stringify({ ...rest, aenderungen: [] }) }); await r.fulfill({ response: a, json: { ...(await a.json()), ergebnisse: aenderungen.map(e => ({ tabelle: e.tabelle, id: e.id, status: 'abgelehnt', fehler: 'abgleich.schema', zeile })) } }) })
    await p.goto(url + '/#nicht-uebernommen'); await p.waitForSelector(eintraege); gleich(await text(p, eintraege), ['Zeitzone Europe/Berlin | Angaben · So lässt sich der Eintrag nicht speichern'], 'Lehnt der Server etwas ab, steht es gleich da'); await p.unroute(ABGLEICH)
    // Beim Abmelden fragt die App
    await zu(p, 'konto'); await p.click('main [data-abmelden]'); await steht(p, 'Abmelden fragt, solange hier etwas liegt', blatt, 'noch nicht übertragen'); await p.click('[data-nein]'); await zu(p, 'nicht-uebernommen'); await p.waitForSelector(eintraege); pruefen(true, 'Abbrechen lässt es liegen')
  })

  await teil('masse', async () => {
    const pruefer = await seite(await geraet()), GROESSEN = [['handy', 390, 844, 1], ['schmal', 320, 568, 1], ['schmal-200', 320, 568, 2], ['quer', 812, 375, 1], ['rechner', 1440, 900, 1], ['rechner-200', 1440, 900, 2]], k = await konto('jana'); await weiteres(k, FIREFOX, 0); await weiteres(k, IPAD, 1)
    const LANG = PROFIL({ geburtsjahr: 1980, volljaehrig: true, groesse_cm: 181, geschlecht: 'm' }, { fehler: 'haushalt.kein_mitglied', haushalt_id: randomUUID(), haushalt: 'Ferienhaus' }), ruhe = (p) => p.evaluate(() => new Promise(f => requestAnimationFrame(() => setTimeout(f, 120))))
    for (const farbe of ['dark', 'light']) {
      const p = await seite(await geraet(await k.kontext.storageState(), { bypassCSP: true, colorScheme: farbe })); await p.goto(url + '/#konto'); await p.waitForSelector(zeilen); await ruhig(p)
      const SEITEN = [['konto', 'konto', zeilen], ['leer', 'nicht-uebernommen', '[data-abgleich-zeile]'], ['liste', 'nicht-uebernommen', eintraege], ['blatt', 'nicht-uebernommen', eintraege, eintraege]]
      for (const [name, hash, da, klick] of SEITEN) {
        if (name === 'liste') { await ablegen(p, k, [LANG, BEREICH, PROFIL({ groesse_cm: 181 })]) }
        await zu(p, hash); await p.waitForSelector(da); if (klick) { await p.locator(klick).first().click(); await p.waitForSelector(blatt) }
        for (const [gr, width, height, schrift] of GROESSEN) {
          if (farbe === 'light' && !['handy', 'rechner'].includes(gr)) continue
          await p.setViewportSize({ width, height }); await p.evaluate(n => { let s = document.getElementById('schrift'); if (!s) { s = document.createElement('style'); s.id = 'schrift'; document.documentElement.append(s) } s.textContent = `html{font-size:${n * 100}%!important}` }, schrift); await ruhe(p)
          const m = await p.evaluate(messen), wo = `${name}, ${gr}, ${farbe === 'dark' ? 'dunkel' : 'hell'}`
          // Mit doppelter Schrift füllt ein Blatt das ganze schmale Fenster: Zum Knopf rollt man
          pruefen(!m.eng.length && !m.klein.length && !m.raus.length && m.haupt.length <= 1 && (klick && schrift > 1 ? m.erreichbar : m.anfang && m.ende), wo + ': Raster', m); await bild(p, `masse-${name}-${gr}-${farbe}`)
          if (schrift > 1) continue
          const lang = await p.evaluate(() => Math.max(0, ...[...(document.querySelector('dialog[open]') || document).querySelectorAll('.blatt-inhalt, .seite, .weiteres')].map(e => e.scrollHeight - e.clientHeight))); await p.setViewportSize({ width, height: Math.min(height + lang, 5000) }); await ruhe(p); if (lang) await bild(p, `masse-${name}-${gr}-${farbe}-lang`)
          const liste = await p.evaluate(sammeln), stil = await p.addStyleTag({ content: '*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important }' }), png = (await p.screenshot()).toString('base64'); await stil.evaluate(e => e.remove())
          const r = await pruefer.evaluate(rechnen, { png, liste, skala: 1 }); pruefen(r.length > 5 && r.every(x => x.v >= x.soll), wo + ': Kontrast', r.filter(x => x.v < x.soll).slice(0, 5))
        }
        await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => document.getElementById('schrift')?.remove()); if (klick) await blattZu(p)
      }
    }
  })
})
