// Startet den Kern mit dem Probe-Fach.
import { starten } from '../../../server/start.js'
import { fach } from './fach.js'

await starten(fach)
