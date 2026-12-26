// Schwerer Auftrag der Probe: läuft im eigenen Faden. daten.was sagt, was er tut.
import { isMainThread } from 'node:worker_threads'
import { Fehler } from '../../../server/hilfen.js'

export default async function (k) {
  const { was } = k.daten
  if (was === 'eingabe') throw new Fehler(400, 'fehler.eingabe')
  if (was === 'kaputt') throw new Error('kaputt')
  // Rechnet, ohne je Luft zu holen
  if (was === 'endlos') for (;;);
  if (was === 'melden') return { ergebnis: await k.melden({ anlass: 'wecker', titel: 'x' }) }
  if (was === 'offen') { setInterval(() => {}, 1000); await (await k.pool.connect()).query('SELECT 1 AS offen'); return }
  await k.pool.query(`UPDATE benutzer SET anzeigename = '' WHERE id = $1`, [k.person]).catch((/** @type {any} */ err) => { err.detail += 'GEHEIM'; k.log.error({ err }, 'Fehler im Faden') })
  k.log.info({ auftrag: k.id }, 'im Faden')
  const { rows: [z] } = await k.pool.query('SELECT anzeigename AS name FROM benutzer WHERE id = $1', [k.person])
  return { ergebnis: { faden: !isMainThread, name: z.name }, datei: { typ: 'text/csv', name: 'Bericht für März.csv', daten: Buffer.from('a;b\n1;2\n') } }
}
