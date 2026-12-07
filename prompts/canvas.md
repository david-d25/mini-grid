# Canvas worker: world renderer and mascot

You own `render/` and `assistant/avatar/`. Both draw on Canvas 2D in one flat style; no Vue in either. Colours only from `contracts/theme.ts`. Read `docs/design.md` sections "Visual style", "Feedback on the map" and "Mascot", and `contracts/render.ts`, `sprites.ts`, `theme.ts`, `level.ts`, `state.ts`, `assistant.ts` (`Mascot`). Develop against `MockSim` + `StubController` from `contracts/mocks`.

## Part 1: world renderer (`render/index.ts` exports `createWorldRenderer`, see `RenderModule`)

1. **Frame**: `resize(cssWidth, cssHeight)` with devicePixelRatio; the whole 1280×720 world stays visible ("contain" scaling), `toWorld`/`toScreen` in canvas CSS pixels. **No letterbox bars at any aspect ratio**: the map is rendered wider than the screen, so the terrain continues past the world edges (grass, patches, tufts, a few trees, roads running on) and fills the whole canvas. Only the world itself is buildable.
2. **Terrain** pre-rendered once per level (and on resize) to an offscreen canvas covering the whole canvas, margins included: grass with large low-contrast patches and tufts (seeded from `level.seed`), hills with 2–3 contour lines, water with a lighter shore band, forest as clusters of round crowns with shadows, city blocks, roads, a few fields. Calm: nothing on the map brighter than the objects.
3. **Sprites** (`Sprite<S>`), 6–15 shapes each, 2 px `INK` outline, `shade()` for side faces, light from the upper left, front face + roof (3/4 view): towers T1 wood pole / T2 concrete / T3 steel lattice at `TOWER_ATTACH`; solar rows (more per tier); wind turbine (taller per tier, rotor speed = output); gas block with 1–3 stacks; battery; factories S/M/L with saw-tooth roofs. Draw sources about 1.3× and factories about 1.4× so they dominate the map.
4. **Order**: terrain → cloud shadows → objects by base y → wires on top (sag `WIRE_SAG`, one per wire, `TOWER_ATTACH`/`TERMINAL`) → markers → clouds (semi-transparent, never hiding objects).
5. **State visuals**: unpowered factory = dark windows, no smoke and a badge that reads at a glance as a prohibition sign: white circle, solid yellow (`C.power`) bolt with ink outline, thick red (`C.danger`) ring and diagonal slash, ink outline around the badge, small tail. Saturated edge = small "!" triangle at mid-span. Construction = scaffolding + progress ring, object at 40% alpha. Smoke from working factories and running gas; lit windows and red tower lamps at night (drawn after the tint so they glow).
6. **Living world**: day/night multiply tint (`TINT`) from `minuteOfDay` + `alpha`; grass and tree sway by wind; drifting clouds with ground shadows, more when cloudy/overcast.
7. **View**: hover outline (light), selected (strong), `highlight` (pulsing), ghost (valid / red-tinted invalid, reach circle, preview wires from `preview.newEdges`, faint grid), `overlay` heat map from `cellFactor` on a 16-unit grid (cached per kind), and at `arrowAt` a pulsing target ring on the ground (used by the guided tour as "build here").
8. **`pick`**: objects first (footprint, topmost by y), then edges within `WIRE_HIT_PX` of the wire curve.

## Part 2: mascot (`assistant/avatar/index.ts` exports `createMascot`, see `Mascot`)

A slim handheld brick-game console that floats: rounded `PAPER` body, a screen with two eyes, four small buttons on the left of the lower half and one big red button on the right, two thin arms with round hands, a springy antenna with a ball. No text or logo. Logical size 120×140, crisp on high-DPI canvases of any size.

1. **Fake 3D**: front face + side face as a parallelogram; a yaw angle turns it (front width × cos, side width × sin). The yaw has **no fixed bias**: it turns left or right toward what it looks or points at, and the side face flips with it.
2. **Antenna**: damped spring that lags behind body motion and wobbles on every state, mood or target change.
3. **Eyes**: blink every few seconds; follow `lookAt` (page coordinates; compute direction from `canvas.getBoundingClientRect()` every frame, because the host flies the canvas around the screen). Idle without a target: glance around now and then.
4. **`pointAt(p)`**: turn the body toward p, look at it, stretch the arm on that side toward it (any direction, including above and below; full arm length, hand at the end), the other arm rests; smooth (damped). null = back to rest. Overrides lookAt.
5. **States**: idle (bob, blink, glance); attention (lean and wave toward the current target, "!" bubble every few seconds); thinking (turns 20°, squints one eye, hand to chin, "…" bubble). **Moods**: smug (lidded eyes, smirk), worried (slanted brows, frown), neutral.
6. `frame()` allocates nothing beyond trivial values.

## Done when

- `render/demo.html` + `demo.ts` (at `/minigrid/render/demo.html` on your dev server) shows level 1 and level 3 from `MockSim` with a few objects built and one unpowered factory, animated at 60 fps; hover and click outline objects and wires; key G toggles greyscale and objects stay distinguishable.
- `assistant/avatar/demo.html` + `demo.ts` shows the mascot with buttons for each state and mood; clicking the page sets a pointAt target, and buttons move the canvas to each corner: it points correctly from everywhere (check left, right, above, below).
- You looked at screenshots of both pages (system Chrome, see `CLAUDE.md`). `npx tsc --noEmit -p .` clean for your folders.
