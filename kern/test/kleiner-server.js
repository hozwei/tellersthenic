// Kleiner Server für die App in Node: Zeilen mit Version, POST /abgleich, /zeilen/lesen, /personen/zeilen/lesen. Setzt fetch.
//   art 'netz': kein Netz; 'weg': führt aus und verliert die Antwort (einmal); status: diese Antwort auf alles; halt: Promise, auf das jede Antwort wartet
//   gesehen: [Pfad, Körper]; anfragen: Anfrage und Zeile → Konflikt? oder „unbekannt“; nachgesehen: Zeilen, nach denen das Gerät umsonst fragte; fremd: Antwort für andere Personen; seite: Zeilen je Antwort
export function kleinerServer() {
  const o = { zeilen: new Map(), nr: 0, art: null, anfragen: new Map(), gesehen: [], status: null, haushalte: [], fremd: null, seite: 100, nachgesehen: [] }
  o.legen = (tabelle, id, daten, mehr = {}) => { const z = { tabelle, id, haushalt_id: null, daten, version: ++o.nr, aenderung_nr: o.nr, geaendert_geraet: '2026-12-01T10:00:00.000Z', geloescht: false, ...mehr }; o.zeilen.set(id, z); return z }
  globalThis.fetch = async (url, { body }) => {
    if (o.art === 'netz') throw new Error('kein Netz')
    const b = JSON.parse(body), pfad = url.slice(7); o.gesehen.push([pfad, b])
    if (o.halt) await o.halt
    if (o.status) return Response.json({ fehler: 'fehler.x', meldung: 'x' }, { status: o.status })
    if (pfad === '/zeilen/lesen') {
      const alle = [...o.zeilen.values()].filter(z => z.tabelle === b.tabelle && !z.geloescht && (z.haushalt_id ?? undefined) === b.haushalt_id && (b.alle || (z.daten.datum >= b.von && z.daten.datum <= b.bis))).sort((p, q) => (p.id < q.id ? -1 : 1)).filter(z => !b.weiter || z.id > b.weiter.id)
      return Response.json({ zeilen: alle.slice(0, o.seite), weiter: alle.length > o.seite ? { tag: null, id: alle[o.seite - 1].id } : null })
    }
    if (pfad === '/personen/zeilen/lesen') return Response.json(o.fremd)
    const ergebnisse = b.aenderungen.map(e => {
      const k = b.anfrage + e.id
      if (e.nachsehen && !o.anfragen.has(k)) { o.nachgesehen.push(e.id); o.anfragen.set(k, 'unbekannt') }
      if (o.anfragen.get(k) === 'unbekannt') return { tabelle: e.tabelle, id: e.id, status: 'unbekannt', zeile: null }
      if (!o.anfragen.has(k)) {
        if (e.daten?.text === 'verboten') return { tabelle: e.tabelle, id: e.id, status: 'abgelehnt', fehler: 'abgleich.schema', zeile: null }
        const da = o.zeilen.get(e.id), konflikt = !!da && da.version !== e.version_basis
        o.legen(e.tabelle, e.id, e.daten ?? da?.daten, { geloescht: e.geloescht, haushalt_id: e.haushalt_id, geaendert_geraet: e.geaendert_geraet }); o.anfragen.set(k, konflikt)
      } else o.wiederholt = (o.wiederholt || 0) + 1
      const z = o.zeilen.get(e.id); return { tabelle: e.tabelle, id: e.id, status: o.anfragen.get(k) ? 'konflikt' : 'ok', gewinner: 'geraet', zeile: { ...z, daten: z.geloescht ? null : z.daten } }
    })
    if (o.art === 'weg') { o.art = null; throw new Error('Antwort verloren') }
    return Response.json({ ergebnisse, haushalte: o.haushalte, freigaben: [], hinweise: [], konflikte: 0, stroeme: b.stroeme.map(q => {
      const neue = [...o.zeilen.values()].filter(z => z.aenderung_nr > q.seit && (q.strom.startsWith('h:') ? z.haushalt_id === q.strom.slice(2) : !z.haushalt_id && (z.tabelle === 'geheimnis') === q.strom.startsWith('empf')) && !(z.daten?.datum < b.fenster_ab[z.tabelle] && z.aenderung_nr <= (q.laden_bis || o.nr)))
      return { strom: q.strom, aenderungen: neue.map(z => ({ ...z, daten: z.geloescht ? null : z.daten })), stand: Math.max(o.nr, 1), mehr: false, voll: false, laden_bis: q.laden_bis || Math.max(o.nr, 1), bereinigt: 0 }
    }) })
  }
  return o
}
