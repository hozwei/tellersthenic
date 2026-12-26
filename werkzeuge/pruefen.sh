#!/bin/bash
# Browserprüfungen einer Arbeitskopie, jede mit eigener Datenbank, eigenem Server und Test-Anbieter.
# Aufruf in der Arbeitskopie: bash werkzeuge/pruefen.sh [webkit|chromium] [kern|app]     kern: Hülle mit dem Probe-Fach, app: Oberfläche und Verhalten
#   NUR                nur diese Prüfung des Teils: kern, oder oberflaeche, verhalten, startbildschirm, haushalt, freigaben, konto, einstieg
#   PORT               Port der App, der Anbieter bekommt PORT+1 (Vorgabe 18700)
#   OHNE_BAU, LAUF     für mehrere Läufe zugleich in einer Arbeitskopie: vorher einmal gebaut, nicht noch einmal bauen; Zusatz am Namen des Ergebnisordners
#   APP_BROWSER        Befehl vor node, der den Browser bereitstellt (Bibliotheken, NODE_PATH mit playwright), sonst leer
#   APP_CHROMIUM, APP_BROWSER_LIB  Chromium aus einem anderen Paket und Ordner mit Bibliotheken für den Browser, sonst leer
#   APP_TEST_DB_HOST, APP_TEST_DB_PORT, APP_TEST_DB_BENUTZER, APP_PG_BIN, LD_LIBRARY_PATH: Testdatenbank wie bei npm test
# Ergebnis: ergebnis/browser/<motor>-<Prüfung>/, für „oberflaeche“ ergebnis/browser/<motor>-app/ (Ausgabe, Serverlog, Bilder). Ende 1 bei Abweichungen
# in einer der Prüfungen und wenn eine ohne Ergebnis endet, 2, wenn sich etwas nicht starten ließ.
set -u
cd "$(dirname "$0")/.."
MOTOR="${1:-webkit}" TEIL="${2:-kern}" PORT="${PORT:-18700}"; ANBIETER=$((PORT + 1)) DB="eg_ui_$PORT" ADRESSE="http://localhost:$PORT" S='' A=''
case "$TEIL" in
  kern) BAUEN=kern/test/probe/bauen.mjs START=kern/test/probe/server/start.js; ALLE=(kern);;
  app) BAUEN=web/bauen.mjs START=server/start.js; ALLE=(oberflaeche verhalten startbildschirm haushalt freigaben konto einstieg);;
  *) echo "Teil: kern oder app"; exit 2;;
esac
# Jede Prüfung heißt wie ihre Datei, nur die des Kerns liegt woanders
datei() { [ "$1" = kern ] && echo kern/test/browser/kerntest.cjs || echo "test/browser/$1.cjs"; }
[ -z "${NUR:-}" ] || { [[ " ${ALLE[*]} " == *" $NUR "* ]] || { echo "Prüfung „$NUR“ gibt es im Teil $TEIL nicht: ${ALLE[*]}"; exit 2; }; ALLE=("$NUR"); }
export PGHOST="${APP_TEST_DB_HOST:-127.0.0.1}" PGPORT="${APP_TEST_DB_PORT:-5432}" PGUSER="${APP_TEST_DB_BENUTZER:-postgres}"
PSQL="${APP_PG_BIN:+$APP_PG_BIN/}psql"
sql() { "$PSQL" -d "${2:-postgres}" -qAt -c "$1" 2>/dev/null; }
ende() { [ -z "$S$A" ] || { kill $S $A 2>/dev/null; wait $S $A 2>/dev/null; S='' A=''; sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)"; }; }
trap ende EXIT
mkdir -p ergebnis/browser; [ -n "${OHNE_BAU:-}" ] || node "$BAUEN" > ergebnis/browser/bau.log 2>&1 || { cat ergebnis/browser/bau.log; exit 2; }

pruefe() { # <Name der Prüfung>
  local Z="$PWD/ergebnis/browser/$MOTOR-${1/oberflaeche/app}${LAUF:-}" R P
  for P in "$PORT" "$ANBIETER"; do (exec 3<>"/dev/tcp/127.0.0.1/$P") 2>/dev/null && { echo "Port $P ist belegt"; return 2; }; done
  rm -rf "$Z"; mkdir -p "$Z/sicherung"
  sql "DROP DATABASE IF EXISTS $DB WITH (FORCE)"; sql "CREATE DATABASE $DB" || { echo "Testdatenbank fehlt ($PGHOST:$PGPORT)"; return 2; }
  node kern/test/browser/anbieter.mjs "$ANBIETER" "$ADRESSE" > "$Z/anbieter.log" 2>&1 & A=$!
  env APP_URL="$ADRESSE" APP_PORT="$PORT" APP_DB_HOST="$PGHOST" APP_DB_PORT="$PGPORT" APP_DB_NAME="$DB" APP_DB_BENUTZER="$PGUSER" APP_GEHEIM_SCHLUESSEL=nur-fuer-die-browserpruefung-000000 \
    APP_ADMIN_NAME=chef APP_ADMIN_PASSWORT=Start-Passwort-1 APP_SICHERUNG_ORDNER="$Z/sicherung" APP_OIDC_AUSSTELLER="http://127.0.0.1:$ANBIETER" APP_OIDC_CLIENT_ID=probe APP_OIDC_CLIENT_SECRET=geheim-geheim \
    APP_OIDC_GRUPPE=essen APP_OIDC_UNSICHER_HTTP=ja node "$START" > "$Z/server.log" 2>&1 & S=$!
  for _ in $(seq 1 60); do node -e "fetch('http://127.0.0.1:$PORT/api/v1/gesundheit').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" && break; sleep 0.5; done
  export DB_ZAHL="\"$PSQL\" -d $DB -qAt -c 'SELECT count(*) FROM anmeldegeraet'" ENGINE="$MOTOR"
  timeout 1500 ${APP_BROWSER:-} node "$PWD/$(datei "$1")" "$ADRESSE" "$Z/ergebnis.json" 2>&1 | tee "$Z/ausgabe.txt"
  R=${PIPESTATUS[0]}
  # Stürzt der Browser ab, bleibt node womöglich nichts mehr zu tun: Dann endet es mit 0
  [ -s "$Z/ergebnis.json" ] || { echo "Prüfung „$1“: kein Ergebnis (Ende $R)"; R=1; }
  grep -E '"level":(50|60)' "$Z/server.log" && { echo "Fehler im Serverlog"; R=1; }
  ende
  return "$R"
}
GESAMT=0
for N in "${ALLE[@]}"; do pruefe "$N"; R=$?; if [ "$R" = 2 ]; then GESAMT=2; elif [ "$R" != 0 ] && [ "$GESAMT" = 0 ]; then GESAMT=1; fi; done
exit "$GESAMT"
