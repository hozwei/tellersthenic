// „Bist du es wirklich?“: Vor Heiklem, etwa einer langen Freigabe, verlangt der Server eine Anmeldung, die höchstens 10 Minuten her ist. Mit einem
// Passwort hier bestätigt sie das Blatt selbst. Ein Konto über einen Anmeldedienst hat hier keines: Er öffnet sich, und danach geht es an derselben
// Stelle weiter (rueckkehr.js).
import { useRef, useState } from 'preact/hooks'
import { api, ApiFehler } from './api.js'
import { t } from './sprache.js'
import { Feld, Meldung } from './teile.jsx'
import { Blatt, fest } from './seite.jsx'
import { Haupt, useHandeln } from './bausteine.jsx'
import { rueckkehrMerken, rueckkehrVergessen } from './rueckkehr.js'

const DIENST = '/api/v1/oidc/start?frisch=1'
/** Öffnet den Anmeldedienst. Vorher fragt die App nach, ob er erreichbar ist: Sonst stünde statt ihrer eine Fehlerseite da, auf dem Handy ohne Weg zurück. */
async function zumDienst(konto, adresse, wahl) {
  const r = await fetch(DIENST, { redirect: 'manual', signal: AbortSignal.timeout(15000) }).catch(() => { throw new ApiFehler(0, { meldung: null }) })
  if (r.type !== 'opaqueredirect') throw new ApiFehler(r.status, await r.json().catch(() => null))
  rueckkehrMerken(konto, adresse, wahl)
  location.assign(DIENST)
  // Bis die Seite geht, bleibt der Knopf beschäftigt. Kommt die Person mit „Zurück“ wieder, steht sie wie vorher da
  await new Promise(ok => addEventListener('pageshow', ok, { once: true }))
  rueckkehrVergessen()
}

/**
 * satz: was gleich geschieht und warum das eine Anmeldung braucht; hinweis: was danach zu wissen ist; knopf: Aufschrift; handeln: tut es, sobald die
 * Sitzung frisch ist, und wirft, was hier stehen soll. adresse und wahl: wohin der Anmeldedienst zurückführt und was die Seite dort braucht; grund:
 * Schlüssel, warum er abgelehnt hat.
 */
export function Bestaetigen({ ich, satz, hinweis, knopf, handeln, adresse, wahl, grund, zu }) {
  const [passwort, setPasswort] = useState(''), { fehler, laeuft, handeln: versuchen } = useHandeln(() => (grund ? new ApiFehler(403, { meldung: t('anmelden.' + grund) }) : null)), form = useRef(null)
  const feld = () => form.current?.querySelector('input[name=passwort]')
  const bestaetigen = () => api('/ich/bestaetigen', { methode: 'POST', daten: { passwort } }).catch(f => { if (f.schluessel === 'totp.passwort_falsch') feld()?.select(); throw f })
  const senden = (e) => { e.preventDefault(); versuchen(async () => { await bestaetigen(); await handeln() }) }
  return <Blatt titel={t('frisch.titel')} zu={zu} fuss={<><Meldung fehler={fehler} />{ich.anbieter
    ? <Haupt laeuft={laeuft} tun={() => versuchen(() => zumDienst(ich.id, adresse, wahl))} data-frisch>{t('frisch.neu_anmelden')}</Haupt>
    : <Haupt type="submit" form="bestaetigen" fehlt={!passwort && t('frisch.erst_passwort')} zeigen={() => feld()?.focus()} laeuft={laeuft} data-frisch>{knopf}</Haupt>}</>}>
    <p>{fest(satz)}</p>
    {ich.anbieter ? <p>{t('frisch.oeffnet', { anbieter: ich.anbieter })}</p>
      : <form id="bestaetigen" ref={form} onSubmit={senden}>
        <input type="text" autocomplete="username" value={ich.name} hidden readOnly />
        <Feld label={t('anmelden.passwort')} type="password" name="passwort" autocomplete="current-password" value={passwort} maxLength={200} onInput={e => setPasswort(e.currentTarget.value)} /></form>}
    {hinweis && <p class="leise klein">{hinweis}</p>}</Blatt>
}
