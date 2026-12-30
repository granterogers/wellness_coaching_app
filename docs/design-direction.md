# Design direction

**"Lab notebook × meditation room."** Warm, not clinical; precise, not noisy. The client app is a
quiet daily companion that feels like the website (grantrogerswellness.com) in your hand. The coach
area is the same system, set denser and desktop-first.

**Layered on it: "Depth & glow"** (the coach's request, DECISIONS 2026-12-23). The room has light in
it: a soft ambient glow sits behind every screen, cards are lifted surfaces that catch the light on
their top edge, what floats over the page as it scrolls (the tab bar, the snackbar) is frosted glass, and
the orbit draws itself in and blooms when a practice is done, on a light that swells with it. It should look
stunning from the first screen, and still feel calm.

Sources: brief §14; the website repo `granterogers/wellness_coaching` (`src/styles/tokens.css`,
`design/CHOSEN.md`, `knowledge/design-system.md`). Tokens live only in `src/styles/tokens.css`;
contrast is tested in `scripts/checks/tokens-contrast.test.ts`.

## Principles

1. **85–90% neutral surfaces.** Colour is earned: one accent per screen, tints only to tell practice
   types apart, warm saffron/honey only for marks and fills.
2. **No noise.** No grid textures, figure captions, section eyebrows, decorative diagrams, or mono
   labels as ornament. Mono is for data only.
3. **One signature: the orbit.** Taken from the logo's atom orbits; replaces every progress bar.
4. **Motion follows breath.** Slow and soft; a little spring only where something lands (a point
   lighting, the snackbar). Entrances rise into place, one part after another. Under reduced motion:
   no movement, the ambient light still.
5. **Depth, not decoration.** Light and elevation say what is above what: page → card → glass →
   sheet. Glows sit behind things, never on text.
6. **Anti-default test.** If you could swap the logo and ship it for another coach, it fails.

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
- Tap targets ≥ 44 × 44. Tab bar 49, floating 12 above the home indicator (`--tabbar-foot`). Under
  about 340 px wide it floats 8 from the screen's edges with no inner padding, so its five labels
  stay at least 8 apart.

### Elevation (Depth & glow)

| Token             | Use                                                              |
| ----------------- | ---------------------------------------------------------------- |
| `--shadow-1`      | Resting: a pressed primary button, a skeleton                    |
| `--shadow-2`      | Cards: practice cards                                            |
| `--shadow-3`      | Lifted: a card under the pointer, the next session, the snackbar |
| `--shadow-bar`    | The floating tab bar                                             |
| `--shadow-accent` | The primary button                                               |
| `--shadow-glow`   | A lit point or done mark                                         |

Light shadows are layered, soft and tinted (ink and forest, a touch of umber), never black, each with
the light catching the top edge (`inset 0 1px` in `--color-sheen`). Dark elevation is still a lighter
surface first; its shadows are deep moss with a faint top highlight, and honey glows do the rest.
Only what is touched casts a shadow: cards, the primary button, the tab bar, sheets (main's
`--shadow-sheet`). The surfaces
that hold things (Me's sections, the Sessions and Week lists, the coach's panels) lie flat on the
page with one `--color-surface-edge` hairline; secondary buttons and the chosen segment catch the
light on their top edge (an inset `--color-glass-edge` line) instead of casting a shadow. Large
blurred shadows, and a border of two colours round a rounded corner, were what made the
software-rendered WebKit of the e2e suite take up to a second a frame on Me (DECISIONS 2026-12-23).

### Glass

`--color-glass` (surface at 86%: the tab bar) and `--color-glass-snackbar` (night at 90%),
each with `backdrop-filter: blur(20) saturate(170%)` and a `--color-glass-edge` hairline. The
sign-in and onboarding card is frosted surface (`--color-glass-strong`, 92%) with the same edge but
no blur and no shadow: it sits on light that is already soft, where a blur shows nothing, and a
large shadow was slow to redraw with each digit typed. The coach bar is the solid surface with a
hairline below it: long pages scroll under it, and glass there was re-blurred on every frame. Mostly opaque where
text sits: every text colour is tested at 4.5:1 composited over every backdrop the glass can cover
(page, bands, cards, tints, the accent fill, the page under both glows). Without `backdrop-filter`,
or when the device asks for less transparency (`prefers-reduced-transparency`), glass is the solid
surface it stands for, with nothing blurred behind it; under forced colours it is the system canvas.
A soft fade in the page colour sits under the floating tab bar, so content slides beneath it.
Sheets are the solid raised surface over the dimmed page, not glass: a blur redrawn under a sliding
sheet made it rise in fits on a slow device, long enough for a tap to miss it.

### Ambient light

Two radial glows, saffron (`--color-glow-1`) and sage (`--color-glow-2`) in light, honey and moss in
dark, sit at the top of every screen, painted into the page's own background: they hold still and
scroll with the page (a fixed layer, or anything moving under the glass, is repainted and the glass
re-blurred on every frame of a scroll). `--glow-size` is capped at 900, so a wide screen shows no bands. Faint by rule: muted text and control outlines keep their contrast where both overlap at full
strength (tested). Stronger light (`--glow-orbit`) sits only where no text does: behind Today's ring,
the Week orbit and the sign-in mark.

## Logo

Grant's logo: a meditating figure inside the atom's orbits, a snake for a spine (the website's
`assets/brand/logo-currentcolor.svg`; the old snake-and-orbit mark is no longer used anywhere). It is
served once from `public/brand/logo.svg` (50 KB, 9 KB compressed), never inlined in JavaScript, and
drawn as a CSS mask (`.logo`, aspect 1886 / 1853), so its colour is a token: `--color-logo`, the accent
for now (forest in light, honey in dark). For near-black and cream instead, change that one line in
`tokens.css` to `var(--color-ink)`. The service worker precaches it, so it shows offline with no
flash. It is decoration (`aria-hidden`): the wordmark or the screen's heading beside it names the page.

- **Sign-in and onboarding:** the centrepiece of the hero, about half its width (144 in a 280 hero)
  inside one orbit ring and its light (the logo has orbits of its own, so no second ring), over the
  wordmark "Grant Rogers" with a wide-set "WELLNESS" at the secondary size beneath (as on the
  website's phone header; no fourth type size). The hero is at most 36% of the screen's height (30%
  under 576 px), and short screens tighten the spacing, so the sign-in button is in view without a
  scroll on a 375 × 667 or 320 × 568 phone. On onboarding's first step the logo fills the coach's
  photo slot until the photo arrives.
- **Today:** 40 wide beside the greeting. **Coach bar:** 36 beside "Grant Rogers Wellness" (32 and
  stacked on narrow screens).
- **Icons:** the logo in forest on a page-colour tile (`scripts/icons.mjs`, as the website's
  `favicons.mjs`): 192 and 512 with rounded corners, a full-bleed 512 maskable icon with the logo
  inside the safe zone, a full-bleed 180 apple-touch icon, and the browser tab's 16, 32 and 48 px
  tiles (the logo on its own light, so it reads at 16 px and on a dark tab bar). The SVG favicon
  stays in the manifest for large sizes only. Push notifications use the 192 icon. The page
  preloads the logo (`crossorigin`, as a mask is fetched), so it is drawn with the first frame and
  fetched once.

## Glyphs

Practice icons, mood glyphs and empty-state illustrations reuse the website's breath-pacer and
body-scan line style: hand-built SVG on a 24 px grid, 1.25 px stroke, round caps and joins,
`currentColor`, no fills except the orbit's lit points. No icon library, no emoji. (Surfaces may carry
a sheen or glow for depth; glyphs stay line drawings.)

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
- **Partly done** (DECISIONS 2026-12-28): half lit, one shape everywhere a practice is marked. On
  the orbit, the point's outline turns `--color-accent` and its lower half fills in
  `--color-accent-fill`; half its arc fills, the half that ends at its own point (never the half
  touching the practice before it). Today's card point and Week's grid mark are half filled the same
  way, inside an accent outline, with no check; the card's line says "Partly done". Raised to done,
  it lights in full and blooms. The orbit's name counts it apart: "1 of 3 practices done today and 1
  partly done". No new colour.
- **Rest day**: a dashed `--color-rule-strong` ring with no points, never "missed". A day with no
  practices is an empty ring.
- **Today** in the week view has a `--color-rule-strong` track.
- **Level**: a warm wash inside Today's ring, faint at level 1 and warmest from level 10
  (`--orbit-wash-min`/`--orbit-wash-max`); it moves only after the ring has filled.
- **Arriving**: Today's track draws itself in, clockwise from 12 o'clock (`stroke-dashoffset` over
  `pathLength` 100, `--dur-draw`), and each point, halo and arc fades in as the drawing passes it;
  Week's seven rings turn into place one after another, Monday first (`--ring-stagger`). A point
  already lit when the orbit appears just fades in: nothing replays on a tab switch or a refetch.
- **Lighting** (a fresh tick only, `data-just-lit` from `src/ui/useJustLit.ts`): the point blooms on
  an overshooting spring (`--ease-bloom`), its halo swells past its rest (never to a solid disc) and
  sends out a warm ripple; the ring's arc sweeps in with a faint warm glow. On the card, the point
  blooms and ripples (past the card's edge) and a warm light gathers round it, never across the tint,
  so each of the seven tints stays itself. No confetti.
- **Waiting**: nothing moves. Today's light arrives with the ring and swells once as a practice
  lights (`--glow-swell`); no loop runs on an idle screen, on anything that can be tapped, or inside
  it. An idle loop, however cheap on a phone's GPU, kept a software-rendered WebKit drawing every
  frame (a core's worth of CPU on idle Today; main: 6%), and a tap waits for what it hits to stop
  moving.
- **Twelve weeks** (Progress, DECISIONS 2026-12-30): each week a small ring (`src/ui/OrbitWeeks.tsx`,
  56 wide, four across a 320 px phone), each day a point on it, Monday at 12 o'clock; from the week
  coaching began when that is nearer, so a new client sees only their own weeks. A day practised
  lights and fills its slice; a day is half lit when some, but not all, of its practices were done
  (one partly done counts as some); a rest day is a point of three dashes that masks the track as
  an unlit point does (it never reads as a point struck through), a day with nothing asked a faint
  dot; a day asked and not done is an unlit point, as on Today. The current
  week has the stronger track. Feelings over the same weeks are a quiet line (one round point per
  week, over five hairlines), never a bar or a score.
- No percentages. A weekly streak and points are shown apart from the orbit (DECISIONS 2026-12-17). One image per orbit with the plain fact as its accessible name
  ("2 of 3 practices done today"), written by the screen in the user's language.

## Motion

| Token     | Value                                       | Use                                  |
| --------- | ------------------------------------------- | ------------------------------------ |
| instant   | 90 ms, scale 0.97                           | A press sinking                      |
| release   | 260 ms spring (700 / 46)                    | A press springing back               |
| tab       | out 100 ms; in 220 ms after 60, 10          | The next tab coming in from its side |
| quick     | 180 ms                                      | Fades, toasts                        |
| standard  | 320 ms `cubic-bezier(0.2, 0, 0, 1)`         | Route changes                        |
| gentle    | 600 ms; spring stiffness 120, damping 20    | Orbit fill                           |
| breathing | 5.5 s (in 2.2 / out 3.3), scale 1 → 1.03    | Idle breathing on the next practice  |
| enter     | 340 ms `--ease-out`, rise 14, 40 ms stagger | Each screen's parts arriving         |
| draw      | 900 ms                                      | Today's ring drawing itself in       |
| bloom     | 720 ms `--ease-bloom` (overshoot)           | A point lighting                     |
| ripple    | 900 ms                                      | The warm ring a lit point sends out  |
| settle    | 1.8 s `--ease-out`                          | The sign-in hero's planets arriving  |

Every screen's parts rise into place one after another on first paint and on a route change (the new
screen mounts), each in less time than a sheet takes to rise, so what can be tapped has settled by
the time a finger gets there. Only words and graphics rise: anything that can be tapped, or holds
something that can, is there from its first frame, still (an animated shadow is redrawn on every
frame, so nothing lifts in either). Every animation ends; none
loops while the screen is idle. Whatever is scrolled to lands above the floating tab bar
(`scroll-padding`), never under it. Text never fades: it arrives by `translate` only, so it is at full contrast at every
frame; only graphics fade. The snackbar (without overshoot: its Undo is tapped at once) and the sign-in steps rise the same way. Hover
deepens a card's or button's shadow and never moves it, so the pointer can't make it flicker. Never
animate `filter` on large blocks: with glass on the page it crashed WebKit's web process. The tab
bar's current tab is marked by a light centred on its glyph that slides between tabs on the orbit
spring (mirrored right to left). Choreography on completing a practice: the point blooms → the ring
fills → the reflection sheet rises 150 ms after the fill begins. Only transform, opacity, stroke and
small filters animate. Reduced motion: no movement and no delays (the global rule ends every
animation at once). An optional completion bell, off by default, with a
slot for the coach's own recording.

**Sign-in and onboarding** open on the hero (`src/ui/HeroOrbit.tsx`): the logo in its own light,
two orbits round it whose saffron and accent points glide into place and rest; the words
arrive after it on a glass card. On onboarding's first step the coach's photo slot sits at its centre.

**Launch** (`index.html`, `src/app/launch.ts`; DECISIONS 2026-12-28): the same hero, painted
before any script, the logo turning into place (`--launch-turn`) as the planets glide in; it fades
once the first screen has painted. In the installed app's first open of a day the fact of the day
rises beneath it (a finding from published research in Newsreader at the prompt size, its source
beneath at the caption size, each up through a still frame, never faded) and stays 8 s, long enough
to read both unhurried, or until a tap or a key. Nothing draws in for the first `--launch-wait` (450 ms),
so a quick start shows only the page.

## Touch (DECISIONS 2026-12-23)

The coach's bar: it should feel like an iPhone app, never "push a button and wait". Every touch
answers within a frame and nothing waits on the network to react.

- **Press:** `src/ui/press.ts` marks whatever the finger first touches (`data-pressed`: buttons,
  links, tabs, segments, practice cards, mood buttons, rows), because iOS Safari applies `:active` to
  a touch late or not at all. It sinks to 0.97 in 90 ms, by `scale` only (nothing relaid out or
  repainted), and springs back on release on `--ease-release`. A finger rests 70 ms before the mark
  (a mouse or pen gets it at once), so a card a scroll starts on doesn't dip; a quicker tap still
  shows it for 90 ms. A press that travels more than 10 px, or that the browser takes over to pan,
  lets go. Checkbox rows press too. No 300 ms delay (`touch-action: manipulation`).
- **Haptics** (`src/adapters/haptics.ts`): a short vibration where the browser has one (Android) on
  a tick, a tab change, a choice (feeling, segment), a sheet dragged away and a long press; on iOS 18
  and later the system's selection tick through a hidden switch (`<input type="checkbox" switch>`)
  clicked in the same tap; elsewhere nothing.
- **Tabs:** as on iOS, the last screen fades where it is (100 ms) and the next comes in from its
  side (left or right by tab order), 60 ms later, over 220 ms with a 10 px travel: never both at
  full strength at once. A view transition run by React (`<ViewTransition>` with a transition
  type per direction: one per tab change, nothing else on the screen slides). The tab bar stays put
  while its light slides. Each tab's data is fetched from the press on it, and the tap waits up to
  150 ms for it, so a first visit comes in whole, not as a skeleton. Reduced motion: a fade. Without view transitions: the screen's own
  entrance. Focus stays on the chosen tab.
- **Sheets** follow the finger down (Vaul), the page showing through more as they go; let go past a
  quarter or with a flick and they go, otherwise they spring back. Escape, the close button and the
  focus trap are unchanged.
- **Today:** a tick lights at once (optimistic) with its haptic and bloom; the next practice to do
  carries a faint accent edge, still (an outline, so hover and press keep it and it moves at once).

## iOS and native polish (each item has a test)

- `viewport-fit=cover`, `env(safe-area-inset-*)`, `100dvh`; `overscroll-behavior: none` on the root
  and inner scrollers; no tap highlight; `touch-action: manipulation`.
- `theme-color` per scheme; status-bar style matched to the theme; startup images.
- No hover-only affordances; `:active` within one frame.
- Sheets track `visualViewport`, so the keyboard causes no layout jump.

## Dark mode craft

Never pure black; elevation is a lighter surface, with a faint top highlight and deep moss shadow;
glows read best here, so the orbit, lit points, the primary button and the sign-in mark carry honey
light; honey desaturated 5% for large fills; images dimmed 8% (`--image-dim`); every pair tested as
above.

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

Default shadcn look; Inter; purple or blue gradients; 3D blobs; stock illustrations or
photos; confetti; badges; streak flames; leaderboards; emoji in the UI; red for a missed practice;
card-grid dashboards on client screens; more than one accent per screen; cream + terracotta. Photo
slots are placeholders sized for the coach's own photography. (Glass is allowed since Depth & glow,
DECISIONS 2026-12-23, within the contrast rules above.)

## Review loop

After each UI task the `design-critic` subagent screenshots the page at 390×844, 412×915 and
1440×900, in both themes and both languages, into `artifacts/design-review/`, scores it against this
document (type, rhythm, alignment, contrast, motion, copy, bans), compares it with
grantrogerswellness.com for brand fit, and lists issues worst-first. Fix and repeat until nothing
above "minor" remains.
