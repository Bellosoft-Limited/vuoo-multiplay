# Adding a game

A game is an **experience**: a plug-in loaded by key, configured by schema and driven by the Experience
Runtime without the core knowing its semantics. This guide covers creating a game, putting it in the menu and
porting an existing standalone game.

References: [experience-sdk.md](../experience-sdk.md) (§19 is the checklist for a new game),
[architecture.md](../architecture.md), [stack.md](../stack.md) §8, [localization.md](../localization.md).

Starting point: `experiences/template`, a minimal tap game (one participant command, one host action, public and
private state, both screens) whose tests pass in both presentation modes. It is not registered, so it never
appears in the menu.

Reference games: `experiences/typeshot` (deterministic client simulation replayed on the server) and
`experiences/stackles` (server physics loop, lobby phase, rotation queue).

## Starting from the template

1. Copy `experiences/template` to `experiences/<game>`.
2. Rename `template` everywhere: package `@vuoo/<game>`, key `vuoo.<game>`, the `template.*` namespace of
   commands, events and catalog keys, the `Template*` identifiers and the `tpl-` CSS prefix.
3. Pick the presentation mode (below) in `DISPLAY` (`src/index.ts`) and apply its column of the table; decide
   whether the phone also shows the shared view (`SHARED_ON_PHONE` in `src/ui/controller.ts`).
4. Replace the tap rules with the game's own, following the [Steps](#steps).

## Presentation modes

`presentation.display` says whether the game has a big screen (ADR-0016). The server sends the public state
(what everyone may see: scoreboard, question, board) to every screen in both modes; the mode decides only which
screens exist. What each phone shows is the game's decision.

| | `required` (with a big screen) | `none` (without) |
|---|---|---|
| Big screen | The shared view; a start by hand waits for it | None; no pairing offered |
| Phone | The player's controls, plus whatever the game wants | The whole game |
| Creator's screen (default) | The big screen | The phone in host mode |
| `ui/display.ts` | Keep | Delete, with its `./display` export |
| Registration in `apps/display` and the `display` import in `apps/web` | Yes | No |

With `none`, players join through the link or QR Code in the room settings, on the creator's device; host actions
also appear on the phone through `context.viewer.isHost`.

## The room model a game plugs into

- An open room is a running game: the platform starts the experience when the room opens (ADR-0008).
  There is no Start button; people join while a seat is free (`catalog.players.max`).
- A game that needs everyone before a round keeps a lobby phase in its public state and starts the round with a
  host action (Stackles: Start level). Newcomers during a round wait or play at once, by the game's rule.
- The creator's screen is declared by the game (`presentation.creator`): `display` (big screen, in the creator's
  window) or `controller` (the phone in host mode). Everyone else gets the `controller` (the phone).
- Game controls for the creator are `hostActions` (commands with the `host` role and an empty payload), rendered
  by the platform in the room settings and, when the creator's screen is the big screen, in its Game controls under
  "back" (ADR-0019). An action that picks one of several options, such as a level, declares a `choice` and the
  definition gives the room's options with `hostActionOptions`; the command then receives `{ choice: value }`
  (ADR-0020). Keep the big screen's top-left corner free of anything the host must see while starting a round.
  Room controls (visibility, QR Code, Display pairing, restart, close) are the platform's, never the game's.
- One phone entrypoint (ADR-0008): there is no `admin` entrypoint or capability.

## Boundary: what a game never does

- Import anything other than `@vuoo/experience-sdk`, `@vuoo/i18n` and pure utility libraries. No
  `@vuoo/contracts` directly (the SDK re-exports what is needed), no `@vuoo/ui`, no React, no `ws`, no database,
  no environment variables, no `fetch`.
- Import the Runtime module (`@vuoo/experience-sdk/runtime`); it publishes only through `context`.
- Read or change state of another room or instance, or keep module-level state.
- Trust identity, score, time or outcome coming from the client. The actor comes from the Runtime.

If the SDK lacks something, stop and propose the SDK change (with a version bump and an ADR); do not work
around it.

## Layout

```text
experiences/<game>/
├── package.json                  # @vuoo/<game>; exports ".", "./controller", "./display" (unless presentation
│                                 #   is none), "./assets/*", "./locales", "./editors" (optional)
└── src/
    ├── index.ts                  # defineExperience({ manifest, configurationSchema, commands, events, create })
    ├── contracts.ts              # Zod schemas and name constants, all in the <game>.* namespace
    ├── catalogs.ts               # { 'en-GB': enGB, 'pt-BR': ptBR } from src/locales/*.json
    ├── rules/                    # pure rules shared by server and UI; no timers, DOM or I/O
    ├── server/                   # Experience implementation (adapter Runtime ↔ rules)
    ├── ui/display.ts             # shared big-screen view + join QR Code; mount(); plain DOM
    ├── ui/controller.ts          # the phone; mount(); plain DOM
    ├── ui/editors.ts             # optional: configuration field editors of the room creation form; plain DOM
    ├── assets/icon.svg           # catalog icon
    ├── locales/en-GB.json, locales/pt-BR.json
    ├── content/                  # optional per-locale content packs (e.g. pt-br-words.ts)
    └── conformance.test.ts
```

## Steps

1. **Manifest.**
   - `key`: `vuoo.<game>` (lowercase letters and digits, no hyphens); the namespace is the last segment.
   - `version` semver: minor for new commands or events, major for incompatible payload changes.
   - `sdkVersion: SDK_VERSION`; `capabilities` (`multiplayer`, `controller`, optional `pause`).
   - `presentation: { display: 'required' | 'none', creator?: 'display' | 'controller' }`. The
     `display` entrypoint exists if, and only if, `presentation.display` is not `none`; `controller` always.
   - `hostActions` (optional, up to 8): `{ command, label, confirm?, choice? }`, each a `host` command with an empty
     payload, or, with `choice: { label, current? }`, with `{ choice: value }` and its options from the definition's
     `hostActionOptions(configuration)` (ADR-0020); `current` names the public-state field holding the option in
     effect, which the list shows.
   - `entrypoints`: `server`, `controller`, and `display` unless the presentation is `none`.
   - `locales` (required, non-empty, distinct): only locales with a UI catalog and, for games with content, a
     content pack. A room in another locale is refused at creation.
   - `catalog`: `title` and `description` keys (starting with the namespace), `icon`, `players: { min, max }`
     (`max` caps the seats; `min` is informative), `order`, `visibility` (`listed` | `hidden`).
   - `configurationSchema` (Zod) next to the manifest. No locale in the configuration: it is `context.locale`.
     Label every field for the room creation form with catalog keys: `.meta({ title, description })`, plus
     `[CONFIG_OPTION_LABELS_META_KEY]: { <value>: <key> }` on an enum, and check them in the conformance test with
     `configLabelProblems(definition, catalogs)` ([experience-sdk.md](../experience-sdk.md) §11).
     Any field but a yes-or-no one may name an editor of the game with
     `.meta({ [CONFIG_EDITOR_META_KEY]: '<name>' })`, to draw a value the generic input cannot take (an object or
     array) or to follow the other fields; see step 10.
   - Per-command rate limits are not in the manifest schema yet; do not declare them.
2. **Namespace.** Every command and event is prefixed by the namespace (`vuoo.typeshot` → `typeshot.keys.typed`).
   Nothing from this namespace enters the core `contracts`.
3. **Schemas.** One strict Zod schema per command and event with explicit limits. Commands in `commands`
   (`type → { actors, payload }`, actors `participant` and/or `host`); events in `events` (`type → { payload }`).
4. **Rules first.** Write `rules/` as pure functions with unit tests. If the UI simulates for feel (physics,
   falling objects, timers), the simulation must be deterministic from server-provided data (seed, schedule) so
   the server can replay and verify it. Client timestamps are accepted only within a tolerance window and never
   move the server clock.
5. **Server.** Implement the `Experience` methods (experience-sdk.md §6). State only in the instance; public state
   via `context.updateState`, private per-participant state via `context.updateParticipantState`, events via
   `context.emit`. The actor comes from the Runtime (§8). Use `context.locale` to pick content packs. `start()`
   runs when the room opens, possibly with nobody in it.
6. **Idempotency.** The Runtime deduplicates by actor and `commandId`.
7. **Rejection.** An invalid or out-of-state command returns an SDK error (`INVALID_COMMAND`,
   `COMMAND_NOT_ALLOWED`, `EXPERIENCE_NOT_READY`). A host action that does not apply now is `COMMAND_NOT_ALLOWED`;
   the room settings tell the host the game cannot do that right now (not a network error).
8. **Lifecycle.** `stop()` and `dispose()` are idempotent; clear timers in `stop()`, `pause()` and `dispose()`.
9. **Participants.** Handle join (also mid-round), leave, disconnect and reconnect without losing consistency; the
   private state must be enough for a Controller to resume after reconnection.
10. **UI.** Each entrypoint implements `mount(element, context)` (experience-sdk.md §10.1) and exports `catalogs`.
    - The Display renders the shared view and places the join QR Code from `context.join` with `createJoinQr`
      (large while nobody plays, small during play; see TypeShot `display-view.ts`).
    - The Controller is the phone and owns its waiting and end screens. It renders host controls only when the
      creator screen is `controller` and `context.viewer.isHost`.
    - Screens render received state and send commands; no rule, no randomness on the client. Every string goes
      through `context.t()`.
    - Configuration editors (optional, experience-sdk.md §11.1): `src/ui/editors.ts`, exported as `./editors`, exports
      `editors` (`name → (element, context) → unmount`) and `catalogs`. An editor only helps fill its field in the
      creator's browser; the server still validates the configuration. Test it with `missingConfigEditors`.
11. **Locales.** `src/locales/en-GB.json` and `src/locales/pt-BR.json` with identical keys, including the catalog
    title and description and the host action labels ([localizing.md](localizing.md)).
12. **Registration.** See [Putting the game in the menu](#putting-the-game-in-the-menu).

## Putting the game in the menu

The menu is derived entirely from manifests; there is no separate list of games.

1. Manifest: `catalog.visibility: 'listed'`, title and description keys present in every supported locale,
   `catalog.icon` pointing to an asset exported by the package (`exports: "./assets/*"`), `catalog.players`,
   `catalog.order`, `locales`. Add a `catalog.test.ts` that checks the keys exist (see TypeShot).
2. Server registry: add the definition to `apps/server/src/experiences.ts`.
3. UI registries (`() => import(...)` only; static imports of entrypoints are forbidden by lint):
   - `apps/web/src/experiences.ts`: the `controller` entrypoint and, unless `presentation.display` is `none`, the
     `display` entrypoint (the creator's big screen);
   - `apps/web/src/experience-catalogs.ts`: the `./locales` export (menu card texts);
   - `apps/web/src/experiences.ts`, `experienceConfigEditors`: the `./editors` export, only for a game with
     configuration editors;
   - `apps/display/src/experiences.ts`: the `display` entrypoint (paired big screens).
4. Run `pnpm test --filter @vuoo/server --filter "@vuoo/web"`: the registration tests check that every registered
   experience has a UI registration in each app its manifest requires and that icons resolve.
5. Open the web app signed in: the card appears in the menu, localized, and its page lists the open rooms.

Other menu changes:

- **Hide a game:** `catalog.visibility: 'hidden'`. It stays registered (rooms can still be created through the
  API, e.g. for load tests) but the card is not shown.
- **Order:** by `catalog.order` ascending, then key. Never add a hand-maintained order list.
- **Do not** put game names, keys or icons in the core apps outside the registries above, add menu-only fields to
  `contracts`, or fetch the catalog from anywhere other than `GET /api/v1/catalog/experiences`
  (realtime-protocol.md §6.5).

## Tests

- `runExperienceConformance(factory, { validCommands, invalidCommands })` green (QA-S01…S10,
  [testing.md](../testing.md) §6.2): one valid example per declared command, a `host` example for every command
  that allows the host, and invalid examples.
- Unit tests for `rules/` without network or DOM.
- Server tests through the SDK testing context (join, leave, disconnect, reconnect, reset).
- E2E: the creator creates a room and lands on its creator screen, two phones join through the QR Code, a host
  action runs from the room settings, in both locales (`apps/e2e/tests/typeshot.e2e.ts`, `stackles.e2e.ts`).

## Porting an existing standalone game

Standalone games usually share one pattern: a single Vite app, an in-memory WebSocket server, the game running on
the phone and the server trusting the phone's results. The port keeps the game feel and moves authority to the
server.

1. **Inventory** (read-only; produce a table). Classify every source file:

   | Class | Typical files | Destination |
   |---|---|---|
   | Pure rules | engine, scoring, word/question banks | `src/rules/` and `src/content/` |
   | Rendering | canvas, arena, art, dashboard | `src/ui/`, adapted to `mount(element, context)` |
   | Transport | protocol, net, server, store | discarded; rewritten as commands and events |
   | Pages and session glue | presenter/player pages, localStorage ids, admin panel | discarded; the platform provides rooms, join link, reconnection and room settings |
   | Tests | engine tests, server behaviour tests | engine tests kept; server tests rewritten against the Experience |
   | Deploy | workflows, nginx, systemd | discarded; the platform deploys once |

   List every behaviour the old server implemented (nickname dedup, reset with password, grace period, rate caps)
   and decide for each: provided by the platform, becomes a game rule, or dropped. A presenter action (new round,
   next level, reveal) becomes a `host` command in `hostActions`; room controls (start, stop, reset, QR) are
   dropped. An old "waiting for the presenter" screen becomes a lobby phase left by a host action.
2. **Authority redesign.** For every message the old client sent, ask: intention or result? Intentions (keystroke,
   bet, answer, move) become strict commands. Results (score, destroyed, missed, finished, elapsed) leave the
   protocol; the server computes them. A client simulation becomes deterministic from a server seed and schedule
   and is replayed by the server. Write the `contracts.ts` table (command/event, actor, payload) before coding.
3. **Rules extraction.** Copy the rules files, then remove every side effect (`Date.now()`,
   `requestAnimationFrame`, `Math.random`, DOM, canvas); inject time and randomness as parameters. Port the old
   tests first to prove behaviour is unchanged.
4. **Localization.** UI strings into the locale catalogs; content into `src/content/<locale>.*`; input rules
   (keyboard layout, dead keys) into the locale pack. If only one locale has content, declare only that locale; do
   not machine-translate game content.
5. **Build the experience** with the [Steps](#steps) above, reusing the old rendering code in `ui/` with data from
   the Runtime state and events.
6. **Parity check.** Play one full round on the old app and one on the port, side by side, with two phones.
   Differences in feel are findings; differences in authority are expected.
