// Test-Anbieter für die Anmeldung über OIDC (oidc-provider, zertifizierte Umsetzung) im selben Prozess, und eine Anmeldung über ihn.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import Provider from 'oidc-provider'
import { cookieHeisst, URL_APP } from './hilfe.js'

/** Konten beim Anbieter; Tests dürfen sie ändern. */
export const KONTEN = {
  anna: { sub: 'anna-1', name: 'Anna Beispiel', preferred_username: 'anna', email: 'anna@example.org', groups: ['familie', 'sport'] },
  otto: { sub: 'otto-1', name: 'Otto', preferred_username: 'otto', email: 'otto@example.org', groups: ['familie'] },
  // gleicher Name wie der lokale erste Admin: darf ihn nicht übernehmen
  chef: { sub: 'chef-extern', name: 'Fremder Chef', preferred_username: 'chef', groups: ['sport'] }
}

export async function anbieter() {
  let wer = 'anna'
  const srv = createServer()
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const issuer = `http://127.0.0.1:${srv.address().port}`
  const provider = new Provider(issuer, {
    clients: [{ client_id: 'probe', client_secret: 'geheim-geheim', redirect_uris: [`${URL_APP}/api/v1/oidc/rueckruf`], response_types: ['code'], grant_types: ['authorization_code'] }],
    claims: { openid: ['sub'], profile: ['name', 'preferred_username'], email: ['email'], groups: ['groups'] },
    scopes: ['openid', 'profile', 'email', 'groups'],
    pkce: { required: () => true },
    features: { devInteractions: { enabled: false } },
    findAccount: (ctx, id) => ({ accountId: id, claims: () => KONTEN[id] && { ...KONTEN[id], sub: id } }),
    interactions: { url: (ctx, i) => `/interaktion/${i.uid}` },
    cookies: { keys: ['test-schluessel'] }
  })
  provider.proxy = false
  const cb = provider.callback()
  srv.on('request', async (req, res) => {
    if (req.url.startsWith('/interaktion/')) {
      const details = await provider.interactionDetails(req, res)
      const grant = new provider.Grant({ accountId: wer, clientId: details.params.client_id })
      grant.addOIDCScope(details.params.scope)
      return provider.interactionFinished(req, res, { login: { accountId: wer }, consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: false })
    }
    cb(req, res)
  })
  return { issuer, setze: (k) => { wer = k }, ende: () => new Promise(r => { srv.closeAllConnections(); srv.close(r) }) }
}

/** Umgebungsvariablen dazu (hilfe.js, umgebung). */
export const anbieterEnv = (a, gruppe) => ({ APP_OIDC_AUSSTELLER: a.issuer, APP_OIDC_CLIENT_ID: 'probe', APP_OIDC_CLIENT_SECRET: 'geheim-geheim', APP_OIDC_GRUPPE: gruppe, APP_OIDC_UNSICHER_HTTP: 'ja' })

/** Folgt den Weiterleitungen beim Anbieter mit eigenem Cookie-Speicher bis zur Rückkehr an die App. */
export async function anmeldungUeber(app, { sitzung: vorhanden = null, frisch = false, merken = new Map() } = {}) {
  // Mit APP_PROXY von einer anderen Adresse: Viele Anmeldungen in einer Datei stießen sonst an die Grenze je Minute
  const eigene = { ...(vorhanden ? { cookie: vorhanden } : {}), ...(app.e.proxy.length ? { 'x-forwarded-for': `10.${[...randomBytes(3)].join('.')}` } : {}) }
  const start = await app.inject({ method: 'GET', url: '/api/v1/oidc/start' + (frisch ? '?frisch=1' : ''), headers: eigene })
  assert.equal(start.statusCode, 302)
  const ksOidc = [].concat(start.headers['set-cookie']).map(s => s.split(';')[0]).find(s => s.startsWith(cookieHeisst('_oidc') + '='))
  const jar = merken
  let ort = start.headers.location
  for (let i = 0; i < 10 && !ort.startsWith(URL_APP); i++) {
    const r = await fetch(ort, { redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
    for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const [k, ...v] = kv.split('='); jar.set(k, v.join('=')) }
    ort = new URL(r.headers.get('location'), ort).href
  }
  assert.ok(ort.startsWith(`${URL_APP}/api/v1/oidc/rueckruf?`), ort)
  const rueck = await app.inject({ method: 'GET', url: ort.slice(URL_APP.length), headers: { ...eigene, cookie: [ksOidc, vorhanden].filter(Boolean).join('; ') } })
  const gesetzt = (zusatz) => [].concat(rueck.headers['set-cookie'] || []).map(s => s.split(';')[0]).find(s => new RegExp('^' + cookieHeisst(zusatz) + '=.').test(s))
  return { status: rueck.statusCode, ort: rueck.headers.location, cookie: gesetzt(''), geraet: gesetzt('g') }
}
