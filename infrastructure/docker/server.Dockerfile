# One image for local and production (ADR-0013): the server (Fastify + ws) and the built static apps.
# The server bundle is built with esbuild and the apps with Vite; the final image needs no node_modules.
# Build from the repository root: docker build -f infrastructure/docker/server.Dockerfile .

FROM node:24.18.0-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline \
      --filter @vuoo/server... --filter @vuoo/web... --filter @vuoo/display... \
 && pnpm --filter @vuoo/server --filter @vuoo/web --filter @vuoo/display build

FROM node:24.18.0-alpine AS runtime
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/drizzle \
    STATIC_ROOT=/app/public
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/server/dist ./dist
COPY --from=build --chown=node:node /repo/apps/server/drizzle ./drizzle
# One folder per mount of apps/server/src/http/static-mounts.ts.
COPY --from=build --chown=node:node /repo/apps/web/dist ./public/web
COPY --from=build --chown=node:node /repo/apps/display/dist ./public/display
COPY --chown=node:node scripts/smoke.mjs ./smoke.mjs
COPY --chown=node:node infrastructure/docker/entrypoint.sh ./entrypoint.sh
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" > /dev/null || exit 1
# Migrations run first and the container exits if they fail (fail fast); then the server starts.
CMD ["sh", "entrypoint.sh"]
