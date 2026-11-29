# Contributing

## Workflow

1. Branch from `develop`: `feat/<topic>`, `fix/<topic>`, `chore/<topic>` (English, kebab-case).
2. Read the governing doc before changing an area ([docs/README.md](docs/README.md)). If the code must
   diverge from a doc, update the doc in the same PR; if it changes the baseline, add an ADR
   ([docs/adr/](docs/adr/README.md)).
3. Open a pull request to `develop`. CI must pass and one review is required.
4. Merging `develop` into `main` deploys to production ([docs/deploy.md](docs/deploy.md)).

A new game lives in its own package under `experiences/` and follows
[docs/guides/adding-a-game.md](docs/guides/adding-a-game.md).

## Commits

```text
<type>(<scope>): <imperative summary, lowercase, no trailing period, ~72 chars>

<optional body: why, not what the diff already shows>

<optional footer: BREAKING CHANGE: ...>
```

- **Types:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- **Scopes:** the package or app folder name — `server`, `web`, `display`, `e2e`, `domain`, `contracts`,
  `multiplayer-core`, `experience-sdk`, `i18n`, `realtime-client`, `ui`, each game by its folder name
  (`typeshot`, `stackles`, …), plus `infra`, `docs` and `repo`. For docs a topic may be used:
  `docs(protocol)`, `docs(adr)`.
- English only. No tool attribution (`Co-Authored-By` bots, "Generated with …"): it pollutes `git log` and
  `blame` searches.
- One commit per coherent change; keep refactors separate from behaviour changes.
- An incompatible protocol or SDK change carries a `BREAKING CHANGE:` footer explaining the migration.

The `commit-msg` hook (installed by `pnpm install`) checks the format; CI checks every commit of a PR again.
Never bypass it with `--no-verify`.

## Pull requests

Prefer PRs that are reviewable end to end: a game, a feature or a coherent set of fixes. Fill in the template;
it holds the review checklists ([docs/review/](docs/review/)).

## Tests

- While developing, run the tests for what you changed (`pnpm test <path>`).
- Before opening a PR: `pnpm lint`, `pnpm typecheck`, `pnpm test` and, when UI or flows changed,
  `pnpm test:e2e` (both locales).
- Database integration tests run when `DATABASE_URL` is set.
- Test strategy and suites: [docs/testing.md](docs/testing.md).

## Language and text

Everything in the repository is written in English. User-facing text never lives in code: it goes through
`@vuoo/i18n` with a key present in `pt-BR` and `en-GB`. See [docs/localization.md](docs/localization.md).
