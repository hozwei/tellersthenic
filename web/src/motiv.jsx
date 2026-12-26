// Das Bild der App: der Weg. Kantige Flächen mit Licht- und Schattenseite, eine zackige Kante zur Seite, darin die gestrichelte Route. Die Zeichnungen
// tragen keine Angabe, die nicht auch als Text dasteht; der Kern setzt sie in die Bühne (kern/web/fach.js, motiv).
import { TAGESWEG, ZIEL, bahn, bisAnteil, boden, linie, punktBei, stelle } from './weg.js'

const z = (x) => +x.toFixed(1)
/** Zeichen der App: T wie Teller, der halbe Teller liegt am Stamm. Auf jeder Seite in denselben Farben; Pfade wie in web/icon.svg. */
export const Zeichen = () => <svg viewBox="0 0 22 20" width="30" height="28" aria-hidden="true"><path fill="#FFE14D" d="M0 0H22V5.6A8 8 0 0 0 14 13.6V20H7V7H0Z" /><path fill="#FF9A5C" d="M22 7.2A6.4 6.4 0 0 0 22 20V18.2A4.6 4.6 0 0 1 22 9ZM22 10.2A3.4 3.4 0 0 0 22 17Z" /></svg>

/** Zackige Kante auf der Breite b; links: wie oft sie sich links neben dem Bild wiederholt. */
const ZACKEN = [[0, 11], [.18, 22], [.36, 10], [.57, 19], [.75, 8]]
const Kante = ({ b = 390, h = 26, links = 0 }) => <path class="vorn" d={`M${-links * b} ${h + 1}L${Array.from({ length: links + 1 }, (_, i) => ZACKEN.map(([u, hoch]) => z(b * (i - links + u)) + ' ' + (h - hoch)).join(' ')).join(' ')} ${b} ${h - 25}V${h + 1}Z`} />
/** Übergang der Bühne in den Grund der Seite. */
export const Rand = () => <svg class="kante" viewBox="0 0 390 26" preserveAspectRatio="none" aria-hidden="true"><Kante /></svg>

/** Wegweiser: Fuß bei x, y; Höhe h. dunkel: Schatten rundum, wo der Grund hell ist. */
function Wegweiser({ x, y, h, farbe, rand = farbe, dunkel }) {
  const mast = `M${z(x)} ${z(y)}V${z(y - h * 1.08)}`, schild = `M${z(x - h * .12)} ${z(y - h * .96)}h${z(h * .74)}l${z(h * .2)} ${z(h * .17)}-${z(h * .2)} ${z(h * .17)}h${z(-h * .74)}Z`
  return <>{dunkel && <path d={mast + schild} fill="none" stroke={dunkel} stroke-width="7" stroke-linejoin="round" stroke-linecap="round" />}
    <path d={mast} stroke={rand} stroke-width="3" stroke-linecap="round" /><path d={schild} fill={farbe} stroke={rand} stroke-width="2" stroke-linejoin="round" /></>
}

const LICHT = '#FFE4A3', VORN = '#164A41', ROUTE = '#F6DEB1'
const TAG_BODEN = boden(TAGESWEG, 13, 5), TAG_LINIE = linie(TAGESWEG)
/** Weiter hinten wird alles kleiner. */
const groesse = ([, y]) => .62 + .38 * (y - 100) / 112
/**
 * Landschaft der Startseite und der Anmeldung. b, h: Maße; k: Maßstab; x, y: verschieben. anteil: gegessen / Ziel (null: noch kein Ziel, dann ohne
 * Wegweiser und ohne Standort); halte: [{bei, war}] Wegpunkte; sonne: aus, wenn die Seite dort etwas anderes zeigt. Land, Weg und Kante gehen
 * links über das Bild hinaus: In breiten Fenstern mit einer Spalte bleibt es so groß wie am Handy und zeigt dort mehr Land (stil.css, .landschaft).
 */
export function Landschaft({ b = 390, h = 200, k = .72, x = 0, y = 0, anteil = null, halte = [], sonne = true }) {
  const hier = anteil === null ? null : punktBei(TAGESWEG, stelle(anteil)), g = hier && groesse(hier), ziel = punktBei(TAGESWEG, ZIEL)
  return <svg class="landschaft" viewBox={`0 0 ${b} ${h}`} preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
    <g transform={`translate(${z(b - 530 * k + x)} ${z(h - 240 * k + y)}) scale(${k})`}>
      {sonne && <circle cx="410" cy="92" r="46" fill="#F3B666" />}<g data-huegel><path fill="#9ABFA6" d="M-1000 240V170L-880 156 -760 172 -600 148 -440 176 -300 190 -60 178 52 164 148 146 250 122 356 116 430 86 530 66V240" />
      <path fill="#679B84" d="M-1000 240V212L-860 196 -720 206 -600 188 -560 204 -420 210 -300 214 -60 206 120 178 250 122 234 152 340 144 430 86 414 126 530 106V240" /><path fill="#337761" d="M-1000 240V218L-820 224 -640 214 -460 224 -300 222 -60 216 110 184 214 194 350 156 424 170 530 132V240" /></g>
      <path fill={VORN} d="M120 240L300 208 396 218 530 176V240" />
      <path d={TAG_BODEN} fill={VORN} opacity=".6" /><path d={TAG_LINIE} fill="none" stroke={ROUTE} stroke-width="2.5" stroke-dasharray="6 6" />
      {anteil > 0 && <path d={linie(bisAnteil(TAGESWEG, stelle(anteil)))} fill="none" stroke={LICHT} stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />}
      {anteil !== null && <Wegweiser x={ziel[0]} y={ziel[1] - 1} h={38} farbe={LICHT} dunkel={VORN} />}
      {halte.map((m, i) => { const p = punktBei(TAGESWEG, stelle(m.bei)), s = groesse(p); return m.war ? <circle key={i} cx={z(p[0])} cy={z(p[1])} r={z(9 * s)} fill={LICHT} /> : <circle key={i} cx={z(p[0])} cy={z(p[1])} r={z(8 * s)} fill={VORN} stroke={ROUTE} stroke-width={z(2.5 * s)} /> })}
      {hier && <><circle cx={z(hier[0])} cy={z(hier[1])} r={z(18 * g)} fill={LICHT} opacity=".35" /><circle cx={z(hier[0])} cy={z(hier[1])} r={z(10 * g)} fill="var(--kontrast)" stroke={LICHT} stroke-width={z(3.5 * g)} /></>}
    </g><Kante b={b} h={h} links={2} /></svg>
}

// ---- Am Rechner: je Bereich ein eigener Weg im freien Rest der linken Spalte. Zu sehen ist immer x 60 bis 470 (stil.css, .panorama) ----
const Route = ({ weg, dunkel, hell, breit = 15, schmal = 5 }) => <><path d={boden(weg, breit, schmal)} fill={dunkel} opacity=".7" /><path d={linie(weg)} fill="none" stroke={hell} stroke-opacity=".75" stroke-width="2.5" stroke-dasharray="7 7" /></>

const Haus = ({ x, y, b, h, d, wand, dach, fenster }) => <><path fill={wand} d={`M${x} ${y}v${-h}h${b}v${h}z`} /><path fill={dach} d={`M${x - 6} ${y - h}l${b / 2 + 6} ${-d} ${b / 2 + 6} ${d}z`} />
  {fenster.map(([dx, dy]) => <path key={dx} fill="#FFC94A" d={`M${x + dx} ${y - dy}h9v10h-9z`} />)}</>
const Marktstand = ({ x, y, b, n }) => <g data-marktstand><path fill="#150F4A" d={`M${x + 4} ${y}v26h${b - 8}v-26z`} />{Array.from({ length: n }, (_, i) => <path key={i} fill={i % 2 ? '#F5F6FF' : '#FF9F43'} d={`M${z(x + i * b / n)} ${y - 8}h${z(b / n)}v14h${z(-b / n)}z`} />)}</g>
const GASSE = bahn(['ab', 150, 312], ['kehre', 352, 262, 236, 22], ['kehre', 276, 222, 204, 14], ['bis', 326, 190])
const Marktgasse = () => <><circle cx="300" cy="104" r="50" fill="#FFC94A" /><path fill="#8E86DC" d="M0 190L90 158 168 172 262 136 350 150 440 128 530 146V300H0" /><path fill="#6257BE" d="M0 226L110 188 196 200 262 136 250 172 380 186 440 128 430 168 530 176V300H0" />
  <Haus x={208} y={200} b={32} h={30} d={18} wand="#40379A" dach="#231C66" fenster={[[12, 22]]} /><Haus x={338} y={202} b={36} h={34} d={18} wand="#40379A" dach="#231C66" fenster={[[8, 26], [20, 26]]} />
  <path fill="#40379A" d="M0 262L130 218 236 226 352 200 440 212 530 190V300H0" /><Haus x={110} y={238} b={60} h={56} d={26} wand="#231C66" dach="#150F4A" fenster={[[12, 44], [38, 44]]} /><Haus x={398} y={232} b={64} h={54} d={26} wand="#231C66" dach="#150F4A" fenster={[[12, 42], [42, 42]]} />
  <path fill="#231C66" d="M0 300L150 262 300 272 430 236 530 246V300" /><Route weg={GASSE} dunkel="#150F4A" hell="#F5F6FF" /><Marktstand x={68} y={250} b={66} n={6} /><Marktstand x={396} y={252} b={66} n={6} /></>

/** Beet: n Pflanzen auf der Breite b, Größe s. */
const Beet = ({ x, y, b, n, s, gruen }) => <><path fill="#0B1841" d={`M${x} ${y}l${s * .5} ${-s * .4}h${b - s}l${s * .5} ${s * .4}z`} />{Array.from({ length: n }, (_, i) => {
  const u = x + s * .8 + i * (b - s * 1.6) / (n - 1), o = (dx, dy) => z(u + s * dx) + ' ' + z(y - s * dy)
  return <g key={i}><path fill={gruen} d={`M${o(0, .12)}L${o(-.46, .62)} ${o(-.3, .98)} ${o(0, .5)} ${o(.3, .98)} ${o(.46, .62)}Z`} /><path fill={i % 2 ? '#FF7F50' : '#FFB347'} d={`M${o(-.15, .3)}h${z(s * .3)}l${z(-s * .15)} ${z(s * .26)}z`} /></g>
})}</>
const PFAD = bahn(['ab', 96, 312], ['kehre', 276, 262, 232, 26], ['kehre', 222, 212, 190, 17], ['bis', 336, 160])
const Gartenpfad = () => <><circle cx="396" cy="92" r="46" fill="#FFD79A" /><path fill="#86ABC9" d="M0 186L80 154 166 168 268 128 372 142 460 118 530 132V300H0" /><path fill="#5583A8" d="M0 222L120 182 210 194 268 128 262 164 390 178 460 118 456 158 530 164V300H0" />
  <path d="M346 168h184M346 176h184M356 188v-28M392 188v-28M428 188v-28M464 188v-28M500 188v-28" fill="none" stroke="#EDF6FF" stroke-opacity=".7" stroke-width="2.5" />
  <path fill="#2F5C86" d="M0 262L140 214 250 224 372 190 456 204 530 186V300H0" /><path fill="#143457" d="M0 300L130 262 290 274 430 238 530 250V300" /><Beet x={330} y={222} b={150} n={6} s={20} gruen="#86ABC9" /><Beet x={40} y={244} b={120} n={4} s={24} gruen="#86ABC9" />
  <Route weg={PFAD} dunkel="#0B1841" hell="#EDF6FF" /><Beet x={338} y={274} b={176} n={5} s={32} gruen="#5583A8" /></>

const Baum = ({ x, y, s, hell, dunkel }) => { const o = (dx, dy) => z(x + s * dx) + ' ' + z(y - s * dy); return <><path d={`M${x} ${y}v${-s * .4}`} stroke="#0B3141" stroke-width={z(Math.max(2, s * .09))} />
  <path fill={dunkel} d={`M${o(0, 1.35)}L${o(.36, .95)} ${o(.3, .42)} ${o(0, .3)} ${o(-.3, .42)} ${o(-.36, .95)}Z`} /><path fill={hell} d={`M${o(0, 1.35)}L${o(-.36, .95)} ${o(-.3, .42)} ${o(-.04, .72)}Z`} /></> }
const ALLEE = bahn(['ab', 60, 312], ['kehre', 316, 264, 234, 25], ['kehre', 254, 216, 196, 15], ['bis', 424, 148]), ALLEE_ENDE = punktBei(ALLEE, .95)
const BAEUME = [[206, 206, 26], [350, 196, 24], [168, 220, 36], [388, 212, 34], [118, 240, 50], [438, 234, 48], [48, 268, 70], [500, 262, 66]]
/** weg: Anteil, der schon gegangen ist. */
const Allee = ({ weg }) => <><circle cx="420" cy="92" r="50" fill="#FFB9A8" /><path fill="#8CC7C2" d="M0 192L96 162 180 174 286 134 380 146 460 122 530 134V300H0" /><path fill="#55A19E" d="M0 228L120 190 214 202 286 134 278 170 396 182 460 122 456 160 530 168V300H0" />
  <path fill="#2B7579" d="M0 266L140 222 256 232 372 202 452 214 530 196V300H0" /><path fill="#124853" d="M0 300L150 266 300 278 440 240 530 250V300" /><Route weg={ALLEE} dunkel="#0B3141" hell="#E9FFFC" />
  {weg > 0 && <path d={linie(bisAnteil(ALLEE, weg))} fill="none" stroke="#FF8FA3" stroke-width="4.5" stroke-linecap="round" />}
  {BAEUME.map(([x, y, s]) => <Baum key={x} x={x} y={y} s={s} hell="#55A19E" dunkel="#2B7579" />)}<Wegweiser x={ALLEE_ENDE[0]} y={ALLEE_ENDE[1]} h={34} farbe="#FF8FA3" dunkel="#0B3141" /></>

const STERNE = [[60, 40, 2], [150, 16, 1.6], [230, 62, 2.2], [320, 22, 1.6], [478, 30, 2], [110, 96, 1.6], [290, 100, 1.5]]
const GABEL = [bahn(['ab', 292, 238], ['kehre', 150, 212, 192, 15], ['bis', 226, 166]), bahn(['ab', 292, 238], ['kehre', 432, 210, 190, 15], ['bis', 346, 160])], ZUR_GABEL = bahn(['ab', 170, 316], ['bis', 292, 238])
const Weggabelung = () => <><g fill="#FAF6FF">{STERNE.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}</g><path fill="#F4EBC8" d="M398 44a36 36 0 1 0 45 46a32 32 0 0 1-45-46Z" /><path fill="#8F7BC4" d="M0 196L104 160 186 174 286 136 384 150 456 126 530 140V300H0" />
  <path fill="#6A54A6" d="M0 232L126 192 214 204 286 136 280 172 396 186 456 126 454 164 530 170V300H0" /><path fill="#45338A" d="M0 268L140 226 262 236 388 206 460 218 530 200V300H0" /><path fill="#241A5E" d="M0 300L150 268 310 280 440 244 530 254V300" />
  {GABEL.map((w, i) => <Route key={i} weg={w} dunkel="#140D3F" hell="#FAF6FF" breit={9} />)}<Route weg={ZUR_GABEL} dunkel="#140D3F" hell="#FAF6FF" breit={18} schmal={10} />
  <path d="M292 232v-70" stroke="#FAF6FF" stroke-width="3" stroke-linecap="round" /><path fill="#D9F84A" stroke="#FAF6FF" stroke-width="2" stroke-linejoin="round" d="M292 164h38l10 8-10 8h-38z" /><path fill="#F4EBC8" stroke="#FAF6FF" stroke-width="2" stroke-linejoin="round" d="M292 186h-32l-10 8 10 8h32z" /></>

const ART = { kueche: Marktgasse, eintragen: Gartenpfad, verlauf: Allee, profil: Weggabelung }
/** bereich: Farbwelt der Seite. „Heute“ hat seine eigene Landschaft. */
export function Panorama({ bereich, weg = 0 }) {
  const Bild = ART[bereich]
  return Bild ? <svg class="landschaft panorama nur-breit" viewBox="0 0 530 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true" data-panorama={bereich}><Bild weg={weg} /></svg> : null
}
