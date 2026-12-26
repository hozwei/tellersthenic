// Alter aus dem Geburtsjahr, gleich in App und Server. Gespeichert ist nur das Jahr, deshalb gilt immer das jüngste mögliche Alter: Wer dieses Jahr 18
// wird, kann noch 17 sein. Nur in diesem einen Jahr ist offen, ob jemand volljährig ist, und nur dann fragt die App danach.

export const VOLLJAEHRIG = 18
/** Lässt das Geburtsjahr in diesem Jahr offen, ob jemand schon 18 ist? */
export const volljaehrigOffen = (geburtsjahr, jahr) => Number.isInteger(geburtsjahr) && jahr - geburtsjahr === VOLLJAEHRIG
/**
 * Alter, das jemand mindestens hat; null ohne Geburtsjahr. Die Antwort auf „Bist du schon 18?“ zählt nur in dem Jahr, in dem es offen ist: Ein „Nein“ von
 * damals gilt im nächsten Jahr nicht mehr. Ohne Antwort gilt 17.
 */
export function mindestalter({ geburtsjahr, volljaehrig }, jahr) {
  if (!Number.isInteger(geburtsjahr)) return null
  return volljaehrigOffen(geburtsjahr, jahr) && volljaehrig === true ? VOLLJAEHRIG : Math.max(0, jahr - geburtsjahr - 1)
}
/** Angaben des Profils mit einer geänderten. Ein neues Geburtsjahr leert die Antwort auf „Bist du schon 18?“: Sie galt dem alten. */
export const mitAngabe = (daten, feld, wert) => ({ ...daten, [feld]: wert, ...(feld === 'geburtsjahr' && wert !== daten.geburtsjahr ? { volljaehrig: null } : {}) })
