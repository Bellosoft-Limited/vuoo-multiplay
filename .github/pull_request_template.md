## What changes

<!-- 1–3 sentences -->

## Why

<!-- problem, goal or ADR -->

## How it was tested

<!-- tests added or run, QA suites affected, locales exercised -->

## Checklist

- [ ] Governing docs updated (current state only), ADR added if the baseline changed
- [ ] User-facing text through `@vuoo/i18n`, keys in `pt-BR` and `en-GB` (`docs/review/localization.md`)
- [ ] Dependency direction and no business rule in adapters (`docs/review/boundaries.md`)
- [ ] Auth, rooms, realtime or game authority touched → isolation and security checklist (`docs/review/isolation.md`)
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` pass; `pnpm test:e2e` when UI or flows changed
