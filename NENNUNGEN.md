# Nennungen und Lizenzen

Code und Texte von Tellersthenic stehen unter der [MIT-Lizenz](LICENSE). Fremde Teile behalten ihre eigene Lizenz. Alle hier genannten Lizenzen erlauben die Nutzung in einem Projekt unter MIT, auch kommerziell; sie verlangen, dass die Nennung erhalten bleibt. Wer Tellersthenic weitergibt oder Teile übernimmt, gibt diese Datei mit.

## Schrift, Bibliotheken und Grundlagen

| Teil | Urheber | Lizenz | Wo |
|---|---|---|---|
| [Kellersthenic](https://github.com/hozwei/kellersthenic) | Kellersthenic-Projekt | MIT | Vorlage für den Kern des Servers und der App und für das Aussehen |
| [Manrope](https://github.com/sharanda/manrope) | Mikhail Sharanda | [SIL Open Font License 1.1](web/schrift/Manrope-Lizenz.txt) | Oberfläche |
| [Preact](https://preactjs.com/) | Jason Miller und Mitwirkende | MIT | Oberfläche der App (gebündelt) |
| [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (`qrcode-generator`) | Kazuhiko Arase | MIT | QR-Code beim Einrichten des zweiten Faktors (gebündelt). „QR Code“ ist eine eingetragene Marke der DENSO WAVE INCORPORATED. |
| Liste häufiger Passwörter (Auszug aus `xato-net-10-million-passwords-1000000.txt`) | [SecLists](https://github.com/danielmiessler/SecLists), Daniel Miessler und Mitwirkende | MIT | Passwortregeln des Servers |

## Pakete des Servers

Diese Pakete laufen im Image (aus `package-lock.json`, ohne Werkzeuge für die Entwicklung). Die vollständige Stückliste liegt jedem Image als SBOM bei. `BlueOak-1.0.0` ist eine freizügige Lizenz wie MIT.

<!-- PAKETE:ANFANG (erzeugt mit werkzeuge/nennungen.mjs, nicht von Hand ändern) -->
| Paket | Version | Lizenz |
|---|---|---|
| [@fastify/accept-negotiator](https://www.npmjs.com/package/@fastify/accept-negotiator) | 2.1.3 | MIT |
| [@fastify/ajv-compiler](https://www.npmjs.com/package/@fastify/ajv-compiler) | 4.0.9 | MIT |
| [@fastify/cookie](https://www.npmjs.com/package/@fastify/cookie) | 11.1.6 | MIT |
| [@fastify/deepmerge](https://www.npmjs.com/package/@fastify/deepmerge) | 3.2.4 | MIT |
| [@fastify/error](https://www.npmjs.com/package/@fastify/error) | 4.3.0 | MIT |
| [@fastify/fast-json-stringify-compiler](https://www.npmjs.com/package/@fastify/fast-json-stringify-compiler) | 5.2.0 | MIT |
| [@fastify/forwarded](https://www.npmjs.com/package/@fastify/forwarded) | 3.1.2 | MIT |
| [@fastify/helmet](https://www.npmjs.com/package/@fastify/helmet) | 13.2.1 | MIT |
| [@fastify/merge-json-schemas](https://www.npmjs.com/package/@fastify/merge-json-schemas) | 0.2.2 | MIT |
| [@fastify/proxy-addr](https://www.npmjs.com/package/@fastify/proxy-addr) | 5.1.3 | MIT |
| [@fastify/rate-limit](https://www.npmjs.com/package/@fastify/rate-limit) | 11.3.1 | MIT |
| [@fastify/send](https://www.npmjs.com/package/@fastify/send) | 4.2.1 | MIT |
| [@fastify/static](https://www.npmjs.com/package/@fastify/static) | 11.0.0 | MIT |
| [@isaacs/nonrecursive-glob-match](https://www.npmjs.com/package/@isaacs/nonrecursive-glob-match) | 1.1.9 | BlueOak-1.0.0 |
| [@lukeed/ms](https://www.npmjs.com/package/@lukeed/ms) | 2.0.2 | MIT |
| [@pinojs/redact](https://www.npmjs.com/package/@pinojs/redact) | 0.4.0 | MIT |
| [abstract-logging](https://www.npmjs.com/package/abstract-logging) | 2.0.1 | MIT |
| [ajv](https://www.npmjs.com/package/ajv) | 8.20.0 | MIT |
| [ajv-formats](https://www.npmjs.com/package/ajv-formats) | 3.0.1 | MIT |
| [atomic-sleep](https://www.npmjs.com/package/atomic-sleep) | 1.0.0 | MIT |
| [avvio](https://www.npmjs.com/package/avvio) | 9.3.1 | MIT |
| [balanced-match](https://www.npmjs.com/package/balanced-match) | 4.0.4 | MIT |
| [brace-expansion](https://www.npmjs.com/package/brace-expansion) | 5.1.6 | MIT |
| [content-disposition](https://www.npmjs.com/package/content-disposition) | 3.1.0 | MIT |
| [cookie](https://www.npmjs.com/package/cookie) | 2.0.2 | MIT |
| [depd](https://www.npmjs.com/package/depd) | 2.0.0 | MIT |
| [dequal](https://www.npmjs.com/package/dequal) | 2.0.3 | MIT |
| [escape-html](https://www.npmjs.com/package/escape-html) | 1.0.3 | MIT |
| [fast-decode-uri-component](https://www.npmjs.com/package/fast-decode-uri-component) | 1.0.1 | MIT |
| [fast-deep-equal](https://www.npmjs.com/package/fast-deep-equal) | 3.1.3 | MIT |
| [fast-json-stringify](https://www.npmjs.com/package/fast-json-stringify) | 7.4.2 | MIT |
| [fast-querystring](https://www.npmjs.com/package/fast-querystring) | 1.1.2 | MIT |
| [fast-uri](https://www.npmjs.com/package/fast-uri) | 3.1.9 | BSD-3-Clause |
| [fast-uri](https://www.npmjs.com/package/fast-uri) | 4.2.4 | BSD-3-Clause |
| [fastify](https://www.npmjs.com/package/fastify) | 5.12.10 | MIT |
| [fastify-plugin](https://www.npmjs.com/package/fastify-plugin) | 6.0.1 | MIT |
| [fastq](https://www.npmjs.com/package/fastq) | 1.20.5 | ISC |
| [find-my-way](https://www.npmjs.com/package/find-my-way) | 9.10.2 | MIT |
| [glob](https://www.npmjs.com/package/glob) | 14.0.9 | BlueOak-1.0.0 |
| [helmet](https://www.npmjs.com/package/helmet) | 8.3.1 | MIT |
| [http-errors](https://www.npmjs.com/package/http-errors) | 2.0.1 | MIT |
| [inherits](https://www.npmjs.com/package/inherits) | 2.0.4 | ISC |
| [ip-address](https://www.npmjs.com/package/ip-address) | 10.7.7 | MIT |
| [ipaddr.js](https://www.npmjs.com/package/ipaddr.js) | 2.5.0 | MIT |
| [jose](https://www.npmjs.com/package/jose) | 6.3.1 | MIT |
| [json-schema-ref-resolver](https://www.npmjs.com/package/json-schema-ref-resolver) | 3.0.1 | MIT |
| [json-schema-traverse](https://www.npmjs.com/package/json-schema-traverse) | 1.0.0 | MIT |
| [light-my-request](https://www.npmjs.com/package/light-my-request) | 6.8.4 | BSD-3-Clause |
| [lru-cache](https://www.npmjs.com/package/lru-cache) | 11.6.3 | BlueOak-1.0.0 |
| [mime](https://www.npmjs.com/package/mime) | 3.0.0 | MIT |
| [minimatch](https://www.npmjs.com/package/minimatch) | 11.0.19 | BlueOak-1.0.0 |
| [minipass](https://www.npmjs.com/package/minipass) | 7.1.3 | BlueOak-1.0.0 |
| [oauth4webapi](https://www.npmjs.com/package/oauth4webapi) | 3.8.9 | MIT |
| [on-exit-leak-free](https://www.npmjs.com/package/on-exit-leak-free) | 2.1.2 | MIT |
| [openid-client](https://www.npmjs.com/package/openid-client) | 6.9.1 | MIT |
| [path-scurry](https://www.npmjs.com/package/path-scurry) | 3.0.3 | BlueOak-1.0.0 |
| [pg](https://www.npmjs.com/package/pg) | 8.23.1 | MIT |
| [pg-cloudflare](https://www.npmjs.com/package/pg-cloudflare) | 1.4.1 | MIT |
| [pg-connection-string](https://www.npmjs.com/package/pg-connection-string) | 2.14.1 | MIT |
| [pg-int8](https://www.npmjs.com/package/pg-int8) | 1.0.1 | ISC |
| [pg-pool](https://www.npmjs.com/package/pg-pool) | 3.14.0 | MIT |
| [pg-protocol](https://www.npmjs.com/package/pg-protocol) | 1.16.1 | MIT |
| [pg-types](https://www.npmjs.com/package/pg-types) | 2.2.0 | MIT |
| [pgpass](https://www.npmjs.com/package/pgpass) | 1.0.5 | MIT |
| [pino](https://www.npmjs.com/package/pino) | 10.4.0 | MIT |
| [pino-abstract-transport](https://www.npmjs.com/package/pino-abstract-transport) | 3.0.0 | MIT |
| [pino-std-serializers](https://www.npmjs.com/package/pino-std-serializers) | 7.1.0 | MIT |
| [postgres-array](https://www.npmjs.com/package/postgres-array) | 2.0.0 | MIT |
| [postgres-bytea](https://www.npmjs.com/package/postgres-bytea) | 1.0.1 | MIT |
| [postgres-date](https://www.npmjs.com/package/postgres-date) | 1.0.7 | MIT |
| [postgres-interval](https://www.npmjs.com/package/postgres-interval) | 1.2.0 | MIT |
| [preact](https://www.npmjs.com/package/preact) | 11.3.0 | MIT |
| [process-warning](https://www.npmjs.com/package/process-warning) | 5.1.1 | MIT |
| [qrcode-generator](https://www.npmjs.com/package/qrcode-generator) | 2.0.4 | MIT |
| [quick-format-unescaped](https://www.npmjs.com/package/quick-format-unescaped) | 4.0.4 | MIT |
| [real-require](https://www.npmjs.com/package/real-require) | 1.0.0 | MIT |
| [require-from-string](https://www.npmjs.com/package/require-from-string) | 2.0.2 | MIT |
| [ret](https://www.npmjs.com/package/ret) | 0.5.1 | MIT |
| [reusify](https://www.npmjs.com/package/reusify) | 1.1.0 | MIT |
| [rfdc](https://www.npmjs.com/package/rfdc) | 1.4.1 | MIT |
| [safe-regex2](https://www.npmjs.com/package/safe-regex2) | 5.1.2 | MIT |
| [safe-stable-stringify](https://www.npmjs.com/package/safe-stable-stringify) | 2.5.0 | MIT |
| [secure-json-parse](https://www.npmjs.com/package/secure-json-parse) | 4.1.1 | BSD-3-Clause |
| [semver](https://www.npmjs.com/package/semver) | 7.8.6 | ISC |
| [set-cookie-parser](https://www.npmjs.com/package/set-cookie-parser) | 4.1.1 | MIT |
| [setprototypeof](https://www.npmjs.com/package/setprototypeof) | 1.2.0 | ISC |
| [sonic-boom](https://www.npmjs.com/package/sonic-boom) | 4.2.1 | MIT |
| [split2](https://www.npmjs.com/package/split2) | 4.2.0 | ISC |
| [statuses](https://www.npmjs.com/package/statuses) | 2.0.2 | MIT |
| [thread-stream](https://www.npmjs.com/package/thread-stream) | 4.2.1 | MIT |
| [toad-cache](https://www.npmjs.com/package/toad-cache) | 3.7.4 | MIT |
| [toidentifier](https://www.npmjs.com/package/toidentifier) | 1.0.1 | MIT |
| [xtend](https://www.npmjs.com/package/xtend) | 4.0.2 | MIT |
<!-- PAKETE:ENDE -->
