# Tellersthenic: Webapp und Server. Datenbank ist der Dienst „db“ (postgres:18-alpine) in compose.yaml.
# Ohne „# syntax=“-Zeile: Es gilt das Dockerfile-Frontend der BuildKit-Fassung, die die CI über ihren Digest festhält.

# Basis-Images über Digest festgehalten (Stand 20.12.2026; auffrischen mit node werkzeuge/basis-digests.mjs)
# Die Stufe „bau“ läuft auf der Plattform des Baus (auch für arm64 ohne Emulation): Sie erzeugt nur Dateien, die auf
# jeder Plattform gleich sind.
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS bau
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY marke.js ./
COPY kern/gemeinsam ./kern/gemeinsam
COPY kern/web ./kern/web
COPY gemeinsam ./gemeinsam
COPY web ./web
# Lizenzhinweis und Nennungen zeigt die App auf der Seite „Lizenzen“ (beim Bau als Text eingebunden)
COPY LICENSE NENNUNGEN.md ./
RUN node web/bauen.mjs

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS laufzeit
# pg_dump, pg_restore und psql in derselben Hauptversion wie der Server (18), tini als PID 1, tzdata für TZ
RUN apk upgrade --no-cache && apk add --no-cache postgresql18-client tini tzdata
ENV NODE_ENV=production APP_SICHERUNG_ORDNER=/sicherung TZ=Europe/Berlin
WORKDIR /app
COPY package.json package-lock.json ./
# npm, npx und corepack werden zur Laufzeit nicht gebraucht und kommen aus dem Image
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /root/.npm
COPY marke.js ./
COPY kern/server ./kern/server
COPY kern/gemeinsam ./kern/gemeinsam
COPY server ./server
COPY gemeinsam ./gemeinsam
COPY --from=bau /app/web/dist ./web/dist
# Lizenzhinweis (MIT) und Nennungen der fremden Teile gehören zu jeder Weitergabe, auch zum Image
COPY LICENSE NENNUNGEN.md ./
RUN chmod 755 server/befehl.js && ln -s /app/server/befehl.js /usr/local/bin/tellersthenic \
 && mkdir -p /sicherung && chown node:node /sicherung && chmod 700 /sicherung
# Benutzer node hat die UID 1000; die Secret-Dateien der Compose-Datei müssen für diese UID lesbar sein
USER node
EXPOSE 8080
VOLUME /sicherung
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD wget -qO- "http://127.0.0.1:${APP_PORT:-8080}/api/v1/gesundheit" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/start.js"]
