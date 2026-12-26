// Token von Verbindungen: Kürzel der App, dann 32 zufällige Byte. Gespeichert sind nur der SHA-256 und die ersten Zeichen zum Wiedererkennen.
import { randomBytes } from 'node:crypto'
import { tokenHash } from './hilfen.js'
import { MARKE } from '../../marke.js'

const PREFIX = MARKE.kurz + 'v_'
const TOKEN = new RegExp(`^Bearer (${PREFIX}[A-Za-z0-9_-]{43})$`)

export function neuesToken() {
  const token = PREFIX + randomBytes(32).toString('base64url')
  return { token, hash: tokenHash(token), anfang: token.slice(0, PREFIX.length + 4) }
}

/** Liest das Token aus „Authorization: Bearer …“ und sucht die eingeschaltete Verbindung dieser Art. */
export async function verbindungLesen(pool, kopf, art) {
  const m = TOKEN.exec(String(kopf || ''))
  if (!m) return null
  return (await pool.query('SELECT id, name, richtung FROM verbindung WHERE token_hash = $1 AND art = $2 AND aktiv AND (laeuft_ab IS NULL OR laeuft_ab > now())', [tokenHash(m[1]), art])).rows[0] ?? null
}
