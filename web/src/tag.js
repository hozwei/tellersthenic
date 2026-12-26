// Was in der Adresse steht (Tag, andere Person, Schritt des ersten Starts) und die Tageszeit des Grußes. Ohne Bausteine, damit Tests die Datei laden können.
/** Tag aus der Adresse (JJJJ-MM-TT); Unlesbares, Unmögliches und Künftiges gilt als heute. */
export function tagAus(teil, heute) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(teil || '')) return heute
  const d = new Date(teil + 'T12:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === teil && teil <= heute && teil >= '1900-01-01' ? teil : heute
}
export const grussZeit = (stunde) => (stunde >= 4 && stunde < 11 ? 'morgen' : stunde >= 11 && stunde < 18 ? 'tag' : 'abend')
/**
 * Vorsatz #person/<id>/ vor der normalen Adresse: {person, teile}, teile ohne ihn. Ohne Vorsatz, mit einer unlesbaren Kennung oder der eigenen ist person
 * null, und bei der eigenen gilt die Adresse dahinter.
 */
export function vorsatz(teile, eigene) {
  if (teile[0] !== 'person' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(teile[1] || '')) return { person: null, teile }
  const rest = teile.slice(2)
  return { person: teile[1] === eigene ? null : teile[1], teile: rest.length ? rest : ['start'] }
}
/** Schritt des ersten Starts aus #start/1 bis #start/3; alles andere ist der erste. */
export const schrittAus = (teil) => (/^[123]$/.test(teil || '') ? Number(teil) : 1)
