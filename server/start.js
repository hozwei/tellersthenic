// Startet den Server der App.
import { starten } from '../kern/server/start.js'
import { fach } from './fach.js'

await starten(fach)
