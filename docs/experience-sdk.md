# Experience SDK

The integration contract between the platform and pluggable experiences (games). Current SDK version: **1.9**
(`SDK_VERSION` in `packages/contracts/src/sdk.ts`). §19 is the checklist for connecting a new game; TypeShot (§20)
and Stackles (§21) are the reference implementations.

## 1. Objective

A stable interface between the multiplayer platform and pluggable experiences. An experience can be loaded,
configured, started, paused, stopped and removed without changing the multiplayer core.

## 2. Principles

- The platform core controls rooms, sessions, participants, connections and permissions.
- The experience controls its own rules, state and logic.
- Communication occurs through versioned contracts, never through direct access to the database or to the sockets.
- The server is the authority over the shared state.
- Display and Controller are distinct interfaces of the same experience; the Controller is the only phone interface
  (ADR-0008). The game declares which of them is its creator's screen (ADR-0008).
- An open room is a running game: the platform starts the experience when the room opens (ADR-0008).
- The platform does not need to understand the semantics of the specific commands of each experience.
- Failures of an experience must not compromise other rooms.

## 3. Components and responsibilities

| Component | Responsibility |
|---|---|
| Platform Server | Authentication, rooms, sessions, participants, transport and authorization |
| Experience Runtime | Load and run an experience instance; mediate calls to the SDK |
| Experience | Implement the rules, state and behaviour of the activity |
| Room settings (platform) | Visibility, join link and QR Code, Display pairing, restart, close and the game's declared host actions; never implemented by experiences (ADR-0008) |
| Game controls (platform) | The game's declared host actions on the creator's big screen, under "back"; never implemented by experiences (ADR-0019, ADR-0020) |
| Display | Present the shared view (when `presentation.display` is not `none`) |
| Controller | Send individual commands and present the participant's interface (the phone) |
| Experience SDK | Define types, interfaces, events and integration utilities |

The experience must not open its own connections with participants nor directly manage the platform's sessions.

## 4. Experience manifest

Each experience declares a manifest, validated before it is made available.

Example (TypeShot, `experiences/typeshot/src/index.ts`; the real manifest is a TypeScript object passed to
`defineExperience`):

```ts
{
  key: 'vuoo.typeshot',
  name: 'TypeShot',
  version: '0.1.0',
  sdkVersion: SDK_VERSION, // '1.9'
  locales: ['pt-BR'],
  catalog: {
    title: 'typeshot.catalog.title',
    description: 'typeshot.catalog.description',
    icon: 'assets/icon.svg',
    players: { min: 1, max: 100 },
    order: 100,
    visibility: 'listed',
  },
  presentation: { display: 'required', creator: 'display' },
  hostActions: [
    {
      command: 'typeshot.round.reset',
      label: 'typeshot.admin.newRound',
      confirm: {
        title: 'typeshot.admin.confirmTitle',
        description: 'typeshot.admin.confirmBody',
        action: 'typeshot.admin.confirm',
      },
    },
  ],
  capabilities: ['multiplayer', 'controller'],
  entrypoints: { server: 'server', display: 'display', controller: 'controller' },
}
```

Fields:

- `key`: unique and stable identifier, `<organization>.<name>` in lowercase.
- `name`: presentation name.
- `version`: semver version of the experience.
- `sdkVersion`: version of the SDK contract used.
- `description` (optional): a summary for developers, in English, up to 280 characters. Never shown to users: the
  menu and the room creation form show `catalog.description` in the UI locale.
- `locales`: the locales the experience supports (ADR-0011): a non-empty list of distinct values among `en-GB` and
  `pt-BR`. A room can only be created in one of them: creation is refused with `LOCALE_NOT_SUPPORTED` otherwise, and
  the Runtime repeats the check at LOAD. Declaring a locale means the experience has the UI catalog for it
  ([localization.md](localization.md) §4) and, for games with content, the content for it.
- `catalog`: how the experience shows up in the public catalog (ADR-0006; `GET /api/v1/catalog/experiences`,
  [realtime-protocol.md](realtime-protocol.md) §6.5) and in the room creation form. A strict object, all fields
  required:
  - `title` and `description`: keys of the experience catalogs ([localization.md](localization.md) §4), never text.
    They must start with the experience namespace (`typeshot.` for `vuoo.typeshot`), so they can only name a message
    the experience owns; the web app resolves them in its UI locale. Each experience has a test that both keys exist
    in the catalog of every locale it declares.
  - `icon`: a relative path inside the experience package (`assets/icon.svg`), exported by the package as
    `./assets/*`; not a URL, not absolute, no `..` segment. The server test `apps/server/src/experiences.test.ts`
    checks that it resolves to a file.
  - `players`: `{ min, max }`, integers with `1 <= min <= max <= 100` (the platform limit, ADR-0006). Shown in the
    catalog. `max` is enforced (ADR-0008): the seats of a room are its `maxParticipants` capped by `max` (`ROOM_FULL`).
    `min` is information only (ADR-0008): a game that needs a minimum waits for it in its own lobby. A game for an
    exact number of players (`min` equal to `max`) gets no participant limit field in the room creation form: its
    rooms are created with that number.
  - `order`: integer from 0 to 10000, ascending in the catalog; ties are broken by key.
  - `visibility`: `listed` (everyone) or `hidden` (operators only, ADR-0005). A hidden experience stays registered and
    rooms can still be created in it.

  A manifest without a valid `catalog` is refused at registration with `INVALID_MANIFEST`, naming the fields
  (`catalog.title`, `catalog.players`, ...).
- `presentation` (ADR-0008, ADR-0016): `{ display: 'required' | 'none', creator?: 'display' | 'controller' }`, a
  strict object.
  - `display` — `required`: the game has a big screen (a start by hand waits until a Display has connected in the
    session, `DISPLAY_NOT_CONNECTED`, [realtime-protocol.md](realtime-protocol.md) §7.2; the automatic start on
    opening does not wait). `none`: no Display entrypoint; the phone renders the whole game. What the phone shows
    besides the controls is the game's decision.
  - `creator` — the screen the room's creator sees on "Open": `display` (the big screen, shown in the creator's own
    window over the host connection) or `controller` (the phone entrypoint, with `context.viewer.isHost`). Default:
    `display` unless `presentation.display` is `none`. `creatorScreenOf(presentation)` reads it.
- `hostActions` (optional, ADR-0008, ADR-0019, ADR-0020, ADR-0022): up to 8 game commands offered in the room settings (⚙)
  and, when the creator's screen is the big screen, in its Game controls. Each is
  `{ command, label, confirm?: { title, description, action }, choice?: { label, current?, immediate? } }`; the texts are
  keys of the experience catalogs. `command` must be declared with the `host` actor, otherwise `INVALID_MANIFEST`.
  - Without `choice` the platform sends the command with an empty payload, which its schema must accept.
  - With `choice` (ADR-0020) the platform shows a list of the room's options beside the action's button and sends the
    chosen one as `{ choice: value }`; `choice.label` names the list for screen readers and is not shown. The options
    come from the definition's `hostActionOptions(configuration)`: `{ [command]: [{ value, label, params? }] }`, at
    most 50 per action, from the room's configuration as `configurationSchema` parses it (defaults applied); a room
    whose stored configuration the schema refuses is offered no host action. `label` is a key of the experience
    catalogs and `params` (strings and numbers) fill it, so content such as a name the creator typed shows as typed.
    At registration the options of the default configuration must have labels in the experience namespace and values
    the payload schema accepts (`manifest.hostActions.<n>.choice`); for a room, an action whose options break these
    rules, or that has none, is left out.
  - `choice.current` (optional) names a top-level field of the public state whose value, a string or a number, is the
    value of the option in effect, such as the level being played. The list shows that option, and the host's own pick
    only until the value changes; without one, the list starts on the first option.
  - `choice.immediate` (optional, ADR-0022) makes the list a setting: it has no button and picking an option sends it
    at once, with `choice.label` shown as the list's name. The room settings send it without their generic
    confirmation (unless the action declares `confirm`), and Game controls stay open after it.

  The platform renders them and sends the command on a host connection; the experience refuses it with
  `COMMAND_NOT_ALLOWED` when it does not apply now. The server gives a room's actions with their options to its owner
  (`GET /api/v1/admin/rooms/:roomId/host-actions`, [http-api.md](http-api.md)); `roomHostActions(definition,
  configuration)` builds them.
- `capabilities`: required features (§11).
- `entrypoints`: references to the implementations per context. `server` and `controller` always; `display` if, and
  only if, `presentation.display` is not `none`. Game host actions are `hostActions`, not an entrypoint.

Every open room runs its game and accepts players while a seat is free (ADR-0008); there is no late-join flag.

The manifest is declarative metadata; it must not be treated as a security proof of the executable code.

**Implementation:** the manifest schema lives in `contracts` (`experienceManifestSchema`). An experience is declared
with `defineExperience({ manifest, configurationSchema, commands, events, hostActionOptions?, create })` from
`experience-sdk`
(`packages/experience-sdk/src/definition.ts`); `configurationSchema` is a Zod schema next to the manifest, not JSON
inside it. The join and start rules of the presentation are pure functions in `packages/contracts`
(`experience/presentation.ts`): `seatLimit`, `joinRefusal` and `startRefusal`, used by the server use cases, the
public room list and the conformance suite. The registry (`createExperienceRegistry`) validates all definitions at
server startup and fails early, before any LOAD, with `INVALID_MANIFEST`, `INVALID_COMMANDS`, `INVALID_EVENTS`,
`INVALID_CAPABILITIES`, `UNSUPPORTED_SDK_VERSION`, `UNSUPPORTED_CAPABILITY` or `DUPLICATE_KEY`. These are internal
deployment errors and never reach the client.

## 5. Lifecycle

The Runtime manages the lifecycle of each instance:

1. **LOAD** — resolves and loads the experience.
2. **INITIALIZE** — injects context and configuration; prepares resources.
3. **READY** — experience ready to receive the start command (the platform sends it right after the room opens,
   ADR-0008).
4. **START** — starts the activity and its execution logic.
5. **PAUSE** — temporarily suspends the activity, when supported.
6. **RESUME** — resumes the activity, when supported.
7. **STOP** — interrupts the activity and blocks new game commands.
8. **DISPOSE** — releases resources and ends the instance.

`PAUSE` and `RESUME` are optional capabilities. The platform keeps control of the room and session state; the
internal state of the experience does not replace those states.

The experience must handle repeated calls to `STOP` and `DISPOSE` safely.

**Implementation:** `loadExperience` (LOAD) and `ExperienceRuntimeInstance` in `@vuoo/experience-sdk/runtime`
(ADR-0007). The valid order and the disposal rules are in [domain-model.md](domain-model.md) §8.

## 6. SDK interface

`create()` of the definition returns a new instance of `Experience` (`packages/experience-sdk/src/types.ts`), with no
side effects before INITIALIZE:

```ts
interface Experience<TConfig = unknown> {
  initialize(context: ExperienceContext<TConfig>): Promise<void>;
  start(): Promise<void>;
  handleCommand(command: ExperienceCommand): Promise<void>;
  participantJoined?(participant: ParticipantInfo): Promise<void>;
  participantLeft?(participantId: string): Promise<void>;
  participantDisconnected?(participantId: string): Promise<void>;
  participantReconnected?(participant: ParticipantInfo): Promise<void>;
  pause?(): Promise<void>; // required when the manifest declares `pause`
  resume?(): Promise<void>;
  stop(): Promise<void>; // idempotent
  dispose(): Promise<void>; // idempotent; clears timers and intervals
}
```

The Runtime calls the methods in the valid order and handles exceptions, timeouts and unexpected terminations.

## 7. Injected context

At initialization, the SDK provides a minimal context:

```ts
interface ExperienceContext<TConfig = unknown> {
  readonly roomId: string;
  readonly roomSessionId: string;
  readonly experienceInstanceId: string;
  readonly locale: 'en-GB' | 'pt-BR'; // room locale (ADR-0011)
  readonly configuration: TConfig; // already validated by `configurationSchema`
  readonly participants: readonly ParticipantInfo[];
  readonly serverTime: string;
  readonly capabilities: readonly ExperienceCapability[];
  emit(event: { type: string; payload: unknown }): Promise<void>;
  updateState(state: unknown): Promise<void>;
  updateParticipantState(participantId: string, state: unknown): Promise<void>;
}
```

`locale` is the room locale, read by the server from the room record and fixed for the instance (ADR-0011). It is
always one of the manifest `locales`. The experience uses it to pick content or to compose any text the server
itself produces; text shown on screen goes through `context.t` on the client (§10.1). Experiences never receive a
locale from a client.

`updateState` publishes the **public state** (Display, host and all Controllers). `updateParticipantState` publishes
the **private state** of a participant, delivered only to the Controllers of that participant and included in their
snapshot after reconnection.

Internal identifiers are opaque. The context does not expose administrative tokens, credentials, unnecessary
personal data, connections or database access. Participant data follows the principle of minimization.

**Implementation:** `emit` receives only `{ type, payload }` (`ExperienceEventInput`); `eventId` and `sequence` are
assigned by the platform. The experience rejects commands by throwing `ExperienceError` with `INVALID_COMMAND`,
`COMMAND_NOT_ALLOWED` or `EXPERIENCE_NOT_READY`. The message that goes to the client is always the default one for
the code; the `detail` stays only on the server.

The Runtime keeps in memory only the last public state and the last private state of each participant and delivers
them to the snapshot (`snapshot()` and `participantState(id)` of the instance, ADR-0007). On the server,
`createExperienceSessions` keeps one instance per session, independent of the LiveRoom, and connects commands,
snapshot and presence (entry, drop, return and exit) to the session's LiveRoom; closing the room discards the
instance.

## 8. Participants and commands

The Controller sends commands to the server through the platform. The Runtime forwards the command to the active
experience after validating room, session, participant, permissions, instance state and frequency limits.

```ts
interface ExperienceCommand {
  type: string;
  commandId: string;
  actor: { role: 'participant'; participantId: string } | { role: 'host' };
  payload: unknown;
  clientTimestamp?: string;
}
```

`actor` is filled in by the Runtime from the rights the server resolved from the connection's credential, never from
the payload. `host` commands are only accepted from a connection with host rights: the `HOST` credential of the room
owner's web session, or a participant credential issued at join to the room owner
([realtime-protocol.md](realtime-protocol.md) §4, §6.1).

Rules:

- `type` belongs to the namespace of the experience.
- `payload` is validated by a schema specific to the command.
- `commandId` allows deduplication and idempotency.
- The server does not trust identity or permissions declared by the client.
- The experience decides the meaning of the command and validates the business rules.
- Invalid commands or commands outside the permitted state are rejected.

The platform provides generic infrastructure commands, such as entry and exit of the room. Specific commands of the
experience are never incorporated into the core.

**Implementation (ADR-0007, ADR-0008):** the definition declares `commands`, a map from type to `{ actors, payload }`: the
roles that may send it (`participant` and/or `host`) and the Zod schema of the payload. The server hands the Runtime a
`RuntimeCommand` with the connection's `sender` rights, `{ participantId: string | null, isHost: boolean }`, never an
actor. The Runtime checks, in this order and without calling the experience: type in the namespace and declared
(otherwise `INVALID_EXPERIENCE_COMMAND`), the actor (`resolveCommandActor`: `participant` when the sender has a seat
and the command allows participants, otherwise `host` when the sender has host rights and the command allows the
host; otherwise `FORBIDDEN`) and payload by the schema (otherwise `INVALID_EXPERIENCE_COMMAND`). So a connection with
both rights plays with its own commands and hosts with the host-only ones. Then comes deduplication by actor and
`commandId`, and only then the instance state (`EXPERIENCE_NOT_READY` outside RUNNING). The experience receives an
`ExperienceCommand` with the resolved actor and the payload already normalized by the schema; the host actor carries
only the role, without the owner's user id. The adapter `createRuntimeCommandPort` (`apps/server/src/runtime`)
connects the LiveRoom's command port to the session's instance.

## 9. Events and state

Two kinds of events:

**Core events:** participant joined/left, connection lost/restored, session started/closed and room state changes.

**Experience events:** the activity's own actions and updates, always identified by `experienceKey` and
`experienceInstanceId`.

```ts
interface ExperienceEvent {
  type: string;
  eventId: string;
  payload: unknown;
  sequence?: number;
}
```

The Runtime validates the namespace and the schema of the events. Events addressed to the Display or to the
Controllers are published by the server, respecting the permissions and the scope of each recipient.

The shared state is authoritative on the server. Clients receive updates or snapshots for rendering; they cannot
overwrite the official state.

**Implementation (ADR-0007):** the definition declares `events`, a map from type to `{ payload }` with the Zod schema of
the payload. The registry refuses at startup, with `INVALID_EVENTS`, a type outside the format or the namespace and a
payload without a schema. `context.emit` refuses a type outside the namespace or not declared, and a payload outside
the schema (`ExperiencePublicationError`, `INVALID_EXPERIENCE_EVENT`), publishing nothing, and publishes the
normalized payload. `updateState` and `updateParticipantState` copy the state as JSON (what is not JSON is refused
with `INVALID_EXPERIENCE_STATE`) and number it with `stateVersion`, a single counter per instance for the public state
and the private ones. Private state of a participant who is not in the room is refused with `UNKNOWN_PARTICIPANT`.
The LiveRoom assigns `eventId` and `sequence`: `experience.event` and `experience.state.updated` go to all
connections of the room, and `experience.participant_state.updated` only to the Controller of the owning participant.
The adapter `createRuntimeOutput` (`apps/server/src/runtime`) makes the connection; the experience never sees the
LiveRoom, connections or the database. Lint prevents experiences from importing `@vuoo/experience-sdk/runtime`.

## 10. Display and Controller

The experience provides one interface per screen (ADR-0008):

- **Display:** collective state, scoreboard, instructions and public presentation; absent when
  `presentation.display` is `none`. It receives `context.join` and places the join QR Code itself.
- **Controller:** the phone of a participant: its controls and individual information. When `presentation.creator`
  is `controller`, it is also the creator's screen and renders host controls when `context.viewer.isHost`.

Who sees what:

| Person | Arrives through | Screen |
|---|---|---|
| Creator of the room | "Open" on the experience page | `presentation.creator` (TypeShot and Stackles: the Display, which only watches) |
| Anyone else, signed in or not | "Join as player", QR Code or shared link | Controller |
| A paired big screen | Pairing code (room settings) | Display |

Game controls for the creator are `hostActions`, in the room settings (⚙) and in Game controls on the creator's big
screen, where an action without `confirm` runs on one click (ADR-0019) and an action with a `choice` shows the room's
options as a list beside its button (ADR-0020); generic room controls (visibility, QR Code,
pairing, restart, close) are the platform's. The interfaces never hold the authority over rules or results.
Host actions go through the platform's authorization (host rights from the credential).

### 10.1. Interface contract (ADR-0009)

Each interface entrypoint exports a `mount` function. The web application (shell) loads the entrypoint on demand and
delivers a client context; the experience never opens its own connections.

```ts
interface ExperienceUiContext<TPublic, TPrivate> {
  role: 'display' | 'controller';
  experienceKey: string;
  locale: 'en-GB' | 'pt-BR'; // room locale
  t: Translator; // (key, params?) => string, for `locale`
  configuration: unknown;
  me?: { participantId: string; nickname: string }; // Controller with a seat only
  viewer: { participantId: string | null; isHost: boolean };
  join?: { url: string; publicCode: string } | null; // Display only
  getSnapshot(): ExperienceUiSnapshot<TPublic, TPrivate>;
  subscribe(listener: () => void): () => void;
  onEvent(listener: (event: ExperienceEvent) => void): () => void;
  sendCommand(type: string, payload: unknown): Promise<CommandResult>;
}

interface ExperienceUiSnapshot<TPublic, TPrivate> {
  instanceStatus: 'NOT_STARTED' | 'LOADED' | 'READY' | 'RUNNING' | 'PAUSED' | 'FINISHED' | 'STOPPED'; // domain-model.md §8
  connection: 'connected' | 'reconnecting';
  participants: { participantId: string; nickname: string; presence: string }[];
  publicState: TPublic | null;
  privateState: TPrivate | null; // Controller only
}

type MountExperienceUi = (element: HTMLElement, context: ExperienceUiContext<unknown, unknown>) => () => void;
```

- On the Controller, the experience occupies the full screen after entry, including waiting and closing; the shell
  only shows the entry (nickname) and connection notices.
- `viewer` says who is viewing the phone screen: `participantId` is the participant of the connection (`null` for a
  host without a seat) and `isHost` whether the connection carries host rights. Player mode when `participantId` is
  set, host mode when `isHost`, both when both. The platform fills it from the server snapshot (`room.snapshot`
  `viewer`, [realtime-protocol.md](realtime-protocol.md) §10), never from the URL or local storage; on the Display it
  is always `{ participantId: null, isHost: false }`. It is fixed for a mount. Showing host controls is presentation
  only: a host command from a connection without host rights is refused by the server (`FORBIDDEN`).
- `join` (ADR-0004) is the room's public join URL and code, given to the Display only (also when the creator watches
  the Display over the host connection). The experience decides where its screen shows them;
  `createJoinQr(doc, url, label)` from `@vuoo/experience-sdk/client` draws the QR Code as an SVG element. The code is
  not a credential (ADR-0006).
- `sendCommand` goes through the same envelope, authorization and server validation; the interface does not decide
  results.
- The `mount` contract is independent of React; experiences may use React internally.
- `locale` is the room locale, the same on every screen whatever the device language is (ADR-0011). `t` is a translator
  for it (`@vuoo/i18n` `Translator`): `t(key, params)` with `{param}` interpolation and plural variants picked by a
  numeric `count`, falling back to `en-GB` and then to the key. It is built by the SDK client from the catalogs the
  entrypoint exports (`export const catalogs = { 'en-GB': enGB, 'pt-BR': ptBR }`, from
  `experiences/<game>/src/locales/*.json`, keys starting with the game namespace) merged with the platform `common`
  and `ui` namespaces, so a game can reuse shared labels. The function is stable across the mount; catalogs are
  merged before `mount` runs. An entrypoint without text may omit `catalogs`.

**Implementation (ADR-0009):** the contract lives in `@vuoo/experience-sdk/client` (`ExperienceUiContext`,
`ExperienceUiSnapshot`, `MountExperienceUi`). `createExperienceClient({ role, send })` receives the messages of the
realtime connection and builds the context (`role` is the connection kind, `display`, `controller` or `host`; `host`
mounts the `controller` entrypoint, ADR-0008): `configuration` comes from `room.snapshot.experience.configuration`;
`getSnapshot` returns a new object on each change (serves `useSyncExternalStore`); public and private state discard a
version less than or equal to the one applied; `onEvent` only receives events of the mounted experience;
`sendCommand` becomes `controller.command` (Controller) or `host.command` (host without a seat) and resolves with
`{ ok: true }` on the `command.ack` or with code, message and `retryable` on the `protocol.error`. The Display does not
send commands (`FORBIDDEN`), and the codes `NOT_CONNECTED` and `CONNECTION_LOST` belong only to the client. Each app
has a registry `experienceKey → () => import(...)` (`apps/web/src/experiences.ts` for both entrypoints and the
configuration editors of §11.1, `apps/display/src/experiences.ts` for the Display); `createUiSession({ screen: 'display' })` mounts the Display
entrypoint on a host connection for the creator's screen, and `mountExperienceUi` loads the entrypoint, mounts it and,
on unmounting, releases the listeners that the interface may have left behind. The configuration is visible to all
screens: it cannot contain a secret.

## 11. Configuration and capabilities

The configuration of the experience is defined by `configurationSchema` and validated before `INITIALIZE`. Typical
parameters are duration, number of rounds and presentation options; the SDK imposes no game rules.

Capabilities are declared in the manifest. The Runtime checks that the platform offers all of them before loading the
experience; unknown or unsupported capabilities are an explicit error.

**Implementation (ADR-0007, ADR-0008):** the mandatory capabilities are `multiplayer` and `controller`, and the
optional one `pause`; `PLATFORM_CAPABILITIES` lists the three that the platform offers. Whether a big screen is used
is `presentation.display`, not a capability. The registry checks at server startup, before any LOAD: unknown,
repeated or missing mandatory capability is `INVALID_MANIFEST`; a capability that the platform does not offer is
`UNSUPPORTED_CAPABILITY`; and coherence is `INVALID_CAPABILITIES`: `pause` and `resume` implemented if, and only if,
`pause` is declared. Host commands need no capability. The context receives the capabilities declared in
`capabilities`, and the Runtime refuses PAUSE and RESUME without the capability.

**Form texts (ADR-0018):** the room creation form shows each field with the `title` and `description` of its
`.meta()`, and an enum field's options with the labels of `x-vuoo-option-labels` (`CONFIG_OPTION_LABELS_META_KEY`).
All of them are keys of the experience catalogs, in its namespace; the admin app resolves them with those catalogs
only, in its interface language, and shows any other text as it is. A field starts with its `.default()`. A field
the schema does not require is marked optional, except an enum field with a default: it always holds one of its
options, so it offers no empty choice. An enum field without a default offers an empty "Choose…" first.

```ts
throttleMode: z.enum(['hold', 'analog']).default('hold').meta({
  title: 'superautorama.config.throttleMode.title',
  description: 'superautorama.config.throttleMode.description',
  [CONFIG_OPTION_LABELS_META_KEY]: {
    hold: 'superautorama.config.throttleMode.option.hold',
    analog: 'superautorama.config.throttleMode.option.analog',
  },
}),
```

`configLabelProblems(definition, catalogs)` (`@vuoo/experience-sdk/testing`) lists what is missing: a field without
a `title`, a text that is not a key of the experience, an option without a label, or a key absent from a declared
locale. Each game's conformance test expects it to be empty.

### 11.1. Configuration editors (ADR-0017, ADR-0021)

The room creation form gives numbers, text, options and booleans a generic input, and anything else (objects,
arrays) a JSON text area. A game may supply an **editor** for any field but a yes-or-no one, mounted in the form in
place of its input: to draw a value the generic input cannot take, or to follow the other fields (a list of options
that depends on them):

```ts
configurationSchema: z.object({
  track: trackSchema.optional().meta({ [CONFIG_EDITOR_META_KEY]: 'track' }), // 'x-vuoo-editor'
}),
```

```ts
interface ConfigEditorContext {
  locale: 'en-GB' | 'pt-BR'; // the creator's UI locale, not a room locale
  t: Translator; // module catalogs + platform `common` and `ui`, for `locale`
  field: string; // name of the field being edited
  value: unknown; // the field's value as the form parses it; `undefined` when empty or it does not parse
  onChange(value: unknown): void; // sets the field; `undefined` empties it
  getValues(): Readonly<Record<string, unknown>>; // the other fields as parsed now; an invalid one is absent
  subscribe(listener: () => void): () => void; // another field changed
}

type MountConfigEditor = (element: HTMLElement, context: ConfigEditorContext) => () => void;

// `@vuoo/<game>/editors`
interface ConfigEditorModule {
  editors: Record<string, MountConfigEditor>; // by the name used in `x-vuoo-editor`
  catalogs?: Catalogs;
}
```

- `CONFIG_EDITOR_META_KEY` comes from `@vuoo/experience-sdk` (and `/client`); `describeExperienceConfig` carries
  the keyword into the JSON Schema. The form reads it only when it is a short identifier (`configEditorName`: a letter,
  then up to 63 letters, digits, `_` or `-`) and on any field but a yes-or-no one, which keeps its checkbox.
- The editor only helps fill the field. It runs in the creator's browser and is untrusted, like every interface:
  plain DOM with `createElement` and `textContent`, scoped styles, no React and no HTML strings (ADR-0009). The
  context has no network, room, session or credential access. The value is sent with the rest of the form and the
  server alone validates it (`validateExperienceConfig`, `INVALID_CONFIGURATION`).
- `value` is read when needed and reflects the latest `onChange`. The form keeps every field as text. For a field it
  shows as JSON, `onChange(v)` stores `JSON.stringify(v)` (empty for `undefined`) and the editor reads it back parsed. For the others the editor
  reads the value as the form parses it (a string for text and options, a number for numbers) and gives back a string
  or a number; anything else empties the field.
- The unmount function removes everything the editor created. After it, `onChange` is ignored and listeners left in
  `subscribe` are released.
- If the module is missing, fails to load, lacks the named editor or `mount` throws, the form keeps the generic input
  and says the editor could not be loaded.

**Implementation (ADR-0017, ADR-0021):** the game exports `./editors` (`src/ui/editors.ts`) and `apps/web/src/experiences.ts`
registers it in `experienceConfigEditors`. `mountConfigEditor(element, registry, experienceKey, editor, source,
{ onError })` (`@vuoo/experience-sdk/client`) loads it with `loadConfigEditorModule` (`UNKNOWN_EXPERIENCE`, or
`INVALID_ENTRYPOINT` when `editors` is not an object of functions or lacks the editor), builds `t` with
`createExperienceTranslator` and mounts it; `ConfigEditorInput` (`apps/web/src/pages`) hosts it in the form.
`missingConfigEditors(definition, module)` (`@vuoo/experience-sdk/testing`) lists the editors the schema names that
the module does not export; a game with editors asserts it is empty.

## 12. Isolation and security

- Experience code does not receive direct access to the database, credentials or sockets.
- Commands and events are validated on the server.
- Authorization is applied before forwarding commands.
- Limits of payload, frequency and execution time are configurable.
- Exceptions and timeouts are contained by the Runtime.
- An instance cannot access data or state of another room.
- Code executed in the browser is considered untrusted.
- Secrets are never sent to the Display or Controller.

Experiences are modules in this repository, run in the server process and registered in code; there is no upload or
arbitrary code execution by administrators. An isolation strategy for third-party code (a separate process or
sandbox) must be decided before external code is accepted.

## 13. Errors and resilience

Standard errors:

- `INVALID_CONFIGURATION`
- `UNSUPPORTED_SDK_VERSION`
- `INVALID_COMMAND`
- `COMMAND_NOT_ALLOWED`
- `EXPERIENCE_NOT_READY`
- `EXPERIENCE_TIMEOUT`
- `EXPERIENCE_INTERNAL_ERROR`
- `LOCALE_NOT_SUPPORTED` (room creation: the chosen locale is not in the manifest `locales`)
- `DISPLAY_NOT_CONNECTED` (a start by hand against `presentation.display: 'required'`) and `ROOM_FULL` (no free seat,
  `players.max`)

Errors include a stable code, a safe message and a correlation identifier. They never expose stack traces or
sensitive data to the client.

Deadlines: 2 s per command and 5 s per lifecycle stage and per presence notice (ADR-0007). An exception or an exceeded
deadline takes the instance to STOPPED, whatever it still publishes is discarded, and the other rooms carry on
(ADR-0007). In the same process, the deadline does not interrupt an infinite synchronous loop; that is left to the
isolation of third-party code (§12). Recovery of the participant's connection is the responsibility of the Core; the
experience receives the corresponding events and reconciles its state when necessary.

## 14. Versioning and compatibility

- The SDK uses semantic versioning; the manifest declares the SDK version it was written for.
- The platform validates compatibility before loading the experience (`UNSUPPORTED_SDK_VERSION`).
- Each instance is bound to the exact version of the loaded experience; updates do not alter running instances.
- While every experience lives in this repository and is updated in the same change as the SDK, contract changes
  ship as minor versions. Once an experience is built outside the repository, incompatible changes require a new
  major version.
- A change to the SDK bumps `SDK_VERSION`, updates this document and records an ADR.

The contract has automated compatibility tests between Runtime, SDK and experience (§15).

## 15. Conformance tests

Every experience passes tests that verify:

1. Validation of the manifest and of the configuration.
2. Correct order of the lifecycle.
3. Rejection of invalid or unauthorized commands.
4. Deduplication of repeated commands.
5. Publication and validation of events.
6. Consistent update of the state on the Display.
7. Isolation between rooms and instances.
8. Entry, exit and reconnection of participants.
9. Handling of timeout, exceptions and termination.
10. Compatibility with the declared SDK version.

**Implementation (ADR-0007):** `runExperienceConformance(definition, options)` in `@vuoo/experience-sdk/testing`
registers items QA-S01 to QA-S10 ([testing.md](testing.md) §6.2) in Vitest and runs in CI. The experience provides
valid and invalid configurations, commands with invalid payload and, mandatorily, one valid example of each declared
command (`validCommands`); the suite uses the examples through the Runtime for deduplication, events, state,
isolation between rooms, presence (entry during execution, reconnection without losing the private state, exit) and
30 simultaneous participants (`CONFORMANCE_CROWD_SIZE`).

Presentation and host cases: QA-S01 also checks the presentation coherence (a `display` entrypoint if, and only if,
`presentation.display` is not `none`) and that a start by hand follows the presentation (`startRefusal`); QA-S03
requires one `host` example for every command that allows the host and checks it is accepted from a host without a
seat and from a participant with host rights (reaching the experience as the `host` actor) and refused with
`FORBIDDEN` from a participant without them; QA-S08 checks that a free seat accepts joining, that `players.max` caps
the seats (`joinRefusal`), and that whoever joins while the experience runs can already send commands.

## 16. Acceptance criteria

The SDK is sufficient when:

- An experience can be loaded by the Runtime through the manifest.
- The creator controls the room and the game's host actions from the room settings, and the host actions also from
  Game controls on the big screen.
- The Display and the Controllers receive the planned interfaces and updates.
- Participant commands are validated and processed on the server.
- Events and state are published without direct access to the transport.
- Reconnections and failures do not compromise the isolation of rooms.
- The conformance tests are automated and executable in CI.
- A new experience can be integrated following the contract, without changing the Core.

## 17. Out of scope

- Visual editor or authoring tool for experiences (a configuration editor, §11.1, only fills a field of a room).
- Marketplace of experiences.
- Upload and free execution of code by administrators.
- Proprietary scripting language.
- Third-party plugin system with open permissions.
- MCP integration as a multiplayer transport mechanism.
- Persistence of experience state: it lives in memory only, for the lifetime of the room session.

## 19. Connecting a new experience — checklist

Start by copying `experiences/template`; TypeShot and Stackles are the references. Step-by-step guide, including
the presentation modes: [guides/adding-a-game.md](guides/adding-a-game.md).

1. **Package** `experiences/<game>` (`@vuoo/<game>`), exports `.`, `./controller`, `./display` (unless
   `presentation.display` is `none`), `./assets/*`, `./locales` and, if a configuration field names an editor
   (§11.1), `./editors`. Imports only `@vuoo/experience-sdk`, `@vuoo/i18n`
   and pure libraries.
2. **Manifest** (§4): `key` `vuoo.<game>`, `sdkVersion: SDK_VERSION`, `locales`, `catalog` (keys, icon, players,
   order, visibility), `presentation` (`display` and `creator`), `hostActions` for what the creator does during the
   game, `capabilities`, `entrypoints`.
3. **Lifecycle:** the game starts when the room opens (ADR-0008). If it needs everyone before a round, it keeps a lobby
   phase in its public state and starts the round with a host action; newcomers during a round wait (queue,
   spectator) or play at once, by the game's own rule.
4. **Commands and events** in the `<game>.*` namespace with strict Zod payloads; host commands use the `host` actor.
5. **Server** (`src/server`): state only in the instance; public state for the Display, private state per
   participant, enough for a phone to resume after reconnecting; room locale from `context.locale`.
6. **Screens:** `display` shows the shared view and places the join QR Code (`context.join` + `createJoinQr`);
   `controller` is the phone, owning its waiting and end screens. Every string through `context.t`, with catalogs in
   `src/locales/{en-GB,pt-BR}.json` exported as `catalogs` by each entrypoint. The settings of the room creation
   form are labelled with keys of the same catalogs (§11).
7. **Registration:** server registry (`apps/server/src/experiences.ts`), web registries
   (`apps/web/src/experiences.ts`, `apps/web/src/experience-catalogs.ts`) and Display registry
   (`apps/display/src/experiences.ts`); the registration tests fail when one is missing. A game with configuration
   editors also registers `./editors` in `experienceConfigEditors` (`apps/web/src/experiences.ts`) and tests
   `missingConfigEditors` (§11.1).
8. **Tests:** `runExperienceConformance` (QA-S01…S10), `configLabelProblems` empty (every setting labelled with
   catalog keys, §11), unit tests of `rules/`, server tests through the SDK testing
   context, and one E2E: the creator opens the room, two phones join through the QR Code, a host action runs.

Nothing in `packages/*` or `apps/*` changes for a new game beyond the registrations. If the game needs something the
SDK lacks, the SDK changes first, with a version bump and an ADR.

## 20. TypeShot — specification (ADR-0003)

Typing game `vuoo.typeshot` (`experiences/typeshot`, package `@vuoo/typeshot`) with **all authority on the server**:
the server draws a seed per round, the phone and the server run the same deterministic simulation from it, and the
phone only sends keystrokes with timestamps relative to the round start. The authority model and the tolerance
window are recorded in ADR-0003.

**Configuration (`configurationSchema`)**: `wordsPerGame` (integer 5–40, default 20) and `lateToleranceMs` (integer
500–10 000, default 3000; how far back a key may be timestamped relative to server time).

**Commands**

| Type | Actor | Payload | Effect |
|---|---|---|---|
| `typeshot.game.start` | participant | `{}` | Starts a round for the participant; on an active round, replaces it with a new seed |
| `typeshot.keys.typed` | participant | `{ keys: [{ key, at }] }`, 1–16 keys, `key` a single letter, `at` integer ms strictly increasing | Replayed on the server; a key ahead of the server clock by more than 250 ms refuses the batch (`INVALID_COMMAND`); keys behind the late horizon, closer than 20 ms to the previous one or beyond 20 per second are dropped and counted. `COMMAND_NOT_ALLOWED` without an unfinished round |
| `typeshot.round.reset` | host | `{}` | New round: zeroes scores and bests, drops offline players, bumps `roundNumber` |

**Presentation:** `presentation: { display: 'required', creator: 'display' }` (the arena and the ranking; the creator
watches the big screen), catalog `listed`, `locales: ['pt-BR']` (the only word repertoire); host action New round
(`typeshot.round.reset`, with confirmation). The Display draws the join QR Code, large while the arena is empty and
as a small card during play. Players join a running round at any time.

**Events**: `typeshot.word.destroyed` — `{ participantId, word, level, categories, patterns, msPerLetter }`, drives
the Display arena; `typeshot.game.finished` — `{ participantId, score, words, missed, accuracy }`;
`typeshot.round.reset` — `{ roundNumber }`.

**Public state** (`updateState`, published by the server tick only when something changed): `roundNumber`, `ranking`
(one row per player: `id`, `nick`, colour and ship indices, status `idle` | `playing` | `over`, online flag, `score`,
`best`, `words`, `missed`, `acc`) and `stats` (kills, aggregates per category and per syllable pattern, the last four
destroyed words). The row `id` is the `participantId`, which every connection therefore learns; it grants nothing
(invariant 2) and the exception is recorded in ADR-0003.

**Private state** (`updateParticipantState`): the player's look, `roundNumber`, the current round (`seed`,
`startedAt`, accepted key log, `accepted`, `dropped`, `finished`) and the `last` and `best` summaries. A reloaded
phone rebuilds its round by replaying the key log.

**Scoring notes**: accuracy is `round(100·hits/total)`, and `maxScore(schedule)` is an upper bound used by the tests,
not a reachable score, because the words on screen may be typed in any order.

## 21. Stackles — specification

Cooperative jelly platformer `vuoo.stackles` (`experiences/stackles`, package `@vuoo/stackles`), an original game in
the genre; art direction in `experiences/stackles/docs/`. Physics runs on the server at a fixed step; phones send only
the button state (`stackles.input.set`, a bitmask with a sequence number); the Display interpolates the published
state.

**Presentation:** `presentation: { display: 'required', creator: 'display' }`, `locales: ['pt-BR', 'en-GB']`, catalog
`listed`. The game starts in its `lobby` phase when the room opens; host actions Start level (`stackles.level.start`,
which is also "next level" once one is complete) and Restart level (`stackles.level.reset`, with confirmation).
Players beyond `playersOnStage` (configuration, 2–8) wait in a rotation queue.

The game works around three platform gaps: input is sent as acknowledged commands although it is fire-and-forget by
nature, the public state goes to every connection although only the Display needs it, and the game runs its own tick
because the Runtime has none. Each returns as an SDK change, with measurements, if it blocks a game.
