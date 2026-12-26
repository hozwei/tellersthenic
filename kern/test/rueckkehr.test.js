// Der Rückweg vom Anmeldedienst (kern/web/rueckkehr.js): dieselbe Stelle, nur für dasselbe Konto, einmal und höchstens 15 Minuten.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const merker = new Map()
globalThis.sessionStorage = { getItem: (k) => merker.get(k) ?? null, setItem: (k, w) => { merker.set(k, String(w)) }, removeItem: (k) => { merker.delete(k) } }
let adresse = 'http://app.test/'
globalThis.location = /** @type {any} */ ({ get search() { return new URL(adresse).search }, get hash() { return new URL(adresse).hash } })
globalThis.history = /** @type {any} */ ({ state: null, replaceState: (_, __, wohin) => { adresse = new URL(wohin, adresse).href } })
const { rueckkehrHolen, rueckkehrLesen, rueckkehrMerken, rueckkehrVergessen } = await import('../web/rueckkehr.js')
beforeEach(() => { merker.clear(); rueckkehrVergessen(); adresse = 'http://app.test/' })
/** Verlassen, zurückkehren zur genannten Adresse, App startet neu. */
const zurueck = (zu, konto = 'ich', nach = 0) => { rueckkehrMerken('ich', 'freigaben/essen', { a: 1 }); const echt = Date.now, jetzt = echt() + nach; Date.now = () => jetzt; try { adresse = 'http://app.test' + zu; rueckkehrLesen(konto); return rueckkehrHolen(konto, 'freigaben/essen') } finally { Date.now = echt } }

test('Bestätigt: dieselbe Stelle mit derselben Auswahl, einmal', () => {
  const r = zurueck('/'); assert.deepEqual([r.wahl, r.grund, r.vomDienst], [{ a: 1 }, null, true]); assert.equal(adresse, 'http://app.test/#freigaben/essen')
  assert.equal(rueckkehrHolen('ich', 'freigaben/essen'), null, 'verbraucht'); assert.equal(merker.size, 0); rueckkehrLesen('ich'); assert.equal(rueckkehrHolen('ich', 'freigaben/essen'), null, 'auch nach dem nächsten Start')
})
test('Abgelehnt: dieselbe Stelle, mit Grund und ohne ihn in der Adresse; auch vom Fehlerweg der Anmeldung', () => {
  for (const [zu, grund] of [['/?fehler=oidc.nicht_bestaetigt', 'oidc.nicht_bestaetigt'], ['/anmelden?fehler=oidc.fehler', 'oidc.fehler']]) { const r = zurueck(zu); assert.deepEqual([r.grund, r.vomDienst, adresse], [grund, true, 'http://app.test/#freigaben/essen']) }
  assert.equal(zurueck('/?fehler=<b>')?.grund, null, 'nichts anderes aus der Adresse')
})
test('Selbst zurückgekommen: Die Auswahl steht da, aber nichts geschieht von allein; an einer anderen Stelle gilt sie nicht', () => {
  assert.equal(zurueck('/#freigaben/essen').vomDienst, false); assert.equal(zurueck('/#mehr'), null); assert.equal(adresse, 'http://app.test/#mehr'); assert.equal(merker.size, 0)
})
test('Ein anderes Konto, niemand angemeldet, zu spät oder die Uhr zurückgestellt: Es gilt nicht und ist weg', () => {
  for (const [konto, nach] of [['andere', 0], [null, 0], ['ich', 15 * 60_000], ['ich', -1000]]) { assert.equal(zurueck('/', konto, nach), null, String([konto, nach])); assert.equal(adresse, 'http://app.test/'); assert.equal(merker.size, 0) }
  assert.ok(zurueck('/', 'ich', 14 * 60_000))
  // Ab dem Start zählt die Frist weiter: Die Seite holt es vielleicht erst spät ab
  rueckkehrMerken('ich', 'freigaben/essen', {}); rueckkehrLesen('ich'); const echt = Date.now; Date.now = () => echt() + 15 * 60_000; try { assert.equal(rueckkehrHolen('ich', 'freigaben/essen'), null) } finally { Date.now = echt }
})
test('Abgelehnt, aber die Stelle gilt nicht mehr: Der Grund bleibt für die Seite, die gerade aufgeht', () => {
  rueckkehrMerken('andere', 'freigaben/essen', {}); adresse = 'http://app.test/?fehler=oidc.nicht_bestaetigt'; rueckkehrLesen('ich'); assert.equal(rueckkehrHolen('ich', 'freigaben/essen'), null); assert.equal(rueckkehrHolen('ich', null)?.grund, 'oidc.nicht_bestaetigt'); assert.equal(adresse, 'http://app.test/')
  adresse = 'http://app.test/?fehler=oidc.fehler'; rueckkehrLesen(null); assert.equal(rueckkehrHolen('ich', null), null); assert.equal(adresse, 'http://app.test/?fehler=oidc.fehler', 'Ohne Konto nennt ihn die Anmeldeseite')
})
test('Kaputtes im Speicher stört den Start nicht, und ohne Speicher geht es ohne Merken weiter', () => {
  const { setItem } = sessionStorage; sessionStorage.setItem = () => { throw new Error('voll') }; try { rueckkehrMerken('ich', 'x', {}) } finally { sessionStorage.setItem = setItem }; assert.equal(merker.size, 0)
  for (const x of ['', '{', 'null', '[]', '{"konto":"ich"}']) { rueckkehrMerken('ich', 'x', {}); merker.set([...merker.keys()][0], x); rueckkehrLesen('ich'); assert.equal(rueckkehrHolen('ich', 'x'), null) }
})
