# Localization

How the repository handles language: the English-only rule for source, the locale model, the catalogs, game
content and the checks that enforce them. The decision record is ADR-0011.

## 0. Repository language

Everything written into this repository is in English: code, identifiers, comments, JSDoc, docs, README, commit
messages, PR titles and descriptions, branch names, error and log messages, exception texts, test names and
descriptions, fixtures, CI step names, Docker and compose comments, and agent instructions.

Allowed exceptions, and only these:

- Locale catalogs: `packages/i18n/locales/pt-BR/**` and `experiences/*/src/locales/pt-BR*`.
- Game content: word repertoires and similar data under `experiences/*/src/content/**`, and the game data files
  listed in `scripts/language-allowlist.txt`.
- Proper nouns (CIATEC, VUOO, Coursera) and legal terms with no translation (LGPD).

User-facing text is never written in code, not even in English: it goes through `@vuoo/i18n` with a key that exists
in both `en-GB` and `pt-BR` (sections 3 to 6). `scripts/check-source-language.mjs` enforces the rule for source and
docs in `pnpm lint`; the `commit-msg` hook enforces it for commit subjects.

## 1. Scope

- Supported locales: `pt-BR` and `en-GB`. `en-GB` is the reference catalog: every key exists there first, and
  `pt-BR` contains exactly the same keys with the same parameters.
- No third-party i18n library. `packages/i18n` (`@vuoo/i18n`) is a small layer over `Intl`: translator, plurals,
  formatting and locale negotiation.
- Not user-facing, therefore not in catalogs and always plain English in code: log lines, exception messages,
  protocol error codes.

## 2. Locale model

Two independent locales exist at runtime.

| Locale | Who sets it | Who follows it | Where it lives |
|---|---|---|---|
| **Room locale** | The creator, when creating the room. Default: the creator's UI locale. | Display and Controller, for every participant, whatever the phone language is. | `Room.locale` on the server; delivered in the join response and in every snapshot. |
| **UI locale** of the web app (sign-in, menu, room settings) | The browser language, overridable with the switch in the header. | Only that browser tab. | `localStorage` key `UI_LOCALE_STORAGE_KEY` (`vuoo.uiLocale`). |

Rules:

1. A client never sends its locale in a command and the server never trusts one. The server reads the room
   locale from the room (invariant 2: scope comes from the credential, not from client fields).
2. A Portuguese event shows Portuguese on every screen of that room.
3. The UI locale is resolved once at start-up: `negotiateLocale([stored, ...navigator.languages])`, where `stored` is
   the `localStorage` value or `null`. The header switch writes `localStorage` and re-renders. The server never
   sees the UI locale, except as the default offered when a room is created.
4. On the server, `negotiateLocale(request.headers['accept-language'])` is used only to pick that default and for
   pages that exist before a room does.
5. The room locale is also passed to experiences (`ExperienceContext.locale` on the server, `context.locale` and
   `context.t` in the client mount context; [experience-sdk.md](experience-sdk.md) §7 and §10.1).
6. An experience declares the locales it supports in its manifest (`locales`). Creating a room in another locale is
   refused with `LOCALE_NOT_SUPPORTED`; the room creation form offers only the experience's locales.

The room locale is fixed at creation; no operation changes it.

### Reading the room locale (client API)

| Where | How |
|---|---|
| Controller shell, before the connection | `ParticipantJoinResponse.locale` (stored with the credential); passed to `createControllerSession({ locale })` |
| Controller shell, afterwards | `session.getState().locale` (`Locale \| null`), updated from every `room.snapshot` |
| Display shell | `session.getState().room?.locale` (`Locale \| null` until the first snapshot) |
| Any experience client | `client.locale` (`Locale`: last snapshot, else the `locale` option, else `en-GB`) |
| Experience interface | `context.locale` and `context.t` of the `mount` context |
| Experience server code | `context.locale` of `ExperienceContext` |
| Room creation | `createRoomRequest.locale`, default from `initialUiLocale()` (stored choice, else browser languages) |

## 3. Platform catalogs

One JSON file per locale and namespace, so several people can add strings without touching the same file:

```text
packages/i18n/locales/
├── en-GB/{common,admin,display,controller,ui}.json
└── pt-BR/{common,admin,display,controller,ui}.json
```

| Namespace | Key prefix | Used by |
|---|---|---|
| `common` | `common.` | text shared by more than one app (actions, statuses, plural counts) |
| `admin` | `admin.` | `apps/web` screens for signed-in users (sign-in, menu, room creation and settings) |
| `display` | `display.` | `apps/display` and the Display shell |
| `controller` | `controller.` | the phone (player) screens of `apps/web` |
| `ui` | `ui.` | defaults of `packages/ui` components |

- **Flat keys.** A file is one object whose keys are the full dotted key: `"controller.join.nickname.label": "Nickname"`.
  No nesting, so a key is greppable and two files can never merge into each other.
- **Key = namespace + screen + element**, in English, dot-separated, lower camel case per segment:
  `admin.rooms.empty.title`, `controller.join.nickname.label`, `common.action.retry`. The first segment is the
  namespace and a test enforces it, so a key is unique across all files.
- **Values** are a string, or an object of plural variants (section 6). Nothing else.
- The key types derive from the `en-GB` files: `NamespaceKey<'admin'>` is the union of the keys of
  `locales/en-GB/admin.json`. A `pt-BR` file missing a key is a compile error (`satisfies` in `catalogs.ts`), and
  the parity test also catches extra keys and parameter differences.
- Adding a namespace is an edit of `packages/i18n/src/catalogs.ts` (import both files, add to the two maps) and a
  decision when it is not an app or a shared layer.

### Where the locale type comes from

`SUPPORTED_LOCALES` (`['en-GB', 'pt-BR']`), `localeSchema` (Zod) and `Locale` are defined in
`packages/contracts/src/locale.ts`, because the HTTP and realtime schemas need the Zod schema and `contracts` may
not import `@vuoo/i18n` (it sits outside `contracts` in the ring order). `@vuoo/i18n` imports them from
`@vuoo/contracts` and re-exports them, so apps and experiences take `Locale` and `SUPPORTED_LOCALES` from one place.
There is no cycle: `i18n → contracts`.

## 4. Experience catalogs

An experience owns its strings, in its own namespace (the last segment of its key):

```text
experiences/<game>/src/locales/en-GB.json
experiences/<game>/src/locales/pt-BR.json
```

Keys start with the namespace: `typeshot.display.ranking.title`. The files follow the same rules as the platform
ones (flat keys, string or plural values, identical keys and parameters). The SDK client builds the translator for
the UI and hands it over as `context.t` (ADR-0011): the entrypoint exports `catalogs = { 'en-GB': enGB, 'pt-BR': ptBR }`
next to `mount`, the SDK merges them with the platform `common` and `ui` namespaces for the room locale, and the
interface calls `context.t('<game>.<key>', params)`. Server code that needs text uses `ExperienceContext.locale` with
its own translator (`createTranslator(locale, catalogs)`). Experiences import only `@vuoo/experience-sdk` and
`@vuoo/i18n`.

Configuration editors (the optional `editors` entrypoint, [experience-sdk.md](experience-sdk.md) §11.1) export
`catalogs` the same way and get the same merged translator as `context.t`, but for the creator's UI locale: they run in
the room creation form, before any room locale exists.

The package exports its catalogs from `index.ts` as `catalogs`; the manifest's `catalog.title` and
`catalog.description` are keys of these files ([experience-sdk.md](experience-sdk.md) §4).

The settings of the room creation form are keys of these files too (ADR-0018, [experience-sdk.md](experience-sdk.md)
§11): each configuration field's `title` and `description` in `.meta()`, and an enum field's option labels in
`x-vuoo-option-labels`, conventionally `<game>.config.<field>.title`, `.description` and `.option.<value>`. The admin
app resolves them with the game's catalogs only, in its interface language, as it does for the menu.

## 5. Resolving text

Public API of `@vuoo/i18n` (the only import path; no deep imports):

```ts
// Locales
SUPPORTED_LOCALES: readonly ['en-GB', 'pt-BR'];
type Locale = 'en-GB' | 'pt-BR';
REFERENCE_LOCALE: Locale; // 'en-GB'
DEFAULT_LOCALE: Locale; // 'en-GB'
UI_LOCALE_STORAGE_KEY: string; // 'vuoo.uiLocale'
isLocale(value: unknown): value is Locale;
negotiateLocale(requested?: string | readonly (string | null | undefined)[] | null): Locale;

// Translator
createTranslator<K extends string>(locale: Locale, catalogs: Catalogs<K>): Translator<K>;
interface Translator<K> {
  (key: K, params?: MessageParams): string;
  readonly locale: Locale;
  has(key: string): boolean;
}

// Platform catalogs
createPlatformTranslator<N extends Namespace>(locale: Locale, namespaces: readonly N[]): Translator<NamespaceKey<N>>;
platformCatalog<N extends Namespace>(locale: Locale, namespaces: readonly N[]): Catalog<NamespaceKey<N>>;
NAMESPACES: readonly ['common', 'admin', 'display', 'controller', 'ui'];

// Formatting (Intl, cached per locale and options)
formatNumber(locale: Locale, value: number, options?: Intl.NumberFormatOptions): string;
formatPercent(locale: Locale, ratio: number, fractionDigits?: number): string;
formatDate(locale: Locale, value: Date | number, options?: Intl.DateTimeFormatOptions): string;
formatDateTime(locale: Locale, value: Date | number, options?: Intl.DateTimeFormatOptions): string;
formatDuration(locale: Locale, totalSeconds: number): string;
```

Types: `Catalog<K>`, `Catalogs<K>`, `MessageValue`, `PluralMessage`, `MessageParams`, `Namespace`, `NamespaceKey<N>`,
`PlatformKey`. Tooling and tests also use `messageParams`, `pluralCategories` and `rawPlatformCatalogs`.

Loading namespaces in an app (only the namespaces the app needs go in the translator):

```ts
import { createPlatformTranslator, negotiateLocale, UI_LOCALE_STORAGE_KEY } from '@vuoo/i18n';

const locale = negotiateLocale([readStoredLocale(UI_LOCALE_STORAGE_KEY), ...navigator.languages]);
const t = createPlatformTranslator(locale, ['common', 'admin', 'ui']);
t('admin.rooms.empty.title');
```

Display and Controller pass the room locale instead:
`createPlatformTranslator(snapshot.locale, ['common', 'controller', 'ui'])`. In React, an app keeps `t` in its own
context provider; the package has no React code.

Behaviour of `t(key, params)`:

- `{name}` is replaced by `params.name`. A number is formatted for the locale (`12345.5` gives `12,345.5` and
  `12.345,5`); a string is inserted as is. A placeholder without a parameter stays visible.
- `{{` and `}}` are literal braces.
- A key missing from the locale falls back to `en-GB`; a key missing everywhere returns the key. Typed keys and the
  parity test make both unreachable in shipped code.
- `negotiateLocale` reads `Accept-Language` (with `q` values) or a `navigator.languages` list, matches the exact tag
  first, then the same language (`pt-PT` gives `pt-BR`, `en-US` gives `en-GB`), and falls back to `en-GB`.

## 6. Adding a string

1. Pick the key: `<namespace>.<screen>.<element>[.<variant>]`.
2. Add it to `locales/en-GB/<namespace>.json`, then to `locales/pt-BR/<namespace>.json`, in the same commit.
3. Call `t('<key>', { ...params })` at the render site. The key is type-checked.
4. Run `pnpm lint` and `pnpm test`.

**Parameters, not fragments.** A sentence is one message. Word order differs between languages, so never join
translated pieces:

```jsonc
// wrong: "Room" + name + "closed"
// right
"admin.room.closed.notice": "Room {name} is closed."
```

**Plurals.** A message that depends on a quantity is an object of variants, selected by the numeric `count`
parameter with `Intl.PluralRules`. `other` is mandatory, and `one` is required for both current locales:

```json
"common.participants.count": { "0": "No players", "one": "{count} player", "other": "{count} players" }
```

`t('common.participants.count', { count: 3 })` returns `3 players` in `en-GB`. Both locales must use the same
parameters in every variant. Other categories (`zero`, `two`, `few`, `many`) are allowed only when the locale
distinguishes them (`pluralCategories(locale)`).

**Exact form `0`.** A plural message may add the exact form `"0"`, which wins over `Intl.PluralRules` in every
locale when `count` is `0`: `en-GB` would put zero in `other` ("0 players") and `pt-BR` in `one` (the singular noun).
Use it for "No players"-style sentences instead of a dedicated zero key and an `if` at the render site. The form is
optional, but a message that has it in one locale has it in every locale (parity test). `EXACT_PLURAL_FORMS` lists
the exact forms; only `0` exists.

**Numbers, dates, durations, percentages** go through the formatting helpers or through numeric parameters, never
through `toFixed`, `padStart` or concatenation.

**Text that is not a catalog message:** strings inside canvas rendering and QR captions are user-facing and use
`t()` like everything else. Identifiers, CSS classes, protocol values and `data-*` attributes are not text.

## 7. Checks in CI

All run in `pnpm lint` or `pnpm test`, which CI executes.

| Check | Where | Fails when |
|---|---|---|
| Key parity | Vitest, `packages/i18n/src/catalogs.test.ts` and each experience's `catalogs.test.ts` | a key, a parameter or the plain/plural shape differs between locales; a key does not start with its namespace; a key repeats across files; a plural lacks `one` or `other` or uses a category the locale does not have; the exact `0` form is present in one locale and not in the other |
| Type parity | `pnpm typecheck` | a `pt-BR` namespace file lacks a key of the `en-GB` one |
| Literal text | `scripts/check-i18n.mjs` (in `pnpm lint`) | literal JSX text, or a literal `aria-label`, `title`, `placeholder` or `alt`, in non-test files of `apps/*/src` and `experiences/*/src/ui`; in plain DOM code, a literal assigned to `textContent`, `innerText` or `innerHTML`, or given to `createTextNode` or `setAttribute('aria-label' \| 'title' \| 'placeholder' \| 'alt', ...)` |
| Language | `scripts/check-source-language.mjs` (in `pnpm lint`) | Portuguese in code, comments or docs outside the allowed paths (section 0) |
| Boundaries | ESLint `no-restricted-imports` | `packages/i18n` imports anything but `@vuoo/contracts`, or a package outside the ring imports `@vuoo/i18n` |

A string counts as literal text when it contains a letter; `'•'`, `'/'` and `''` pass. Anything that comes from
`t(...)`, a variable or a prop is an expression and passes.

**Allowlists.** Both use one path per line, relative to the repository root, `#` starting a comment:

- `scripts/language-allowlist.txt`: files allowed to contain Portuguese (read by `check-source-language.mjs`). Its
  entries are game data (TypeShot words and letters), which are permanent.
- `scripts/i18n-allowlist.txt`: files allowed to contain hard-coded UI text (read by `check-i18n.mjs`). It is empty
  and should stay so; `check-i18n.mjs` fails when an entry has no findings or the file is gone.

Pass explicit paths to either script to check files ignoring the allowlist:
`node scripts/check-i18n.mjs apps/web/src/pages/login-page.tsx`.

End to end: every Playwright flow runs once per locale ([testing.md](testing.md)).

## 8. Game content versus UI text

| | UI text | Game content |
|---|---|---|
| Examples | button labels, titles, errors, aria labels, QR captions | word repertoires, question banks, riddles, keyboard layouts |
| Where | catalogs: `packages/i18n/locales`, `experiences/<game>/src/locales` | `experiences/<game>/src/content/` |
| Written by | developers, in a neutral and direct register | content authors; never machine-translated |
| Selected by | the room locale | the room locale |
| Parity | identical keys in both locales | a pack may exist in one locale only |

A game whose manifest lists only `pt-BR` (TypeShot) can only have rooms in that locale; the creation form offers
only the game's locales. Input rules that belong to a language (keyboard layout, dead keys, accents) travel with the
content, not with the engine. The language rule allows Portuguese in content and in locale catalogs only.
