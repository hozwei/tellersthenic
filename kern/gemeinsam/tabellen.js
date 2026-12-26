// Was App und Server über Tabellen gleich wissen müssen: die eigenen Tabellen des Kerns und die Reihenfolge aller.

/** Tabellen des Kerns im Abgleich. */
export const KERNTABELLEN = {
  // welche Bereiche jemand führt
  bereich_einstellung: { besitz: 'person', strom: 'ich', tag: null, schluessel: ['bereich'] }
}

/**
 * Alle Tabellen in der Reihenfolge, in der geschrieben und gesendet wird: erst die des Haushalts, dann die des Kerns, dann die der Person.
 * @param {Record<string, any>} tabellen Angaben des Fachs
 * @param {Record<string, any>} [dazu] weitere Angaben zu den Tabellen des Kerns (im Server: Spalten und Regeln)
 * @returns {Record<string, any>}
 */
export function mitKern(tabellen, dazu = {}) {
  for (const n of Object.keys(KERNTABELLEN)) if (Object.hasOwn(tabellen, n)) throw new Error(`Tabelle „${n}“ gehört dem Kern`)
  const alle = Object.entries(tabellen), haushalt = alle.filter(([, d]) => d.besitz === 'haushalt'), person = alle.filter(([, d]) => d.besitz !== 'haushalt')
  return Object.fromEntries([...haushalt, ...Object.entries(KERNTABELLEN).map(([n, d]) => [n, { ...d, ...dazu[n] }]), ...person])
}
