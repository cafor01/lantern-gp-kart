# Lantern GP — night-market riverside kart racer

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/cafor01/lantern-gp-kart/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/cafor01/lantern-gp-kart/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

**Lantern GP** is an original, dependency-free kart racer for desktop Chrome. Eight karts line up
under a red lantern arch on a stone-paved closed loop beside a night-market river: three laps,
red-and-white kerbs, two wide river bridges, a narrow footbridge shortcut, and four night-market
items you collect from glowing `?` lantern boxes.

Everything in the game — art, names, track, UI and synthesized sound — was written for this entry.
It is rendered with hand-written Canvas 2D (a slightly tilted top-down 2.5D view) and synthesized
with WebAudio; there are no image, font, audio or script dependencies and no network requests.

## Screenshots

The four renders in `screenshots/` are real frames of the game's own code, captured in headless
Chrome at 1280×720 from the deterministic poses `?shot=1` … `?shot=4`:

| File | Pose | What it shows |
| --- | --- | --- |
| `01-cover-grid.jpg` | `?shot=1` | Starting grid panorama: eight colour-coded karts, the red lantern arch, item boxes down the straight, HUD showing `LAP 1/3`, `6th / 8` and the timer |
| `02-drift-items.jpg` | `?shot=2` | Third-tier (pink) drift through the bottom-right corner with sparks, a close pack, a row of `?` boxes ahead and the Boost Teapot in the item slot (`LAP 2/3`, `3rd / 8`) |
| `03-bridge-shortcut.jpg` | `?shot=3` | The narrow footbridge shortcut over the river: the player inside a shield-lantern bubble, a rival spun out on an oil-paper slick, a rival ahead, at `LAP 2/3`, `2nd / 8`, minimap in view |
| `04-finish.jpg` | `?shot=4` | The moment the player crosses the checkered line on lap three: `LAP 3/3`, `1st / 8`, the results panel with all eight racers, times/gaps and the “RACE AGAIN” button |

The filenames use `.jpg` because these detailed renders compress to about 160–195 KiB as JPEG under
the 256 KiB cap; each is a whole 1280×720 JPEG.

## Play

The game is entirely static: serve `game/` with any static HTTP server and open `index.html` in
desktop Chrome. No build step, no packages, no network.

```sh
cd game && python3 -m http.server 8080   # then open http://localhost:8080/
```

### Keyboard

| Input | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake, then reverse |
| `A` `D` / `←` `→` | Steer |
| Hold `Space` while steering | Drift. Sparks charge through blue → orange → pink tiers; release to fire a mini-turbo whose strength and length grow with the tier |
| `E` / `Shift` | Use the held item |
| `P` / `Esc` | Pause / resume |
| `R` | Restart the race |
| `M` | Mute / unmute synthesized sound |
| `Enter` | Start, resume, or race again depending on the screen |

### Mouse

On-screen pedals (hold): `▲` gas, `▼` brake/reverse, `◀` `▶` steer, `DRIFT`; click `ITEM` to use the
slot. HUD buttons: `PAUSE`, `SOUND ON/OFF`, `RESTART`, `START RACE`, `RESUME`, `RESTART RACE`,
`MAIN MENU`, `RACE AGAIN`. Mouse and keyboard can be mixed freely.

## How the race works

- **3 laps, 8 karts.** You start 6th; seven rivals in distinct liveries (red, amber, lime, violet,
  pink, mint, blue) against your cyan kart. A live 8-way ranking updates every step.
- **Checkpointed laps.** Lap progress is validated by crossing gate segments in order: Start/Finish →
  Market Straight → Bridge Crossing → Lantern Bend → Start. Cutting across the infield cannot count a
  lap. The footbridge has its own checkpoint gate between Market and Crossing: it is legal, optional
  and counted (the results note how many laps you used it on).
- **The footbridge shortcut.** Entered from the amber-chevron lane past the right bridge, the narrow
  deck cuts roughly 1,900 world units (~27%) off the 7,200-unit loop. It is much slower through the
  corners and tight: any wheel off the deck drops you into the river, costs about a second and
  respawns you on your last safe stone. The AI decides per lap whether to gamble on it.
- **Drift with intent.** Drift is hold-to-commit: steering into the turn tightens the arc, steering
  away opens it, and no drift fires without a minimum speed and steering angle. Charge builds while
  drifting, spark colour and charge pips show the tier, and release grants the tier's mini-turbo.
- **Four original items.** Item boxes stand in five-across rows; each kart has personal box respawn
  timers of 4.2 s, so a rival cannot steal your pickup. Rolls are rank-weighted toward comeback items
  for the back of the pack.
  - **Boost Teapot** — 2 seconds of steam-driven speed (works on straights and when chased).
  - **Shield Lantern** — a golden bubble that lasts 11 seconds and absorbs exactly one hit (or simply
    expires if nothing hits you).
  - **Oil-Paper Umbrella** — drops an open umbrella and iridescent oil slick behind you; it arms for
    0.45 s (ignoring its owner), lasts 15 s and spins any kart that touches it.
  - **Paper Plane** — a folded plane that launches forward and homes on the next kart ahead by rank.
    Rivals use the same items with simple timing logic (straight-line boosts, shields or umbrellas
    when threatened from behind, planes at the kart ahead).
- **Hits spin you exactly once.** Any unshielded hit (umbrella slick, paper plane) starts one
  controlled 360° spin over 1.0 s with speed bleeding away and no steering; after it ends a 0.65 s
  grace window stops chained hits, so a hit never spins twice in a row. A shield blocks the hit
  instead and is consumed.
- **Off-track and walls.** Grass and plaza slow to roughly half speed with dust; bridge railings,
  lantern posts, stalls, willows and the sea wall are solid and bounce the kart off. The wide river
  bridges have solid wooden railings; only the footbridge deck is narrow enough to fall off.
- **AI and rubber-banding.** Rivals follow a curvature-derived racing line with pure-pursuit
  steering, corner-speed planning, throttle/brake control, unstick reversing and item timing.
  Rubber-banding eases rivals ahead of you more than it helps those behind, and a light catch-up
  edge applies to a trailing player, so packs stay close and a clean drive from 6th can win.
- **Flow.** Title menu (attract camera over the grid) → 3-2-1-GO! countdown → race → finish flash →
  results panel with positions, winner time, gaps and best lap, and `RACE AGAIN` / `MAIN MENU`.
  Pause freezes the simulation; restart works from any racing state.
- **Sound.** All effects are synthesized at runtime: a speed-following two-oscillator engine,
  countdown beeps, pickup/item/lap/finish chimes, boost, drift-tier ticks, bumps, splashes and spin
  hits. Audio is unlocked by the first key or click and degrades silently if unavailable.

## Source layout

| File | Job |
| --- | --- |
| `game/index.html` | Static page, HUD and overlay DOM skeleton, styles, title/controls help, module entry |
| `game/js/main.js` | Boot, keyboard/mouse input, state machine menu → countdown → race → results (pause/restart), loop and chase camera |
| `game/js/track.js` | Closed-loop spline and shortcut construction, river, gates, grid, racing line, static ground/circuit painting |
| `game/js/kart.js` | Kart physics: accelerate, steer, drift charge/mini-turbo, boost, spin, shield, off-track, walls, river fall/respawn |
| `game/js/ai.js` | Seven rival controllers: racing-line steering, corner speed, shortcut routing, item timing, rubber-banding |
| `game/js/items.js` | Item boxes, rank-weighted rolls, the four item effects, hazards, homing planes and Canvas icon art |
| `game/js/race.js` | One race session: grid setup, stepping, gate/lap validation, live standings, finishes, results rows |
| `game/js/hud.js` | Lap counter, position, timer, item slot/roulette, minimap, countdown, banners, menu/pause/results overlays |
| `game/js/render.js` | 2.5D Canvas compositor: baked ground camera, live water/light, depth-sorted upright props, karts, particles, popups |
| `game/js/scenery.js` | Night-market set dressing: lantern arch, stalls, willows, stone lanterns, posts, garlands, rails, boats |
| `game/js/fx.js` | Seeded particle system: sparks, steam, dust, splashes, rings, popups, confetti, screen shake |
| `game/js/audio.js` | WebAudio synthesizer for engine and all effect voices (no samples) |
| `game/js/shots.js` | Deterministic `?shot=1..4` screenshot poses built with the game's own rules and renderer |
| `game/js/util.js` | Shared numeric helpers, colour helpers and the seeded PRNG |
| `main.ts` | Submission program: copies `game/` and `screenshots/` to the output directory and writes `dossier.json` via `vendor/makefun-game.ts` |
| `vendor/makefun-game.ts` | make.fun's dossier library, copied byte-identical from the kit |

All modules use relative ES imports only; nothing in `game/` references an `http`/`https` URL, a
library, an external font, image or audio file.

**Source formatting.** The files under `game/js/` and the stylesheet in `game/index.html` are stored
compacted — syntax and whitespace minified by Bun without renaming anything, with every top-level
statement and `export` placed on its own line — so all fourteen source files stay inside make.fun's
160 KiB dossier text budget without any file being left out of the judge's source outline. Every
file, class, function, constant and export keeps its descriptive name, and the compacted code is
behaviour-identical to the uncompacted sources (the same four screenshots render byte for byte).

## Screenshot poses

`?shot=1..4` stage fixed-seed scenes using the real race, physics, item, particle and HUD code, freeze
a fixed camera, paint two frames and set `window.__shotReady = true`. Repeated renders are
byte-identical (verified by SHA-256 on two independent runs). A `seed` query parameter fixes the AI
race seed for normal play.

## Validation summary

- `node --check` passes for all thirteen `game/js/*.js` modules; no `http`/`https` string exists
  anywhere in `game/`.
- Headless Chrome runs of all four poses report no console errors or exceptions.
- A 23-check logic suite (Node, real modules) passes: gate ordering, shortcut checkpointing and
  completion, drift tiers/mini-turbo, off-track slowdown, railing and post collisions, river
  splash/respawn, item roll weighting, box pickup/personal respawn, all four items, shield single
  block, single-spin + grace, live ranking, rubber-banding, a full 3-lap autopilot race and results
  formatting.
- A 31-check headless-Chrome session passes: menu, mouse start, 3-2-1-GO countdown, W acceleration,
  item box pickup/roulette/slot, E use, pause (time frozen) and resume, restart, keyboard drift and
  release mini-turbo, mouse gas pedal, mouse ITEM pedal, sound toggle, lap-3 finish opening the
  results panel with eight rows, race again, main menu, Enter/Esc flows and restart button, with zero
  console errors.
- `main.ts` was run twice into separate output directories with `MAKEFUN_OUTPUT_DIR`; both
  `dossier.json` files are byte-identical and the game and four screenshots were copied.
- Screenshot dimensions and sizes are listed in the final report; all are 1280×720 JPEGs under
  256 KiB.

## License

MIT — see `LICENSE` (`SPDX-License-Identifier: MIT`).
