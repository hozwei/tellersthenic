// Hilfen für Browserprüfungen: Browser starten, zweiter Faktor, Konten über die Schnittstelle statt über die Seiten.
const { createHmac } = require('node:crypto')
const playwright = require('playwright')

/** Code des zweiten Faktors nach RFC 6238, unabhängig vom Server gerechnet. */
function totp(secret, schritt = Math.floor(Date.now() / 30000)) {
  let bits = ''; for (const z of secret.replace(/\s/g, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(z).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), z = Buffer.alloc(8); z.writeBigUInt64BE(BigInt(schritt))
  const h = createHmac('sha1', key).update(z).digest(), o = h[19] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0')
}
/** Chromium aus einem anderen Paket als dem von playwright: APP_CHROMIUM; seine Bibliotheken: APP_BROWSER_LIB. */
const browserStarten = (motor) => playwright[motor].launch({ ...(motor === 'chromium' && process.env.APP_CHROMIUM ? { executablePath: process.env.APP_CHROMIUM } : {}), ...(process.env.APP_BROWSER_LIB ? { env: { ...process.env, LD_LIBRARY_PATH: process.env.APP_BROWSER_LIB } } : {}) })

/** Anfrage an die Schnittstelle mit der Sitzung eines Browsers. Ergebnis: der Inhalt; ein Fehler bricht ab. Bei zu vielen Versuchen in einer Minute wartet sie. */
async function ruf(kontext, url, methode, pfad, daten) {
  const r = await kontext.request.fetch(url + '/api/v1' + pfad, { method: methode, headers: { origin: url }, ...(daten === undefined ? {} : { data: daten }) }), text = await r.text()
  if (r.status() === 429) { await new Promise(f => setTimeout(f, 1000 * (Number(r.headers()['retry-after']) || 60))); return ruf(kontext, url, methode, pfad, daten) }
  if (!r.ok()) throw new Error(`${methode} ${pfad}: ${r.status()} ${text}`)
  return text ? JSON.parse(text) : null
}
/** Neues Konto, angemeldet mit eigenem Passwort und zweitem Faktor: {id, name, passwort, codes, kontext}. admin: angemeldeter Browser eines Admins; kontext: der neue. */
async function kontoAnlegen(admin, kontext, url, name) {
  const { benutzer, passwort: einmal } = await ruf(admin, url, 'POST', '/benutzer', { name, anzeigename: name }), passwort = 'Eigenes-Passwort-' + name.length, f = (...a) => ruf(kontext, url, ...a)
  await f('POST', '/anmeldung', { name, passwort: einmal }); await f('POST', '/ich/passwort', { alt: einmal, neu: passwort })
  const { schluessel } = await f('POST', '/ich/totp/start', {}), { wiederherstellung } = await f('POST', '/ich/totp/bestaetigen', { code: totp(schluessel) })
  return { id: benutzer.id, name, passwort, codes: wiederherstellung, kontext }
}

/** Holt für eine abgefangene Anfrage die Antwort des Servers: {antwort, json}, oder null, wenn die Seite gerade schließt; dann ist die Anfrage beendet. */
async function antwortHolen(r) {
  const antwort = await r.fetch().catch(() => null), json = await antwort?.json().catch(() => null)
  if (!json) await r.abort().catch(() => {})
  return json && { antwort, json }
}

module.exports = { totp, browserStarten, ruf, kontoAnlegen, antwortHolen }
