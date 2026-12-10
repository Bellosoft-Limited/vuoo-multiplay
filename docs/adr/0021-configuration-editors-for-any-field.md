# 0021 — Configuration editors for any field of the form

Status: Proposed
Date: 2026-12-10
Supersedes: 0017 (only the rule that an editor replaces a field the form shows as JSON)

## Context

The room creation form gives numbers, text and options a generic input and anything else a JSON text area; a game
may supply an editor for a JSON field, which sees the other fields and follows their changes
([0017](0017-experience-configuration-editors.md)).

A generic input cannot follow another field. In Fire x Water a room plays the ten built-in levels and then the levels
the creator makes in the same form, with the `levels` editor. Start level is a list of options, so the form shows
all fifteen, "Level 11" to "Level 15" included, whether the room has those levels or not; one of them is refused by the
server only when the form is sent. The list should offer only the levels the room has, under their names.

## Decision

- A field the form shows as text, a number or a list of options may also name an editor with
  `.meta({ 'x-vuoo-editor': '<name>' })`. Yes-or-no fields keep their checkbox.
- The editor gets the field's value as the form parses it (a string for text and options, a number for numbers;
  `undefined` when empty or invalid) and gives one back with `onChange`: a string or a number; anything else, or
  `undefined`, empties the field. JSON fields keep the exchange of 0017.
- The form shows the editor in place of the generic input. If the editor cannot be loaded or mounted, the generic
  input stays. The toggle to the raw text is only for JSON fields: the generic input of the others takes nothing an
  editor would need to paste.
- Everything else in 0017 holds: the context, the editor's untrusted status and the server's validation.
- SDK version 1.8.

## Alternatives considered

- **Options that depend on another field, declared in the schema** (such as "as many custom options as the length of
  field X") — a small rule language in the form for one case; every other dependency would need a new rule.
- **Start level inside the levels editor** — an editor fills only its own field, and making the start level part of
  `customLevels` would change the configuration of every room.
- **Keep the fifteen options** — the server refuses a missing level, but the form offers choices that do not exist and
  shows no names.

## Consequences

- A game can make any field follow the others (options that exist, units that depend on a mode) with the editors it
  already ships; the platform code does not change again for it.
- A field with an editor and a game whose editors module fails to load still has its generic input.
- The value from an editor gets no more trust than a typed one: the server validates the configuration.
