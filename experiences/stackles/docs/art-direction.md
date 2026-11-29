# Stackles: art direction

Own art in a flat, friendly style: flat colour, no outlines, three basic shapes, a flat shadow layer, chunky
buttons, bouncy animation. All colours, shapes and characters below are ours; no third-party characters, brand
colours, typefaces or assets.

The subject is **jelly cubes in a toy box**: players are jelly blocks ("Stackles"), the world is made of toy
building blocks.

---

## 1. Shape language

- Only three shapes: **rounded rectangle**, **circle**, **rounded triangle**. Sharp points are off-brand.
  The only exception is hazards (spikes, saws), the only elements with acute angles, so danger reads by shape.
- **No outlines.** A line may only separate two areas of the same colour.
- Volume comes from one **flat shadow layer** of the same hue, darker, offset downward, plus one small flat light
  highlight shape. No gradients, no blur, no textures, no translucency, no glossy or "AI" shading.
- **Shape budget:** at most **14 shapes** per character (6 is too abstract, 30 too busy).
- One canonical pose and one default expression; every other expression is a swap of eyes and mouth.
- Flat 2D, plan perspective: the character must be predictable from any angle.

## 2. Palette (ours)

Neutrals (never pure black): Snow `#FFFFFF`, Cloud `#F5F6F8`, Fog `#E3E6EA`, Stone `#AEB3BA`, Slate `#6E747C`,
Ink `#3E434A`.

Player colours, each with a darker flat-shadow tone. Values below were tuned with a colour-blind simulation
(see `art/style-sheet/NOTES.md`); **colour is never the only cue** (number and accessory always accompany it).

| # | Name | Face | Shadow |
|---|---|---|---|
| 1 | Cherry | `#EE3F55` | `#C42B40` |
| 2 | Tangerine | `#FF7A14` | `#D45F00` |
| 3 | Sun | `#FFCB1F` | `#D9A300` |
| 4 | Lime | `#72B81A` | `#56910C` |
| 5 | Lagoon | `#0FA595` | `#0A7F73` |
| 6 | Sky | `#3AAEF8` | `#1E88D0` |
| 7 | Grape | `#8253E6` | `#6338C2` |
| 8 | Bubblegum | `#FF94CC` | `#E06BA9` |

Interface: **one saturated action colour per screen**. Proposed primary action: Indigo `#4F5BE8`, tab
`#3A44B9`. Feedback: success uses a soft mint panel with a check icon, "try again" a soft coral panel with an
icon, never colour alone. The star is gold `#FFB800` (shadow `#D98F00`).

World scenery is **less saturated and lower contrast than players**, so the players are always the most vivid
thing on screen. Each world has 3 to 4 scenery colours plus one accent:

| World | Mood |
|---|---|
| Playroom | Warm cream floor, soft blue and sage blocks |
| Workshop | Warm grey bench, wood, muted teal metal |
| Blackout | Deep navy-indigo background, warm lantern glow as the single accent |

Accessibility rules: contrast is judged on Ink text over light fills (white-on-saturated fails AA), large labels,
dual coding everywhere, a **low-stimulation mode** (less motion, lower saturation) and `prefers-reduced-motion`
respected on every effect.

## 3. Typography

Rounded and heavy. **Nunito** (700 and 800 only, never 400 or 900) for everything. Numbers on the Stackles are
large, Ink, in Nunito 800, on a light belly (white on the light belly fails contrast and vanishes in greyscale). All text goes through
`t()`; the strings inside canvas rendering too.

## 4. The Stackle (character)

- **Body:** a rounded rectangle, slightly taller than wide, big corner radius, "chubby" (large body, short feet).
- **Bump:** a very discreet little bump on the top edge, a low rounded circle segment about 8% of the body width,
  like a toy-block stud seen from the side. It is subtle on purpose: it marks where stacking happens and must
  never read as a head, an ear or a hat. Not a cylinder, not a button.
- **Eyes:** two large white circles, dark pupils, a white glint. The main source of expression.
- **Belly:** a lighter rounded rectangle carrying the player **number**.
- **Mouth:** a tiny rounded shape; swapped per expression.
- **Feet:** two short rounded pills, set apart from the body (shape borrowed from the Duo construction).
- **Accessory (one per player number):** small and face or side based, never covering eyes, number or the
  bump, at most 3 shapes, distinguishable by silhouette at 48 px (examples: bow, glasses, bandana, scarf, leaf
  sprout beside the bump, freckles with blush, thick brows, tiny clip).
- **Expressions (5):** normal, effort (squeezed eyes, pushing or being stepped on), scared (small pupils, falling),
  joy (arc eyes, entering the gate), dizzy (spiral eyes, fell). Plus states: **ghost** (flat desaturated, no
  shadow layer, dashed-free simple form) and **fly back** (after a fall).
- Tone of reactions: physical comedy and curiosity, never sadness, blame or ridicule.

### Animation (bouncy, procedural, in code)

- Principles: short anticipation, exaggerated squash and stretch, spring overshoot at the end of every move.
- Jelly feel lives here: landing squash, wobble when carried, stretch when pushed, the **bottom of a stack
  squashes in proportion to the load above**.
- State machine in the spirit of Rive: body states and face states in parallel; idle = blink, breathing,
  eyes follow the movement direction; a final reaction state.
- Events with "pop": the star appears at scale 0 → 1.2 → 1; the gate celebrates with confetti.
- Every motion has a reduced version for low-stimulation mode.

## 5. Interface

- **Chunky button:** rounded rectangle with a flat **3 to 4 px darker bottom tab**, no diffuse shadow, that
  "sinks" when pressed. Large touch targets on the Controller (≥ 64 px).
- Panels: white or Cloud, 2 px Fog border only where the doc allows a line, radii 12 to 16 px, pills 9999.
- Icons and numbers carry meaning; very few words.

## 6. World kits

Terrain is **toy building blocks**: rounded rectangles with a lighter top face, the flat shadow underneath and
(optionally) the same discreet studs as the characters. Tile grid 64 px. Backgrounds in 2 to 3 flat parallax
layers (pill clouds, rectangle shelves, circle balloons for Playroom; shelves, pegboard and gears for Workshop;
silhouettes and lantern glows for Blackout).

## 7. Asset list (three worlds)

Marks: **D** drawn as art, **C** drawn in code from primitives, **A** audio.

**Characters (C, with a reference sheet D)**
- Stackle base; 8 colours; 5 expressions; 8 accessories; numbers 1-8; ghost; fly-back
- Animation set (idle, run, jump, land, push, carried, scared, joy, dizzy)

**Level objects (D or C)**
- Golden star (idle, carried), gate (closed, open, celebrating), crate with numbered weight, seesaw, lift,
  moving platform, elastic tether, button/lever, checkpoint (off/on)
- Hazards: spikes, saw, pit edge
- Signs: required-player count, arrows, no-text hints
- World 3: torch/lantern, dark overlay, chain-level ball and target, light panel
- Particles: confetti, dust, sparkle (C)

**Per world (D), x3**
- Block terrain kit on a 64 px grid: top, side, corners, thin platform, slope
- 2 to 3 parallax layers; decorative props; palette sheet

**Interface (D, specs in this doc)**
- Controller: left, right, jump and action buttons (normal, pressed), player badge, private-info panel, queue and
  connection icons
- Display: **Stackles!** title and logo (colour, mono, square icon), HUD, player cards, feedback bands, group
  scoreboard, queue screen, QR frame
- Admin: catalog icon, level thumbnails

**Brand**
- Logo, theming slots for sponsors (scenery, star, gate, accessories swap by configuration)

**Audio (A)**
- Three looping themes (one per world), effects: jump, land, push, star, gate, fall (comic), checkpoint, win,
  UI. Display only.

## 8. Production order and acceptance

1. **Style sheet** (first deliverable, validates the direction before any world): the Stackle in 8 colours and
   5 expressions, the 8 accessories, one terrain block, one chunky button, the star and the gate.
2. Playroom kit (vertical slice).
3. Workshop and Blackout kits after the Playroom is approved.

A deliverable is accepted only if it passes all of these:

- **Squint test:** each Stackle is identifiable by silhouette and colour at 48 px.
- **Colour-blind test:** the 8 players stay distinguishable in deuteranopia and protanopia simulations using
  number and accessory; the style sheet shows the simulation.
- **Greyscale test:** the 8 players still differ by number and accessory.
- **Shape budget:** ≤ 14 shapes per character, no outlines, no gradients, no translucency.
- **Original:** no features, colours or silhouettes borrowed from existing characters or brands.
