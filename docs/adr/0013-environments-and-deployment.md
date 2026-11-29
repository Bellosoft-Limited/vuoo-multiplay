# 0013 — Environments and deployment

Status: Accepted
Date: 2026-11-29

## Context

The platform shares the CIATEC games host with other games behind nginx. Production must be reproducible on a
developer machine, and one origin keeps cookies, origin checks and join links simple.

## Decision

**One origin with paths**

- Production origin `https://multiplay-game.ciatec.org`: `apps/web` at `/`, `apps/display` at `/display`, REST at
  `/api`, WebSocket at `/realtime` (WSS).

**One image**

- `infrastructure/docker/server.Dockerfile` builds the server bundle and both Vite apps. The server serves the apps
  itself through a small static handler (`apps/server/src/http/static-apps.ts`: longest-prefix mount, single-page
  fallback, traversal guard, immutable cache for hashed bundles, `no-cache` for `index.html`). The mount table
  `static-mounts.ts` is the only place that knows the paths; each app's Vite `base` equals its prefix.
- The entrypoint runs migrations and then the server (`set -e`): an invalid configuration or failed migration stops
  the container before it serves traffic.

**Environments**

- `pnpm dev`: server on 3000, web on 5173, Display on 5174; `pnpm db:up` starts only the development database.
  In development the two apps name each other with `VITE_DISPLAY_URL` and `VITE_WEB_ORIGIN`.
- `pnpm prod:local`: the production topology (nginx → image → PostgreSQL) at `http://localhost:8080`, with the same
  nginx vhost as production over HTTP. It uses the real CIATEC API.
- Production: `compose.yaml` + `compose.production.yaml` on the host, nginx in front.

**Configuration**

- `PUBLIC_ORIGIN` (required in production; join URL and allowed origins default to it), `CIATEC_API_URL`,
  `DEPLOY_TARGET` (`production` by default; `local` allows HTTP on localhost or a private LAN address and cookies
  without `Secure`), `TRUST_PROXY`, `STATIC_ROOT`. Production lists every missing or invalid variable by name and
  exits.

**Branches and deploy**

- Pull requests target `develop`. Merging `develop` into `main` builds the image and deploys it
  (`.github/workflows/deploy.yml`, gated by `vars.DEPLOY_ENABLED`), with rollback to the previous image.

## Alternatives considered

- **A subdomain per app** — more cookies, CORS and origin configuration.
- **Separate static image or nginx serving the files** — two artefacts to keep in sync.
- **`@fastify/static`** — a dependency for features the apps do not need.
- **A separate migration service** — does not run under the per-service restart of the deploy.

## Consequences

- Rollback restores only the image; migrations are forward only.
- Revisit a separate static host or CDN only if static traffic competes with realtime on one process.
- Operational details live in `docs/deploy.md`.
