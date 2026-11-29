# Documentation

The docs describe the system as it is now. Why it is this way lives in the [ADRs](adr/README.md); when it
changed lives in git.

## Understand

| Doc | Content |
|---|---|
| [product.md](product.md) | What the platform does, for whom, and its non-functional requirements |
| [architecture.md](architecture.md) | Components, dependency rings, invariants and layering rules |
| [glossary.md](glossary.md) | Terms used across code and docs |
| [adr/](adr/README.md) | Architecture decision records |

## Reference

| Doc | Content |
|---|---|
| [domain-model.md](domain-model.md) | Entities, states and transitions |
| [realtime-protocol.md](realtime-protocol.md) | WebSocket protocol: envelope, commands, events, snapshot, errors |
| [http-api.md](http-api.md) | REST routes, sessions and credentials |
| [experience-sdk.md](experience-sdk.md) | Experience SDK: manifest, lifecycle, Runtime, UI entrypoints |
| [localization.md](localization.md) | Repository language, locales, catalogs and content packs |
| [stack.md](stack.md) | Implementation specifications per technology |
| [testing.md](testing.md) | Test strategy and QA suites |
| [deploy.md](deploy.md) | Environments, local production topology and deployment |

## Do

| Guide | When |
|---|---|
| [guides/adding-a-game.md](guides/adding-a-game.md) | Creating, porting or changing a game |
| [guides/implementing-a-feature.md](guides/implementing-a-feature.md) | Implementing a change end to end |
| [guides/realtime-message.md](guides/realtime-message.md) | Adding or changing a protocol message |
| [guides/database-migration.md](guides/database-migration.md) | Changing entities, states or the schema |
| [guides/localizing.md](guides/localizing.md) | Adding or changing user-facing text or content packs |
| [guides/load-testing.md](guides/load-testing.md) | Running and recording a capacity test |

## Review

Checklists applied before a pull request: [boundaries](review/boundaries.md),
[isolation and security](review/isolation.md), [localization](review/localization.md).
