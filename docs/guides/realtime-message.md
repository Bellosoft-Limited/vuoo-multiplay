# Adding a realtime message

How to create or change a protocol command, event, error or snapshot exchanged over WebSocket between the apps
and the server.

References: [realtime-protocol.md](../realtime-protocol.md), [stack.md](../stack.md) §5 and §7.

## 1. Classify

- **Command** (client → server), **event** (server → client), **snapshot** or **error**?
- **Core** (`room.*`, `connection.*`, generic `experience.*`) or **game** (`<namespace>.*`)? Game messages never
  enter the core catalog; they live in the game package ([adding-a-game.md](adding-a-game.md)).
- Who may send or receive it: HOST, DISPLAY, CONTROLLER (and does a CONTROLLER with host rights matter)?

## 2. Name

`domain.entity.verb`: past tense for events (`room.participant.joined`), imperative for commands
(`controller.leave`). English, lowercase, dot-separated.

## 3. Schema (`packages/contracts`)

- One Zod schema per message; **strict** object for client input.
- Add it to the discriminated union by `type` of its envelope.
- Export the type with `z.infer`; never a hand-written parallel type.
- Explicit limits: string lengths, array sizes.
- Fixtures in `valid/` and `invalid/` (at least one invalid per relevant rule).

## 4. Server semantics

- A command with effect replies `command.ack` or `protocol.error` with `correlationId` = `messageId`.
- Errors use an existing stable code (realtime-protocol.md §9); add a code only if none fits, and document it.
- Events get their `sequence` from the LiveRoom; never generate a sequence elsewhere.
- Authorize the client type in the handler before any effect.
- Deduplicate commands with effects by `messageId`.
- If the event changes what a client needs to resume its screen, update the snapshot too.
- Filter payloads per recipient: Display and Controller receive only what they need (no unnecessary personal
  data). The locale travels in the snapshot, never in a client command.

## 5. Versioning

- New optional field: compatible, same `protocolVersion`.
- Removing or renaming a field, changing a type or semantics: incompatible; new major version and a
  `BREAKING CHANGE` footer in the commit.

## 6. Tests

- Contract: valid fixtures pass, invalid fixtures fail with the expected code.
- Multi-client realtime: the message reaches who it should and does **not** reach another room or an unauthorized
  client type.
- Update the matching QA-P* suite in [testing.md](../testing.md) if the behaviour is new.

## 7. Documentation

Update [realtime-protocol.md](../realtime-protocol.md): command table (§7) or event list (§8), a JSON example if
the structure is new, and error codes (§9) when applicable.
