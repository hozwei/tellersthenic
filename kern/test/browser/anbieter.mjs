// Kleiner OpenID-Anbieter für die Browserprüfung, auf 127.0.0.1; die App läuft unter localhost. Für den Browser sind das zwei fremde Seiten, wie
// später Nextcloud und die App. Aufruf: anbieter.mjs <port> <adresse der app>
import { createServer } from 'node:http'
import Provider from 'oidc-provider'

const [port, app] = process.argv.slice(2), issuer = `http://127.0.0.1:${port}`
const provider = new Provider(issuer, {
  clients: [{ client_id: 'probe', client_secret: 'geheim-geheim', redirect_uris: [`${app}/api/v1/oidc/rueckruf`], response_types: ['code'], grant_types: ['authorization_code'] }],
  claims: { openid: ['sub'], profile: ['name', 'preferred_username'], groups: ['groups'] }, scopes: ['openid', 'profile', 'email', 'groups'],
  pkce: { required: () => true }, features: { devInteractions: { enabled: false } },
  findAccount: (ctx, id) => ({ accountId: id, claims: () => ({ sub: id, name: 'Konto ' + id, preferred_username: id, groups: ['essen'] }) }),
  interactions: { url: (ctx, i) => `/interaktion/${i.uid}` }, cookies: { keys: ['test-schluessel'] }
})
const cb = provider.callback()
createServer(async (req, res) => {
  if (!req.url.startsWith('/interaktion/')) return cb(req, res)
  try {
    const d = await provider.interactionDetails(req, res)
    // Eine echte Seite mit Knopf, damit der Rückruf eine Weiterleitung nach einem Klick auf einer fremden Seite ist
    if (d.prompt.name === 'login' && req.method !== 'POST') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(`<!doctype html><title>Anbieter</title><form method="post"><button id="weiter">Weiter als carla</button></form>`) }
    const accountId = d.prompt.name === 'login' ? 'carla' : d.session.accountId
    const grant = new provider.Grant({ accountId, clientId: 'probe' })
    grant.addOIDCScope(d.params.scope)
    await provider.interactionFinished(req, res, { login: { accountId }, consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: false })
  } catch (e) { res.statusCode = 500; res.end(String(e)) }
}).listen(Number(port), '127.0.0.1', () => console.log('Anbieter: ' + issuer))
