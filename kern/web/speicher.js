// Daten auf dem Gerät (IndexedDB, eigener schmaler Wrapper ohne Paket). Je Benutzer eine eigene Datenbank, damit sich
// zwei Personen am selben Gerät nicht sehen. Hier: öffnen, lesen und die eigenen Änderungen; jede wird sofort gespeichert und in den
// Ausgangskorb gelegt. Was der Abgleich an diesen Ablagen tut, steht in geraet.js. Seiten schreiben über fluechtig.js.
//   zeilen:    {tabelle, id, strom, haushalt_id, daten, version (Version des Servers, auf der der Inhalt aufbaut; null = neu; 0 = der Server
//              kennt die Zeile, seine Fassung liegt hier aber nicht zugrunde), aenderung_nr, geaendert_geraet, geloescht (nur, solange es im
//              Korb liegt), erstellt_von, geaendert_von (nur Zeilen eines Haushalts),
//              rev (aus einem Zähler für das ganze Gerät, neu bei jeder lokalen Änderung; daran erkennt der Abgleich, ob die Zeile seit dem
//              Senden erneut geändert wurde), fremd (aus einem zweiten Zähler, neu mit jedem Inhalt von anderswo, auch wenn die Zeile zwischendurch weg war;
//              daran erkennt ein offenes Formular, dass es auf einem alten Stand aufbaut)}
//   korb:      {tabelle, id, strom, zeit}  (je Zeile höchstens ein Eintrag; geschickt wird immer der neueste Stand der Zeile)
//   stroeme:   {strom, stand, laden_bis, bereinigt, geladen_ab: {tabelle: Tag}, unvollstaendig, fehlt?: Tabellen, die diese Fassung der App nicht kennt}
//   abgelehnt: {nr, tabelle, id, strom, haushalt_id, haushalt (Name), daten, version, geaendert_geraet, geloescht, erstellt_von, fehler, zeit (der Ablehnung)}
//   meta:      {k, w}: haushalte, freigaben, unterwegs (Teile ohne Antwort: {kennung, anfrage, eintraege, revs, gesendet (er kann beim Server angekommen
//              sein), gescheitert}), wartet („tabelle:id“ → {rev, am, halt: Kennung des Blatts, in dem es die Person gerade verwirft, vielleicht: Der Server
//              hat es vielleicht doch}), nr (Zähler für rev und abgelehnt), fremd (Zähler), geloescht (Versionen gelöschter Zeilen für „Rückgängig“),
//              ersetzt (vom Server ersetzte Kennungen), angekommen (Empfindliches, das der Server bestätigt hat: {tabelle, id, strom, rev,
//              geloescht}), weggelegt (Hinweise, die dieses Gerät nicht mehr zeigt)

import { fach } from './fach.js'
import { MARKE } from '../../marke.js'
export { uuid7 } from '../gemeinsam/uuid.js'

const VERSION = 2
export const ALLE = ['zeilen', 'korb', 'stroeme', 'abgelehnt', 'meta']
/** Name der Datenbank eines Kontos. */
const dbNameFuer = (benutzerId) => MARKE.technisch + '-' + benutzerId
let db = null
let dbName = null
let dbBenutzer = null
/** Benutzer, dem die geöffnete Datenbank gehört (der Abgleich schickt ihn mit); auch solange der Browser die Verbindung verloren hat. */
export const offenFuer = () => dbBenutzer
/** 'geaendert': Zeilen oder Korb haben sich geändert (lokal: true bei eigener Änderung; zeilen: die geänderten Zeilen in der
 * Reihenfolge des Schreibens, weg: true: liegt nicht mehr auf dem Gerät, mit daten nur, weil ihr Tag vor dem Fenster liegt; ohne zeilen
 * kann sich alles geändert haben; stroeme: auch der Stand der Ströme oder Haushalte, lage nennt ihn; sofort: war nie auf dem Gerät). 'fehler': Schreiben auf
 * dem Gerät gescheitert (Speicher voll oder nicht verfügbar), detail ist der Fehler. 'anderswo': Ein anderes Fenster hat etwas geändert (tabellen.js). 'geschlossen': Ein anderes Fenster löscht die
 * Datenbank (dort abgemeldet) oder ändert ihren Aufbau. */
export const ereignisse = new EventTarget()
/** Steigt, sobald gelesene Zeilen nicht mehr gelten: andere Verbindung (Konto), geschlossen oder geleert. */
let nummer = 0
export const verbindung = () => nummer

export const p = (anfrage) => new Promise((ok, f) => { anfrage.onsuccess = () => ok(anfrage.result); anfrage.onerror = () => f(anfrage.error) })

/** Laufendes Öffnen {name, v}: Weitere Aufrufe für dasselbe Konto warten darauf mit; schliessen() macht es ungültig. */
let laufend = null

/**
 * Verbindung für ein Konto. Gleichzeitige Aufrufe (Start mit dem bekannten Konto, Antwort des Servers) teilen sich eine; eine zweite,
 * die niemand schließt, hielte das Löschen beim Abmelden für immer auf. Ergebnis null: inzwischen geschlossen oder für ein anderes
 * Konto geöffnet.
 */
function verbinden(benutzerId, nurVorhandene = false) {
  const name = dbNameFuer(benutzerId)
  if (laufend?.name === name) return laufend.v
  const anfrage = indexedDB.open(name, VERSION)
  anfrage.onupgradeneeded = (ev) => {
    // Wieder öffnen, was es nicht mehr gibt: Ein anderes Fenster hat abgemeldet. Neu angelegt räumte sie niemand mehr weg
    if (nurVorhandene && !ev.oldVersion) { anfrage.transaction.abort(); return }
    const d = anfrage.result
    // Fassung 1 kannte nur einen Strom. Es gab sie nur vor der ersten Installation, deshalb beginnt Fassung 2 leer; spätere ergänzen nur.
    for (const n of [...d.objectStoreNames]) d.deleteObjectStore(n)
    const z = d.createObjectStore('zeilen', { keyPath: ['tabelle', 'id'] })
    z.createIndex('tabelle', 'tabelle'); z.createIndex('strom', 'strom')
    d.createObjectStore('korb', { keyPath: ['tabelle', 'id'] })
    d.createObjectStore('stroeme', { keyPath: 'strom' })
    d.createObjectStore('abgelehnt', { keyPath: 'nr' })
    d.createObjectStore('meta', { keyPath: 'k' })
  }
  const dieses = laufend = { name, v: null }
  dieses.v = p(anfrage).then(neu => {
    if (laufend !== dieses) { neu.close(); return null }
    laufend = null
    // Dasselbe Konto wie vorher (Verbindung verloren): Was schon gelesen ist, gilt weiter.
    if (dbName !== name) nummer++
    db = neu; dbName = name; dbBenutzer = benutzerId
    // Der Browser schließt Verbindungen auch von sich aus (iOS im Hintergrund): Der nächste Zugriff öffnet sie wieder (tx).
    neu.onclose = () => { if (db === neu) db = null }
    // Ein anderes Fenster löscht die Datenbank oder eine neuere Fassung der App will sie ändern: diese Verbindung freigeben.
    neu.onversionchange = () => { neu.close(); if (db === neu) { schliessen(); ereignisse.dispatchEvent(new Event('geschlossen')) } }
    return neu
  }, (e) => { if (laufend === dieses) laufend = null; throw e })
  return dieses.v
}

/** Öffnet die Datenbank des Benutzers (Ergebnis null: siehe verbinden). */
export async function oeffnen(benutzerId) {
  if (dbBenutzer === benutzerId) return db || verbinden(benutzerId)
  if (laufend?.name !== dbNameFuer(benutzerId)) schliessen()
  return verbinden(benutzerId)
}

/** nur: allein die Datenbank dieses Kontos; ein anderes, das inzwischen offen ist oder gerade aufgeht, bleibt. */
export function schliessen(nur = null) {
  if (nur && ![dbName, laufend?.name].includes(dbNameFuer(nur))) return
  laufend = null; if (dbName) { db?.close(); db = null; dbName = null; dbBenutzer = null; nummer++ }
}

/** Löscht die Daten des Benutzers auf diesem Gerät (Abmelden). */
export async function entfernen(benutzerId) {
  schliessen(benutzerId)
  // Hält ein eingefrorenes Fenster sie noch offen, löscht der Browser sie, sobald es geht; darauf wartet niemand
  await Promise.race([p(indexedDB.deleteDatabase(dbNameFuer(benutzerId))).catch(() => {}), new Promise(r => { const u = setTimeout(r, 5000); u.unref?.() })])
}

/**
 * Führt fn mit den Stores in einer Transaktion aus; das Ergebnis kommt nach dem Abschluss. Hat der Browser die Verbindung geschlossen
 * (transaction() wirft InvalidStateError), wird sie einmal neu geöffnet, solange dasselbe Konto offen ist.
 */
export async function tx(stores, modus, fn) {
  if (!dbName) throw new Error('Speicher nicht geöffnet')
  let t = null
  if (db) try { t = db.transaction(stores, modus) } catch (e) { if (e?.name !== 'InvalidStateError') throw e; db = null }
  if (!t) {
    const benutzer = dbBenutzer
    const neu = await verbinden(benutzer, true).catch((e) => { if (e?.name === 'AbortError' && dbBenutzer === benutzer) { schliessen(); ereignisse.dispatchEvent(new Event('geschlossen')) } throw e })
    if (!neu) throw new Error('Speicher nicht geöffnet')
    t = neu.transaction(stores, modus)
  }
  return new Promise((ok, f) => {
    let ergebnis
    t.oncomplete = () => ok(ergebnis)
    t.onerror = () => f(t.error)
    t.onabort = () => f(t.error || new Error('abgebrochen'))
    Promise.resolve(fn(Object.fromEntries(stores.map(s => [s, t.objectStore(s)])))).then(e => { ergebnis = e }, e => { f(e); try { t.abort() } catch {} })
  })
}

export const holen = (tabelle, id) => tx(['zeilen'], 'readonly', s => p(s.zeilen.get([tabelle, id])))
export async function alle(tabelle, { mitGeloeschten = false } = {}) {
  const z = await tx(['zeilen'], 'readonly', s => p(s.zeilen.index('tabelle').getAll(tabelle)))
  return mitGeloeschten ? z : z.filter(x => !x.geloescht)
}
/** Mehrere Tabellen aus einem Stand (eine Transaktion), ohne gelöschte Zeilen: {tabelle: Zeilen}. */
export const tabellenLesen = (tabellen) => tx(['zeilen'], 'readonly', async (s) =>
  Object.fromEntries(await Promise.all(tabellen.map(async (t) => [t, (await p(s.zeilen.index('tabelle').getAll(t))).filter(x => !x.geloescht)]))))
export const metaLesen = async (k) => (await tx(['meta'], 'readonly', s => p(s.meta.get(k))))?.w
export const metaSchreiben = (k, w) => tx(['meta'], 'readwrite', s => p(s.meta.put({ k, w })))
export const korb = () => tx(['korb'], 'readonly', s => p(s.korb.getAll()))

export const abgelehntes = () => tx(['abgelehnt'], 'readonly', s => p(s.abgelehnt.getAll()))
/** Stand der Ströme und die Haushalte (null: noch keine Antwort des Servers). */
export const lageLesen = () => tx(['stroeme', 'meta'], 'readonly', async (s) => { const [stroeme, h] = await Promise.all([p(s.stroeme.getAll()), p(s.meta.get('haushalte'))]); return { stroeme, haushalte: h?.w || null } })

const beschreibung = (tabelle) => { const d = fach.tabellen[tabelle]; if (!d) throw new Error(`Tabelle „${tabelle}“ gibt es nicht`); return d }
/** Strom einer Zeile dieses Kontos. */
export const stromVon = (tabelle, haushalt, person) => { const art = beschreibung(tabelle).strom; return art + ':' + (art === 'h' ? haushalt : person) }
/** Spalte mit dem Tag einer Zeile oder null. */
export const tagSpalte = (tabelle) => { const { tag } = beschreibung(tabelle); return tag === undefined ? 'datum' : tag }
export const empfindlich = (tabelle) => beschreibung(tabelle).strom === 'empfindlich'
/** Empfindliches liegt nur auf dem Gerät, wenn sein Strom hier liegt (Schalter an).. */
export class NichtAufDemGeraet extends Error { constructor() { super('Diese Tabelle liegt nicht auf dem Gerät') } }

/** Stand einer Zeile, auf dem ein Formular aufbaut; geht beim Speichern als basis mit. */
export const standVon = (z) => ({ version: z.version, fremd: z.fremd || 0, rev: z.rev || 0 })
/** Wurde die Zeile seit diesem Stand geändert, auf einem anderen Gerät (fremd) oder in einem anderen Fenster (rev)? */
export const ueberholt = (z, basis) => !!z && !!basis && ((z.fremd || 0) !== basis.fremd || (basis.rev !== undefined && (z.rev || 0) !== basis.rev))
/**
 * Version, auf der eine neue Fassung aufbaut. Ein Formular gibt den Stand beim Öffnen mit (basis, standVon). Wurde die Zeile seither
 * anderswo geändert, baut der Inhalt auf der alten Version auf: Die geht mit, und der Server legt die andere Fassung als Konflikt ab,
 * statt sie still zu überschreiben.
 */
const aufbauend = (alt, basis) => (ueberholt(alt, basis) ? basis.version : alt?.version ?? null)

/**
 * Tabellen mit einzeln (kern/server/beschreibung.js): Jede geänderte Spalte trägt, wann, und diese Zeiten führt nur diese Funktion. Nie früher als bisher:
 * Geht die Uhr des Geräts nach, gälte sonst bald wieder der ältere Wert. alt: bisheriger Inhalt oder null.
 */
export function mitZeiten(tabelle, alt, daten, zeit) {
  const { einzeln } = beschreibung(tabelle)
  if (!einzeln || !daten) return daten
  // Leeres ist überall gleich: Eine neue Zeile trägt nur Zeiten zu dem, was wirklich darin steht
  const zeiten = { ...(alt ?? daten)[einzeln] }, text = (d, n) => { const s = JSON.stringify(d?.[n] ?? null); return s === '{}' || s === '[]' ? 'null' : s }
  for (const n of Object.keys(daten)) if (n !== einzeln && text(daten, n) !== text(alt, n)) zeiten[n] = new Date(Math.max(Date.parse(zeit), (Date.parse(zeiten[n]) || 0) + 1)).toISOString()
  return { ...daten, [einzeln]: zeiten }
}

/**
 * Schreibt eine oder mehrere Zeilen in einer Transaktion (alle oder keine) mit einer Meldung: je Eintrag {tabelle, id, inhalt, loeschen, basis,
 * zeile, haushalt_id} liefert inhalt(alt) die neuen Daten (undefined: nichts tun). zeile: ganze Zeile samt Version, wenn sie nicht auf dem
 * Gerät liegt (ältere Tage), oder eine Funktion, die sie erst in der Transaktion liefert; liegt sie doch da, gilt die gespeicherte. haushalt_id: für neue Zeilen eines Haushalts, sonst der mit der
 * Vorgabe. Fehler meldet 'fehler'. Ergebnis: die gespeicherten Zeilen (oder null).
 */
export async function schreiben(eintraege) {
  const zeit = new Date(Date.now()).toISOString(), person = dbBenutzer
  const zeilen = []
  let ergebnis
  try {
    ergebnis = await tx(['zeilen', 'korb', 'stroeme', 'meta'], 'readwrite', async (s) => {
      const meta = async (k) => (await p(s.meta.get(k)))?.w
      let nr = (await meta('nr')) || 0
      const aus = []
      for (const { tabelle, id: genannt, inhalt, loeschen = false, basis, zeile: genannteZeile, haushalt_id } of eintraege) {
        const d = beschreibung(tabelle)
        if (d.nurLesen) throw new Error(`Tabelle „${tabelle}“ führt der Server`)
        let id = genannt, alt = await p(s.zeilen.get([tabelle, id]))
        const zeile = typeof genannteZeile === 'function' ? genannteZeile() : genannteZeile
        if (!alt && !zeile) { // Hat der Server die Kennung inzwischen ersetzt, meint die Seite die neue
          const ersetzt = (await meta('ersetzt')) || [], gesehen = new Set()
          for (let x = id; !alt && !gesehen.has(x);) { gesehen.add(x); x = ersetzt.findLast(y => y.tabelle === tabelle && y.id === x)?.nach; if (!x) break; alt = await p(s.zeilen.get([tabelle, x])); if (alt) id = x }
        }
        const vorlage = alt || zeile || null
        if (loeschen && !vorlage) throw new Error('Zeile zum Löschen fehlt')
        const daten = inhalt(vorlage)
        if (daten === undefined) { aus.push(null); continue }
        let haushalt = null
        if (d.besitz === 'haushalt') {
          const da = await meta('haushalte')
          haushalt = vorlage ? vorlage.haushalt_id : haushalt_id ?? (da || []).find(h => h.vorgabe)?.id
          // Eine offene Seite weiß noch nichts vom Austritt
          if (!haushalt || (!alt && da && !da.some(h => h.id === haushalt))) throw new Error('Haushalt fehlt')
        }
        const strom = stromVon(tabelle, haushalt, person)
        // In derselben Transaktion geprüft: Der Schalter kann gerade in einem anderen Fenster ausgegangen sein
        if (d.strom === 'empfindlich' && !(await p(s.stroeme.get(strom)))) throw new NichtAufDemGeraet()
        const z = { tabelle, id, strom, haushalt_id: haushalt, daten: mitZeiten(tabelle, vorlage?.daten, daten ?? vorlage?.daten, zeit), version: !alt && zeile && basis ? basis.version : aufbauend(vorlage, basis), aenderung_nr: vorlage?.aenderung_nr ?? 0, geaendert_geraet: zeit, geloescht: loeschen,
          erstellt_von: haushalt ? (vorlage ? vorlage.erstellt_von : person) : null, geaendert_von: haushalt ? person : null, rev: ++nr, fremd: alt?.fremd || 0 }
        await p(s.zeilen.put(z)); await p(s.korb.put({ tabelle, id, strom, zeit }))
        zeilen.push(z); aus.push(z)
      }
      if (zeilen.length) await p(s.meta.put({ k: 'nr', w: nr }))
      return aus
    })
  } catch (e) {
    if (!(e instanceof NichtAufDemGeraet)) ereignisse.dispatchEvent(new CustomEvent('fehler', { detail: e }))
    throw e
  }
  // Kopie, wie IndexedDB sie ablegt: Der Aufrufer darf seine Daten danach weiter ändern.
  if (zeilen.length) ereignisse.dispatchEvent(new CustomEvent('geaendert', { detail: { lokal: true, zeilen: structuredClone(zeilen) } }))
  return ergebnis
}

/**
 * Speichert eine Zeile (neu oder geändert) und legt sie in den Ausgangskorb. loeschen: Grabstein.
 * basis: Stand der Zeile, auf dem ein Formular aufbaut (standVon beim Öffnen; siehe aufbauend). Ergebnis: die gespeicherte Zeile.
 */
export const speichern = async (tabelle, id, daten, optionen) => (await schreiben([{ tabelle, id, inhalt: () => daten, ...optionen }]))[0]

export const mitFeldern = (felder) => (alt) => { if (!alt || alt.geloescht) throw new Error('Zeile zum Ändern fehlt'); return { ...alt.daten, ...felder } }
/**
 * Ändert einzelne Felder auf dem Stand, der gerade auf dem Gerät liegt (Lesen und Schreiben in einer Transaktion). So
 * überschreibt ein zweiter Aufruf mit dem alten Stand der Seite (Notiz, dann gleich „Beenden“) den ersten nicht.
 * Fehlt die Zeile oder ist sie gelöscht, ist das ein Fehler und nie ein stilles Nichts.
 */
export const aendern = async (tabelle, id, felder, optionen) => (await schreiben([{ tabelle, id, inhalt: mitFeldern(felder), ...optionen }]))[0]

/** Zeilen anlegen, wo es sie noch nicht gibt (Prüfen und Schreiben in einer Transaktion): {tabelle, id, daten}. */
export const anlegenAlle = (liste) => schreiben(liste.map(({ tabelle, id, daten, ...mehr }) => ({ ...mehr, tabelle, id, inhalt: (alt) => (alt && !alt.geloescht ? undefined : daten) })))
/** Eine Zeile anlegen, falls es sie nicht gibt. Ergebnis: die Zeile, die jetzt gilt. */
export const anlegen = async (tabelle, id, daten, optionen) => (await anlegenAlle([{ tabelle, id, daten, ...optionen }]))[0] || holen(tabelle, id)

/** Mehrere Zeilen, die zusammengehören: {tabelle, id, daten} wie speichern, {tabelle, id, felder} wie aendern. */
export const speichernAlle = (liste) => schreiben(liste.map(({ tabelle, id, daten, felder, ...mehr }) => ({ ...mehr, tabelle, id, inhalt: felder ? mitFeldern(felder) : () => daten })))

/**
 * Macht das Löschen einer Zeile rückgängig. zeile: was speichern(…, {loeschen: true}) ergab. Ist das Löschen schon übertragen, baut die
 * Zeile auf der Version des Grabsteins auf, sonst entstünde ein Konflikt mit sich selbst. Lebt sie wieder, weil das Löschen gegen eine spätere
 * Änderung verlor, bleibt diese, und es gibt nichts zurückzuholen.
 */
export async function rueckgaengig(zeile) {
  const grab = ((await metaLesen('geloescht')) || []).findLast(x => x.tabelle === zeile.tabelle && x.id === zeile.id && x.version > (zeile.version ?? 0)) // ein älterer stammt von einem früheren Löschen
  const geholt = { ...zeile, geloescht: false, ...(grab && { version: grab.version, aenderung_nr: grab.aenderung_nr }) }
  return (await schreiben([{ tabelle: zeile.tabelle, id: zeile.id, inhalt: (alt) => (alt === geholt || alt.geloescht ? zeile.daten : undefined), zeile: geholt }]))[0] || holen(zeile.tabelle, zeile.id)
}

/** Anzahl der Änderungen, die nur auf dem Gerät liegen (Korb und Abgelehntes); beim Abmelden gingen sie verloren. */
export const unuebertragen = () => tx(['korb', 'abgelehnt'], 'readonly', async (s) => (await p(s.korb.getAllKeys())).length + (await p(s.abgelehnt.getAllKeys())).length)

/**
 * Sitzung beendet (401), aber Änderungen liegen nur auf dem Gerät: Der Korb samt seinen Zeilen, Abgelehntes, was unterwegs ist und der
 * Zähler bleiben. Alles Übrige verschwindet, nach der nächsten Anmeldung beginnen die Ströme bei 0.
 * Ergebnis: true, wenn nichts zu behalten war (dann kann die Datenbank ganz weg).
 */
export async function nurOffeneBehalten() {
  nummer++
  return tx(ALLE, 'readwrite', async (s) => {
    const korb = await p(s.korb.getAllKeys()), behalten = new Set(korb.map(k => JSON.stringify(k)))
    for (const k of await p(s.zeilen.getAllKeys())) if (!behalten.has(JSON.stringify(k))) await p(s.zeilen.delete(k))
    const bleibt = await Promise.all(['unterwegs', 'nr', 'fremd'].map(k => p(s.meta.get(k))))
    await p(s.meta.clear()); await p(s.stroeme.clear())
    for (const m of bleibt) if (m) await p(s.meta.put(m))
    return korb.length === 0 && (await p(s.abgelehnt.getAllKeys())).length === 0
  })
}
