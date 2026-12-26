# Tellersthenic

**An open platform for food and health.** · [Deutsche Fassung](README.md)

Tellersthenic is a web app for households: keep track of what you eat, cook and shop together, and keep an eye on your health. You install it yourself with a Compose file, and all data stays on your server.

> **Status: preview.** The foundation is in place: accounts, households, sharing and offline use. The food diary, food database, kitchen and health features are being built. It is too early for real data.

## What is there already

- **Several people:** accounts with a second factor, or sign-in through Nextcloud and any other OpenID Connect provider. The admin creates accounts.
- **Households:** invite, join, leave, with roles. A person can belong to more than one.
- **Sharing by area:** each person decides who sees what, and for how long. By default nobody sees anything, not even an admin, and every look is logged.
- **Offline:** you can always add entries. They sync as soon as there is a connection. Sensitive data is not kept on the device by default.

The user interface is in German.

## Quick start

Requirements: a machine with Docker and Docker Compose (2.23.1 or later), an address of its own without a subfolder (e.g. `essen.example.org`) and a reverse proxy with HTTPS in front of it.

```sh
mkdir tellersthenic && cd tellersthenic
curl -fsSLO https://raw.githubusercontent.com/hozwei/tellersthenic/main/compose.yaml
openssl rand -base64 32 > db_passwort.txt
openssl rand -base64 32 > geheim_schluessel.txt
chmod 400 db_passwort.txt geheim_schluessel.txt
sudo chown 1000:1000 db_passwort.txt geheim_schluessel.txt   # the service reads them as UID 1000
# Adjust APP_URL, APP_ADMIN_NAME and APP_PROXY in compose.yaml, then:
docker compose up -d --wait
docker compose logs tellersthenic | grep -i passwort   # one-time password of the first admin, valid for 72 hours
```

Then open `https://essen.example.org`, sign in, set a password of your own and set up the second factor. The password is only in the log of this one container. If it is gone, for example after a change to `compose.yaml`, `docker compose exec tellersthenic tellersthenic admin-passwort <name>` issues a new one.

**Keep `geheim_schluessel.txt` safe,** separately from the backups, for example in a password manager. It encrypts the second factors and credentials in the database. If it is lost, the command `totp-zuruecksetzen <name>` resets each second factor one by one, and the person then sets it up again.

### Reverse proxy

Forward all requests to `http://<machine>:8080` with `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`. With Caddy this is enough:

```
essen.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Do not cache responses, allow requests up to 4 MB, and do not set your own `Content-Security-Policy` or `Permissions-Policy` headers, the app sends its own. If the proxy runs directly on the same machine, keep the port as given; `APP_PROXY` names the network from which Docker sees it. The preset is `172.16.0.0/12`. On a machine with many Docker networks it may be a different one. The log then says “Anfrage von … abgelehnt” (request rejected) with the right address. If the proxy runs on another machine, use the port `"8080:8080"` in `compose.yaml`, put its address in `APP_PROXY`, and let a firewall admit only the proxy to that port.

### Proxy as a container

If the proxy runs as a container on the same machine, a shared network connects the two instead of a port:

```sh
docker network create --subnet 172.30.0.0/24 proxy
```

In `compose.yaml`, delete the `ports:` section of the `tellersthenic` service, set `APP_PROXY: 172.30.0.0/24`, and add the network `proxy` under `networks:` of the service and at the bottom of the file with `external: true`. The proxy forwards to `http://tellersthenic:8080`. Attach nothing else to this network: whatever is connected there counts as the proxy.

## Environment variables

Secret values can also be given as `…_DATEI` (“file”), in which case the container reads them from that file (Docker secret). A mistake stops the start with a clear message in the log.

| Variable | Default | Meaning |
|---|---|---|
| `APP_URL` | required | Public address without a path, exactly as in the browser |
| `APP_ADMIN_NAME` | required for the first start | Name of the first admin, not `admin` or `root`. This account can never be demoted or deleted |
| `APP_ADMIN_PASSWORT` | generated | Initial password. Without it, one is written to the log once |
| `APP_GEHEIM_SCHLUESSEL` | required | Master key for everything encrypted in the database, at least 32 characters. Do not change it later |
| `APP_DB_PASSWORT` | – | Database password |
| `APP_DB_HOST`, `APP_DB_PORT`, `APP_DB_NAME`, `APP_DB_BENUTZER` | `db`, `5432`, `tellersthenic`, `tellersthenic` | Database connection |
| `APP_PROXY` | – | Addresses of the reverse proxy (IP or network, separated by commas). The app then only accepts requests from there. Always set it behind a proxy, otherwise all people count as one address |
| `APP_PORT` | `8080` | Port inside the container |
| `TZ` | `Europe/Berlin` | Time zone. It determines when nightly jobs start and when a day ends on the server, including in the database. Set it to yours |
| `APP_SICHERUNG_UHRZEIT` | `03:15` | Time of the nightly backup |
| `APP_SICHERUNG_ANZAHL` | `14` | Number of nightly backups to keep |
| `APP_KONTAKT` | address of this repo | E-mail or https address that outside services see as a contact, for example the push services |
| `APP_AUSGANG_GESPERRT` | – | Further networks the app must never contact (separated by commas), for example your public IPv6 range. Private networks are always blocked |
| `APP_OIDC_AUSSTELLER` | – | Address of the identity provider. Without it, sign-in through OpenID Connect is off |
| `APP_OIDC_CLIENT_ID`, `APP_OIDC_CLIENT_SECRET`, `APP_OIDC_GRUPPE` | required with OIDC | Credentials at the provider and the group whose members may sign in |
| `APP_OIDC_NAME` | `Nextcloud` | Name on the sign-in button |
| `APP_OIDC_SITZUNG_TAGE` | `14` | After this many days, sign-in at the provider is required again (1 to 90) |
| `APP_OIDC_GRUPPEN_CLAIM`, `APP_OIDC_SCOPE`, `APP_OIDC_ALG` | `groups`, `openid profile email groups`, `RS256` | Change only if the provider requires it |

At the provider, register `https://essen.example.org/api/v1/oidc/rueckruf` as the redirect address. For development and tests only: `APP_SICHERUNG_ORDNER`, `APP_PG_BIN`, `APP_OIDC_UNSICHER_HTTP`.

## Operation

**Backup:** every night the container writes a backup to the volume `sicherung`. There is also one before each database change made by an update, one before each restore, and those made by hand. Of these three kinds, three each are kept, and after 90 days only the most recent. Copy the volume to a second machine regularly. Backups cannot be downloaded in the app: they contain everyone's data.

**Deleted data** remains in the backups for as long as they are kept.

**Commands,** with `docker compose exec tellersthenic tellersthenic <command>`:

| Command | Effect |
|---|---|
| `sicherungen`, `sichern` | list backups; back up now |
| `wiederherstellen <name>` | restore a backup, see below |
| `admin-passwort <name>` | new one-time password for a local account |
| `totp-zuruecksetzen <name>` | reset the second factor (phone lost) |
| `haushalt-zurueckgeben [<household>]` | bring back a dissolved household, without a name a list |
| `haushalt-verwalter <household> <name>` | make a member a manager |
| `migrieren` | update the database, the start does this too |

**Restore:** stop the service, restore, start again.

```sh
docker compose stop tellersthenic
docker compose run --rm tellersthenic tellersthenic wiederherstellen <name from the list>
docker compose up -d tellersthenic
```

Content comes from the backup, while accounts, passwords, households and sharing stay as they are now. Nothing that has since been revoked or deleted comes back to life. `--rechte-der-sicherung` also takes the permissions of that time, for example after an account was taken over. If it is interrupted, `wiederherstellen --fortsetzen` continues. Afterwards everyone signs in again.

**Moving to a new server:** set it up there with the same `geheim_schluessel.txt` and start it, copy the backup in with `docker compose cp <file> tellersthenic:/sicherung/` and restore as above. The new server cannot know what has been blocked since the backup. Therefore only the first admin is active afterwards and enables the other accounts on the page “Benutzer” (users), and each person confirms their own sharing. With `--rechte-der-sicherung`, accounts and memberships apply right away.

**Update:** `docker compose pull && docker compose up -d`. For steady operation, use a fixed tag instead of `latest`. To go back, use the old tag together with the backup `vor-update-…`.

**Health:** `GET /api/v1/gesundheit` answers with 200 when the server and database are running.

**Outgoing connections:** the app only contacts services it needs for a feature. At present these are the identity provider, if you set one up, and the browsers' push services, if someone turns on notifications. Their content is encrypted.

## Development

Node 26, PostgreSQL 18, few packages, no framework on the server besides Fastify. `kern/` holds everything that knows nothing about food (accounts, sync, households, sharing, operation) and is tested with a small domain of its own. Code and comments are in German.

```sh
# also needs pg_dump, pg_restore and psql 18, in the path or in the folder given by APP_PG_BIN
npm ci
APP_TEST_DB_HOST=127.0.0.1 APP_TEST_DB_PORT=5432 APP_TEST_DB_PASSWORT=… npm test   # needs a PostgreSQL 18 in which it may create databases
npm run typen
```

The API is described in [docs/openapi.json](docs/openapi.json), and the running server provides it at `/api/v1/openapi.json`. The origin of the core is listed in [kern/HERKUNFT.md](kern/HERKUNFT.md).

**No issues and no pull requests:** this repo is a source to use and fork. Report vulnerabilities confidentially, as described in [SICHERHEIT.md](SICHERHEIT.md).

## Health notice

Tellersthenic is not a medical device and does not replace medical or nutritional advice.

## License

Code and texts are under the [MIT License](LICENSE). Third-party parts keep their own licenses, all credits are listed in [NENNUNGEN.md](NENNUNGEN.md).
