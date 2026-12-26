// Übergabe des Fachs an den Kern. Der Kern importiert nichts aus dem Fach; was er braucht, bekommt er beim Start in einem Objekt.
import { Abgleich } from './abgleich.js'
import { auftraegeLesen } from './auftrag.js'
import { zieleLesen } from './ausgang.js'
import { KERN } from './migration.js'
import { sprachenErgaenzen } from './sprache.js'

/** Felder der Übergabe. Der Start bricht bei einem unbekannten ab. */
export const FELDER = {
  tabellen: 'Beschreibungen der Tabellen im Abgleich (beschreibung.js)',
  bereiche: 'Name → Bereich: was eine Person einzeln führen, freigeben und löschen kann (gemeinsam/bereiche.js)',
  ohneBereich: '„tabelle“ oder „tabelle.spalte“, die zu keinem Bereich gehören und deshalb nie für andere sichtbar sind',
  migrationen: 'Ordner mit den Migrationen des Fachs',
  sprachen: 'Ordner mit den Sprachdateien des Fachs für den Server',
  web: 'Ordner mit der gebauten App (dist)',
  module: 'Routen des Fachs: Fastify-Plugins unter /api/v1',
  aufbewahrung: 'zusätzliche nächtliche Aufräumschritte: (pool, {jetzt}) → Promise',
  beimAnlegen: '(c, person): Zeilen, die jedes Konto von Anfang an hat; legt nur an, was fehlt',
  beimLoeschen: '(c, {person, bereich} oder {haushalt}): Schritte vor dem Löschen eines Kontos (nur person), eines Haushalts oder der Daten eines Bereichs. bis: nur, was bis dahin entstand (beim Zurückspielen)',
  beimAustritt: '(c, {haushalt, person}): Schritte, bevor jemand einen Haushalt verlässt',
  beimZurueckspielen: '(c): Schritte am Ende des Zurückspielens, wenn Rechte und Inhalte stehen: löschen, was die jetzigen Freigaben nicht mehr decken',
  sicherungOhne: 'Tabellen, deren Inhalt nicht in die Sicherung kommt',
  rechteTabellen: 'Tabellen, die beim Zurückspielen einer Sicherung aus dem jetzigen Stand kommen, Ziele von Verweisen zuerst',
  inhaltTabellen: 'Tabellen außerhalb des Abgleichs, deren Inhalt beim Zurückspielen aus der Sicherung kommt',
  startschritte: 'Schritte nach der Migration: (pool, log) → Promise',
  auftraege: 'Art → Auftrag im Hintergrund: Platz, Wiederholungen, Funktion oder Datei (auftrag.js)',
  zeitplan: 'Aufträge zu festen Zeiten: [{art, uhrzeit, zufall}] oder [{art, alle}] (auftrag.js)',
  ziele: 'Name → fremder Dienst, den der Server ansprechen darf (ausgang.js)',
  anlaesse: 'Anlässe für Meldungen auf ein Gerät, die sich dort einzeln einschalten lassen (push.js)',
  verbindungsarten: '{app: {schreiben: [Tabellen]}}: was ein Schlüssel je Art schreiben darf. Was er liest, sagen die Bereiche (Zweck app) und die Freigaben'
}

/** @typedef {ReturnType<typeof fachLesen>} Fach */

/** Prüft die Übergabe und ergänzt Vorgaben. Ein schon gelesenes Fach kommt unverändert zurück. */
export function fachLesen(/** @type {any} */ roh) {
  if (roh.abgleich instanceof Abgleich) return roh
  for (const k of Object.keys(roh)) if (!Object.hasOwn(FELDER, k)) throw new Error(`Fach: unbekanntes Feld „${k}“`)
  if (roh.sprachen) sprachenErgaenzen(roh.sprachen)
  const abgleich = new Abgleich(roh.tabellen || {}, roh.bereiche || {}, roh.ohneBereich || [])
  const arten = roh.verbindungsarten || {}
  for (const k of Object.keys(arten)) if (k !== 'app') throw new Error(`Fach: unbekannte Verbindungsart „${k}“`)
  for (const k of Object.keys(arten.app || {})) if (k !== 'schreiben') throw new Error(`Verbindungsart app: unbekannte Angabe „${k}“`)
  const app = { schreiben: arten.app?.schreiben || [] }
  for (const t of app.schreiben) if (abgleich.tabellen.get(t)?.strom !== 'ich' || abgleich.tabellen.get(t).nurLesen) throw new Error(`Verbindungsart app: „${t}“ lässt sich nicht schreiben`)
  const anlaesse = roh.anlaesse || []
  for (const a of anlaesse) if (!/^[a-z][a-z0-9_]{0,39}$/.test(a)) throw new Error(`Anlass „${a}“: ungültiger Name`)
  return {
    abgleich, migrationen: [KERN, ...(roh.migrationen ? [roh.migrationen] : [])], web: roh.web || null, module: roh.module || [], aufbewahrung: roh.aufbewahrung || [],
    beimAnlegen: roh.beimAnlegen || (async () => {}), beimLoeschen: roh.beimLoeschen || (async () => {}), beimAustritt: roh.beimAustritt || (async () => {}), beimZurueckspielen: roh.beimZurueckspielen || (async () => {}),
    sicherungOhne: roh.sicherungOhne || [], rechteTabellen: roh.rechteTabellen || [], inhaltTabellen: roh.inhaltTabellen || [],
    startschritte: roh.startschritte || [], verbindungsarten: { app }, anlaesse, ziele: zieleLesen(roh.ziele), ...auftraegeLesen(roh.auftraege, roh.zeitplan)
  }
}
