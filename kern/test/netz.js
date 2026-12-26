// Fremdes Netz für Tests: ein https-Server auf 127.0.0.1 mit eigenem Zertifikat und Namen, die zu öffentlichen Adressen auflösen. Der Ausgang prüft wie im
// Betrieb und wird erst danach zum Testserver umgelenkt. Aufgerufene Namen, die hier nicht stehen, gibt es nicht.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let zertifikat
function zertifikatLesen(namen) {
  if (zertifikat) return zertifikat
  const o = mkdtempSync(join(tmpdir(), 'app-tls-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=Test', '-addext', 'subjectAltName=' + namen.map(n => 'DNS:' + n).join(','), '-keyout', join(o, 'k.pem'), '-out', join(o, 'c.pem')], { stdio: 'ignore' })
  return (zertifikat = { key: readFileSync(join(o, 'k.pem')), cert: readFileSync(join(o, 'c.pem'), 'utf8') })
}
export const NAMEN = { 'dienst.example': '93.184.216.1', 'a.unter.example': '93.184.216.2', 'offen.example': '93.184.216.3', 'zweite.example': '93.184.216.4', 'fcm.googleapis.com': '93.184.216.5', 'web.push.apple.com': '93.184.216.6', 'updates.push.services.mozilla.com': '93.184.216.7', 'xn--rezepte-test.example': '93.184.216.8' }

/** @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, koerper: Buffer) => void} antwort */
export async function netz(t, antwort) {
  let offen = 0
  const { key, cert } = zertifikatLesen(Object.keys(NAMEN)), gesehen = [], gefragt = [], namen = { ...NAMEN }
  const horchen = async (req, res) => { const b = []; for await (const d of req) b.push(d); const koerper = Buffer.concat(b); gesehen.push({ host: req.headers.host, url: req.url, methode: req.method, kopf: req.headers, koerper }); antwort(req, res, koerper) }
  const s = https.createServer({ key, cert }, horchen), klar = http.createServer(horchen)
  for (const x of [s, klar]) { await new Promise(ok => x.listen(0, '127.0.0.1', () => ok(null))); t.after(() => { x.closeAllConnections(); x.close() }) }
  s.on('secureConnection', () => { offen++ })
  const port = /** @type {any} */ (s.address()).port
  return {
    gesehen, gefragt, namen, verbindungen: () => offen, klar: /** @type {any} */ (klar.address()).port,
    /** Für new Ausgang(e, ziele, …) und bauen(…, {ausgang}). */
    mehr: {
      ca: cert, leitung: () => ({ address: '127.0.0.1', port }),
      aufloesen: async (name) => { gefragt.push(name); const l = [].concat(typeof namen[name] === 'function' ? namen[name]() : namen[name] ?? []); if (!l.length) throw Object.assign(new Error('nein'), { code: 'ENOTFOUND' }); return l.map(address => ({ address, family: isIP(address) })) }
    }
  }
}
