// Browserprüfung des Verhaltens: was die App sagt und tut, wenn etwas nicht glatt läuft (überstimmte und aufgehaltene Einträge, gestörter Server, kein Netz,
// beendete Sitzung), wo der Fokus steht und was welche Person sieht. Aussehen und Raster prüft oberflaeche.cjs. Aufruf: verhalten.cjs <adresse> <ergebnis.json>;
// startet nichts selbst (rahmen.cjs).
const { randomUUID } = require('node:crypto')

const JAHR = Number(new Date().toLocaleDateString('sv', { timeZone: 'Europe/Berlin' }).slice(0, 4)), ABGLEICH = '**/api/v1/abgleich', KONFLIKTE = '**/api/v1/ich/konflikte', GESEHEN = '**/api/v1/ich/konflikte/gesehen'

require('./rahmen.cjs').lauf('Verhalten', async ({ url, ausgabe, browser, STUNDE, ZONE, LEER, totp, ruf, pruefen, gleich, geraet, seite, zu, bis, steht, fehlt, fokus, binnen, ruhig, blattZu, statt, gesendet, felder, schicken, lesen, admin, konto, teil }) => {
  const zeileAbgleich = '[data-abgleich-zeile]', blatt = 'dialog[open]'
  const blattAuf = async (p) => { await p.click(zeileAbgleich); await p.waitForSelector(blatt) }
  /** Zwei Geräte ändern das Profil: Die ältere Fassung (Größe 181) kommt nach der neueren an und unterliegt. */
  const ueberstimmen = async (k) => { const [z] = await lesen(k, 'profil'); await schicken(k, 'profil', k.id, { ...LEER, geburtsjahr: 1980 }, { basis: z.version }); return schicken(k, 'profil', k.id, { ...LEER, groesse_cm: 181 }, { basis: z.version, vor: STUNDE }) }

  // Der erste Admin, von Hand durch jede Pflichtseite: Jede neue Seite gibt den Fokus ihrer Überschrift
  const chef = await admin(await geraet()); chef.setDefaultTimeout(20000)
  const p = await seite(chef)
  await p.goto(url); await p.waitForSelector('#anmelden'); await fokus(p, 'die erste Seite nach dem Öffnen nimmt ihn nicht', 'body')
  await fehlt(p, 'Beim ersten Öffnen steht kein Grund auf der Anmeldeseite', '[data-abgelaufen]')
  await p.fill('input[autocomplete=username]', 'chef'); await felder(p).fill('Start-Passwort-1'); await p.click('button[form=anmelden]')
  await p.waitForSelector('#passwort'); await fokus(p, 'eigenes Passwort', 'h1', 'Eigenes Passwort')
  const oben = await felder(p).first().boundingBox()
  await felder(p).nth(0).fill('Eigenes-Passwort-2'); await felder(p).nth(1).fill('Eigenes-Passwort-3'); await p.click('button[form=passwort]'); await p.waitForSelector('.meldung-fehler')
  gleich([await felder(p).count(), (await felder(p).first().boundingBox()).y], [2, oben.y], 'Vertippt beim Wiederholen: Es kommt kein Feld dazu, und keines verschiebt sich')
  for (const i of [0, 1]) await felder(p).nth(i).fill('Passwort-von-chef')
  await p.click('button[form=passwort]'); await steht(p, 'Das neue Passwort enthält den eigenen Namen: Der Server lehnt es ab', '.meldung-fehler', 'Das Passwort darf weder den Namen'); gleich([await felder(p).count(), (await felder(p).first().boundingBox()).y], [2, oben.y], 'Auch dann kommt kein Feld dazu')
  await p.route('**/api/v1/ich/passwort', statt(400, { fehler: 'passwort.alt_falsch', meldung: 'Das bisherige Passwort stimmt nicht.' }))
  for (const i of [0, 1]) await felder(p).nth(i).fill('Eigenes-Passwort-2')
  await p.click('button[form=passwort]'); await steht(p, 'Lehnt der Server das bisherige Passwort ab, fragt die Seite danach', '#passwort', 'Bisheriges Passwort')
  await p.unroute('**/api/v1/ich/passwort'); await p.click('button[form=passwort]')
  await p.waitForSelector('.qr'); await fokus(p, 'zweiter Faktor', 'h1', 'Zweiten Faktor')
  const secret = await p.textContent('.schluessel'); await p.fill('#totp input[inputmode=numeric]', totp(secret)); await p.click('button[form=totp]')
  await p.waitForSelector('.codes'); await fokus(p, 'Wiederherstellungscodes', 'h1', 'Wiederherstellungscodes')
  await p.click('.hauptknopf'); await fokus(p, 'erster Start nach der letzten Pflichtseite', 'h1', 'Was möchtest du festhalten?')
  await p.click('[data-ueberspringen]'); await p.waitForSelector('[data-kachel=essen]'); await fokus(p, '„Heute“ nach dem Überspringen', 'h1', 'Was gab es heute?')
  await zu(p, 'mehr'); await fokus(p, 'Wechsel über die Adresse', 'h1', 'einstellen')
  await p.waitForFunction(() => document.documentElement.dataset.abgleich === 'aktuell')

  await teil('fokus', async () => {
    const k = await konto('fiona'), c = await geraet(), q = await seite(c)
    const anmelden = async () => { await q.fill('input[autocomplete=username]', k.name); await felder(q).fill(k.passwort); await q.click('button[form=anmelden]'); await q.waitForSelector('#code') }
    await q.goto(url); await q.waitForSelector('#anmelden'); await anmelden(); await fokus(q, 'Code aus der App: gleich im Feld', '#code input[inputmode=numeric]')
    await q.click('.stillknopf >> nth=0'); await steht(q, 'Frage nach dem Wiederherstellungscode', 'h1', 'Wiederherstellungscode'); await fokus(q, 'Wiederherstellungscode: gleich im Feld', '#code input:not([inputmode])')
    await q.click('.stillknopf >> nth=1'); await q.waitForSelector('#anmelden'); await fokus(q, 'zurück auf der Anmeldeseite', 'h1', 'Wer ist heute da?')
    await anmelden(); await q.click('.stillknopf >> nth=0'); await q.fill('#code input', k.codes[0]); await q.click('button[form=code]'); await q.waitForSelector('[data-kachel]'); await fokus(q, '„Heute“ nach dem Code', 'h1', 'Was gab es heute?')
    await q.reload(); await q.waitForSelector('[data-kachel]'); await fokus(q, 'nach dem Neuladen bleibt er, wo der Browser ihn hat', 'body')
    // Selbst abgemeldet: kein Grund nötig
    await zu(q, 'mehr'); await q.click('[data-abmelden]'); await q.waitForSelector('#anmelden'); await fokus(q, 'Anmeldeseite nach dem Abmelden', 'h1', 'Wer ist heute da?'); await fehlt(q, 'Nach dem eigenen Abmelden steht kein Grund da', '[data-abgelaufen]')
  })

  await teil('sitzung', async () => {
    const k = await konto('sofia'), q = await seite(k.kontext)
    await q.goto(url + '/#konto'); await steht(q, 'Konto: angemeldete Geräte', '.eintraege', 'dieses Gerät'); await ruhig(q); await q.click('.posten button >> nth=0'); await q.waitForSelector(blatt)
    await ruf(chef, url, 'POST', `/benutzer/${k.id}/abmelden`)
    await felder(q).nth(0).fill(k.passwort); for (const i of [1, 2]) await felder(q).nth(i).fill('Neues-Passwort-9'); await q.click('button[form=passwort]')
    await steht(q, 'Abgelaufene Sitzung: Jede Anfrage führt gleich zur Anmeldeseite, und dort steht, warum', '[data-abgelaufen]', 'Du wurdest abgemeldet.'); await fokus(q, 'Anmeldeseite nach dem Ende der Sitzung', 'h1', 'Wer ist heute da?')
    await fehlt(q, 'Das Blatt ist zu', blatt)
    // Beim nächsten Öffnen ebenso
    const v = await konto('sven'), r = await seite(await geraet(await v.kontext.storageState())), beenden = () => ruf(chef, url, 'POST', `/benutzer/${v.id}/abmelden`)
    await r.goto(url); await r.waitForSelector('[data-kachel]'); await ruhig(r); await r.goto('about:blank'); await beenden(); await r.goto(url); await steht(r, 'Sitzung vor dem Öffnen beendet: Die Anmeldeseite sagt es auch', '[data-abgelaufen]', 'Du wurdest abgemeldet.')
    const anmelden = async (code) => {
      await r.fill('input[autocomplete=username]', v.name); await felder(r).fill(v.passwort); await r.click('button[form=anmelden]'); await r.waitForSelector('#code'); await r.click('.stillknopf >> nth=0'); await r.fill('#code input:not([inputmode])', code); await r.click('button[form=code]')
      await r.waitForSelector('[data-kachel]'); await zu(r, 'mehr'); await r.waitForSelector('[data-abmelden]'); await ruhig(r)
    }
    // Danach selbst abgemeldet; solange die Antwort noch unterwegs ist, bekommt ein Abgleich 401
    await anmelden(v.codes[0]); let weiter, beendet; const halt = new Promise(ok => { weiter = ok }), weg = new Promise(ok => { beendet = ok })
    await r.route('**/api/v1/abmeldung', async (x) => { const a = await x.fetch(); beendet(); await halt; await x.fulfill({ response: a }).catch(() => {}) }, { times: 1 }); await r.click('[data-abmelden]'); await binnen('die Abmeldung', weg)
    await r.evaluate(() => dispatchEvent(new Event('online'))); await r.waitForSelector('#anmelden'); await fehlt(r, 'Selbst abgemeldet: kein Grund, auch wenn dabei noch ein Abgleich 401 bekommt', '[data-abgelaufen]'); weiter(); await r.waitForTimeout(300); await fehlt(r, 'auch danach nicht', '[data-abgelaufen]')
    // Zwei Anfragen einer Seite merken das Ende zugleich
    await anmelden(v.codes[1]); const gefragt = gesendet(r, '/ich'); await r.route('**/api/v1/ich', async (x) => { await r.waitForTimeout(500); await x.continue() }); await beenden(); await zu(r, 'konto')
    await steht(r, 'Endet die nächste Sitzung von selbst, steht er wieder da', '[data-abgelaufen]', 'Du wurdest abgemeldet.'); gleich(gefragt, ['GET'], 'Merken es zwei Anfragen zugleich, wird das Konto einmal geprüft'); await r.unroute('**/api/v1/ich')
    // Neu angemeldet, bevor die Antwort auf das Abmelden da ist: Sie kommt danach an und beendet die neue Sitzung nicht
    { await anmelden(v.codes[4]); let los, hin; const warte = new Promise(ok => { los = ok }), da = new Promise(ok => { hin = ok })
      await r.route('**/api/v1/abmeldung', async (x) => { const a = await x.fetch(); hin(); await warte; await x.fulfill({ response: a }).catch(() => {}) }, { times: 1 }); await r.click('[data-abmelden]'); await binnen('die zweite Abmeldung', da); await r.evaluate(() => dispatchEvent(new Event('online'))); await r.waitForSelector('#anmelden')
      await anmelden(v.codes[5]); los(); await r.waitForTimeout(600); gleich(await r.locator('[data-abmelden]').count(), 1, 'Die späte Antwort auf das Abmelden trifft die neue Anmeldung nicht'); await r.reload(); await r.waitForSelector('[data-abmelden]'); await ruhig(r); await fehlt(r, 'auch neu geladen nicht', '#anmelden'); await r.click('[data-abmelden]'); await r.waitForSelector('#anmelden') }
    // Ohne Netz abgemeldet, die Seite bleibt offen: Sobald der Server wieder da ist, endet die Sitzung auch dort, ohne dass jemand etwas tut
    const o = await konto('timo'), g = await seite(await geraet(await o.kontext.storageState())), gilt = () => ruf(o.kontext, url, 'GET', '/ich').then(() => true, () => false); await g.goto(url + '/#mehr'); await g.waitForSelector('[data-abmelden]'); await ruhig(g); await g.waitForTimeout(1800); await ruhig(g) // das neue Gerät hat seine Zeitzone eingetragen und übertragen: Sonst fragt das Abmelden nach
    await g.route('**/api/v1/abmeldung', x => x.abort()); await g.click('[data-abmelden]'); await steht(g, 'Ohne Netz abgemeldet: Die Seite sagt, was noch aussteht', 'main', 'Die letzte Abmeldung ohne Netz wird nachgeholt'); await g.evaluate(() => dispatchEvent(new Event('online'))); await g.waitForTimeout(300); gleich([await gilt(), (await g.textContent('main')).includes('Die letzte Abmeldung')], [true, true], 'Kommt es noch nicht durch, bleibt der Satz stehen')
    const hinaus = gesendet(g, '/abmeldung'); await g.unroute('**/api/v1/abmeldung'); await g.evaluate(() => { dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')) }); await bis(g, 'Mit Netz verschwindet er von selbst', () => !document.querySelector('main').textContent.includes('Die letzte Abmeldung')); gleich([await gilt(), hinaus], [false, ['POST']], 'Die Sitzung ist beim Server zu Ende, und dafür ging genau eine Anfrage hinaus'); await g.close()
    // Selbst abgemeldet, dann in einem anderen Fenster angemeldet: Dieses folgt, und wenn die neue Sitzung endet, steht auch hier der Grund
    await anmelden(v.codes[2]); await r.click('[data-abmelden]'); await r.waitForSelector('#anmelden'); await fehlt(r, 'Selbst abgemeldet: kein Grund', '[data-abgelaufen]')
    const n = await seite(r.context()); await n.goto(url); await n.fill('input[autocomplete=username]', v.name); await felder(n).fill(v.passwort); await n.click('button[form=anmelden]'); await n.waitForSelector('#code'); await n.click('.stillknopf >> nth=0'); await n.fill('#code input:not([inputmode])', v.codes[3]); await n.click('button[form=code]'); await n.waitForSelector('[data-kachel]')
    await bis(r, 'In einem anderen Fenster angemeldet: Dieses ist es auch', () => document.querySelector('.fussleiste')); await ruhig(r); await n.close(); await beenden(); await zu(r, 'mehr'); await zu(r, 'konto'); await steht(r, 'Endet diese Sitzung von selbst, sagt es die Anmeldeseite', '[data-abgelaufen]', 'Du wurdest abgemeldet.')
  })

  await teil('ueberstimmt', async () => {
    const k = await konto('ulla'), r = await ueberstimmen(k); gleich([r.status, r.gewinner], ['konflikt', 'server'], 'Die ältere Fassung unterliegt')
    const q = await seite(k.kontext), geschickt = gesendet(q, '/gesehen'), abgleiche = gesendet(q, '/abgleich')
    // Der Abgleich sagt, dass es eine gibt, die Liste kommt nicht
    await q.route(KONFLIKTE, statt(503, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await q.goto(url + '/#mehr')
    await steht(q, 'Liste nicht zu laden: Der Hinweis steht trotzdem in „Mehr“', zeileAbgleich, '1 Hinweis'); await blattAuf(q)
    await steht(q, 'Liste nicht zu laden: Das Blatt sagt es', '[data-konflikte]', '1 Eintrag lässt sich gerade nicht anzeigen.'); await fehlt(q, 'Ungesehenes lässt sich nicht als gesehen melden', '[data-gesehen]')
    await q.unroute(KONFLIKTE); const vorher = abgleiche.length; await q.click('[data-abgleichen]')
    await steht(q, 'Überstimmte Fassung mit ihrem Inhalt', '[data-konflikte] li', 'Angaben: Größe 181 cm, Zeitzone Europe/Berlin'); pruefen(abgleiche.length > vorher, '„Jetzt abgleichen“ gleicht ab', abgleiche.length)
    await steht(q, 'Warum sie nicht gilt, ohne ein Gerät zu nennen', '[data-konflikte] li', 'kam später an, war aber älter'); await steht(q, 'Der Stand steht in einem Bereich, den Vorlesehilfen melden', '[role=status]', 'Abgeglichen')
    // Fehler beim Melden: vom Server und ohne Netz
    await q.route(GESEHEN, statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await q.click('[data-gesehen]'); await steht(q, 'Fehler beim Melden: der Satz des Servers', '[data-konflikte] [role=alert]', 'Interner Fehler.')
    await q.unroute(GESEHEN); await q.route(GESEHEN, x => x.abort()); await q.click('[data-gesehen]'); await steht(q, 'Fehler beim Melden: ohne Verbindung', '[data-konflikte] [role=alert]', 'Keine Verbindung'); await q.unroute(GESEHEN)
    // Der Abgleich hängt, und eine Liste von vorher ist noch unterwegs: „Gesehen“ gilt trotzdem und bleibt gültig
    let weiter, altAn; const halt = new Promise(ok => { weiter = ok }), alt = new Promise(ok => { altAn = ok })
    await q.route(KONFLIKTE, async (x) => { const a = await x.fetch(), text = await a.text(); altAn(); await halt; await x.fulfill({ response: a, body: text }).catch(() => {}) }, { times: 1 })
    await q.click('[data-abgleichen]'); await binnen('die Liste nach „Jetzt abgleichen“', alt); geschickt.length = 0
    let frei; const spaet = new Promise(ok => { frei = ok }); await q.route(ABGLEICH, async (x) => { const a = await x.fetch(); await spaet; await x.fulfill({ response: a }).catch(() => {}) })
    await q.waitForFunction(() => !document.querySelector('[data-abgleichen][aria-busy]')); await q.click('[data-abgleichen]'); await q.waitForSelector('[data-abgleichen][aria-busy]'); await q.click('[data-gesehen]')
    await fehlt(q, '„Gesehen“ gilt auch, während ein Abgleich läuft', '[data-konflikte]'); gleich(geschickt, ['POST'], 'und ist beim Server'); pruefen(await q.locator('[data-abgleichen][aria-busy]').count() === 1, 'der Abgleich läuft dabei noch')
    await fokus(q, 'nach „Gesehen“ auf der Überschrift des Blatts', 'dialog h2', 'Abgleich'); await bis(q, 'und Vorlesehilfen melden es', () => [...document.querySelectorAll('dialog [role=status]')].some(e => e.textContent.includes('Als gesehen')))
    weiter(); await q.waitForTimeout(600); pruefen(await q.locator('[data-konflikte]').count() === 0, 'Eine überholte Antwort bringt die Liste nicht zurück')
    frei(); await q.waitForFunction(() => !document.querySelector('[data-abgleichen][aria-busy]')); await q.unroute(ABGLEICH); await steht(q, 'Auch die Zeile zählt sie nicht mehr', zeileAbgleich, 'Abgeglichen')
    gleich(await ruf(k.kontext, url, 'GET', '/ich/konflikte'), [], 'Beim Server ist nichts mehr offen')
    // Die andere Richtung: Eine spätere Fassung ersetzt die, die da war
    const [z] = await lesen(k, 'profil'); await schicken(k, 'profil', k.id, { ...LEER, geschlecht: 'w' }, { basis: z.version, vor: STUNDE / 2 }); await schicken(k, 'profil', k.id, { ...LEER, volljaehrig: true }, { basis: z.version - 1 })
    await q.click('[data-abgleichen]'); await steht(q, 'Ersetzt durch eine spätere Änderung', '[data-konflikte] li', 'wurde durch eine spätere Änderung ersetzt')
    // Der Server zeigt höchstens hundert auf einmal; bleibt die nächste Liste aus, zählt das Gesehene trotzdem nicht mehr
    const [eine] = await ruf(k.kontext, url, 'GET', '/ich/konflikte'); await q.route(KONFLIKTE, statt(200, [{ ...eine, id: randomUUID(), unterlegen: { ...LEER, groesse_cm: 150 } }]))
    await q.click('[data-gesehen]'); await steht(q, 'Nach „Gesehen“ kommen die nächsten', '[data-konflikte] li', 'Größe 150 cm')
    await q.unroute(KONFLIKTE); await q.route(KONFLIKTE, statt(503, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })); await q.click('[data-gesehen]'); await fehlt(q, 'Kommen keine mehr, weil die Liste ausbleibt, steht auch kein Hinweis mehr da', '[data-konflikte]')
  })

  await teil('aufgehalten', async () => {
    // Die Firewall lässt keinen Eintrag durch; der erste ist die Zeitzone, die das neue Gerät still setzt
    const k = await konto('anton'), q = await seite(k.kontext)
    await q.route(ABGLEICH, async (x) => (x.request().postDataJSON().aenderungen.length ? statt(403)(x) : x.continue())); await q.goto(url + '/#mehr')
    await steht(q, 'Aufgehaltener Eintrag: Hinweis in „Mehr“', zeileAbgleich, '1 Hinweis'); await blattAuf(q); await steht(q, 'Aufgehaltener Eintrag: Das Blatt nennt ihn', '[data-haengen] li', 'Angaben: Zeitzone Europe/Berlin'); await steht(q, 'und zählt ihn', '.kennzeilen', 'Noch nicht gesendet1'); await blattZu(q)
    // Die Zeile lässt sich nicht lesen, danach der Korb
    const lesbar = (was) => q.evaluate(w => { const o = IDBObjectStore.prototype; globalThis.echt ??= { get: o.get, getAll: o.getAll }; for (const f of ['get', 'getAll']) o[f] = function (...a) { if (this.name === w && (w === 'korb' || f === 'get')) throw new Error('nicht lesbar'); return echt[f].apply(this, a) } }, was)
    await lesbar('zeilen'); await zu(q, 'konto'); await q.waitForSelector('[data-totp]'); await zu(q, 'mehr'); await steht(q, 'Nicht lesbar ist nicht „nichts“: Der Hinweis bleibt', zeileAbgleich, '1 Hinweis'); await blattAuf(q); await steht(q, 'und das Blatt sagt es', '[data-haengen]', '1 Eintrag lässt sich gerade nicht anzeigen.')
    await lesbar('korb'); await q.click('[data-abgleichen]'); await steht(q, 'Ist der Ausgangskorb nicht lesbar, steht nicht „nichts“ da', '.kennzeilen', 'lässt sich gerade nicht feststellen'); await steht(q, 'Der Stand nennt die Störung', '.kennzeilen', 'Abgleich gestört')
    await lesbar(null); await q.unroute(ABGLEICH); await q.click('[data-abgleichen]'); await steht(q, '„Jetzt abgleichen“ versucht es noch einmal, und es geht hinaus', '.kennzeilen', 'Noch nicht gesendetnichts'); await fehlt(q, 'Danach hängt nichts mehr', '[data-haengen]')
    gleich((await lesen(k, 'profil'))[0].daten.zone, ZONE, 'Das erste Gerät setzt die Zeitzone')
    const c = await geraet(await k.kontext.storageState(), { timezoneId: 'America/New_York' }), n = await seite(c); await n.goto(url); await n.waitForSelector('[data-kachel]'); await ruhig(n); await n.waitForTimeout(500); await ruhig(n)
    gleich((await lesen(k, 'profil'))[0].daten.zone, ZONE, 'Ein zweites Gerät anderswo ändert sie nicht')
  })

  await teil('person', async () => {
    const k = await konto('berta'); await schicken(k, 'bereich_einstellung', randomUUID(), { bereich: 'essen', an: false, seit: null })
    const q = await seite(k.kontext); await q.addInitScript(() => { globalThis.kacheln = 0; new MutationObserver(() => { if (document.querySelector('[data-kachel]')) kacheln++ }).observe(document, { subtree: true, childList: true }) })
    for (const mal of ['neues Gerät', 'beim nächsten Öffnen']) { await q.goto('about:blank'); await q.goto(url); await steht(q, `Ausgeschalteter Bereich, ${mal}: keine Kachel`, '.weiteres', 'Du hältst gerade nichts fest.'); await ruhig(q); gleich(await q.evaluate(() => kacheln), 0, `Ausgeschalteter Bereich, ${mal}: Auch vor dem Lesen blitzt keine auf`) }
    // Ohne Adminrechte
    await zu(q, 'mehr'); await q.waitForSelector('[data-abmelden]'); pruefen(!/Verwaltung|Benutzer|Sicherungen/.test(await q.textContent('main')), 'Ohne Adminrechte zeigt „Mehr“ keine Verwaltung', await q.textContent('main'))
    for (const h of ['benutzer', 'sicherungen', 'verbindungen']) { await zu(q, h); await steht(q, `Ohne Adminrechte führt #${h} zu „Heute“`, 'h1', 'Was gab es heute?') }
    await zu(p, 'mehr'); await steht(p, 'Mit Adminrechten steht die Verwaltung da', 'main', 'Verwaltung')
  })

  await teil('gestoert', async () => {
    const k = await konto('gerda')
    for (const [name, antwort] of [['Sperrseite', statt(403)], ['Serverfehler', statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' })], ['keine Antwort', x => x.abort()]]) {
      const c = await geraet(await k.kontext.storageState()), q = await seite(c), abgleiche = gesendet(q, '/abgleich'); await q.route(ABGLEICH, antwort); await q.goto(url)
      await steht(q, `Neues Gerät, ${name}: ein Satz statt „Lädt …“ ohne Ende`, 'h1', 'Deine Daten sind noch nicht da'); await fehlt(q, `Neues Gerät, ${name}: keine Kachel, als gäbe es nichts`, '[data-kachel]')
      if (name === 'Serverfehler') {
        await zu(q, 'kueche'); await steht(q, 'Eine Seite, die keine Daten braucht, geht trotzdem', 'h1', 'Was kochen wir?')
        pruefen(await q.getByRole('link', { name: 'Abgleich gestört' }).count() === 1, 'Das Zeichen im Kopf ist ein Verweis'); await bis(q, 'und sein Text steht in einem Bereich, den Vorlesehilfen melden', () => document.querySelector('.kopfzeile [role=status]')?.textContent === 'Abgleich gestört')
        await q.click('.kopfzeile .stand'); await steht(q, 'Es führt zu „Mehr“, und dort steht die Störung', zeileAbgleich, 'Abgleich gestört'); await q.click('.kopfzeile .stand'); await steht(q, 'Auf „Mehr“ öffnet es das Blatt „Abgleich“', blatt, 'Noch nicht gesendet'); await blattZu(q); await zu(q, 'start'); await q.waitForSelector('[data-nochmal]')
      }
      for (const h of ['haushalt', 'freigaben', 'nicht-uebernommen', 'angaben']) { await zu(q, h); await steht(q, `${name}, #${h}: wartet auch auf die eigenen Daten, statt etwas zu behaupten`, 'main h1', 'Deine Daten sind noch nicht da') } await zu(q, 'start'); await q.waitForSelector('[data-nochmal]')
      const vorher = abgleiche.length; await q.click('[data-nochmal]'); await q.waitForTimeout(300); pruefen(abgleiche.length > vorher, `${name}: „Nochmal“ versucht es wieder`)
      await q.unroute(ABGLEICH); await q.waitForFunction(() => !document.querySelector('[data-nochmal][aria-busy]')); await q.click('[data-nochmal]'); await q.waitForSelector('[data-kachel]').catch(() => {}); await fokus(q, `${name}: Sind die Daten da, steht „Heute“ da`, 'h1', 'Was gab es heute?')
      await c.close()
    }
  })

  await teil('netz', async () => {
    const c = await geraet(await chef.storageState()), q = await seite(c); await q.goto(url); await q.waitForSelector('[data-kachel]'); await ruhig(q)
    for (const [h, wo, satz = 'Keine Verbindung zum Server.'] of [['konto', '.eintraege li', 'Ansehen und Abmelden geht nur mit Netz.'], ['sicherungen', 'h1'], ['benutzer', '[data-benutzer]'], ['verbindungen', 'h1']]) {
      const da = { konto: 'dieses Gerät', sicherungen: 'Noch keine Sicherung', benutzer: 'chef', verbindungen: 'Noch keine Verbindung' }[h]
      await c.setOffline(true); await zu(q, h); await steht(q, `Ohne Netz sagt #${h} es`, '.meldung', satz)
      await c.setOffline(false); await steht(q, `Ist das Netz wieder da, lädt #${h} von selbst nach`, wo, da); await fehlt(q, `#${h}: Danach ist die Meldung weg`, '.meldung-netz')
    }
    await zu(q, 'konto'); await bis(q, 'Auch der Stand des zweiten Faktors ist da', () => document.querySelector('[data-totp=ja]'))
  })

  await teil('uhr', async () => {
    const heute = new Date().toLocaleDateString('sv', { timeZone: ZONE }), um = (zeit) => new Date(`${heute}T${zeit}:00${new Date(heute + 'T12:00:00Z').toLocaleString('en', { timeZone: ZONE, timeZoneName: 'longOffset' }).match(/[+-]\d\d:\d\d/)[0]}`)
    const c = await geraet(await chef.storageState()), q = await seite(c); await q.clock.install({ time: um('10:30') }); await q.goto(url)
    await steht(q, 'Um halb elf', '.frage', 'Guten Morgen, chef'); await q.clock.fastForward('02:00:00'); await steht(q, 'Mittags, die App blieb offen', '.frage', 'Guten Tag, chef'); await q.clock.fastForward('07:00:00'); await steht(q, 'Abends, die App blieb offen', '.frage', 'Guten Abend, chef')
    await zu(q, `start/${JAHR - 1}-12-02`); await steht(q, 'Tag in einem anderen Jahr: Die Frage nennt es', 'h1', `02.12.${JAHR - 1}?`); await steht(q, 'Tag in einem anderen Jahr: Die Kopfzeile nennt es', '.kopfzeile', `2. Dezember ${JAHR - 1}`)
    pruefen((await q.textContent('.kopfzeile')).includes('2.\u00a0Dezember'), 'Tag und Monat trennt kein Umbruch', await q.textContent('.kopfzeile')); await zu(q, 'start'); await steht(q, 'Heute steht das Jahr nicht dabei', 'h1', 'Was gab es heute?'); pruefen(!(await q.textContent('.kopfzeile')).includes(String(JAHR)), 'auch nicht in der Kopfzeile')
  })

  await teil('formulare', async () => {
    await zu(p, 'benutzer'); await p.click('.daumen .hauptknopf'); await p.waitForSelector('#benutzer-neu'); const name = p.locator('#benutzer-neu input').first(); await name.fill('müller anna')
    gleich(await name.evaluate(e => [e.validity.patternMismatch, /Kleinbuchstaben ohne Umlaute/.test(e.title), /Kleinbuchstaben ohne Umlaute/.test(e.closest('label').innerText)]), [true, true, true], 'Benutzername: Was erlaubt ist, steht am Feld und in der Meldung des Browsers'); await blattZu(p)
    // Was die Seite nicht laden konnte, steht auf ihr und nicht im Blatt darüber: Dort wurde noch nichts abgeschickt
    const gestoert = statt(500, { fehler: 'fehler.intern', meldung: 'Interner Fehler.' }), listen = ['**/api/v1/benutzer', '**/api/v1/verbindungen']; for (const x of listen) await p.route(x, gestoert)
    for (const h of ['benutzer', 'verbindungen']) {
      await zu(p, 'mehr'); await zu(p, h); await steht(p, `#${h}: Die Liste kam nicht, die Seite sagt es`, '.weiteres > .meldung', 'Interner Fehler.'); await p.click('.daumen .hauptknopf'); await p.waitForSelector(blatt); await fehlt(p, `#${h}: Das Blatt öffnet ohne diese Meldung über dem Knopf`, 'dialog .blatt-fuss .meldung')
      if (h === 'verbindungen') await steht(p, 'Dass die Konten fehlen, steht dort, wo man sie wählt', 'dialog .blatt-inhalt .meldung', 'Interner Fehler.')
      await p.fill('dialog form input >> nth=0', 'neu'); if (h === 'benutzer') await p.fill('dialog form input >> nth=1', 'Neu')
      await p.click('dialog .hauptknopf'); await steht(p, `#${h}: Der Fehler beim Anlegen steht im Blatt`, 'dialog .blatt-fuss .meldung', 'Interner Fehler.'); await blattZu(p)
      await p.click('.daumen .hauptknopf'); await p.waitForSelector(blatt); await fehlt(p, `#${h}: Noch einmal geöffnet, steht der alte Fehler nicht mehr da`, 'dialog .blatt-fuss .meldung'); await blattZu(p)
    }
    for (const x of listen) await p.unroute(x)
    // Die Änderung gelingt, das Nachladen nicht: Das Blatt zeigt noch den Stand davor und sagt es
    const nurLesen = (r) => (r.request().method() === 'GET' ? gestoert(r) : r.continue()), wahl = await konto('nora'); await ruf(chef, url, 'POST', '/verbindungen', { name: 'Uhr', richtung: 'lesen', benutzer: [wahl.id] })
    for (const [h, zeile, tippen] of [['benutzer', '[data-benutzer=nora]', 'dialog .posten button >> nth=0'], ['verbindungen', '[data-verbindung=Uhr]', 'dialog [data-aktiv]']]) {
      await zu(p, 'mehr'); await zu(p, h); await p.click(zeile); await p.waitForSelector(blatt); await fehlt(p, `#${h}: Das Blatt öffnet ohne Meldung`, 'dialog .meldung'); await p.route('**/api/v1/' + h, nurLesen); await p.click(tippen); await steht(p, `#${h}: Geändert, aber nicht neu geladen: Das Blatt sagt es`, 'dialog .meldung', 'Interner Fehler.'); await p.unroute('**/api/v1/' + h); await blattZu(p)
      await steht(p, `#${h}: Die Seite darunter auch`, '.weiteres > .meldung', 'Interner Fehler.')
    }
    gleich([(await ruf(chef, url, 'GET', '/benutzer')).find(b => b.id === wahl.id).rolle, (await ruf(chef, url, 'GET', '/verbindungen'))[0].aktiv], ['admin', true], 'Geändert ist beides')
    const k = await konto('emil'), z = await geraet(), q = await seite(k.kontext); await ruf(z, url, 'POST', '/anmeldung', { name: 'emil', passwort: k.passwort }); await ruf(z, url, 'POST', '/anmeldung/code', { code: k.codes[0] })
    await q.goto(url + '/#konto'); await steht(q, 'Der Knopf neben einem anderen Gerät sagt, was er abmeldet', '.eintraege button', 'Gerät abmelden'); await q.click('.eintraege button'); await fehlt(q, 'und meldet es ab', '.eintraege button'); await steht(q, 'Dieses Gerät bleibt angemeldet', '.eintraege li', 'dieses Gerät')
    // Fehlt ein Zeichen, steht nichts da; fehlt ein Text, sein Schlüssel
    const luecken = () => { const l = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), aus = [...document.querySelectorAll('svg.symbol')].filter(s => !s.childElementCount).map(s => s.parentElement.outerHTML.slice(0, 80)); while (l.nextNode()) if (/^[a-z_]+(\.[a-z0-9_]+)+$/.test(l.currentNode.data.trim())) aus.push(l.currentNode.data); return aus }
    for (const h of ['start', 'kueche', 'eintragen', 'verlauf', 'mehr', 'konto', 'benutzer', 'sicherungen']) { await zu(p, h); await p.waitForFunction(x => location.hash === '#' + x && document.querySelector('main h1'), h); gleich(await p.evaluate(luecken), [], `#${h}: Jedes Zeichen und jeder Text ist da`) }
  })
})
