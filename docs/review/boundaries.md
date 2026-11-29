# Boundaries review

## Scope

Apply before merging any code change: dependency direction, business rules in adapters, module-level state,
server authority, the English-only language rule and overengineering.

References: [architecture.md](../architecture.md), [stack.md](../stack.md) §16 (not in the MVP),
[adding-a-game.md](../guides/adding-a-game.md) for changes under `experiences/**`.

## How to review

1. `git diff develop...HEAD --stat` (unless another range is given), then the full diff. Classify every file by
   ring: entity, contract, use case, SDK, client lib, adapter, UI, game rules/server/ui, docs, config.
2. Apply the checklist to each file.
3. Verify each suspected finding by reading the surrounding code; drop what the code already handles.

## Checklist

- [ ] **Direction:** no import from an outer ring, a framework forbidden for the ring, or a package not allowed by
      the ring table in architecture.md. A game importing anything beyond `@vuoo/experience-sdk`, `@vuoo/i18n`
      and pure utilities is always a finding.
- [ ] **Thin adapters:** no business rule (branching on domain state, computing a score, deciding a transition)
      in a route, realtime handler, repository, React component or `mount()`.
- [ ] **State:** no module-level mutable state, singleton, or state shared across rooms or instances.
- [ ] **Authority:** no outcome (score, result, winner, elapsed time) taken from a client payload.
- [ ] **Language:** no Portuguese in comments, identifiers, messages, docs, test names or commit subjects
      (`git log develop..HEAD --format=%s`) outside the allowed locale catalogs and content packs; no literal
      user-facing text outside catalogs.
- [ ] **Overengineering:** no new dependency without a concrete need, no abstraction without a second use, no
      generic layer "for later", nothing from the stack.md §16 list.
- [ ] **Docs:** a change to protocol, domain, SDK, catalog or localization behaviour updates the governing doc in
      the same diff; a baseline change comes with an ADR.

## Output

Findings ordered by severity: Critical (invariant broken), High (rule broken with runtime impact), Medium (rule
broken without runtime impact), Low (style). Each finding:

```text
[Severity] path:line — rule — consequence — smallest fix
```

With no findings, state exactly which checks ran and on which files.
