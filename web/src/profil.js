// Das Profil auf dem Gerät: die Zeitzone, die das erste Gerät setzt, das Ende des ersten Starts, einzelne Angaben mit „Rückgängig“ und jeder Eintrag des
// Fachs in Worten. Ohne Bausteine, damit Tests die Datei laden können.
import { t } from '../../kern/web/sprache.js'
import { zahlText, zone } from '../../kern/web/worte.js'
import { schreiben } from '../../kern/web/speicher.js'
import { mitAngabe } from '../../gemeinsam/alter.js'

/**
 * Setzt die Zeitzone, wenn noch keine da ist; ändern kann sie nur die Person. Prüfen und Schreiben in einer Transaktion. Der Kern ruft es nach einem
 * Abgleich auf (kern/web/fach.js, sobaldDa): Sonst schriebe ein Gerät mit altem Stand über eine, die ein anderes schon gesetzt hat.
 */
export const zoneSetzen = (ich) => schreiben([{ tabelle: 'profil', id: ich.id, inhalt: (alt) => (alt && !alt.geloescht && !alt.daten.zone ? { ...alt.daten, zone: zone() } : undefined) }])

/** Je Tabelle ihr Inhalt Wert für Wert, ohne leere (kern/web/fach.js, eintragWerte). */
const WERTE = {
  profil: (d) => [
    ['geburtsjahr', d.geburtsjahr], ['volljaehrig', typeof d.volljaehrig === 'boolean' && t(d.volljaehrig ? 'allgemein.ja' : 'allgemein.nein')], ['groesse', d.groesse_cm && zahlText(d.groesse_cm) + ' cm'],
    ['geschlecht', d.geschlecht && t('profil.geschlecht_' + d.geschlecht)], ['zone', d.zone]
  ].filter(([, wert]) => wert).map(([k, wert]) => [t('profil.was_' + k), String(wert)])
}
export const eintragWerte = (tabelle, daten) => WERTE[tabelle]?.(daten) ?? []
/** Alles hier liest und schreibt in einer Transaktion: Was ein anderes Fenster oder der Abgleich eben geändert hat, bleibt stehen. daten(alt) undefined: nichts tun. */
const profilSetzen = (id, daten) => schreiben([{ tabelle: 'profil', id, inhalt: (alt) => (alt && !alt.geloescht ? daten(alt.daten) : undefined) }])
/** Der erste Start ist durch oder übersprungen; er kommt auf keinem Gerät wieder. */
export const startFertig = (id) => profilSetzen(id, (d) => ({ ...d, anzeige: { ...d.anzeige, start_fertig: true } }))
/**
 * Setzt eine Angabe; wert null nimmt sie heraus. Ergebnis: was „Rückgängig“ tut, oder null, wenn sich nichts geändert hat. Es holt auch zurück, was die
 * Änderung mitnahm (volljaehrig), aber nicht, wenn die Angabe seitdem noch einmal geändert wurde: Die spätere Änderung gilt.
 */
export async function angabeSetzen(id, feld, wert) {
  let vorher = null
  await profilSetzen(id, (d) => { if ((d[feld] ?? null) === wert) return undefined; vorher = d; return mitAngabe(d, feld, wert) })
  if (!vorher) return null
  const danach = mitAngabe(vorher, feld, wert), felder = Object.keys(danach).filter(k => danach[k] !== vorher[k])
  return () => profilSetzen(id, (d) => (felder.every(k => d[k] === danach[k]) ? { ...d, ...Object.fromEntries(felder.map(k => [k, vorher[k]])) } : undefined))
}

/** Je Tabelle ihr Inhalt in wenigen Worten, auch ein leerer (kern/web/fach.js, eintragText). */
const WORTE = {
  profil: (d) => [
    d.geburtsjahr && t('profil.geburtsjahr', { jahr: d.geburtsjahr }), typeof d.volljaehrig === 'boolean' && t(d.volljaehrig ? 'profil.volljaehrig' : 'profil.minderjaehrig'),
    d.groesse_cm && t('profil.groesse', { cm: zahlText(d.groesse_cm) }), d.geschlecht && t('profil.geschlecht_' + d.geschlecht), d.zone && t('profil.zone', { zone: d.zone })
  ].filter(Boolean).join(', ') || t('profil.leer')
}
export const eintragText = (tabelle, daten) => WORTE[tabelle]?.(daten) ?? ''
