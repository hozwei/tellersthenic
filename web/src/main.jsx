// Einstieg der App: übergibt dem Kern Seiten, Bild, Zeichen und Texte des Fachs (kern/web/fach.js).
import nennungen from '../../NENNUNGEN.md' with { type: 'text' }
import lizenz from '../../LICENSE' with { type: 'text' }
import schriftLizenz from '../schrift/Manrope-Lizenz.txt' with { type: 'text' }
// MIT verlangt den Vermerk jeder gebündelten Bibliothek: Preact bringt seine Lizenzdatei mit; qrcode-generator (2.x) hat keine, der Vermerk steht im
// Kopf seines Quelltexts und kommt hier mit dem Erlaubnistext der MIT-Lizenz.
import preactLizenz from '../../node_modules/preact/LICENSE' with { type: 'text' }
import { starten } from '../../kern/web/start.jsx'
import { TABELLEN } from '../../gemeinsam/tabellen.js'
import { BEREICHE, SPAETER } from '../../gemeinsam/bereiche.js'
import { Landschaft, Panorama, Rand, Zeichen } from './motiv.jsx'
import { SYMBOLE } from './symbole.jsx'
import { Start } from './einstieg.jsx'
import { PersonHeute, PersonStreifen } from './person.jsx'
import { Leer } from './leer.jsx'
import { Mehr } from './mehr.jsx'
import { Angaben } from './angaben.jsx'
import { vorsatz } from './tag.js'
import { eintragText, eintragWerte, zoneSetzen } from './profil.js'

const erlaubnis = preactLizenz.slice(preactLizenz.indexOf('Permission is hereby granted'))
/**
 * Seiten nach dem ersten Teil der Adresse. bereich: Farbwelt; leiste: Menüpunkt, sonst der gleichen Namens; Inhalt({ich, teile, person}): teile stehen in
 * der Adresse dahinter; ohneDaten: kommt ohne die eigenen Daten aus. Person: dieselbe Seite für eine andere Person (Vorsatz #person/<id>/), nur wo es sie gibt.
 */
const SEITEN = {
  start: { bereich: 'heute', Inhalt: Start, Person: PersonHeute },
  kueche: { bereich: 'kueche', Inhalt: () => <Leer name="kueche" />, ohneDaten: true },
  eintragen: { bereich: 'eintragen', Inhalt: () => <Leer name="eintragen" />, ohneDaten: true },
  verlauf: { bereich: 'verlauf', Inhalt: () => <Leer name="verlauf" />, ohneDaten: true },
  mehr: { bereich: 'profil', Inhalt: Mehr, ohneDaten: true },
  angaben: { bereich: 'profil', leiste: 'mehr', Inhalt: Angaben }
}
function seite([name, ...teile], ich) { const { bereich, leiste = name, Inhalt, ohneDaten } = SEITEN[name]; return { name, bereich, leiste, ohneDaten, inhalt: <Inhalt key={name} ich={ich} teile={teile} /> } }
/** Kann eine Seite den Vorsatz nicht, führt er zu „Heute“ dieser Person. Die Daten kommen vom Server, die eigenen braucht es dafür nicht. */
function seiteVon(person, [name, ...teile], ich) {
  const kann = Object.hasOwn(SEITEN, name) && SEITEN[name].Person, ziel = kann ? [name, ...teile] : ['start'], { bereich, leiste = ziel[0], Person } = SEITEN[ziel[0]]
  return { name: ['person', person, ...ziel].join('/'), bereich, leiste, ohneDaten: true, inhalt: <Person key={person} ich={ich} person={person} teile={ziel.slice(1)} /> }
}

starten({
  tabellen: TABELLEN,
  bereiche: BEREICHE,
  spaeter: SPAETER,
  motiv: { Zeichen, Landschaft, Panorama, Rand },
  einheiten: ['kcal', 'g', 'kg', 'mg', 'µg', 'ml', 'l', 'cm', 'min', 'h', '%'],
  symbole: SYMBOLE,
  leiste: [['start', 'nav.start'], ['kueche', 'nav.kueche'], ['eintragen', 'nav.eintragen'], ['verlauf', 'nav.verlauf'], ['mehr', 'nav.mehr']],
  wege: (adresse, ich) => { const { person, teile } = vorsatz(adresse, ich.id); return person ? seiteVon(person, teile, ich) : Object.hasOwn(SEITEN, teile[0]) ? seite(teile, ich) : null },
  startseite: (ich) => seite(['start'], ich),
  Streifen: [PersonStreifen],
  eintragText,
  eintragWerte,
  sobaldDa: zoneSetzen,
  lizenzen: { nennungen, lizenz, texte: [['Preact', preactLizenz], ['qrcode-generator', 'MIT License\n\nCopyright (c) 2009 Kazuhiko Arase\n\n' + erlaubnis], ['Manrope', schriftLizenz]] }
})
