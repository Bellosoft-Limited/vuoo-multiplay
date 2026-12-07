# 0018 — Configuration form labels are keys of the experience catalogs

Status: Accepted
Date: 2026-12-04

## Context

The room creation form is built from the JSON Schema of each game's `configurationSchema` (ADR-0009). A field's
label and help come from Zod `.meta({ title, description })` and an enum field shows its raw values (`hold`,
`analog`). The form is shown in the admin's interface language (ADR-0011), but these texts were fixed strings, so
researchers creating a room in Portuguese read English labels, raw option values or bare field names.

Every other text a game shows already comes from its catalogs, and the admin app already loads each game's
catalogs to show the menu (`apps/web/src/experience-catalogs.ts`).

## Decision

- A configuration field's `title` and `description` in `.meta()` are keys of the experience catalogs, in the
  experience namespace (`superautorama.config.lanes.title`).
- An enum field labels its options with `.meta({ 'x-vuoo-option-labels': { <value>: <key> } })`
  (`CONFIG_OPTION_LABELS_META_KEY`), carried into the JSON Schema by `describeExperienceConfig` like any `.meta()`.
- The admin app loads the selected game's catalogs before it shows the settings and resolves each text with a
  translator over **only** those catalogs, in its interface language: a key the catalogs have becomes its text;
  anything else shows as it is. A label therefore cannot name a platform message.
- An option without a label shows its value; a field without a `title` shows its name.
- Each game's conformance test calls `configLabelProblems(definition, catalogs)` (`@vuoo/experience-sdk/testing`),
  which requires a `title` on every field, keys in the experience namespace for every title, description and option
  label, and each key in the catalog of every locale the manifest declares.
- Part of SDK version 1.6, with ADR-0017.

## Alternatives considered

- **Keep English labels** — the form is the one place researchers meet a game before the room exists; it should
  be in their language.
- **Labels by convention (`<game>.config.<field>.title`) without naming them in the schema** — implicit, and the
  form could not tell a missing label from a field that has none.
- **The server translates the JSON Schema per request** — the server would need the admin's language and every
  game's catalogs; the web app already has both.

## Consequences

- Adding a setting means adding its keys to both catalogs; the conformance test fails otherwise.
- The settings appear once the game's catalogs are downloaded (a short "Loading…" in their place).
- Server validation messages stay developer diagnostics; the form still marks an invalid field without them.
