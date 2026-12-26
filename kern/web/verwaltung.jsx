// Verwaltung für Admins: Konten und Sicherungen. Inhalte der Personen zeigt sie nicht.
import { useState } from 'preact/hooks'
import { api } from './api.js'
import { t } from './sprache.js'
import { Auswahl, Feld, Meldung } from './teile.jsx'
import { Abschnitt, Blatt, Buehne, Posten, Seite, fragen, melden, useEinmal, useVomServer } from './seite.jsx'

const LEER = { name: '', anzeigename: '', email: '', rolle: 'benutzer' }

export function Benutzer({ ich }) {
  const { wert: liste, laden, fehler: ladefehler } = useVomServer('/benutzer', { immer: true })
  const [fehler, setFehler] = useState(null) // der einer eigenen Änderung; im Blatt „Neuer Benutzer“ steht nur er
  const [einmal, setEinmal] = useState(null)
  const [neu, setNeu] = useState(null)
  const [wer, setWer] = useState(null)
  const [nurEiner, laeuft] = useEinmal() // Doppeltippen: der zweite Aufruf während des ersten tut nichts
  const tun = (fn) => nurEiner(async () => { setFehler(null); try { await fn(); await laden(); return true } catch (e) { setFehler(e) } })
  const anlegen = (ev) => { ev.preventDefault(); tun(async () => {
    const r = await api('/benutzer', { methode: 'POST', daten: { ...neu, email: neu.email || null } })
    setNeu(null); setEinmal({ name: r.benutzer.name, passwort: r.passwort })
  }) }
  const b = liste?.find(x => x.id === wer)
  const aendern = (daten) => tun(() => api('/benutzer/' + b.id, { methode: 'PATCH', daten }))
  const passwort = () => tun(async () => { const r = await api(`/benutzer/${b.id}/passwort`, { methode: 'POST' }); setWer(null); setEinmal({ name: b.name, passwort: r.passwort }) })
  const abmelden = () => tun(async () => { await api(`/benutzer/${b.id}/abmelden`, { methode: 'POST' }); setWer(null); melden(t('benutzer.abgemeldet', { name: b.name })) })
  const totpZurueck = async () => (await fragen({ titel: t('benutzer.totp_zuruecksetzen'), text: t('benutzer.totp_frage', { name: b.name }), ja: t('benutzer.zuruecksetzen') })) &&
    tun(async () => { await api(`/benutzer/${b.id}/totp-zuruecksetzen`, { methode: 'POST' }); setWer(null); melden(t('benutzer.totp_zurueckgesetzt', { name: b.name })) })
  const loeschen = async () => (await fragen({ titel: t('benutzer.loeschen_titel', { name: b.name }), text: [t('benutzer.loeschen_frage', { name: b.name }), t('fach.konto_bleibt'), t('freigaben.loeschen_sicherung')].join(' '), ja: t('benutzer.loeschen'), gefahr: true })) &&
    tun(async () => { await api('/benutzer/' + b.id, { methode: 'DELETE' }); setWer(null) })
  const kurz = (x) => [t('konto.rolle.' + x.rolle), x.erster_admin && t('benutzer.erster'), !x.aktiv && t('benutzer.inaktiv'), x.oidc && t('benutzer.oidc'), x.lokal && !x.totp && t('benutzer.ohne_totp')].filter(Boolean).join(' · ')
  return <Seite titel={t('nav.benutzer')} zurueck="mehr">
    <Buehne><p class="frage">{t('benutzer.frage')}</p><h1 class="riesig riesig-klein">{liste ? liste.length : '–'}<small>{t(liste?.length === 1 ? 'benutzer.konto_eins' : 'benutzer.konten')}</small></h1></Buehne>
    <div class="weiteres">
      {!b && !neu && <Meldung fehler={fehler || ladefehler} />}
      <ul class="posten">{liste?.map(x => <Posten key={x.id} titel={x.anzeigename} zusatz={x.name + ' · ' + kurz(x)} tun={() => { setFehler(null); setWer(x.id) }} data-benutzer={x.name} />)}</ul>
    </div>
    <div class="daumen"><button type="button" class="hauptknopf" onClick={() => { setFehler(null); setNeu(LEER) }}>{t('benutzer.neu')}</button></div>
    {neu && <Blatt titel={t('benutzer.neu')} zu={() => setNeu(null)} fuss={<><Meldung fehler={fehler} /><button class="hauptknopf" form="benutzer-neu" aria-busy={laeuft || undefined}>{t('benutzer.anlegen')}</button></>}>
      <form id="benutzer-neu" onSubmit={anlegen} class="gruppe-eng">
        <Feld label={t('benutzer.name')} hinweis={t('benutzer.name_regel')} value={neu.name} pattern="[a-z0-9][a-z0-9._\-]{1,39}" onInput={e => setNeu({ ...neu, name: e.currentTarget.value.toLowerCase() })} autocapitalize="none" required />
        <Feld label={t('benutzer.anzeigename')} value={neu.anzeigename} maxLength={80} onInput={e => setNeu({ ...neu, anzeigename: e.currentTarget.value })} required />
        <Feld label={t('benutzer.email')} type="email" value={neu.email} onInput={e => setNeu({ ...neu, email: e.currentTarget.value })} />
        <Auswahl label={t('benutzer.rolle')} wert={neu.rolle} setzen={rolle => setNeu({ ...neu, rolle })} optionen={[['benutzer', t('konto.rolle.benutzer')], ['admin', t('konto.rolle.admin')]]} />
      </form></Blatt>}
    {einmal && <Blatt bleibt titel={t('benutzer.einmal_titel', { name: einmal.name })} zu={() => setEinmal(null)} fuss={(zu) => <button type="button" class="hauptknopf" onClick={zu}>{t('allgemein.fertig')}</button>}>
      <code class="codetext" data-einmalpasswort>{einmal.passwort}</code><p class="leise">{t('benutzer.einmal_text')}</p></Blatt>}
    {b && <Blatt titel={b.anzeigename} zu={() => setWer(null)}>
      <p class="leise">{b.name} · {kurz(b)}</p>
      {/* Gelang die Änderung, aber nicht das Nachladen, steht hier noch der Stand davor: Dann sagt es das Blatt */}
      <Meldung fehler={fehler || ladefehler} />
      {!b.erster_admin && <ul class="posten">
        <Posten titel={t(b.rolle === 'admin' ? 'benutzer.zum_benutzer' : 'benutzer.zum_admin')} symbol={null} tun={() => aendern({ rolle: b.rolle === 'admin' ? 'benutzer' : 'admin' })} />
        {b.id !== ich.id && <Posten titel={t(b.aktiv ? 'benutzer.deaktivieren' : 'benutzer.aktivieren')} symbol={null} tun={() => aendern({ aktiv: !b.aktiv })} />}
        {b.lokal && <Posten titel={t('benutzer.passwort')} symbol={null} tun={passwort} />}
        {b.totp && b.id !== ich.id && <Posten titel={t('benutzer.totp_zuruecksetzen')} tun={totpZurueck} />}
        {b.id !== ich.id && <Posten titel={t('benutzer.abmelden')} symbol={null} tun={abmelden} />}
        {b.id !== ich.id && <Posten titel={<span class="gefahr">{t('benutzer.loeschen')}</span>} tun={loeschen} />}
      </ul>}</Blatt>}
  </Seite>
}

export function Sicherungen() {
  const { wert: liste, laden, fehler: ladefehler } = useVomServer('/sicherungen', { immer: true })
  const [eigener, setFehler] = useState(null), fehler = eigener || ladefehler
  const [nurEiner, laeuft] = useEinmal()
  const jetzt = () => nurEiner(async () => { setFehler(null); try { await api('/sicherungen', { methode: 'POST' }); await laden(); melden(t('sicherungen.fertig')) } catch (e) { setFehler(e) } })
  const zeit = (z) => new Date(z).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
  const neueste = liste?.[0]
  return <Seite titel={t('nav.sicherungen')} zurueck="mehr">
    <Buehne><p class="frage">{t(neueste ? 'sicherungen.letzte' : 'sicherungen.frage')}</p><h1 class="ansage">{neueste ? zeit(neueste.zeit) : liste ? t('sicherungen.leer') : '…'}</h1></Buehne>
    <div class="weiteres"><Abschnitt titel={t('sicherungen.alle')} unter={t('sicherungen.hinweis')}>
      <ul class="eintraege">{liste?.map(s => <li key={s.name}><span>{zeit(s.zeit)}<small>{s.name} · {(s.groesse / 1024).toLocaleString('de-DE', { maximumFractionDigits: 0 })} KB</small></span></li>)}</ul></Abschnitt></div>
    <div class="daumen"><Meldung fehler={fehler} /><button type="button" class="hauptknopf" onClick={jetzt} aria-busy={laeuft || undefined}>{t('sicherungen.jetzt')}</button></div>
  </Seite>
}
