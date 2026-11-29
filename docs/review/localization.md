# Localization review

## Scope

Apply when UI, game UI, locale catalogs or content packs change.

References: [localization.md](../localization.md), [localizing.md](../guides/localizing.md).

## How to review

1. `git diff develop...HEAD` (unless another range is given). List the files under `apps/*/src`,
   `experiences/*/src/ui`, `experiences/*/src/rules`, `packages/i18n` and any `locales/` or `content/` folder.
2. Apply the checklist. Run `pnpm lint` and read the i18n check output.
3. Verify each finding against the code before reporting it.

## Checklist

- [ ] **Literal text:** no string literal reaches the user (DOM text, canvas text, `aria-label`, `title`,
      `placeholder`, `alt`, `alert`, on-screen errors) unless it is a key passed to `t()`.
- [ ] **Catalog parity:** every key added to one locale exists in the other with a non-empty value and the same
      parameters; no key left unreferenced.
- [ ] **Sentence building:** no concatenation or template literals mixing translated fragments; numbers formatted
      through the `i18n` helpers (not `toFixed`/`toLocaleString`); plurals through variants, not `if (n === 1)`.
- [ ] **Locale source:** the locale never comes from a client command; Display and Controller follow the room
      locale, not `navigator.language`; the locale is stored only in the room and the web app's browser setting.
- [ ] **Content leakage:** keyboard layouts, accent rules, word lists or culture-specific assumptions live in the
      locale pack, not in an engine.
- [ ] **Translation quality:** pt-BR and en-GB say the same thing, in the catalog's register (short, direct,
      second person).

## Output

Findings ordered High (string invisible in one locale, locale from the client) / Medium (hard-coded text,
concatenation) / Low (register, wording). Each finding:

```text
[Severity] path:line — what the user would see — fix
```

With no findings, list the files and checks covered.
