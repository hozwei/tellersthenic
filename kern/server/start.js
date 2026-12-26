// Einstieg im Container (die App ruft starten(fach) auf): Einstellungen prüfen, Datenbank anpassen (vorher sichern), ersten Admin anlegen, Server starten.
import { EinstellungsFehler, lesen } from './einstellungen.js'
import { pool as neuerPool } from './db.js'
import { MigrationsFehler, migrieren } from './migration.js'
import { vorUpdateSichern, zeitplan } from './sicherung.js'
import { sicherstellen } from './erster-admin.js'
import { bauen, VERSION } from './app.js'
import { aufraeumen } from './aufbewahrung.js'
import { abgebrochen } from './zurueckspielen.js'
import { fachLesen } from './fach.js'
import { MARKE } from '../../marke.js'

async function warten(pool, log) {
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); return }
    catch (err) {
      if (i >= 30) throw new Error(`Datenbank nicht erreichbar: ${err.message}`)
      if (i === 1) log('Warte auf die Datenbank …')
      await new Promise(r => setTimeout(r, 2000))
    }
  }
}

async function anlaufen(fachRoh) {
  const fach = fachLesen(fachRoh)
  const e = lesen(process.env, fach)
  const pool = neuerPool(e.db)
  const log = (s) => console.log(`[${MARKE.technisch}] ${s}`)
  log(`Version ${VERSION}`)
  await warten(pool, log)
  if (await abgebrochen(pool)) throw new MigrationsFehler('Ein Zurückspielen ist abgebrochen. Beenden mit dem Befehl: wiederherstellen --fortsetzen')
  const angewendet = await migrieren(pool, {
    log, ordner: fach.migrationen,
    vorher: async (von, ziel) => {
      const s = await vorUpdateSichern(e, von, ziel)
      log(s.neu ? `Vor dem Update gesichert: ${s.name}` : `Sicherung vor diesem Update besteht schon (letzter Versuch abgebrochen): ${s.name}`)
    }
  })
  if (angewendet.length) log(`Datenbank angepasst: ${angewendet.join(', ')}`)
  for (const schritt of fach.startschritte) await schritt(pool, log)
  // Erst bauen, dann der erste Admin: Scheitert hier etwas, wäre sein Einmalpasswort schon ausgegeben und beim nächsten Start weg
  const app = await bauen(e, pool, fach)
  await sicherstellen(pool, e, log, fach)
  const stopp = zeitplan(e, pool, app.log, async () => {
    const weg = await aufraeumen(pool, fach)
    for (const f of weg.fehler) app.log.error(`Aufbewahrung bei einem Besitzer gescheitert: ${f}`)
    app.log.info(`Aufbewahrung: ${weg.grabsteine} gelöschte Einträge, ${weg.haushalte} aufgelöste Haushalte, ${weg.konflikte} Konfliktfassungen, ${weg.protokoll} Protokollzeilen entfernt${weg.ausgelassen ? `, ${weg.ausgelassen} waren besetzt und kommen beim nächsten Mal dran` : ''}`)
  })
  const ende = async (signal) => {
    log(`${signal}: beende`)
    // Hängt eine Abfrage, endete sonst nichts von selbst, und Docker bräche nach 10 Sekunden ab
    setTimeout(() => { log('Beenden dauert zu lange, Abbruch'); process.exit(1) }, 8000).unref()
    stopp()
    // Vor allem anderen: Laufende Aufträge brauchen die Datenbank, um sich freizugeben
    await app.auftraege.stoppen().catch(() => {})
    await app.close().catch(() => {})
    await pool.end().catch(() => {})
    process.exit(0)
  }
  process.on('SIGTERM', ende)
  process.on('SIGINT', ende)
  await app.listen({ host: '0.0.0.0', port: e.port })
  app.auftraege.starten()
}

/** @param {any} fachRoh Übergabe des Fachs (fach.js) */
export function starten(fachRoh) {
  return anlaufen(fachRoh).catch(err => {
    const bekannt = err instanceof EinstellungsFehler || err instanceof MigrationsFehler
    console.error(`[${MARKE.technisch}] Start abgebrochen: ${bekannt ? err.message : err.stack}`)
    process.exit(1)
  })
}
