// Küche, Eintragen und Verlauf, solange es ihre Seiten noch nicht gibt: Bühne mit dem Weg des Bereichs und ein Satz, was hierher kommt.
import { t } from '../../kern/web/sprache.js'
import { Buehne, Seite, ansage } from '../../kern/web/seite.jsx'

export function Leer({ name }) {
  const frage = t(name + '.frage')
  return <Seite titel={t('nav.' + name)}><Buehne><h1 class={ansage(frage)}>{frage}</h1></Buehne><div class="weiteres"><p>{t(name + '.leer')}</p></div></Seite>
}
