# Mailbag brand kit and design system

Mailbag sorts your inbox in one button. The mark is a letter sliding into a mail sack. The app icon is a Liquid Glass Icon Composer bundle (`Mailbag.icon`): the sack is the front glass layer, tinted pale blue, the letter the back layer, white. The flap is the same V as the quote marks in Mailbag Sans.

## The mark
One bold flat white glyph on an accent gradient tile. No text, no outline, no emblem.

- `../Mailbag.icon` is the source of truth (Icon Composer). Light and dark fills are set in it.
- `../icon.svg` is the flat copy for READMEs (shown at 80 px). `icon-1024.png` is the App Store icon, no alpha.
- `mark.svg` is the glyph alone in `currentColor` for your own background.
- Clear space equal to the width of the glyph's thickest stroke. Smallest size 16 px.

## The mascot
`mascot.svg` is the sack awake: the icon's sack with two eyes, a smile and two stubby legs, a letter in its mouth, flat in the icon blues on a pale disc. Show it at 112 px (hero or call to action) or 28 px (nav), never with a ring, shadow or animation. It is the same object as the icon, never a bird (a blue bird reads as Twitter).

## Colour
clrs.cc blue on near white in light, clrs.cc navy in dark. One accent, flat surfaces, no gradients except the icon tile, no shadows.

| Role | Light | Dark |
|---|---|---|
| Accent (actions, links, glyph band) | `#0074D9` (clrs.cc blue) | `#66b5f7` |
| Icon tile | `#0074D9` to `#004C8F` | same |
| Buttons, white label | `#0074D9` | same |
| Blue band (full bleed sections) | `#006ac6` | `#004C8F` |
| Band text, secondary | `#e6f2fd` | `#d4e8fa` |
| Halftone art on the band | `#a8d4f8` | `#5da6e6` |
| Background | `#fdfdfd` | `#001f3f` (clrs.cc navy) |
| Surface | `#f2f4f8` | `#072a4d` |
| Line | `#dcdfe6` | `#17406b` |
| Text | `#1a1a1a` | `#f2f2f5` |
| Secondary text | `#5a5f6e` | `#a3b8cf` |

Filed, waiting and failed dots keep the shared greens, ambers and reds. The accent is for actions, links and the icon. Never pink (retired 2026-10-20), brown, beige, purple or teal.

## Type
Two faces, both shipped in `fonts/` with their licences.

- **Mailbag Sans**, the body face: Inter's text cut (optical size 14, SF Pro Text in spirit) under the SIL Open Font License, renamed and pinned by `scripts/gen_font.py`, with the curly quotes redrawn as envelope flaps (comma and low quotes are flattened first, so only the real quotes change). Four weights, 400 to 700. The fallback is the system stack. Scale 64/64, 34/40, 20/28, 17/24, 13/16.
- **Mailbag Display**, headlines and big numbers only: Inter's display cut (optical size 32, SF Pro Display in spirit, OFL). Sentence case, bold, tight tracking the way Apple sets SF: hero 12vw at 700 and -.045em, section heads 5.6vw at 700 and -.035em, card heads 28 at 600. Buttons, labels and chips are Mailbag Sans in sentence case, no tracking. The apps use the one Bold static for the big count and the title. Condensed Antonio caps were dropped on 2026-10-30.

## The landing
Dressed after the Joshua Tree landing since 2026-12-07: warm paper `#f4f3ec` (dark `#15110e`), bark ink, one blue accent, a floating glass pill for a nav, and rounded tiles.
- **The hero card** holds the dunes (Joshua Tree's own wallpaper, `landing/dunes.webp`), a two-tone headline, and the live inbox where Joshua Tree has its dock.
- **The demo** is the product: a count, one Clear inbox button, zero.
- **The footer** is the mascot, one big line and the links.

## Space and shape (app)
- Space on the 8 point grid: 4, 8, 12, 16, 24, 32, 48, 64, 96. Side margin 20. Reading column 680. Page width 1120.
- Radii: cards 28, grouped lists 20, controls fully round in the app, icon 22 percent.
- Controls in the app are 48 points tall capsules, one height in a row. Focus is a 3 to 4 point ring at 30 percent accent.
- Motion is 0.2 s ease and honours reduced motion.

`tokens.css` here is the single source: `./deploy.sh` copies it, `mark.svg`, `icon.svg` and the fonts into `landing/` and deploys the Worker. The apps keep their own accent in the asset catalog (the same blue).
