# Style sheet notes

All files are generated from one geometry source, `build.mjs`
(`node build.mjs <this folder>`), so the base character, the 8 players, the sheets and `index.html` never drift.
`preview.png` is a headless Chrome render of `index.html`.

## Player palette (final)

Nudged from `docs/art-direction.md` §2 after a Machado 2009 (severity 1.0) simulation. The worst pairs in the
original table were nearly identical: Lagoon/Bubblegum (ΔE 4.0) and Tangerine/Lime (5.4) in deuteranopia,
Sun/Lime (4.0) in protanopia. The changes spread lightness so the closest pair is now ΔE ≥ 12 in both
simulations. Colour is still never the only cue.

| # | Name | Face | Shadow | Change and reason |
|---|---|---|---|---|
| 1 | Cherry | `#EE3F55` | `#C42B40` | slightly darker, keeps distance from Tangerine |
| 2 | Tangerine | `#FF7A14` | `#D45F00` | redder and darker, separates from Lime (deut) and Sun |
| 3 | Sun | `#FFCB1F` | `#D9A300` | unchanged |
| 4 | Lime | `#72B81A` | `#56910C` | darker, separates from Sun (prot) and Tangerine (deut) |
| 5 | Lagoon | `#0FA595` | `#0A7F73` | darker, separates from Bubblegum (deut) |
| 6 | Sky | `#3AAEF8` | `#1E88D0` | lighter, separates from Grape (deut) |
| 7 | Grape | `#8253E6` | `#6338C2` | darker, separates from Sky |
| 8 | Bubblegum | `#FF94CC` | `#E06BA9` | lighter, separates from Lagoon (deut) |

Derived slots per player: bump highlight = face mixed 50 % with Snow, belly = face mixed 70 % with Snow, feet = shadow.

## Accessories (one per number, at most 3 shapes)

| # | Accessory | Place | Colour |
|---|---|---|---|
| 1 | Bow tie | waist, centred above the belly | gold `#FFC83A`, knot `#E0A200` |
| 2 | Crayon | behind the body, poking out right at eye-to-mouth height | blue `#3559C7`, tip `#24419E` |
| 3 | Scarf with tail | across the waist, tail out right | red `#C42B40` |
| 4 | Plaster | right cheek | Snow with Stone pad |
| 5 | Backpack | behind, out left | brown `#8B5E34` / `#6A4524` |
| 6 | Hair clip | top-left corner face, fully inside the silhouette | Ink with Snow dot |
| 7 | Blush | both cheeks | pink `#FFB8DD` |
| 8 | Heart sticker | right side, low | red `#C42B40` |

## Changes in round 2

- Body near-square so it reads as a jelly cube, not a bird.
- Bump raised (rise 3 → 4, chord ≈ 9 % → 11 %) and given the highlight; the body highlight was removed to keep
  the 14-shape budget.
- Player 2: leaf sprout replaced by a crayon (the sprout made 2 read as an orange and 4 as an apple).
- Player 1: corner bow replaced by a bow tie at the waist (the corner bow read as an ear).
- Player 6: clip moved fully inside the silhouette for the same reason.
- Palette and Ink numbers unchanged.

## Construction decisions

- **Body:** 96 wide × 90 tall, radius 28: a near-square toy block, so it reads as a block and not as a bird.
- **Shape budget:** base = 14 shapes (2 feet, shadow, bump, bump highlight, body, belly, 2 eye whites,
  2 pupils, 2 glints, mouth). The numeral is a glyph on top; the accessory adds 1 to 3 shapes.
- **Bump:** circle r 5.6 rising 4 units above the body: chord ≈ 10.6 units (≈ 11 % of width). The one light
  highlight is a tiny pill on the bump, so the bump reads at 160 px and hints at 48 px within the 14-shape budget.
- **Accessory placement:** nothing on top of the body and nothing at the upper corners where an ear would read.
- **Number colour:** Ink on the light belly, not white. White on a light tint fails contrast and disappears in
  greyscale; the doc's "white with Ink drop" rule does not fit a lighter belly.
- **Rounded corners on triangles** (bow, star, heart, effort eyes, jump icon) are made with a same-colour round
  stroke. **Dizzy spirals** are a round-capped Ink stroke. Neither is an outline: no second colour is drawn.
- **Ghost:** no shadow and no highlight, flat grey body `#D9DCE1`, Cloud belly, Slate pupils and number,
  accessory in Stone, fully opaque.
