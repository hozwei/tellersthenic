// Typen für die Prüfung mit tsc (JSDoc): Erweiterungen von Fastify durch app.js.
import 'fastify'
declare module 'fastify' {
  interface FastifyInstance {
    e: import('./einstellungen.js').Einstellungen
    pool: import('pg').Pool
    fach: import('./fach.js').Fach
    geheim: import('./geheim.js').Geheim
    ausgang: import('./ausgang.js').Ausgang
    auftraege: import('./auftrag.js').Auftraege
    routen: { method: string | string[], url: string, schema?: any, config?: any }[]
  }
  interface FastifyRequest {
    benutzer: { id: string, name: string, anzeigename: string, email: string | null, rolle: 'admin' | 'benutzer', erster_admin: boolean, passwort_aendern: boolean, lokal: boolean, totp: boolean, totp_einrichten: boolean } | null
    sitzungHash: Buffer | null
    sitzungArt: 'lokal' | 'oidc'
    verbindung: { id: string, name: string, richtung: 'lesen' | 'schreiben' | 'beide' } | null
    /** Hat die Route die Freigabe einer anderen Person geprüft? */
    freigabeGeprueft: boolean
  }
  interface FastifySchema {
    summary?: string
    description?: string
  }
  interface FastifyContextConfig {
    /** Pflicht für jede Route (app.js, RECHTE) */
    recht?: 'oeffentlich' | 'angemeldet' | 'admin' | 'mitglied' | 'verwalter' | 'person' | 'verbindung'
    /** bei recht person: Zweck der Freigabe, die gelten muss */
    zweck?: string
    /** bei recht mitglied: auch mit ruhender Mitgliedschaft */
    auchRuhend?: boolean
    trotzPasswortPflicht?: boolean
    trotzTotpPflicht?: boolean
    /** Große Antwort packen; nie für Antworten mit Geheimnissen (server/packen.js) */
    packen?: boolean
  }
}
