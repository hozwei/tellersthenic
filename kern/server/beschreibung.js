// Beschreibung der Tabellen im Abgleich. Das Fach liefert sie, der Kern kennt keine Tabelle selbst. Alles, was sich beim Start prüfen lässt,
// wird hier geprüft: Eine falsch geschriebene Eigenschaft wirkte sonst still nicht, und eine Tabelle ohne Grenze ließe sich beliebig füllen.

/** Was eine Tabelle angeben kann. Der Start bricht bei allem anderen ab; das Probe-Fach übt jede Eigenschaft (test/grenze.test.js). */
export const EIGENSCHAFTEN = {
  besitz: 'wem eine Zeile gehört: person oder haushalt. Der Besitzer einer Zeile ändert sich nie',
  strom: 'Datenstrom: ich, empfindlich (liegt ab Werk nicht auf dem Gerät) oder h (Haushalt)',
  festeId: 'true: Die Kennung ist die der Person, es gibt genau eine Zeile',
  spalten: 'Name → [Typ, JSON-Schema]; bei nurLesen genügt [Typ]. zahl braucht dazu die Nachkommastellen der Spalte (numeric) oder null (double precision)',
  optional: 'Spalte → Wert, wenn eine ältere App sie nicht schickt (bei vorhandenen Zeilen bleibt der gespeicherte)',
  vereinigen: 'Spalte → null (Liste aus Texten) oder Schlüsselfeld (Liste aus Objekten mit am und auf Wunsch weg): Bei gleichzeitiger Änderung gilt alles aus beiden Fassungen, je Schlüssel das Element mit dem späteren am',
  einzeln: 'Spalte (json) mit {Spalte: Zeit}: Die Spalten haben nichts miteinander zu tun. Das Gerät trägt zu jeder geänderten die Zeit ein (web/speicher.js), und bei gleichzeitiger Änderung gilt je Spalte der Wert mit der späteren. Unter die Konflikte kommt eine Fassung dann nur, wenn etwas aus ihr verloren ging. Nur ohne schluessel und spiegelt',
  lesen: 'Spalte → Typ: setzt der Server, das Gerät sieht sie nur',
  zusatz: '(alt, daten, k) → Werte für Spalten aus lesen; k.person handelt',
  schluessel: 'Spalten, die je Besitzer eindeutig sind: Zwei Geräte, die dasselbe anlegen, bekommen eine Zeile',
  schluesselWo: 'Spalte → leer oder gesetzt: Der Schlüssel gilt nur für nicht gelöschte Zeilen, auf die das passt. Ohne diese Angabe zählen auch gelöschte',
  tag: 'Spalte mit dem Tag der Zeile (Vorgabe datum) oder null',
  fenster: 'So viele Tage liegen auf dem Gerät, gemessen an tag; Zeilen ohne Tag immer',
  bezug: 'Spalte → {ziel, art}: fest (Zeile desselben Besitzers, ohne die diese keinen Sinn hat) oder weich (wird leer, wenn das Ziel einem fremden Haushalt gehört)',
  nurServer: 'Spalten, die der Server führt und nicht ausliefert',
  nurLesen: 'true: Die Tabelle schreibt der Server, das Gerät bekommt sie nur',
  pruefen: '(daten, alt, k) → nichts (annehmen, Felder in daten dürfen nachgezogen sein), {ablehnen: Schlüssel} oder {uebergehen: true}. daten ist null beim Löschen. Nach dem Vereinigen läuft es noch einmal, k.vereinigt nennt dann beide Fassungen {server, geraet}',
  darf: '(alt, daten, k) → boolean: wer im Haushalt was ändern darf; daten ist null beim Löschen, k.rolle die Rolle der Person',
  spiegelt: '{ziel, person, felder}: Die Zeile legt bei einer anderen Person (Spalte person) eine Zeile in ziel an und führt sie nach',
  personen: 'Spalten mit der Kennung einer Person; sie werden leer, wenn ihr Konto gelöscht wird',
  verlauf: 'true: die letzten Fassungen je Zeile aufheben (nur Haushalt)',
  papierkorb: 'alle oder eigene: Gelöschte Zeilen zeigt der Papierkorb des Haushalts allen Mitgliedern oder nur, wer sie anlegte. Dasselbe gilt für frühere Fassungen einer gelöschten Zeile',
  mitnehmen: 'true oder {braucht, umschreiben}: Beim Wechsel des Haushalts kommen selbst angelegte Zeilen als Kopie mit. braucht(daten) → [{tabelle, id}]: was die Zeile dazu braucht, auch von anderen; umschreiben(daten, neu): Verweise im Inhalt auf die Kopien stellen, neu(tabelle, id) → Kennung oder null',
  danach: '(c, zeilen [{alt, neu}], k): Folgen nach dem ganzen Korb und nach dem Aufräumen, je Besitzer einmal (k.person oder k.haushalt)',
  grenze: '{zeilen, byte}: höchstens so viel je Besitzer'
}
export const TYPEN = ['text', 'int', 'zahl', 'bool', 'zeit', 'datum', 'json']
const NAME = /^[a-z][a-z0-9_]{0,50}$/
/** Spalten, die jede Tabelle im Abgleich hat (Migration K0001, abgleich_anhaengen). */
const BELEGT = ['id', 'benutzer_id', 'haushalt_id', 'erstellt_von', 'geaendert_von', 'geaendert_am', 'geaendert_geraet', 'herkunft', 'aenderung_nr', 'geloescht_am', 'version', 'groesse']
/** Ströme je Besitz. */
const STROEME = { person: ['ich', 'empfindlich'], haushalt: ['h'] }

/**
 * @typedef {{name: string, besitz: 'person'|'haushalt', besitzer: 'benutzer_id'|'haushalt_id', strom: 'ich'|'empfindlich'|'h', festeId: boolean, spalten: Record<string, any[]>,
 *   optional: Record<string, any>, vereinigen: Record<string, string|null>, einzeln: string|null, lesen: Record<string, string>, zusatz: Function|null, schluessel: string[],
 *   schluesselWo: Record<string, 'leer'|'gesetzt'>|null, tag: string|null, fenster: number|null, bezug: Record<string, {ziel: string, art: 'fest'|'weich'}>,
 *   nurServer: string[], nurLesen: boolean, pruefen: Function|null, darf: Function|null, spiegelt: {ziel: string, person: string, felder: string[]}|null, personen: string[],
 *   verlauf: boolean, papierkorb: 'alle'|'eigene'|null, mitnehmen: {braucht: Function, umschreiben: Function}|null, danach: Function|null, grenze: {zeilen: number, byte: number}, schema: object}} Tabelle
 */

/**
 * Prüft die Beschreibungen und ergänzt Vorgaben und Schema. Die Reihenfolge der Tabellen ist die, in der geschrieben wird: erst die des Haushalts,
 * Ziele von Bezügen vor denen, die auf sie verweisen.
 * @param {Record<string, any>} roh
 * @returns {Map<string, Tabelle>}
 */
export function beschreibungenLesen(roh) {
  /** @type {Map<string, Tabelle>} */
  const tabellen = new Map()
  for (const [name, d] of Object.entries(roh)) {
    /** @returns {never} */
    const falsch = (was) => { throw new Error(`Tabelle „${name}“: ${was}`) }
    if (!NAME.test(name)) falsch('ungültiger Name')
    for (const k of Object.keys(d)) if (!Object.hasOwn(EIGENSCHAFTEN, k)) falsch(`unbekannte Eigenschaft „${k}“`)
    if (!Object.hasOwn(STROEME, d.besitz)) falsch('besitz muss „person“ oder „haushalt“ sein')
    if (!STROEME[d.besitz].includes(d.strom)) falsch(`strom muss ${STROEME[d.besitz].map(x => `„${x}“`).join(' oder ')} sein`)
    const hh = d.besitz === 'haushalt'
    if (hh && [...tabellen.values()].some(t => t.besitz === 'person')) falsch('Tabellen des Haushalts stehen vor denen der Person')
    const z = d.grenze
    if (!z || !Number.isInteger(z.zeilen) || !Number.isInteger(z.byte) || z.zeilen < 1 || z.byte < 1) falsch('grenze {zeilen, byte} fehlt')
    const spalten = d.spalten || {}, lesen = d.lesen || {}, nurServer = d.nurServer || []
    if (!Object.keys(spalten).length) falsch('spalten fehlt')
    const alle = [...Object.keys(spalten), ...Object.keys(lesen), ...nurServer]
    for (const k of alle) {
      if (!NAME.test(k) || BELEGT.includes(k)) falsch(`Spalte „${k}“ geht nicht`)
      if (alle.indexOf(k) !== alle.lastIndexOf(k)) falsch(`Spalte „${k}“ steht doppelt`)
    }
    for (const [k, s] of Object.entries(spalten)) {
      if (!Array.isArray(s) || !TYPEN.includes(s[0])) falsch(`Spalte „${k}“: unbekannter Typ`)
      if (!d.nurLesen && (!s[1] || typeof s[1] !== 'object')) falsch(`Spalte „${k}“: Schema fehlt`)
      if (!d.nurLesen && s[0] === 'zahl' && s[2] !== null && !(Number.isInteger(s[2]) && s[2] >= 0 && s[2] <= 10)) falsch(`Spalte „${k}“: Nachkommastellen fehlen`)
    }
    for (const [k, typ] of Object.entries(lesen)) if (!TYPEN.includes(typ)) falsch(`Spalte „${k}“: unbekannter Typ`)
    const eigene = (liste, was, wo = spalten) => { for (const k of liste) if (!Object.hasOwn(wo, k)) falsch(`${was}: Spalte „${k}“ gibt es nicht`) }
    const darfFehlen = (k) => [].concat(spalten[k]?.[1]?.type ?? []).includes('null')
    const vereinigen = d.vereinigen || {}, schluessel = d.schluessel || []
    if (Array.isArray(vereinigen)) falsch('vereinigen: Spalte → null oder Schlüsselfeld')
    eigene(Object.keys(d.optional || {}), 'optional')
    eigene(Object.keys(vereinigen), 'vereinigen')
    eigene(schluessel, 'schluessel')
    eigene(Object.keys(d.bezug || {}), 'bezug')
    eigene(d.personen || [], 'personen', { ...spalten, ...lesen, ...Object.fromEntries(nurServer.map(k => [k, 1])) })
    for (const [k, feld] of Object.entries(vereinigen)) {
      if (spalten[k][0] !== 'json') falsch(`vereinigen: „${k}“ ist keine Liste (json)`)
      if (feld !== null && typeof feld !== 'string') falsch(`vereinigen: „${k}“ braucht null oder ein Schlüsselfeld`)
    }
    if (d.einzeln !== undefined) {
      eigene([d.einzeln], 'einzeln')
      if (spalten[d.einzeln][0] !== 'json' || Object.hasOwn(vereinigen, d.einzeln)) falsch(`einzeln: „${d.einzeln}“ braucht eine eigene Spalte (json)`)
      if (schluessel.length || d.spiegelt || d.nurLesen) falsch('einzeln geht nicht zusammen mit schluessel, spiegelt oder nurLesen')
    }
    if (d.schluesselWo) {
      if (!schluessel.length) falsch('schluesselWo ohne schluessel')
      eigene(Object.keys(d.schluesselWo), 'schluesselWo', { ...spalten, ...lesen })
      for (const w of Object.values(d.schluesselWo)) if (!['leer', 'gesetzt'].includes(w)) falsch('schluesselWo: „leer“ oder „gesetzt“')
    }
    const tag = d.tag === undefined ? 'datum' : d.tag
    if (tag !== null && (spalten[tag]?.[0] ?? lesen[tag]) !== 'datum') falsch(`tag: „${tag}“ ist keine Spalte vom Typ datum (ohne Tag: tag: null)`)
    if (d.fenster !== undefined && !(Number.isInteger(d.fenster) && d.fenster > 0 && tag !== null)) falsch('fenster: Zahl der Tage, nur mit tag')
    for (const [k, b] of Object.entries(d.bezug || {})) {
      if (!['fest', 'weich'].includes(b.art)) falsch(`bezug „${k}“: art muss „fest“ oder „weich“ sein`)
      const ziel = tabellen.get(b.ziel)
      if (!ziel) falsch(`bezug „${k}“: Ziel „${b.ziel}“ muss vorher stehen`)
      if (b.art === 'fest' && ziel.besitz !== d.besitz) falsch(`bezug „${k}“: ein fester zeigt auf denselben Besitzer`)
      if (b.art === 'weich' && !darfFehlen(k)) falsch(`bezug „${k}“: ein weicher muss leer sein dürfen`)
    }
    if (d.zusatz && !Object.keys(lesen).length) falsch('zusatz ohne lesen')
    if (d.nurLesen && (d.pruefen || d.zusatz || d.vereinigen || d.optional || d.danach || d.darf || d.spiegelt || d.verlauf)) falsch('nurLesen schreibt das Gerät nie')
    if (d.festeId && (d.schluessel || hh)) falsch('festeId und schluessel oder haushalt schließen sich aus')
    if (d.darf && !hh) falsch('darf gibt es nur beim Haushalt')
    if (d.verlauf && !hh) falsch('verlauf gibt es nur beim Haushalt')
    if (d.papierkorb && (!hh || !['alle', 'eigene'].includes(d.papierkorb))) falsch('papierkorb: „alle“ oder „eigene“, nur beim Haushalt')
    if (d.mitnehmen && !hh) falsch('mitnehmen gibt es nur beim Haushalt')
    const s = d.spiegelt
    if (s) {
      const ziel = tabellen.get(s.ziel)
      if (d.strom !== 'ich' || d.schluessel || d.festeId || d.vereinigen) falsch('spiegelt nur im Strom „ich“ und ohne schluessel, festeId und vereinigen')
      if (!ziel) falsch(`spiegelt: Ziel „${s.ziel}“ muss vorher stehen`)
      if (ziel.strom !== 'ich' || ziel.schluessel.length || ziel.festeId || ziel.spiegelt || ziel.nurLesen) falsch(`spiegelt: Ziel „${s.ziel}“ braucht den Strom „ich“ und weder schluessel noch festeId`)
      if (ziel.lesen.angelegt_von !== 'text' || !ziel.personen.includes('angelegt_von')) falsch(`spiegelt: Ziel „${s.ziel}“ braucht angelegt_von in lesen und personen`)
      if (lesen.stand !== 'text' || !['ziel_id', 'ziel_version'].every(k => nurServer.includes(k))) falsch('spiegelt braucht stand in lesen, ziel_id und ziel_version in nurServer')
      if (!darfFehlen(s.person) || !(d.personen || []).includes(s.person)) falsch('spiegelt: die Spalte der Person muss leer sein dürfen und in personen stehen')
      for (const k of s.felder) if (spalten[k]?.[0] === undefined || spalten[k][0] !== ziel.spalten[k]?.[0]) falsch(`spiegelt: Spalte „${k}“ fehlt oder hat im Ziel einen anderen Typ`)
      for (const k of Object.keys(ziel.spalten)) if (!s.felder.includes(k) && !Object.hasOwn(ziel.optional, k) && ![].concat(ziel.spalten[k][1].type).includes('null')) falsch(`spiegelt: Spalte „${k}“ des Ziels bliebe ohne Wert`)
    }
    // Ohne Zeiten schickt sie, wer die Spalte nicht kennt
    const namen = Object.keys(spalten), optional = { ...(d.einzeln ? { [d.einzeln]: {} } : {}), ...d.optional }
    tabellen.set(name, {
      name, besitz: d.besitz, besitzer: hh ? 'haushalt_id' : 'benutzer_id', strom: d.strom, festeId: !!d.festeId, spalten, optional, vereinigen, einzeln: d.einzeln ?? null, lesen, zusatz: d.zusatz || null,
      schluessel, schluesselWo: d.schluesselWo || null, tag, fenster: d.fenster ?? null, bezug: d.bezug || {}, nurServer, nurLesen: !!d.nurLesen, pruefen: d.pruefen || null, darf: d.darf || null,
      spiegelt: s || null, personen: d.personen || [], verlauf: !!d.verlauf, papierkorb: d.papierkorb || null, mitnehmen: d.mitnehmen ? { braucht: d.mitnehmen.braucht ?? (() => []), umschreiben: d.mitnehmen.umschreiben ?? (() => {}) } : null, danach: d.danach || null, grenze: { zeilen: z.zeilen, byte: z.byte },
      schema: { type: 'object', additionalProperties: false, required: namen.filter(k => !Object.hasOwn(optional, k)), properties: Object.fromEntries(namen.map(k => [k, spalten[k][1] ?? {}])) }
    })
  }
  return tabellen
}

/**
 * Führt die Angaben zusammen, die App und Server teilen (gemeinsam: Reihenfolge, besitz, strom, tag, schluessel, bezug, mitnehmen …), und die nur für den
 * Server (Typen, Schemas, Regeln). Beide Seiten müssen dieselben Tabellen nennen und keine Angabe doppelt.
 */
export function zusammenfuehren(gemeinsam, server) {
  for (const n of Object.keys(server)) if (!Object.hasOwn(gemeinsam, n)) throw new Error(`Tabelle „${n}“ fehlt in den gemeinsamen Angaben`)
  return Object.fromEntries(Object.entries(gemeinsam).map(([n, g]) => {
    const s = server[n]
    if (!s) throw new Error(`Tabelle „${n}“ fehlt im Server`)
    const doppelt = Object.keys(g).filter(k => Object.hasOwn(s, k))
    if (doppelt.length) throw new Error(`Tabelle „${n}“: doppelt angegeben: ${doppelt.join(', ')}`)
    // Die App sagt vor dem Wechsel des Haushalts, was mitkommt: Stünde es nur hier, fragte sie nicht danach
    if (s.mitnehmen) throw new Error(`Tabelle „${n}“: mitnehmen gehört in die gemeinsamen Angaben`)
    return [n, { ...g, ...s }]
  }))
}
