# The console

The Exposcope Console is a React 18 single-page app built with Vite (`apps/console`). It renders only what is in the run files: every number on an app page comes from `.exposcope/runs/` through the JSON API, and anything illustrative is labelled "demo data" on screen. It has two kinds of page. The home page `/` is a scroll-driven story with a WebGL stage behind it, meant to be watched once. The app pages (Audits, an audit, Live, Bug-lab, How it breaks) scroll normally, because people work in them.

Where the data comes from, and how the hosted build answers the same requests with static files, is in [`ARCHITECTURE.md`](../ARCHITECTURE.md#39-console-server--packagesclisrcuits-packagesclisrcconsole-apits). The response shapes are in [`data-model.md`](data-model.md#console-api-responses). The design briefs behind it are [`design/console-motion.md`](design/console-motion.md) (materials, motion, primitives) and [`design/story-redesign.md`](design/story-redesign.md) (the story's plan, scene by scene); where those briefs and the code now differ, this page says so.

## Running it

| How                      | Command                                                  | Data                                                                                                                                    |
| :----------------------- | :------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| Against your runs        | `pnpm build`, then `pnpm exposcope ui`                   | `.exposcope/runs/`, on http://127.0.0.1:4791                                                                                            |
| Against the bundled runs | `pnpm demo:replay`                                       | `examples/runs/`                                                                                                                        |
| Hot reload while editing | `pnpm --filter console dev`, with `exposcope ui` running | Vite on port 4793 proxies `/api` and `/runs` to `EXPOSCOPE_UI_URL` (default `http://127.0.0.1:4791`), see `apps/console/vite.config.ts` |
| Hosted, static           | the Vercel build in `vercel.json`                        | `examples/runs/`, pre-rendered by `scripts/build-static-site.mjs`                                                                       |

If `apps/console/dist` has not been built, `exposcope ui` serves a plain HTML table of runs at `/` instead, and prints a warning.

## Routes

From `apps/console/src/App.tsx:136-143`. Every route, the home page included, is a separate chunk loaded with `React.lazy`.

| Route            | Page                    | What it shows                                                                                                                                                                                                                                                                                                                                                      | Data source                                                                                                  |
| :--------------- | :---------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| `/`              | `story/StoryPage.tsx`   | The scroll story, then the real pages embedded in it (below)                                                                                                                                                                                                                                                                                                       | `/api/lab` for the hero cards; the embedded pages make their own calls                                       |
| `/audits`        | `pages/Audits.tsx`      | Four stat cards (runs, below the pass line, sessions, mean score), search and filters, then one card per run: experiment, run id, score with pass or fail at 80, the experiment's score history as a line, finding codes                                                                                                                                           | `/api/runs`                                                                                                  |
| `/audits/:runId` | `pages/AuditDetail.tsx` | The case file: verdict stamp, score history, evidence print with the element circled; then the SRM-versus-score contrast, the dilution lens, the corrected-effect estimate, the exposure funnel; findings as exhibits with frame strips and code locations; the identity timeline; the evidence gallery, the Flagsmith cross-check and a link to the static report | `/api/runs/:runId`, `/api/runs/:runId/sessions`, `/api/runs` (for the trend)                                 |
| `/live`          | `pages/Live.tsx`        | One channel card per session as a `--watch` crawl streams in, with claim, seen and gap counters. With nothing streaming: the command to run, and "Replay last run", which replays a recorded run on its own clock                                                                                                                                                  | `/api/live/status`, `/api/live/events` (SSE); replay uses `/api/runs/:runId/sessions` and `/api/runs/:runId` |
| `/lab`           | `pages/Lab.tsx`         | The bug-lab scorecard: recall, precision, clean-build false positives, cases passing, and one row per case with expected and detected codes, each linking to its audit                                                                                                                                                                                             | `/api/lab`                                                                                                   |
| `/how`           | `pages/How.tsx`         | Four SDK facts as animated swim-lane timelines, each with a buggy / fixed toggle                                                                                                                                                                                                                                                                                   | None: illustrative timelines, labelled as such in the module header                                          |
| `/demo/hero`     | `pages/HeroPlayer.tsx`  | The hero instrument (a mock store and an oscilloscope on one scripted clock) at full size, with no chrome, for recording video                                                                                                                                                                                                                                     | Scripted demo data, labelled "demo data"                                                                     |
| anything else    | `pages/NotFound.tsx`    | "Nothing was measured here", the path, links back                                                                                                                                                                                                                                                                                                                  | None                                                                                                         |

Every page except `/` and `/demo/*` sits inside `components/Shell.tsx`: a sticky header with the wordmark, the navigation pill (Audits, Live, Bug-lab, How it breaks), a link back to the overview, and a Live pill that polls `/api/live/status` every 5 s and says idle or streaming.

Open findings on the audit page live in the URL (`?open=XS-01,XS-07`), and so do the timeline's filters, zoom and scrub position, so a link reopens the same view.

Two behaviours that are easy to miss:

- **A failed chunk reloads once.** If a lazy page's code fails to load (a new deploy, or Vite re-bundling), `lazyPage()` reloads the page one time, remembered in `sessionStorage`; a second failure shows "This page did not load" with a Reload button instead of a blank screen (`App.tsx:26-61`).
- **The trace hand-off.** Hovering or focusing an Audits card preloads the audit page's chunk and the run's `audit.json` (`lib/routes.ts`, `Audits.tsx:45-49`), so when you open it the card's score line can travel into the case file in the same frame (`pages/audit/handoff.ts`).

`lib/api.ts` keeps every response in memory and shares in-flight requests, so moving between the list and a run does not fetch again. Nothing is persisted: a reload starts empty.

## The story home page

`apps/console/src/story/`. One continuous page: a loader, a hero that plays once in real time, then chapters scrubbed by scroll.

### Structure

| Part                                  | File                     | What it does                                                                                                                                                                                                                                                                                                             |
| :------------------------------------ | :----------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page                                  | `StoryPage.tsx`          | Owns the shared `GLState`, runs the loader, then tweens the particle sphere into the lens (1.4 s) and dissolves the solid ring in (1.9 s)                                                                                                                                                                                |
| Engine                                | `engine/StoryEngine.tsx` | A spacer as tall as the sum of the scene lengths (in viewport heights) scrolls natively, smoothed by Lenis. A sticky full-screen stage holds the WebGL canvas and every scene's DOM layer. One GSAP timeline, scrubbed by ScrollTrigger across the spacer, plays every scene: 1 time unit is 1 viewport height of scroll |
| Scene contract                        | `engine/types.ts`        | Each scene has an `id`, `title`, `length`, rest points (`rests`), a `Layer` component whose default markup is already the finished, readable state, and a `build(ctx)` that adds its tweens at its place on the timeline                                                                                                 |
| Hand-over patterns                    | `engine/helpers.ts`      | `revealIn`, `fadeOut`, `rollSwap`, `cornerFlyIn`, `blockSlideUp`, `glTo`, with the same timings everywhere                                                                                                                                                                                                               |
| Scene list                            | `scenes/index.ts`        | The order, below                                                                                                                                                                                                                                                                                                         |
| Header, menu, cursor, loader, GL host | `chrome.tsx`             | Progress as a percentage and a thin bar; a menu that jumps to any chapter; a lagging cursor dot (not on touch screens); the loader, whose count follows real readiness: 50 for fonts loaded, 50 for the first GL frames                                                                                                  |
| Header links                          | `scenes/nav.ts`          | Overview, Audits, Live, Bug-lab, How it breaks, Demo: each scrolls to a scene                                                                                                                                                                                                                                            |
| WebGL stage                           | `gl/StageGL.ts`          | Below                                                                                                                                                                                                                                                                                                                    |

The scenes, in order, from `scenes/index.ts` and each scene's `length`:

| Scene id    | Title                      | Length (viewport heights) | File                |
| :---------- | :------------------------- | :------------------------ | :------------------ |
| `hero`      | Exposure is a claim        | 1.5                       | `s01-hero.tsx`      |
| `words`     | Counted, seen, proven      | 2.2                       | `s02-words.tsx`     |
| `lies`      | Four ways an exposure lies | 1.8                       | `s03-lies.tsx`      |
| `steps`     | How Exposcope checks it    | 2.4                       | `s05-steps.tsx`     |
| `flagsmith` | Where Flagsmith fits       | 3.0                       | `s07-flagsmith.tsx` |
| `p-audits`  | Audits                     | 2.2                       | `pages.tsx`         |
| `p-audit`   | An audit, up close         | 2.6                       | `pages.tsx`         |
| `p-live`    | Live                       | 2.2                       | `pages.tsx`         |
| `p-lab`     | Bug-lab                    | 2.2                       | `pages.tsx`         |
| `p-how`     | How it breaks              | 2.2                       | `pages.tsx`         |
| `video`     | Watch it work              | 1.6                       | `s11-video.tsx`     |
| `start`     | Try it in 60 seconds       | 1.0                       | `s13-start.tsx`     |
| `faq`       | FAQ                        | 2.0                       | `s16-faq.tsx`       |

The file numbers (`s05`, `s07`, …) are from the original sixteen-chapter plan in [`design/story-redesign.md`](design/story-redesign.md#4-scenes-patterns-from-the-motion-plan--exposcope-content); the missing numbers were replaced by the embedded pages.

Scrolling snaps to the nearest rest point in the direction you were going, 0.45 to 1.0 s after you stop (`StoryEngine.tsx:86-95`). Menu and header jumps glide with Lenis for 1.2 s and switch snapping off while they do, so a jump is never pulled back to the scene it left. Any scene can ask for a jump by dispatching a `story:jump` event with a scene id.

### The embedded real pages — `scenes/pages.tsx`

The five `p-` scenes render the actual page components (`AuditsPage`, `AuditDetailPage` on `/audits/buglab-b1`, `LivePage`, `LabPage`, `HowPage`) in a framed window, laid out at 1440 px wide (760 px when the frame is under 640 px) and scaled to fit. While the section is on screen the frame rises out of a tilt, the page inside glides through its own content, then the frame tilts away. The copy on the left has an "Open …" button to the real page.

The copy is view-only, and kept from touching the real app:

- Each one has its own `MemoryRouter`, so nothing inside it can change the real URL.
- The frame carries the `inert` attribute: no focus, no clicks.
- A page mounts the first time its section is shown after the intro, and then stays mounted so its height does not change under the scroll maths.
- While its section is hidden, the page is moved 400 vw to the left, out of the frame's clip box, so the page's own `IntersectionObserver`-driven clocks pause.
- Its glide distance is re-measured on every ScrollTrigger refresh, because the page's height is only known once its data has loaded.

### The WebGL stage — `gl/StageGL.ts`

One `WebGLRenderer` for the whole story, behind every scene. It draws particles that morph from a sphere into the Exposcope lens and later into a slowly turning spiral galaxy and a finale vortex; the lens (a metallic amber ring that dissolves in from noise around a glass disc); an amber "counted" beam into the lens and a green "seen" beam out of it; embers, a corridor of light bars, dust, a rising horizon arc and warp streaks; and bloom.

Every animated value comes from the shared `GLState` object (`engine/types.ts`) that the scroll timeline tweens, plus real time for idle loops, so the 3D stays locked to the scroll exactly as the DOM does. Pointer movement tilts the lens and drifts the camera slightly, except under reduced motion.

## Colour and type

Two sets of tokens, with the same values for the shared roles. The story scopes its own under `.story` so its pages can change without touching the app.

**App pages** (`apps/console/src/styles/global.css:13-122`, on `:root`):

| Token                               | Value                                                     | Job                                                                            |
| :---------------------------------- | :-------------------------------------------------------- | :----------------------------------------------------------------------------- |
| `--bg`                              | `#070505`                                                 | Page background, a warm near-black                                             |
| `--panel`, `--panel-2`, `--panel-3` | `#120d0b`, `#191210`, `#231a16`                           | Raised surfaces                                                                |
| `--glass`, `--glass-line`           | `rgba(255, 236, 214, 0.045)`, `rgba(255, 228, 200, 0.14)` | Translucent cards and their 1 px hairline                                      |
| `--text`, `--text-2`, `--text-3`    | `#f4eee7`, `#c4b8ad`, `#968a80`                           | Ink, from primary to quiet                                                     |
| `--accent`, `--trace-claim`         | `#ffb020`                                                 | Amber: the claim, what Flagsmith was told                                      |
| `--seen`, `--trace-seen`            | `#3be38f`                                                 | Green: seen on screen                                                          |
| `--crit`, `--trace-gap`             | `#ff5b4f`                                                 | Red: the gap, a failing check                                                  |
| `--info`                            | `#8cc8ff`                                                 | Cache and informational marks                                                  |
| `--flush`                           | `#c9a2ff`                                                 | Exposures that only arrived after a forced flush                               |
| `--store-*`                         | light palette                                             | The mock Brewbox store keeps its own light brand colours inside the dark frame |

The comment at the top of `global.css` sets the rule: components use roles, never raw hex, and status colours are for state, not decoration.

**Story** (`apps/console/src/story/story.css:8-26`, on `.story`): `--s-bg` `#070505`, `--s-ink` `#f4eee7`, `--s-ink-2` `#b8ada3`, `--s-ink-3` `#8a7f76`, `--s-claim` `#ffb020`, `--s-ember` `#ff6a1a`, `--s-seen` `#3be38f`, `--s-gap` `#ff5b4f`, glass and hairline as above, `--s-radius` 18px, `--s-gutter` `clamp(18px, 3.2vw, 56px)`. The WebGL stage uses the same amber, ember and green as hard-coded colours (`StageGL.ts`), and clears to `#0c0403`.

**Type.** Fonts are bundled with `@fontsource`, latin subset only, so the console works offline (`main.tsx`). In the tokens today, `--font-ui`, `--font-display`, `--font-serif` and `--font-poster` are all IBM Plex Sans; `--font-mono` is IBM Plex Mono, for numbers, codes and ids; `--font-hand` is Caveat, for pen notes. The story's large display headings use Outfit 300 in upper case (`.s-display`, `story.css`). Vite preloads Plex Sans 400 and Plex Mono 500 so the first frame paints with the right metrics (`vite.config.ts`).

Contrast has not been measured; no figure is quoted.

**Where the briefs are out of date.** [`design/console-motion.md`](design/console-motion.md#tokens-already-in-appsconsolesrcstylesglobalcss) still lists Plex Sans Condensed, Newsreader and Big Shoulders Display as the display, serif and poster faces, `--radius-screen` 2px and `--radius-sm` 3px, and a light paper "Dossier". The code now has Plex Sans for all three faces, `--radius-screen` 14px, `--radius-sm` 12px, and the paper roles printed on dark glass (`global.css:63-75, 101-117`). The other fonts are still imported in `main.tsx`.

## Motion

The timings are one set, in CSS (`global.css`) and mirrored in `apps/console/src/lib/motion.ts`:

| Token             | Value                               | Use                                            |
| :---------------- | :---------------------------------- | :--------------------------------------------- |
| snap              | 120 ms                              | Chips, toggles, hovers                         |
| move              | 240 ms                              | Panels, tabs, the lightbox; exits about 160 ms |
| scene             | 720 ms                              | Route changes, the trace hand-off              |
| data              | the run's own clock                 | Anything replaying a session                   |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)`     | Everything that enters                         |
| `--ease-travel`   | `cubic-bezier(0.83, 0, 0.17, 1)`    | Things moving between places                   |
| `--ease-stamp`    | `cubic-bezier(0.34, 1.56, 0.64, 1)` | The verdict stamp only                         |
| stagger           | 30 ms, capped at 8 items            | Lists and grids (`staggerDelay`)               |

The rules, from [`design/console-motion.md`](design/console-motion.md#motion-appsconsolesrclibmotionts-mirrors-the-css) and visible in the code:

1. **One signature motion per page.** Audits: cards reveal once as they scroll in. Audit: the verdict stamp lands after the pen mark. Live: channel cards slot in as events arrive. Bug-lab: a sweep line flips each case row from "Measuring" to its result. How: the looping playhead. Everything else moves at snap or move speed, or not at all.
2. **Motion follows the data.** On Live, an exposure sent 1.4 s into a session blips 1.4 s into its card.
3. **Animate transform, opacity, clip-path, filter and stroke offsets** (and canvas). No `transition: all`.
4. **Colour is never the only signal.** Chips carry text ("Exposed · not seen", "Seen · exposed"), traces carry channel labels.

Route changes: the outgoing page fades in 160 ms, an amber scan line crosses the screen (`SceneSweep`, not on `/`), and the incoming page fades in; the audit page instead rises like a sheet put on a desk. A new navigation scrolls to the top and moves focus to `<main>`; Back and Forward keep the browser's restored position (`App.tsx:114-129`).

In the story, durations are in scroll units, not seconds: at a normal scrolling speed 0.3 units is about 0.4 s (`engine/helpers.ts`). The timeline is scrubbed with a 0.6 s lag (`scrub: 0.6`), and Lenis smooths the wheel with `lerp: 0.07`.

## Reduced motion

`prefers-reduced-motion: reduce` is honoured in three layers:

| Layer          | What happens                                                                                                                                           | Where                                                                                    |
| :------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| Motion library | `MotionConfig reducedMotion="user"` wraps the app, so every Motion animation respects the setting                                                      | `App.tsx:148`                                                                            |
| CSS            | Animations shortened to 0.001 ms and run once; smooth scrolling off; the route scan line hidden; the story grain, Lab and Live animations switched off | `global.css:605-612`, `fx.css:84-86`, `story.css:180`, `pages/lab.css`, `pages/live.css` |
| Each component | Renders its final state at once instead of animating towards it                                                                                        | below                                                                                    |

The story changes most. With reduced motion, `StoryEngine` renders every scene's `Layer` as an ordinary stacked section in reading order: no spacer, no pinning, no Lenis, no timeline, and no WebGL stage at all (`StoryEngine.tsx:170-181`). There is no loader; the intro state is `static`, so the embedded pages mount at once. Each scene's CSS has `.story-static` rules that lay its content out as a page. This works because of the scene contract: a `Layer`'s default markup must already be the finished, readable state, and all "from" states are set in `build()`.

On the app pages: the hero instrument does not autoplay and shows its settled final frame with a Play button; Live shows every channel as it ended; Bug-lab shows every row already flipped and disables the replay; How shows each timeline complete; the Odometer and count-up numbers show their final value. Nothing important waits for an animation before it can be read.

## Performance decisions

| Decision                                                   | Why                                                                                                                                                                                                                   | Where                                                           |
| :--------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- |
| **Embedded pages drop backdrop blur and filters**          | The embedded copy is a scaled, moving page over a WebGL canvas. Blur there costs a full repaint every frame. The comment records "~1 fps on the case file with them, ~70 fps without". The real pages keep their blur | `scenes/pages.css:366-368`, plus `contain: strict` on the frame |
| **Every route is code-split**                              | The story pulls in three.js, GSAP and Lenis. Splitting it out keeps them off the app pages; commit `0519556` records the app pages loading 322 kB instead of 1.1 MB. I did not re-measure this                        | `App.tsx:63-75`                                                 |
| **Images inside story layers load eagerly**                | A story layer is `visibility: hidden` until its scene plays, and lazy images in hidden layers never loaded, which left the "Where Flagsmith fits" frame empty (commit `9f5580d`)                                      | `s05-steps.tsx:41, 64`, `s07-flagsmith.tsx:27`                  |
| Images on app pages load lazily, with width and height set | So a contact sheet never shifts while it loads                                                                                                                                                                        | `pages/audit/ContactSheet.tsx`                                  |
| One WebGL context, DPR capped                              | Pixel ratio at most 1.5, or 1.25 under 768 px wide; antialiasing off on small screens                                                                                                                                 | `StageGL.ts:97-99`                                              |
| Fewer particles on small screens                           | 14,000 points, or 7,000 under 768 px wide                                                                                                                                                                             | `StageGL.ts:113`                                                |
| Bloom at half resolution                                   | The bloom pass is resized to half the canvas                                                                                                                                                                          | `StageGL.ts:476`                                                |
| The render loop skips hidden tabs                          | When `document.hidden`, the loop keeps its `requestAnimationFrame` but draws nothing                                                                                                                                  | `StageGL.ts:484-486`                                            |
| Hidden embedded pages are moved off-frame                  | Their own animation clocks see themselves off screen and pause                                                                                                                                                        | `scenes/pages.tsx:51-65`                                        |
| No WebGL is not fatal                                      | The stage constructor is wrapped in `try`; without WebGL the DOM story plays over the dark background                                                                                                                 | `chrome.tsx:172-176`                                            |

Where the story's design brief differs from the code: [`design/story-redesign.md`](design/story-redesign.md#3-webgl-stage-appsconsolesrcstorygl) plans 24k particles (10k on mobile), and the code builds 14,000 and 7,000. Its section 6 plans a static lens image when there is no WebGL; the code shows no image.

No frame rate, transfer size or load time for the story was measured for this page.

## How layout is checked

By hand only. There is no automated layout, visual or accessibility test for the console: `apps/console/test/console-lib.test.ts` tests the data mapping in `src/lib/` (X-ray states, timelines, the dilution lens, number labels, checks), not rendering.

The layout itself has breakpoints in the CSS, for example the embedded pages stack their copy above the frame under 960 px (`scenes/pages.css`), and Lab and Live change their grids under 1180 px. Which widths were looked at, on which browsers, is not recorded in the repo.

## Screenshots

`docs/evidence/ui/` holds seven captures of the current console, taken on 27 Nov 2026 from https://exposcope.vercel.app at 1600×900 (device scale 1.5, saved as 1600 px JPEG): `overview.jpg`, `story-lies.jpg`, `audits.jpg`, `audit-b1.jpg`, `bug-lab.jpg`, `live-replay.jpg` and `how-it-breaks.jpg`. The README shows all seven. The `report-*` images there show the static HTML report, which the redesign did not change.

No script in the repo regenerates them. To refresh them, open each route on the hosted demo or on `pnpm demo:replay` at 1600×900 and capture the viewport; for the story sections, wait for the intro to finish (about 6 s) and capture at a section's rest point.
