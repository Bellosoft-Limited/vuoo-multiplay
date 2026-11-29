# 0014 — Continuous integration

Status: Accepted
Date: 2026-11-29

## Context

Several developers contribute games and platform changes in parallel. The invariants (isolation, language,
localization, dependency direction) are checked by tools, not by memory, and a red build must never reach
`develop` or `main`.

## Decision

- GitHub Actions. Workflow `ci.yml` runs on every pull request and on pushes to `develop` and `main`:
  - **Verify**: install with a frozen lockfile, commit message checks, `pnpm lint` (ESLint, Prettier, language and
    i18n checks), `pnpm typecheck`, migrations on a clean PostgreSQL service container, `pnpm test`, `pnpm build`
    and `pnpm audit --prod --audit-level high`.
  - **Server image**: builds the production Docker image.
- Both checks must be green to merge. Nobody pushes directly to `develop` or `main`; changes arrive through pull
  requests. Branch protection requiring both checks is enabled wherever the GitHub plan allows it; where it does
  not, the rule holds by team agreement.
- Commit messages follow Conventional Commits with the package scope, in English, checked by `.githooks/commit-msg`
  locally (`git config core.hooksPath .githooks`) and again in CI.
- E2E (`pnpm test:e2e`, Playwright, both locales) runs locally before a pull request that touches flows; it needs
  installed browsers.

## Alternatives considered

- **External CI provider** (GitLab CI, CircleCI) — extra integration with no gain; the repository is on GitHub.
- **Local hooks only** — optional and easy to skip; CI is the authority.

## Consequences

- Workflows live in `.github/workflows/`; the integration database is an Actions service container.
- Running E2E in CI is a candidate once the suite is stable and fast enough.
