// Meldungen auf diesem Gerät. Ein Merker je Konto hält fest, wofür sie hier eingeschaltet sind. Er bleibt, wenn eine Sitzung von selbst endet: Nach der
// nächsten Anmeldung legt die App das Abo damit neu an (es hängt am Server an der Sitzung). Ausdrückliches Abmelden löscht ihn und das Abo im Browser.
import { api } from './api.js'
import { MARKE } from '../../marke.js'

// Anfang wie der Schalter in geraet.js (istSchalter): Beides übersteht das Aufräumen nach dem Ende einer Sitzung
const MERKER = MARKE.kurz + '.geraet.push.'
export const anlaesseHier = (person) => { try { return JSON.parse(localStorage.getItem(MERKER + person)) || [] } catch { return [] } }
const merken = (person, anlaesse) => { try { if (anlaesse.length) localStorage.setItem(MERKER + person, JSON.stringify(anlaesse)); else localStorage.removeItem(MERKER + person) } catch {} }

/** 'geht', 'gesperrt' (im Browser abgelehnt), 'startbildschirm' (iPhone und iPad: nur als App auf dem Home-Bildschirm) oder 'nein'. */
export function meldungenMoeglich() {
  if ('PushManager' in window && 'Notification' in window && 'serviceWorker' in navigator) return Notification.permission === 'denied' ? 'gesperrt' : 'geht'
  return 'standalone' in navigator && !navigator.standalone ? 'startbildschirm' : 'nein'
}
const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), z => z.charCodeAt(0))
const gleich = (a, b) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i])

/** Abo im Browser holen oder anlegen und dem Server nennen. Ergebnis: bis wann Meldungen kommen, wenn die App nicht benutzt wird. */
async function anmelden(anlaesse) {
  const { schluessel } = await api('/push/schluessel'), fuer = bytes(schluessel), dienst = (await navigator.serviceWorker.ready).pushManager
  let abo = await dienst.getSubscription()
  // Ein Abo für einen früheren Schlüssel des Servers nimmt der Push-Dienst nicht mehr an
  if (abo && !gleich(abo.options.applicationServerKey, fuer)) { await abo.unsubscribe(); abo = null }
  abo ??= await dienst.subscribe({ userVisibleOnly: true, applicationServerKey: fuer })
  const { endpoint, keys } = abo.toJSON()
  return (await api('/push/abo', { methode: 'PUT', daten: { adresse: endpoint, schluessel: { p256dh: keys.p256dh, auth: keys.auth }, anlaesse } })).bis
}

/** Einschalten oder ändern, nur aus einem Tipp heraus: Der Browser fragt dann um Erlaubnis. Ergebnis null: nicht erlaubt. */
export async function meldungenSetzen(person, anlaesse) {
  // Zuerst im Browser: Ist der Server gerade nicht zu erreichen, kommt trotzdem nichts mehr an, und er löscht das Abo beim nächsten Versuch selbst
  if (!anlaesse.length) {
    // Ist das Abo im Browser gelöst, gilt es sofort: Bliebe der Merker, bis der Server antwortet, schaltete der nächste Start alles wieder ein
    const weg = await browserAbo()
    if (weg) merken(person, [])
    await api('/push/abo', { methode: 'DELETE' }).catch(e => { if (!weg) throw e })
    merken(person, [])
    return null
  }
  if (await Notification.requestPermission() !== 'granted') return null
  const bis = await anmelden(anlaesse)
  merken(person, anlaesse)
  return bis
}
/** Bei jedem Start: Abo nach einer neuen Anmeldung neu anlegen, sonst erneuern. Fragt nie um Erlaubnis und meldet nie einen Fehler. */
export async function meldungenErneuern(person) {
  const anlaesse = anlaesseHier(person)
  if (!anlaesse.length || meldungenMoeglich() !== 'geht' || Notification.permission !== 'granted') return
  await anmelden(anlaesse).catch(() => {})
}
/** Ergebnis false: Das Abo ließ sich nicht lösen. */
const browserAbo = async () => { try { return (await (await (await navigator.serviceWorker.getRegistration())?.pushManager?.getSubscription())?.unsubscribe()) !== false } catch { return false } }
/** Beim ausdrücklichen Abmelden. */
export async function meldungenVergessen(person) {
  if (!anlaesseHier(person).length) return
  merken(person, [])
  await browserAbo()
}
