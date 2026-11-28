# Exposcope Console: Design & Motion System

The console uses two materials and one motion system. This document is the brief for every page.

## Concept

Exposcope measures the gap between what Flagsmith was told (an exposure, "the claim") and what a real browser proved (the element was on screen, "seen"). The UI makes that gap physical.

| Material                  | What it is                                                                                                                     | Where                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| **Scope**                 | A measuring instrument: graphite screen, graticule, phosphor traces. Amber = the claim (exposed), green = seen, red = the gap. | Hero (`/`), Audits list, Live, Bug-lab, How it breaks, 404               |
| **Dossier**               | Evidence on paper: light ruled sheet on a dark desk, case header, pen marks, highlighter, verdict stamp.                       | Audit detail (`/audits/:runId`), evidence/frames, the static HTML report |
| **Kinetic** (accent only) | Poster numerals that roll like an odometer.                                                                                    | The hero's one big number; Lab/Live headline counters                    |

There is **no X-ray theme** (no blueprint scanner look, no X-ray lens). The product's overlay chips ("Exposed · not seen", "Seen · exposed") stay, styled as instrument labels.

## Tokens (already in `apps/console/src/styles/global.css`)

- Scope: `--screen`, `--grid`, `--grid-2`, `--trace-claim` (amber), `--trace-seen` (green), `--trace-gap` (red); panels `--panel*`, lines `--line*`, text `--text*`. `--accent` is the claim amber.
- Dossier: `--desk`, `--paper`, `--paper-2`, `--paper-ink*`, `--paper-rule`, `--paper-line`, `--pen` (red), `--evidence` (blue), `--highlight` (yellow), `--paper-ok` (green ink).
- Type roles (after the glass restyle): `--font-ui`, `--font-display`, `--font-serif` and `--font-poster` are all IBM Plex Sans (light uppercase for titles); `--font-mono` Plex Mono only for codes, ids and number readouts; `--font-hand` Caveat for pen notes.
- Radius: glass cards `--radius` 18px, inner blocks `--radius-sm` 12px, screens `--radius-screen` 14px, controls are pills.
- The Dossier "paper" roles now sit on dark glass rather than a light sheet. [docs/ui.md](../ui.md) has the current tokens.

## Motion (`apps/console/src/lib/motion.ts` mirrors the CSS)

| Token         | Value                          | Use                                                            |
| ------------- | ------------------------------ | -------------------------------------------------------------- |
| snap          | 120 ms                         | chips, toggles, hovers, a chip flipping to "Seen"              |
| move          | 240 ms                         | panels, tabs, filters, lightbox (exits ≈ 160 ms)               |
| scene         | 720 ms                         | route changes, the trace handoff                               |
| data          | the data's own clock           | anything replaying a session: traces, scroll, the 500 ms timer |
| ease-out-expo | `cubic-bezier(.16,1,.3,1)`     | everything that enters                                         |
| ease-travel   | `cubic-bezier(.83,0,.17,1)`    | things moving between places                                   |
| ease-stamp    | `cubic-bezier(.34,1.56,.64,1)` | the verdict stamp only                                         |
| stagger       | 30 ms, capped at 8 items       | lists and grids (`staggerDelay(i)`)                            |

Rules:

1. **One big moment per page.** Everything else moves at snap/move, or not at all.
2. **Motion follows the data.** If an exposure fired at t = 0.1 s, it appears at 0.1 s on the scope.
3. **Animate only transform, opacity, clip-path, filter, stroke-dashoffset** (and canvas).
4. **Reduced motion:** final frame, no loops, a Play/Replay control where something can play. Nothing important waits for an animation before it can be read.
5. **Colour is never the only signal:** chips carry text, traces carry channel labels (CH1/CH2).

## Primitives (`apps/console/src/components/fx/`)

| Component                                                  | File              | Use                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Odometer`                                                 | `Odometer.tsx`    | rolling digits `from` → `value`; `trigger` replays; class `poster-num` for the poster face                                                                                                                             |
| `ScopeScreen`, `useClock`, `SCOPE`                         | `Scope.tsx`       | canvas scope with channels `y(x)`, beam progress, bracket, markers, `onProject` for DOM overlays; `useClock(duration, {loop, ref})` gives a pausable rAF clock (off-screen/hidden aware, reduced-motion = final frame) |
| `Desk`, `Paper`, `PenMark`, `Highlight`, `Stamp`, `thud()` | `Dossier.tsx`     | paper sheet with case header; pen circle/underline/strike/arrow drawn once in view (+ Caveat note); highlighter wipe; verdict stamp with `onLand` → `thud(sheetEl)`                                                    |
| `PowerOn`, `SceneSweep`                                    | `Transitions.tsx` | screen power-on (once per session per id); the route scan-line sweep (already wired in `App.tsx`)                                                                                                                      |

Styles: `apps/console/src/styles/fx.css` (`.screen`, `.readout`, `.ch-claim/.ch-seen/.ch-gap`, `.desk`, `.paper`, `.paper-head`, `.figure`, `.label`, `.hl`, `.stamp`, `.odo`, `.poster-num`).

## Does not look AI-made

Avoid: gradient blobs or glows behind content, glass cards, a centered hero with three feature cards, the same radius and shadow on every box, emoji/sparkle icons, every section fading up on scroll, stock illustrations, vague copy (a promised boost that never says what changes), invented logos/testimonials/round-number stats, perfect symmetry everywhere.

Do: one material per area; the hero is a working instrument; instrument labels instead of icons (CH1/CH2, case numbers, XS codes, run IDs); real data from `.exposcope/runs` (demo numbers are labelled "demo data"); specific copy with sources; deliberate density changes (tight readout strips next to airy verdicts); small human imperfections where they are true to the material (a pen circle that overshoots, a stamp 1–2° off).
