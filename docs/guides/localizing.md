# Localizing

How to add or change user-facing text, locale catalogs, formatting and per-locale game content. Supported
locales: `en-GB` (reference catalog) and `pt-BR` (exactly the same keys).

Reference: [localization.md](../localization.md).

## Rules

- No literal user-facing text in code: every string a player, host or audience can read comes from
  `t('<key>', params)`. This includes labels, titles, on-screen errors, `aria-label`, `title`, `placeholder`,
  `alt`, QR captions and text drawn on a canvas.
- Strings that are **not** user-facing (logs, exception texts, protocol error codes) stay in plain English in code
  and never go into catalogs.
- The room locale is chosen at room creation and travels in the join response and the snapshot; Display and
  Controller always render in it. The web app around the game follows the browser language, switchable and
  persisted per browser. A client never sends its locale in a command.

## Add or change a string

1. Pick the key: `<area>.<screen>.<element>[.<variant>]`, English, dot-separated. Game strings start with the
   game namespace (`typeshot.controller.start.button`).
2. Add it to `en-GB` first, then to `pt-BR`, in the same commit, with the same parameters.
3. Use `t(key, params)` at the render site. Pass values as parameters (`{ count }`, `{ nickname }`); never
   concatenate translated fragments.
4. Plurals: provide the variants the locale needs (`one`, `other` for both current locales), resolved by
   `Intl.PluralRules`.
5. Numbers, dates, durations and percentages: the `i18n` formatting helpers, never `toFixed` or manual padding.
6. Run `pnpm lint` (fails on literal JSX text and literal `aria-label`/`title`/`placeholder`/`alt` in
   `apps/*/src` and `experiences/*/src/ui`) and `pnpm test` (fails when a key or parameter differs between
   locales).

Catalogs:

- Platform apps: `packages/i18n/locales/<locale>/<namespace>.json` (`common`, `admin`, `display`, `controller`,
  `ui`).
- Games: `experiences/<game>/src/locales/<locale>.json`, flat dotted keys starting with the namespace.
  The same catalogs serve the game's screens (room locale), the labels of its settings in the room creation form
  (`<game>.config.<field>.title`, `.description`, `.option.<value>`; [experience-sdk.md](../experience-sdk.md) §11)
  and its configuration editors, if any (both in the creator's UI locale, §11.1).

## Add a locale to a game (content pack)

1. `experiences/<game>/src/content/<locale>.*` with the same shape as the existing pack. Content is authored, not
   machine-translated; if it is not available, do not add the locale.
2. Input rules for that locale (keyboard layout, dead keys, accents) live in the same pack, never in the engine.
3. Add the locale to `manifest.locales` and the UI strings to `src/locales/<locale>.json`.
4. Run the game's E2E in the new locale.

A game whose manifest lists only one locale is shown in the menu only for rooms in that locale.

## Add a platform locale

Requires an ADR: every catalog, every game pack and every E2E run grows with it.

## Translation register

Short, direct, second person. pt-BR uses the informal second person; en-GB uses British spelling. Error messages
say what to do next, not what went wrong internally. Both locales say the same thing; one is not a loose
paraphrase of the other.
