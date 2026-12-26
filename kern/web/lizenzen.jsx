// Lizenzen und Nennungen in der App: CC BY, OFL und MIT verlangen sie. Die Texte übergibt das Fach (fach.js, lizenzen); beim Bau kommen sie als
// Text in die App, damit die Seite ohne Netz geht und immer zur Fassung passt. Die Nennungen zeigt ein kleiner Leser für genau die Formen, die
// dort vorkommen (Überschriften, Absätze, Tabellen, Links, Code), ohne HTML aus dem Text zu übernehmen.
import { t } from './sprache.js'
import { bloecke } from './nennungen.js'
import { fach } from './fach.js'
import { Abschnitt, Buehne, Rollend, Seite } from './seite.jsx'

/** Nur Links ins Netz werden Links; Pfade im Repo (README.md, docs/…) bleiben Text, die Seite zeigt die Lizenzen selbst. */
const extern = (url) => /^https:\/\/[^\s]+$/.test(url)

/** Inline: [Text](URL), `Code`, **fett**. Gibt Preact-Kinder zurück. */
export function inline(text) {
  const teile = []
  const muster = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g
  let rest = 0, m
  while ((m = muster.exec(text))) {
    if (m.index > rest) teile.push(text.slice(rest, m.index))
    if (m[1] !== undefined) teile.push(extern(m[2]) ? <a href={m[2]} target="_blank" rel="noopener noreferrer">{inline(m[1])}</a> : inline(m[1]))
    else if (m[3] !== undefined) teile.push(<code>{m[3]}</code>)
    else teile.push(<strong>{inline(m[4])}</strong>)
    rest = muster.lastIndex
  }
  if (rest < text.length) teile.push(text.slice(rest))
  return teile
}

function Block({ b }) {
  if (b.art === 'h1') return null // Die Seite hat ihren eigenen Titel
  if (b.art === 'h2') return <h2>{inline(b.text)}</h2>
  if (b.art === 'h3') return <h3>{inline(b.text)}</h3>
  if (b.art === 'p') return <p>{inline(b.text)}</p>
  return <Rollend klasse="tabelle"><table>
    <thead><tr>{b.kopf.map((k, i) => <th key={i} scope="col">{inline(k)}</th>)}</tr></thead>
    <tbody>{b.zeilen.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
  </table></Rollend>
}

export function Lizenzen() {
  const { nennungen, lizenz, texte } = fach.lizenzen, teile = bloecke(nennungen)
  return <Seite titel={t('nav.lizenzen')} zurueck="mehr">
    <Buehne><h1 class="ansage">{t('lizenzen.text')}</h1></Buehne>
    <div class="weiteres lizenzen">
      <div class="fliess">{teile.map((b, i) => <Block key={i} b={b} />)}</div>
      <Abschnitt titel={t('lizenzen.mit')}><pre class="lizenztext">{lizenz}</pre></Abschnitt>
      <Abschnitt titel={t('lizenzen.bibliotheken')}>{texte.map(([name, text]) => <details key={name}><summary>{name}</summary><div class="auf-inhalt"><pre class="lizenztext">{text}</pre></div></details>)}</Abschnitt>
    </div>
  </Seite>
}
