# Design direction

**"Lab notebook × meditation room."** Warm, not clinical; precise, not noisy. The client app is a
quiet daily companion that feels like the website (grantrogerswellness.com) in your hand. The coach
area is the same system, set denser and desktop-first.

Sources: brief §14; the website repo `granterogers/wellness_coaching` (`src/styles/tokens.css`,
`design/CHOSEN.md`, `knowledge/design-system.md`). Tokens live only in `src/styles/tokens.css`;
contrast is tested in `scripts/checks/tokens-contrast.test.ts`.

## Principles

1. **85–90% neutral surfaces.** Colour is earned: one accent per screen, tints only to tell practice
   types apart, warm saffron/honey only for marks and fills.
2. **No noise.** No grid textures, figure captions, section eyebrows, decorative diagrams, or mono
   labels as ornament. Mono is for data only.
3. **One signature: the orbit.** Taken from the atom logo; replaces every progress bar.
4. **Motion follows breath.** Slow, soft, never bouncy; off under reduced motion (opacity only).
5. **Anti-default test.** If you could swap the logo and ship it for another coach, it fails.

## Colour

Light follows the device by default; Me has a Light / Dark / Device switch (`data-theme` on `<html>`).

| Token                    | Light: Sage & Saffron | Dark: Moss & Honey | Use                                        |
| ------------------------ | --------------------- | ------------------ | ------------------------------------------ |
| `--color-bg`             | `#ECEDE4`             | `#1D2420`          | Page                                       |
| `--color-bg-alt`         | `#E1E5D6`             | `#252E29`          | Alternate bands, grouped lists             |
| `--color-surface`        | `#F4F2EA`             | `#252E29`          | Cards                                      |
| `--color-surface-raised` | `#F4F2EA` + shadow    | `#2E3732`          | Sheets (dark: lighter, not shadowed)       |
| `--color-ink`            | `#1F2A24`             | `#EFE8D8`          | Text                                       |
| `--color-muted`          | `#56615A`             | `#AEB3A6`          | Secondary text                             |
| `--color-rule`           | `#CDD2C2`             | `#34403A`          | Hairlines: decoration only                 |
| `--color-rule-strong`    | `#79837A`             | `#76827A`          | Control outlines (≥ 3:1)                   |
| `--color-accent`         | Forest `#3F5F4A`      | Honey `#E2B65C`    | Links, primary button, focus               |
| `--color-accent-fill`    | `#3F5F4A`             | `#E0B762`          | Large fills (dark: honey desaturated 5%)   |
| `--color-on-accent`      | `#F4F2EA`             | `#1D2420`          | Text on accent                             |
| `--color-warm`           | Saffron `#E3A63E`     | Honey `#E2B65C`    | Orbit points, marks, selection; never text |
| `--color-night`          | `#22302A`             | `#141916`          | Restorative moments (rest day, wind-down)  |
| `--color-night-ink`      | `#EFEDE4`             | `#EFE8D8`          | Text on night                              |
| `--color-snackbar`       | `#22302A`             | `#2E3732`          | Snackbars (dark: raised, with a hairline)  |
| `--color-snackbar-ink`   | `#EFEDE4`             | `#EFE8D8`          | Text and focus ring on a snackbar          |

**App adjustments to the website palette.** `--color-rule-strong` moves from `#7D877E` → `#79837A`
(light) and `#6A766E` → `#76827A` (dark): the website values fall just under 3:1 on the alternate
and raised surfaces the app uses for controls. `--color-surface*` and `--color-accent-fill` are new.

### Practice tints

Seven practice types, so seven tints. Text on a tint is always `--color-ink` (≥ 8.4:1; light ≥ 9.3:1); muted text
is never set on a tint (it falls to 4.2:1 on moss). Dark tints are paired with the light ones by OKLCH
hue, so a practice keeps its colour across themes (the website's dark set was ordered for its pillar
panels; the app reorders it). Two website tints were too close to tell apart (dark sage vs pine,
OKLab distance 0.006; saffron vs honey, 0.021), so the app uses a deeper light honey `#EDC78E`
and a dark sage `#3B4332` back on sage's hue (both approved by the coach on 2026-12-14).

| Tint | Type       | Light                      | Dark                       |
| ---- | ---------- | -------------------------- | -------------------------- |
| 1    | yoga       | sage `#D7DFCB`             | dark sage `#3B4332` (new)  |
| 2    | mantra     | saffron `#F1DDAF`          | olive `#3D3A28`            |
| 3    | mobility   | oat `#E9E0CC`              | umber `#3B3226`            |
| 4    | breathwork | mist `#D6E0DD`             | slate `#2E3637`            |
| 5    | strength   | honey `#EDC78E` (deepened) | dark honey `#4E381F` (new) |
| 6    | stretching | moss `#CBD5BE`             | pine `#28382F`             |
| 7    | meditation | **heather `#DDD8E5`**      | dusk `#33303A`             |

**Seventh tint: heather (approved by the coach on 2026-12-14).** In OKLCH the six light tints sit at L 0.86–0.91 and
C 0.01–0.07, with hues clustered at ~86° (saffron, oat, honey), ~125° (sage, moss) and 176° (mist).
The cool-violet arc is empty, and the website's dark set already has a dusk at 299° with no light
partner. Heather fills that gap at the same lightness and low chroma: light `oklch(0.89 0.018 305)`,
paired with the website's dusk in dark. Ink on heather 10.6:1. It is shown in `/styleguide`; to change it, swap it in
one line of `tokens.css` if the coach prefers another.

### Contrast rules (tested)

- Text pairs ≥ 4.5:1 and UI pairs (control outlines, focus ring) ≥ 3:1, in both themes, on bg,
  bg-alt, surface and raised surface.
- Never pure black or white. Hairlines (~1.4:1) are decoration; anything interactive also has a
  rule-strong outline, an underline or a fill.
- Saffron is never text on light. Missed practices are never red: they are simply not lit.

## Type

| Role      | Font           | Size / line | Notes                                       |
| --------- | -------------- | ----------- | ------------------------------------------- |
| Display   | Newsreader     | 34 / 40     | Greetings ("Good morning, Ana"); −0.01em    |
| Title     | Newsreader     | 26 / 32     | Screen titles; −0.01em                      |
| Prompt    | Newsreader     | 20 / 28     | Reflection prompts, sheet titles; −0.01em   |
| Body      | Hanken Grotesk | 17 / 26     | UI and body; inputs never below 16 px       |
| Secondary | Hanken Grotesk | 15 / 20     | Supporting lines                            |
| Caption   | Hanken Grotesk | 13 / 18     | Timestamps, helper text                     |
| Label     | IBM Plex Mono  | 12 / 16     | Data only, uppercase, +0.06em, tabular nums |

At most three sizes per screen; text typed in a field and passing snackbars (undo, update) don't count (the 16 px input floor wins). Hanken and Newsreader are preloaded; each font has a metric-matched
fallback (`size-adjust` / `ascent-override` computed from the files against Arial, Times New Roman
and Courier New), so the swap causes no layout shift. Fonts are self-hosted (OFL 1.1).

## Space, shape, elevation

- 4 px grid: 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64. Mobile gutters 20. Reading measure 640.
- Radius: cards 20, controls 14, sheets 28. 1 px hairlines.
- One elevation token, `--shadow-sheet`, for sheets in light only. Cards are flat surfaces on hairlines.
- Tap targets ≥ 44 × 44. Tab bar 49 + `env(safe-area-inset-bottom)`.

## Glyphs

Practice icons, mood glyphs and empty-state illustrations reuse the website's breath-pacer and
body-scan line style: hand-built SVG on a 24 px grid, 1.25 px stroke, round caps and joins,
`currentColor`, no fills except the orbit's lit points. No icon library, no emoji.

## The orbit (signature motif)

From the atom logo. A **day** is a ring; each **practice** is a point on it. A **week** is seven
concentric rings, Monday innermost, with each ring's points rotated slightly so they don't line up.
Built in `src/ui/Orbit.tsx` on the geometry in `src/shared/orbit.ts`.

- **Unlit** (not yet done): a hollow point, `--color-rule-strong` outline (3:1).
- **Lit** (done): filled `--color-accent-fill` with a soft `--color-warm` halo. The shape change
  (hollow → filled) carries the state, not colour alone: saffron by itself is only ~1.9:1 on the
  light background, so it is the halo, never the signal.
- **The ring fills** in `--color-accent`, one arc per practice: each practice owns the slice of the
  ring that leads clockwise up to its point (with three practices, the first owns 8 to 12 o'clock),
  so the fill always matches the lit points, whatever order they're done in. The point lights
  (`--dur-quick`, 180 ms); its arc starts after `--dur-instant` (90 ms) and fills on the orbit
  spring (600 ms, `--ease-spring`, a CSS `linear()` curve sampled from stiffness 120 / damping 20 /
  mass 1, so no animation library loads).
- **Rest day**: a dashed `--color-rule-strong` ring with no points, never "missed". A day with no
  practices is an empty ring.
- **Today** in the week view has a `--color-rule-strong` track.
- **Level**: a warm wash inside Today's ring, faint at level 1 and warmest from level 10
  (`--orbit-wash-min`/`--orbit-wash-max`); it moves only after the ring has filled.
- No percentages. A weekly streak and points are shown apart from the orbit (DECISIONS 2026-12-17). One image per orbit with the plain fact as its accessible name
  ("2 of 3 practices done today"), written by the screen in the user's language.

## Motion

| Token     | Value                                    | Use                                 |
| --------- | ---------------------------------------- | ----------------------------------- |
| instant   | 90 ms, scale 0.97                        | Press feedback                      |
| quick     | 180 ms                                   | Fades, toasts                       |
| standard  | 320 ms `cubic-bezier(0.2, 0, 0, 1)`      | Route changes                       |
| gentle    | 600 ms; spring stiffness 120, damping 20 | Orbit fill                          |
| breathing | 5.5 s (in 2.2 / out 3.3), scale 1 → 1.03 | Idle breathing on the next practice |

Route changes use View Transitions where supported, otherwise a cross-fade with an 8 px rise.
Choreography on completing a practice: the orbit point lights → the ring fills → the reflection sheet
rises 150 ms after the fill begins. Reduced motion: opacity only. An optional completion bell, off by
default, with a slot for the coach's own recording.

## iOS and native polish (each item has a test)

- `viewport-fit=cover`, `env(safe-area-inset-*)`, `100dvh`; `overscroll-behavior: none` on the root
  and inner scrollers; no tap highlight; `touch-action: manipulation`.
- `theme-color` per scheme; status-bar style matched to the theme; startup images.
- No hover-only affordances; `:active` within one frame.
- Sheets track `visualViewport`, so the keyboard causes no layout jump.

## Dark mode craft

Never pure black; elevation is a lighter surface; honey desaturated 5% for large fills; images dimmed
8% (`--image-dim`); every pair tested as above.

## Component state matrix (`/styleguide`)

Every component shows: default, hover (desktop), pressed, focus-visible, disabled, loading
(brand-tone skeleton, 1.6 s shimmer), empty (real copy + a line illustration), error (calm copy +
retry) and offline (queued indicator), in both themes and both languages. Spanish runs ~20% longer:
nothing truncates.

## Copy

Warm, short, never guilt-inducing; points and streaks reward, never scold (DECISIONS 2026-12-17); the coach's voice; British English and neutral
Spanish with tú. Real empty states: "No practices today. Rest is practice too." /
"Hoy no hay prácticas. Descansar también es practicar."

## Bans

Default shadcn look; Inter; purple or blue gradients; glassmorphism; 3D blobs; stock illustrations or
photos; confetti; badges; streak flames; leaderboards; emoji in the UI; red for a missed practice;
card-grid dashboards on client screens; more than one accent per screen; cream + terracotta. Photo
slots are placeholders sized for the coach's own photography.

## Review loop

After each UI task the `design-critic` subagent screenshots the page at 390×844, 412×915 and
1440×900, in both themes and both languages, into `artifacts/design-review/`, scores it against this
document (type, rhythm, alignment, contrast, motion, copy, bans), compares it with
grantrogerswellness.com for brand fit, and lists issues worst-first. Fix and repeat until nothing
above "minor" remains.
