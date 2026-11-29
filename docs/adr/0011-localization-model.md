# 0011 — Localization model

Status: Accepted
Date: 2026-11-29

## Context

The platform ships in `pt-BR` and `en-GB`. Everyone in a room must see the game in the same language, whatever
their phone is set to. Several people add strings in parallel, and the package rings forbid cycles
(`docs/architecture.md`).

## Decision

- **Room locale**: `Room.locale` is chosen by the host at creation (default: the creator's UI locale), travels in
  the join response and the snapshot, and Display and phones render in it. Clients never send a locale in a
  command. A game lists its `locales` in the manifest (required, non-empty); creating a room in a locale the game
  does not support is refused with `400 LOCALE_NOT_SUPPORTED`, and the Runtime checks again at load.
- **UI locale** of the web app: negotiated from the stored choice and `navigator.languages`, switchable in the
  header and stored in `localStorage` (`vuoo.uiLocale`).
- **Library**: `@vuoo/i18n`, our own small package over `Intl`: `createTranslator`, `{param}` interpolation, plural
  variants through `Intl.PluralRules` (`other` mandatory), number/date/duration helpers and `negotiateLocale`,
  falling back to `en-GB`.
- **Catalogs**: `packages/i18n/locales/<locale>/<namespace>.json` with flat, dotted English keys starting with the
  namespace; games keep their own catalogs with keys in the game namespace. `en-GB` is the reference: key types
  derive from it, a missing `pt-BR` key is a compile error, and a parity test checks extra keys, parameters and
  plural shape.
- **Locale list**: `SUPPORTED_LOCALES` and `localeSchema` live in `packages/contracts` (the room and snapshot
  schemas need them) and `@vuoo/i18n` re-exports them.
- **Games**: the UI entrypoint exports `catalogs` next to `mount`; the SDK client merges them with the platform
  namespaces and gives `context.locale` and a stable `context.t`. `experience-sdk` may import `i18n` (same ring).
- **Checks**: `scripts/check-i18n.mjs` in `pnpm lint` rejects literal user-facing text in apps and game UIs.

## Alternatives considered

- **Each device in its own language** — the big screen and the phones would disagree.
- **i18next or FormatJS** — two locales and plain-DOM UIs do not justify them.
- **Locale list in `@vuoo/i18n`** — `contracts` cannot import it without a cycle.
- **Silent fallback to `en-GB`** for unsupported locales — a room could start in a language its game cannot show.

## Consequences

- Adding a third locale needs a new ADR: every catalog, content pack and E2E run grows with it.
- Revisit an external library only if a message needs features plain variants cannot express (gender, nested
  selects).
