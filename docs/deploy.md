# Deploy and environments

Governing decision: [ADR-0013](adr/0013-environments-and-deployment.md). One Docker image holds the server and the built apps;
local and production run the same topology: nginx → image → PostgreSQL.

```text
browser ──► nginx (deploy/v-multiplay.nginx.conf) ──► server image :8792 ──► PostgreSQL
                                                          ├─ /api       REST
                                                          ├─ /realtime  WebSocket
                                                          ├─ /display   apps/display
                                                          └─ /          apps/web (sign-in, menu, host panel, player)
```

The mount table is `apps/server/src/http/static-mounts.ts`. Paths that do not end in a known file extension fall
back to the app's `index.html`, so route parameters may hold dots (`/experiences/vuoo.sandbox`). The QR Code
join URL is `/?code=`, which the web app forwards to its player screen.

## Branch flow

Pull requests target `develop`. Merging `develop` into `main` runs `.github/workflows/deploy.yml`.

## Local modes

| Mode | Command | URL | Use |
|---|---|---|---|
| Development | `pnpm db:up`, `pnpm db:migrate`, `pnpm dev` | server 3000, web 5173, display 5174 | Day-to-day work with hot reload. Needs `.env.development` (from `.env.example`). |
| Production topology | `cp .env.local.example .env.local`, then `pnpm prod:local` | `http://localhost:8080` | Same image, same nginx vhost and path layout as production, HTTP only. Stop with `pnpm prod:local:down`. |

To test with phones on the same Wi-Fi, set in `.env.local` `LOCAL_BIND=0.0.0.0` and `PUBLIC_ORIGIN=http://<LAN IP>:<LOCAL_PORT>`
and allow the port in the firewall: the QR Code then points to the machine's LAN address. The local target accepts
HTTP only on localhost and private addresses (10/8, 172.16/12, 192.168/16); without TLS, passwords typed on a
phone cross the Wi-Fi in clear text, so use the `local` test account there, not a personal CIATEC account.

Sign-in uses the production CIATEC API in both modes (no fake). In `prod:local` the PostgreSQL port is 5433 so it
can run together with the development database.

Check a running environment with `pnpm smoke http://localhost:8080`: `GET /api/health`, WebSocket handshake on
`/realtime`, and HTML at `/` and `/display`. It uses no credentials.

## Configuration

Variables are validated at startup (`apps/server/src/config.ts`). In production the server prints the list of
missing or invalid variables (names only) and exits with status 1.

| Variable | Production | Meaning |
|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection string |
| `PUBLIC_ORIGIN` | required | `https://multiplay-game.ciatec.org`; default of the join URL and of both origin lists |
| `CIATEC_API_URL` | optional | default `https://api.ciatec.org/api/v1`; must be HTTPS in production |
| `DEPLOY_TARGET` | optional | `production` (default) or `local` (HTTP on localhost, cookies without `Secure`) |
| `TRUST_PROXY` | set by `compose.yaml` | client address from `X-Forwarded-For`, overwritten by nginx |
| `STATIC_ROOT` | set by the image | folder with the built apps |

Response headers: the server sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY` and
`Referrer-Policy: no-referrer` with every app file, and the nginx vhost sends `Strict-Transport-Security`, which
browsers apply once certbot has enabled TLS.

Templates: `.env.local.example` and `.env.production.example`. The production file lives on the host only.

## Production one-time setup (EC2 Games)

1. **DNS:** point `multiplay-game.ciatec.org` to the EC2 Games address.
2. **nginx:** copy `deploy/v-multiplay.nginx.conf` to `/etc/nginx/sites-available/v-multiplay.conf`, link it
   into `sites-enabled`, run `sudo nginx -t && sudo systemctl reload nginx`, then
   `sudo certbot --nginx -d multiplay-game.ciatec.org`.
3. **Runner access:** register the self-hosted runner for `ciatec-org/v-multiplay` with labels
   `self-hosted` and `ciatec-games-prod`, with the runner user in the `docker` group. In `ciatec-devops`
   (Settings, Actions, General) allow its reusable workflows to be used by repositories of the organization.
4. **Environment file:** create `/opt/v-multiplay/.env.production` from `.env.production.example`, with the
   real `DATABASE_URL`, mode `600`, owned by the runner user. It never goes into the repository.
5. **Database:** create the database and its user (see the pending decision below) and put the URL in the file.
6. **Operator bootstrap:** after the first deploy,
   `docker compose -f compose.yaml -f compose.production.yaml exec server node dist/admin-create.js --email … --name …`
   (the password is asked for without echo).
7. **Enable:** set the repository variable `DEPLOY_ENABLED` to `true` (Settings, Variables), then run the
   workflow with `workflow_dispatch` or merge `develop` into `main`.

## What a deploy does

1. Builds the image with `build-push-ghcr.yml` of `ciatec-devops` and publishes
   `ghcr.io/ciatec-org/v-multiplay:main` and `:sha-<7>`.
2. On the runner: tags the running image as `:previous`, pulls `:main`, recreates the `server` service. The
   container applies migrations and then starts; a failure stops it.
3. Polls `http://127.0.0.1:8792/api/health` (12 attempts, 10 s apart) and runs `smoke.mjs` inside the container.
4. On failure, tags `:previous` as `:main`, recreates the service and fails the job.

Manual rollback to a published build:

```sh
docker pull ghcr.io/ciatec-org/v-multiplay:sha-ABCDEF0
docker tag ghcr.io/ciatec-org/v-multiplay:sha-ABCDEF0 ghcr.io/ciatec-org/v-multiplay:main
docker compose -f compose.yaml -f compose.production.yaml up -d --no-deps --force-recreate server
```

Migrations are forward only: a rollback restores the code, not the schema.

## Pending decisions

Still to be confirmed by the product owner or the host administrator (items 1 and 2 are open questions, item 3
is only waiting for a go-ahead); nothing in the repository blocks on them except enabling the deploy.

1. **Docker on EC2 Games.** Install Docker once and add the runner user to the `docker` group. Without Docker
   the global workflow of `ciatec-devops` would have to change.
2. **Database placement.** A new database `vuoo_multiplay` (and its own user) on the RDS CIATEC already uses
   (recommended: backups and patches are already handled), or a PostgreSQL container on EC2 Games (needs a
   volume and a backup and restore routine).
3. **Port 8792.** Register it in the port table of `ciatec-devops` `docs/architecture.md` (documentation only,
   in the global repository).
