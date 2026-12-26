// Übergabe des Fachs an den Kern (kern/server/fach.js, FELDER).
import { fileURLToPath } from 'node:url'
import { zusammenfuehren } from '../kern/server/beschreibung.js'
import { BEREICHE, OHNE_BEREICH } from '../gemeinsam/bereiche.js'
import { TABELLEN } from '../gemeinsam/tabellen.js'
import { profil } from './tabellen/profil.js'

const hier = (pfad) => fileURLToPath(new URL(pfad, import.meta.url))

export const fach = {
  tabellen: zusammenfuehren(TABELLEN, { profil }),
  bereiche: BEREICHE,
  ohneBereich: OHNE_BEREICH,
  migrationen: hier('./migrationen/'),
  web: hier('../web/dist/'),
  beimAnlegen: async (c, person) => { await c.query(`INSERT INTO profil (id, benutzer_id, herkunft) VALUES ($1, $1, 'server') ON CONFLICT (id) DO NOTHING`, [person]) }
}
