# Architecture Decision Records

An ADR records one significant decision: the context, what was decided, the alternatives and the consequences.
The other docs describe how the system **is**; ADRs explain **why** it is that way.

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-stack-and-tooling-baseline.md) | Stack and tooling baseline | Accepted |
| [0002](0002-own-realtime-core-over-ws.md) | Own realtime core over `ws` | Accepted |
| [0003](0003-server-authority-and-room-isolation.md) | Server authority and room isolation | Accepted |
| [0004](0004-credentials-and-display-pairing.md) | Credentials, sessions and Display pairing | Accepted |
| [0005](0005-identity-and-sign-in.md) | Identity and sign-in | Accepted |
| [0006](0006-rooms-lifecycle-visibility-and-limits.md) | Rooms: lifecycle, visibility and limits | Accepted |
| [0007](0007-experience-runtime-in-process.md) | Experience Runtime in process | Accepted |
| [0008](0008-experience-presentation-and-open-room-runs-its-game.md) | Experience presentation; an open room runs its game | Accepted; `optional` superseded by 0016; host action placement by 0019; the empty payload of host actions by 0020 |
| [0009](0009-web-apps-and-experience-ui-loading.md) | Web apps and experience UI loading | Accepted |
| [0010](0010-persistence-postgresql-and-drizzle.md) | Persistence with PostgreSQL and Drizzle | Accepted |
| [0011](0011-localization-model.md) | Localization model | Accepted |
| [0012](0012-participant-privacy.md) | Participant privacy | Accepted |
| [0013](0013-environments-and-deployment.md) | Environments and deployment | Accepted |
| [0014](0014-continuous-integration.md) | Continuous integration | Accepted |
| [0015](0015-capacity-testing.md) | Capacity testing with our own script | Accepted |
| [0016](0016-two-presentation-modes.md) | Two presentation modes: with or without a big screen | Accepted |
| [0017](0017-experience-configuration-editors.md) | Experiences may supply editors for their configuration fields | Accepted; the JSON-only rule superseded by 0021 |
| [0018](0018-localized-configuration-labels.md) | Configuration form labels are keys of the experience catalogs | Accepted |
| [0019](0019-host-actions-on-the-creators-big-screen.md) | Host actions also on the creator's big screen | Proposed |
| [0020](0020-host-actions-with-a-list-of-the-rooms-options.md) | Host actions with a list of the room's options | Proposed |
| [0021](0021-configuration-editors-for-any-field.md) | Configuration editors for any field of the form | Proposed |
| [0022](0022-host-action-lists-that-apply-on-pick.md) | Host action lists that apply as soon as an option is picked | Proposed |

## When to write an ADR

Write one when a change:

- alters the stack or adds a dependency that is not trivially scoped;
- changes an invariant, the protocol model, the SDK contract, the security model or a platform-wide limit;
- closes an open question that other people would otherwise re-litigate.

Routine implementation choices do not need an ADR. If in doubt, ask in the pull request.

The stack and these decisions are the baseline. Change them with evidence (a test, a measurement, a new
requirement), not by preference.

## How to propose one

1. Copy [template.md](template.md) to `NNNN-short-slug.md`, using the next free number.
2. Fill it with status `Proposed`. Present two or three real alternatives; never record a suggestion as decided.
3. In the **same pull request**, update every doc the decision affects (architecture, domain model, realtime
   protocol, Experience SDK, localization, testing, deploy, `AGENTS.md`). Search the topic across `docs/` so
   nothing is left contradicting the new decision.
4. Set the status to `Accepted` when the pull request is approved and add it to the index above.

## Changing a decision

An accepted ADR is never rewritten. Only its status line changes.

- Write a new ADR with `Supersedes: NNNN` and explain what changes and why.
- Edit the old ADR's status to `Superseded by MMMM` and update the index.
- Partial changes work the same way: the new ADR states which part of the old one it replaces.

## Referencing ADRs

In code comments and docs, reference a decision as `ADR-0007`. Reference a doc section by file and section, for
example `docs/realtime-protocol.md §11`.
