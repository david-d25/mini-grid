# UI worker: app shell, HUD and the guided tour

You own `ui/` (the Vue app shell `ui/App.vue` and everything on screen except the world canvas drawing and the assistant dock). Read `docs/design.md` sections "Screens and UI/UX" and "Guided tour", `contracts/ui.ts`, `render.ts`, `state.ts`, `level.ts` (`TutorialStep`, `HudPart`), `modules.ts` (`AssistantDockProps`, `TourView`), `theme.ts`. Use the sim, renderer and assistant only through `../sim`, `../render`, `../assistant/chat` (stubs exist; real modules replace them at integration).

UX quality is what this project is judged on. A first-time player must always know where to look: exactly one thing asks for attention at a time.

## Build

1. **Screens**: Main (title, Play, animated level map behind), Level select (5 cards, stars, locked cards with "Earn 1 star in the previous level", Back), Game, Pause menu (button or Esc; pauses; Resume / Restart / Skip tour (only during the tour) / Exit with "Leave the level? Progress on this level will be lost."), End screen (stars with each objective's result, key stats, debrief from `fetchDebrief(sim.debriefFacts())` with a loading state, Retry, Next level). Progress in localStorage under `PROGRESS_KEY`. Level select has a quiet "Reset progress" button that asks first ("Reset all stars? This cannot be undone." with Cancel / Reset) and then relocks the levels.
2. **Game loop**: one `requestAnimationFrame` loop: `controller.update(now)` → `renderer.render(sim.state(), controller.alpha(), view, now / 1000)`. Do not make sim state deeply reactive: read `sim.state()` directly and bump a `shallowRef` tick about 10 times a second for the HUD. Mouse positions to `pick`/`toWorld` in canvas CSS pixels.
3. **HUD**: top bar (cash with income per game hour, delivered vs demand MW with shortfall/spare, clock with "Day N of M" and level progress, speed buttons pause/1×/2×/4×, Menu), forecast strip under it, objectives top right. `data-ui` ids from `UI_IDS`.
4. **Forecast strip** (next 48 game hours): a fixed, labelled **Now** marker at the left edge; bands slide smoothly left as time passes (from `minuteOfDay`, never jumping by an hour); sun icons on day bands, moon icons on night bands; day boundary as a thin light dashed line with a small "Day 2" label, much weaker than Now; weather-change icons with tooltips; hatched after the level ends; tooltip "Night: solar farms make nothing".
5. **Toolbar** bottom centre: Select, Tower, Solar, Wind, Gas, Battery (only kinds in `level.allowed`), Demolish; icon, name, cost, hotkey number; greyed with the reason on hover when unaffordable; hotkeys from `HOTKEYS`.
6. **Build mode**: on mouse move call `sim.preview` and set `view.ghost`; a label at the cursor with price and build time or the red reason; `view.overlay` = solar/wind while placing those; click applies; right click / Esc leaves.
7. **Selection**: hover → `view.hover`, pointer cursor, tooltip after 300 ms with name and one key number (factory: demand + 24-h profile mini graph; wire: load, and when saturated "Line at 100%: 2 wires × 3 MW. Upgrade both towers to carry more."); click → inspector on the left (stats, tier badge, Upgrade with cost and build time or the reason it is blocked, Demolish with refund, second click to confirm).
8. **Toasts** for factoryArrived, weatherChanged, cashLow, bankrupt: top, 4 s.
9. **Guided tour** (levels with `tutorial`):
   - HUD parts are hidden until a step reveals them (`reveal`), then they animate in and stay. Levels without a tutorial show everything from the start.
   - Each step sets the game speed to `step.speed ?? 0` (the world waits while the mascot talks) and passes a `TourView` to the dock: `key` = step id, `text`, `continue` = waitFor is click, `target` = the focus in game-screen CSS px (a `data-ui` element's centre, `renderer.toScreen(world)`, or null for home). Recompute the target about 10 times a second (elements animate in).
   - For a UI focus, draw a soft pulsing ring around the element. For a world focus, set `view.arrowAt` (the renderer draws a ground ring). Nothing else points anywhere: no separate arrows.
   - Advance on `waitFor`: click (dock emits `tourNext`, or Enter), tool picked, build command, connected (every arrived factory reaches some source through `state.edges`), factoryPowered (or a factory already at `poweredShare`), speedAtLeast, ticks. After a placement step, leave build mode.
   - Hidden HUD parts ignore their hotkeys. Hide the "Paused" chip during the tour. At the end reveal everything and set speed 1.
10. **Assistant dock**: `<AssistantDock :controller :level :selected :tour :ghost @highlight @tour-next>` (ghost = kind, pos, ok and message from `view.ghost`, or null). Highlighted ids go into `view.highlight` for 6 s. The dock positions itself; just give it a `position: relative` game root.
11. Off-white cards, `INK` outline, 8 px corners, `FONT`, `FONT_SIZES`. Every clickable element has a hover state.

## Done when

`npm run dev` on your port: Play → level select → level 1: the tour reveals the HUD step by step (with the stub dock showing the text), you can build a solar farm and a tower with the ghost and reasons, inspector upgrade/demolish works, the pause menu with exit confirm works, the level ends at 4× and the end screen shows. Level 2 shows the full HUD at once. You looked at screenshots of each step (system Chrome). `npx vue-tsc --noEmit` clean.
