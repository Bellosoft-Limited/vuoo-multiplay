# Implementing a feature

How to take a change from idea to a merged PR, end to end: contract, domain, persistence, server, interface,
localization and tests.

References: [architecture.md](../architecture.md), [stack.md](../stack.md),
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## 0. Understand

1. Write the acceptance criteria of the change in the PR description before coding: what a user (or another
   module) can do afterwards, observable and testable.
2. Read the governing docs for the area (protocol, domain, SDK, localization).
3. If the change depends on an undecided question (stack, policy, limit), stop and decide it first; record it
   as an ADR ([docs/adr/README.md](../adr/README.md)). Do not implement by assumption.

## 1. Implementation order

Inside out, testing each layer before the next:

1. **Contract:** Zod schemas in `packages/contracts` ([realtime-message.md](realtime-message.md) for realtime
   messages).
2. **Domain:** rules and transitions in `packages/domain` / `packages/multiplayer-core`, pure, tested without
   network.
3. **Persistence:** migration and repository if needed ([database-migration.md](database-migration.md)).
4. **Server:** use case in `apps/server/src/application`, route in `http/` or handler in `realtime/` as a thin
   adapter.
5. **Interface:** the affected app (`apps/web`, `apps/display`), consuming only `contracts`, `ui`, `i18n` and
   `realtime-client`; every string through `t()` in both locales ([localizing.md](localizing.md)).
6. **E2E:** the acceptance flow in Playwright, in both locales, when the change has a UI.

For a game, follow [adding-a-game.md](adding-a-game.md) instead.

## 2. Keep it simple

- Implement only what the acceptance criteria ask. No abstraction for future use.
- No new dependency without a concrete need; check [stack.md](../stack.md) §16 first.
- No business rule in a React component, route, handler or `mount()`.

## 3. Close

1. Run `pnpm lint`, `pnpm typecheck` and the affected tests.
2. If auth, rooms, realtime, the Runtime or game authority were touched, run the
   [isolation review](../review/isolation.md). Use the [boundaries](../review/boundaries.md) and
   [localization](../review/localization.md) reviews when they apply.
3. Update the governing docs in the same PR.
4. Check the Definition of Done in [CONTRIBUTING.md](../../CONTRIBUTING.md) item by item.
5. Commit and open the PR following [CONTRIBUTING.md](../../CONTRIBUTING.md#commits).

When reporting: what was done, how it was tested, what was left out and why.
