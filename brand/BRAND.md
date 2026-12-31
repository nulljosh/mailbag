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
White and cool greys with navy ink, one mail blue. Folder cards use clrs.cc colours. No beige, pink, purple or teal.

| Role | Light | Dark |
|---|---|---|
| Accent (actions, links) | `#0062cc` | `#4da3ff` |
| Hero and top bar | `#0062cc` | same |
| Icon tile | `#0074D9` to `#004C8F` | same |
| Background | `#ffffff` | `#08111d` |
| Surface | `#f4f7fb` | `#101c2c` |
| Line | `#dfe6ef` | `#24344a` |
| Text | `#001f3f` | `#eaf1fa` |
| Secondary text | `#51627a` | `#9fb0c6` |

Filed, waiting and failed dots keep the shared greens, ambers and reds.

## Type
Two faces, both shipped in `fonts/` with their licences.

- **Mailbag Sans**, the body face: Inter's text cut (optical size 14, SF Pro Text in spirit) under the SIL Open Font License, renamed and pinned by `scripts/gen_font.py`, with the curly quotes redrawn as envelope flaps (comma and low quotes are flattened first, so only the real quotes change). Four weights, 400 to 700. The fallback is the system stack. Scale 64/64, 34/40, 20/28, 17/24, 13/16.
- **Mailbag Display**, headlines and big numbers only: Inter's display cut (optical size 32, SF Pro Display in spirit, OFL). Sentence case, bold, tight tracking the way Apple sets SF: hero 12vw at 700 and -.045em, section heads 5.6vw at 700 and -.035em, card heads 28 at 600. Buttons, labels and chips are Mailbag Sans in sentence case, no tracking. The apps use the one Bold static for the big count and the title. Condensed Antonio caps were dropped on 2026-10-30.

## The landing
Its own look, built from mail: it must not look like the Joshua Tree landing.
- **Hero**: solid blue, headline on the left, the live inbox on the right, an airmail stripe underneath.
- **Folders**: seven coloured folder cards, then three short facts and the questions.
- **Footer**: the family footer (mascot, one line, links, engraved band).

## Space and shape (app)
- Space on the 8 point grid: 4, 8, 12, 16, 24, 32, 48, 64, 96. Side margin 20. Reading column 680. Page width 1120.
- Radii: cards 28, grouped lists 20, controls fully round in the app, icon 22 percent.
- Controls in the app are 48 points tall capsules, one height in a row. Focus is a 3 to 4 point ring at 30 percent accent.
- Motion is 0.2 s ease and honours reduced motion.

`tokens.css` here is the single source: `./deploy.sh` copies it, `mark.svg`, `icon.svg` and the fonts into `landing/` and deploys the Worker. The apps keep their own accent in the asset catalog (the same blue).
