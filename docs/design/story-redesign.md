# Exposcope Story Redesign: Implementation Plan

The landing page (`/`) becomes a **scroll-driven cinematic story** about one idea: **Flagsmith decides who wins an experiment from the exposures it receives, and Exposcope proves those exposures are real.** The app pages (Audits, audit detail, Live, Bug-lab, How it breaks) share the same look but scroll normally, because people work in them.

Everything here is original: the copy, the 3D object (the Exposcope lens), the icons, the data. Real numbers come from `.exposcope/runs` through the console API; illustrative numbers are labelled "demo data".

---

## 1. The story (what a judge learns, in order)

The home page is one story chapter, then the real console pages in scroll order, then the demo and the way in.

**Story chapter**

1. **Exposure is a claim.** Flagsmith counts a visitor as "exposed" when your code says so. (Hero, `s01-hero`)
2. **Counted ≠ seen ≠ proven.** 12,480 counted, 5,229 actually saw it (demo data). (`s02-words`)
3. **Four ways an exposure lies:** XS-01 diluted, XS-02 missing, XS-03 cached render, XS-07 lost on exit. (`s03-lies`)
4. **How Exposcope checks it:** crawl as real Flagsmith identities → compare every `$flag_exposure` with the screen → fix with approval. (`s05-steps`)
5. **Where Flagsmith fits:** flags and experiments → SDK exposures → Flagsmith results → Exposcope audit, through Flagsmith's CLI, REST API, events API and warehouse. (`s07-flagsmith`)

**The real pages, embedded** (`pages.tsx`): each section renders the actual page component in a framed window (its own
memory router, view-only), with the page gliding through its content as you scroll and an "Open …" button. 6. Audits → 7. the B1 audit's case file → 8. Live → 9. Bug-lab → 10. How it breaks.

**Close** 11. **Watch it work:** the demo video, or the live product demo until the video file exists. (`s11-video`) 12. **Start in 60 seconds.** (`s13-start`) 13. FAQ and footer. (`s16-faq`)

The header links (Story, Audits, Live, Bug-lab, How it breaks, Demo) scroll to their sections (`scenes/nav.ts`).

## 2. Engine (apps/console/src/story/engine)

- **Native scroll + pinned stage.** A tall spacer (sum of scene lengths × viewport height) scrolls natively and is smoothed by **Lenis**. A sticky full-screen stage holds the WebGL canvas and the DOM layers of every scene. Native scroll keeps keyboard, screen readers, anchors and Back working.
- **Master timeline.** One GSAP timeline scrubbed by ScrollTrigger across the spacer. Each scene owns `[at, at + length]` in scroll units (1 unit = 1 viewport height). Scenes add their own tweens with `build(ctx)`.
- **Snap** to each scene's rest points at the end of a scroll (0.5 s, `power2.inOut`).
- **Progress pill** in the header: `☰ Menu · logo · NN%`, integer percent of the story.
- **Menu overlay** jumps to any chapter (eased scroll, 1.2 s).
- **GL state.** The timeline tweens a plain object (`glState`: camera z, particle morph, lens solidity, beams, tunnel, dust, horizon, warp, bloom). The render loop reads it every frame, so 3D motion is scrubbed exactly like DOM motion.
- **Cursor** dot with lag; **grain** overlay; **reduced motion** renders every scene as a calm stacked page with no pinning, particles or camera moves.

## 3. WebGL stage (apps/console/src/story/gl)

One `WebGLRenderer`, DPR ≤ 1.5, bloom at half resolution, paused when hidden.

| Element                | Build                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Particles**          | 14k points (7k on mobile; `gl/StageGL.ts`). Target sets: sphere (loader), lens surface, a slowly turning three-arm spiral galaxy (after the hero), finale vortex. Morph in the vertex shader with per-particle delay; additive; amber → white by speed |
| **The Exposcope lens** | A thick bevelled ring (metallic amber `MeshPhysicalMaterial`, clearcoat) around a glass disc (transmission-like, fresnel rim). Solid **dissolves in** from particles with a glowing ember edge (noise threshold shader)                                |
| **Beams**              | A wide amber beam ("counted") enters the lens; a narrow green beam ("seen") leaves it. Additive cones with scrolling noise; strength tweened per scene                                                                                                 |
| **Embers**             | Short-lived sparks peeling off the ring edge every 2–3 s                                                                                                                                                                                               |
| **Tunnel**             | Instanced emissive bars in a corridor (amber, fogged), slow forward drift                                                                                                                                                                              |
| **Dust**               | Sparse warm points with curl drift (word and card scenes)                                                                                                                                                                                              |
| **Horizon**            | A large glowing arc rising from below (cost scene)                                                                                                                                                                                                     |
| **Warp**               | Instanced streaks from the centre outward (finale)                                                                                                                                                                                                     |
| **Post**               | Unreal bloom (0.6–1.0), vignette, film grain                                                                                                                                                                                                           |

## 4. Scenes: patterns from the motion plan → Exposcope content

Lengths in viewport heights. _(m)_ = timing measured in the motion study. This is the original 16-chapter plan; the
shipped order is in section 1 (S4, S6, S8–S10, S12, S14 and S15 were replaced by the embedded pages). After the hero the
particles settle into a slowly turning three-arm spiral galaxy (about 14k points, world space) behind the content.

| #   | Scene                                                                                                                                                                                                                                                                                          | Length | Motion                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S0  | **Loader**: "Calibrating the scope 00/100", counter tied to real asset/font loading                                                                                                                                                                                                            | auto   | Particle sphere; morph into the lens on 100 (1.0 s, in-out)                                                                                                                                                        |
| S1  | **Hero**: "Exposure is a claim. / Exposcope checks it." Staggered 3-line headline, right paragraph + "Watch the story ↓", bottom-left badge "Built on Flagsmith Experimentation" + 4-line statement, bottom-right glass cards "Bug-lab · 10/10 caught" and "Flagsmith Cloud · 190/190 matched" | 1.5    | Lens assembles from particles with ember wipe; idle yaw 6°/s, bob ±8 px; beams on; tunnel drift. **Exit = dolly-through dissolve** _(m 0.9 s)_: camera into the lens, lens bursts to particles, UI blurs 0 → 12 px |
| S2  | **Words**: COUNTED → SEEN? → PROVEN                                                                                                                                                                                                                                                            | 2.0    | **Roll-over swap** _(m 0.38 s)_; on "SEEN?" the numbers 12,480 / 5,229 / 42% orbit the word at different depths; warm glow rises from below                                                                        |
| S3  | **Four ways an exposure lies**: Diluted (XS-01), Missing (XS-02), Cached render (XS-03), Lost on exit (XS-07). Each card: mini scope trace + one sentence + the Flagsmith SDK call involved                                                                                                    | 1.6    | **Corner fly-in** _(m 0.30 s each, 0.17 s stagger)_; heading blur-in _(m 0.45 s)_; row drifts left as you scroll                                                                                                   |
| S4  | **The cost**: "+3.1% inconclusive" vs "≈ +7.4% among people who saw it", with `$flag_exposure` capsules floating at different depths                                                                                                                                                           | 1.2    | Horizon rises; capsules drift and spin; numbers roll                                                                                                                                                               |
| S5  | **How it works**: three stacked glass cards: 01 Crawl as real Flagsmith identities (`flagsmith evaluate`), 02 Compare every `$flag_exposure` with the screen, 03 Fix with your approval (`approve()` gate, draft PR). Beam falls from the header logo onto the card                            | 2.4    | Beam grows; card rises; **stack flip** _(m 0.25 s)_; floating chips (Playwright, SDK tracer, PR) bob; step bar + 01/03                                                                                             |
| S6  | **Every claim, checked**: showcase cycling XS-01, XS-02, XS-07, XS-12 with a real screenshot in a diagonal mask, the measured rate as a giant outlined number, tab list on the right                                                                                                           | 2.0    | Auto-cycle every 1.8 s; crossfade 0.35 s; number rolls                                                                                                                                                             |
| S7  | **Where Flagsmith fits** (the spine): chapters (01) Flags & experiments, (02) The SDK sends `$flag_exposure`, (03) Flagsmith computes the result, (04) Exposcope audits the claim through Flagsmith's CLI, REST API, events and warehouse                                                      | 3.0    | Chapter block scrolls with parallax; "(0n)" swaps at the top; edge fade masks                                                                                                                                      |
| S8  | **The app under test**: the Brewbox store as an amber wireframe model on a glowing ring pedestal; left: the six behaviour profiles in 3D perspective; right: info card for one session                                                                                                         | 1.4    | Model rises; scanlines; profile list highlights in turn                                                                                                                                                            |
| S9  | **For teams**: gradient bloom → heading "Make exposure checks part of shipping"; rotating Exposcope disc with steps 1–4 (GitHub Action in CI, MCP server, Flagsmith Agent Skill, Docker one-command) and a vertical progress line                                                              | 2.0    | **Gradient bloom** _(m 0.7 s)_; disc spins with ember rim; steps light in turn                                                                                                                                     |
| S10 | **Do the maths**: dilution calculator (measured lift, share never on screen → corrected lift), "estimate · not significance-tested"                                                                                                                                                            | 1.2    | Cards rise; values roll on input                                                                                                                                                                                   |
| S11 | **Watch it work**: framed demo video (plays muted when on screen, captions), falls back to the live scope demo until the video exists                                                                                                                                                          | 1.6    | Frame scales up from 0.86 → 1 and pins                                                                                                                                                                             |
| S12 | **Works with**: Flagsmith Cloud, self-hosted Flagsmith, Flagsmith CLI, REST API, JS SDK, Playwright, GitHub Actions, MCP, Docker (text marks with glow)                                                                                                                                        | 1.0    | Left-to-right stagger 50 ms; idle float                                                                                                                                                                            |
| S13 | **Start**: two cards: "Try it in 60 seconds: `pnpm demo:replay`" and "Full stack: `docker compose -f infra/docker-compose.demo.yml up`"                                                                                                                                                        | 1.0    | Fade/rise, then block slides up                                                                                                                                                                                    |
| S14 | **Finale**: "Before you trust the lift, check the exposure." on warp streaks; words drop away one at a time leaving "check the exposure"                                                                                                                                                       | 1.8    | Warp ramps; camera flies through the lens once more; word removal 0.25 s each, 0.4 s apart                                                                                                                         |
| S15 | **The pile**: XS-01 … XS-14 tiles thrown up and piling with real physics; "Run your first audit"                                                                                                                                                                                               | 1.4    | Burst flash; Matter.js pile settles in ≈ 2 s; block slides up                                                                                                                                                      |
| S16 | **FAQ + footer**: the lens re-forms as particles behind the FAQ; gradient footer with repo/docs links and back-to-top                                                                                                                                                                          | 2.0    | Rows stagger 60 ms; accordion 300 ms; back-to-top eased scroll                                                                                                                                                     |

## 5. App pages (Audits, audit detail, Live, Bug-lab, How, 404)

Same palette and type, **normal scrolling**, a strict spacing scale (8 px grid; 24 px between cards; 96–128 px between sections), larger body text (17 px), fewer micro-labels, glass cards with 16 px radius, amber pill CTAs. Each page keeps one signature motion (power-on, stamp, sweep) and nothing else.

## 6. Performance and accessibility

60 fps target on an integrated GPU; one WebGL context; lazy-load later-scene images; total landing transfer ≤ 4 MB. All copy is DOM text in reading order; keyboard works because scroll is native; reduced motion = stacked page; no WebGL = the DOM text over the dark background, with no image (`chrome.tsx`).

## 7. Build order

1. Engine (spacer, pinned stage, Lenis, master timeline, snap, pill, menu, reduced-motion fallback).
2. GL stage (particles, lens, beams, tunnel, dust, bloom) + S0/S1 hero, the showpiece.
3. S2–S7 (story core). 4. S8–S13. 5. S14–S16. 6. App pages. 7. QA: frame capture and timing checks, performance trace, reduced motion, mobile, no-WebGL.
