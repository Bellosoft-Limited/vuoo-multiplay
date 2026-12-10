# 0017 — Experiences may supply editors for their configuration fields

Status: Accepted; the rule that an editor replaces only a field shown as JSON superseded by 0021
Date: 2026-12-04

## Context

The room creation form is built from the JSON Schema of each game's `configurationSchema` (ADR-0009): numbers,
text, options and booleans get a generic input, and anything else (objects, arrays) a JSON text area. Researchers
running Super Autorama need custom tracks, drawn inside the platform when they create the room. A track is an
object of points, lanes and bridges, and only the game knows what makes one valid. Typing or pasting its JSON is
not a workable way to make one.

The platform stays game-agnostic (invariant 3) and server-authoritative (invariant 1): whatever the browser
produces, the server validates the configuration (`validateExperienceConfig`, `INVALID_CONFIGURATION`).

## Decision

- A field of the `configurationSchema` names an editor with `.meta({ 'x-vuoo-editor': '<name>' })`
  (`CONFIG_EDITOR_META_KEY`). `describeExperienceConfig` carries the keyword into the JSON Schema; the web app reads
  it only when it is a short identifier (a letter, then up to 63 letters, digits, `_` or `-`) and only on a field it
  would show as JSON.
- The game exports an `editors` entrypoint (`@vuoo/<game>/editors`) with
  `{ editors: Record<name, MountConfigEditor>, catalogs? }`. `MountConfigEditor` is
  `(element, context) → unmount`, the same shape as an interface `mount`.
- `apps/web/src/experiences.ts` keeps a third static registry, `experienceConfigEditors`, with an entry only for the
  games that ship editors. `mountConfigEditor` (`@vuoo/experience-sdk/client`) loads the module, mounts the named
  editor and releases it on unmount.
- The context (`ConfigEditorContext`) gives the creator's UI locale, a `t` over the module catalogs merged with the
  platform `common` and `ui` namespaces, the field name, its current value (parsed JSON, `undefined` when empty),
  `onChange(value)`, `getValues()` (the other fields as parsed now) and `subscribe(listener)` (another field changed).
  It gives no network, room, session or credential access.
- The editor runs in the creator's browser and is untrusted, like every interface: plain DOM with
  `createElement`/`textContent`, no React and no HTML strings (the rules of ADR-0009). It only helps fill the field;
  the form sends the value with the others and the server alone validates it.
- If the module is missing or fails to load or mount, the form keeps its JSON input. The form also offers a toggle
  between the editor and the raw JSON, so a value can be pasted.
- SDK version 1.6.

## Alternatives considered

- **Paste JSON in the existing text area** — workable for developers, not for researchers drawing a track.
- **A standalone track page that exports JSON** — leaves the platform, its sign-in and its locales, and still ends
  in pasting JSON into the form.
- **A generic platform "path" widget** — the platform would draw points but know nothing of lanes, bridges or what
  makes a track valid; every game with a structured field would need another widget in the core.

## Consequences

- Adding an editor to a game is a schema marker, the `editors` export and one entry in
  `experienceConfigEditors`; the platform code does not change.
- Editors exchange JSON values with the form, so a field with an editor is one the form shows as JSON; numbers,
  text, options and booleans keep their generic inputs.
- A value from an editor gets no more trust than typed JSON: an invalid one is refused with `INVALID_CONFIGURATION`.
- Revisit if editors need more than the form (server data, assets uploaded by the creator) or if games are built
  outside this repository and their editors must be isolated from the web app.
