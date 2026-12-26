// Der Weg zum Anmeldedienst und zurück, wenn etwas eine frische Anmeldung verlangt (frisch.jsx): Der Dienst öffnet sich in demselben Fenster, die App
// startet danach neu. Bis dahin merkt sie sich Adresse und Auswahl in sessionStorage, nur für dieses Konto, einmal und höchstens 15 Minuten. Passwörter
// nie. Ohne Bausteine, damit Tests die Datei laden können.
import { MARKE } from '../../marke.js'

const SCHLUESSEL = MARKE.kurz + '.rueckkehr', FRIST = 15 * 60_000
/** Was der Start fand, bis die Seite es abholt: {konto, adresse, wahl, am, grund, vomDienst}. */
let offen = null

/** wahl: was die Seite braucht, um dort weiterzumachen. Kann der Browser nichts merken, endet der Rückweg auf der Startseite; bestätigt ist die Anmeldung dann trotzdem. */
export const rueckkehrMerken = (konto, adresse, wahl) => { try { sessionStorage.setItem(SCHLUESSEL, JSON.stringify({ konto, adresse, wahl, am: Date.now() })) } catch {} }
export const rueckkehrVergessen = () => { offen = null; try { sessionStorage.removeItem(SCHLUESSEL) } catch {} }
const gilt = (m, konto) => !!m && !!konto && m.konto === konto && typeof m.adresse === 'string' && Date.now() - m.am >= 0 && Date.now() - m.am < FRIST

/**
 * Beim Start der App, bevor sie die Adresse liest. konto: das zuletzt bekannte. Der Server führt nach der Anmeldung zu „/“ zurück, bei einer Ablehnung
 * mit ?fehler=…; dann öffnet sich die gemerkte Stelle. Steht schon eine Adresse da, kam die Person selbst zurück (Zurück-Taste, neu geladen).
 */
export function rueckkehrLesen(konto) {
  let m = null
  try { m = JSON.parse(sessionStorage.getItem(SCHLUESSEL)) } catch {}
  rueckkehrVergessen()
  const grund = /^oidc\.[a-z_]+$/.exec(new URLSearchParams(location.search).get('fehler') || '')?.[0] ?? null, hash = location.hash.slice(1)
  if (!konto) return // die Anmeldeseite nennt den Grund selbst
  if (gilt(m, konto) && (!hash || hash === m.adresse)) offen = { ...m, grund, vomDienst: !hash }
  else if (grund) offen = { konto, adresse: null, wahl: null, am: Date.now(), grund, vomDienst: true }
  if (offen?.vomDienst) history.replaceState(history.state, '', offen.adresse ? '/#' + offen.adresse : '/' + location.hash)
}
/** Holt es ab, einmal: {wahl, grund, vomDienst}. vomDienst: Der Weg über den Anmeldedienst ist zu Ende gegangen, grund: warum er abgelehnt hat. */
export function rueckkehrHolen(konto, adresse) {
  if (!gilt({ ...offen, adresse: '' }, konto) || offen.adresse !== adresse) return null
  const m = offen
  rueckkehrVergessen()
  return m
}
