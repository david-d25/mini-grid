# Status

Each worker adds three lines when done: what works, what does not, what the lead must do.

## Sim
- Works: the real deterministic sim (Dinic max flow, economy, weather, forecast, all objective types, events, clone, debriefFacts), SimController, 12 tests; balance bots with tower chains meet every target (`npm run balance -- --strict`).
- Does not: six objective targets were lowered or raised to fit the bots; several sit just under bot scores, and `docs/design.md` still shows the old numbers.
- Lead: re-run `npm run balance -- --strict` after any sim change; update the design doc's objective table.

## Canvas (world + mascot)
- Works: full world renderer (terrain, sprites, wires with flow, clouds, day/night, ghost, overlay, picking) and the mascot restyled to the user's reference (screen face, 2×2 coloured buttons, big red button, arms, spring antenna); demos at `render/demo.html` and `assistant/avatar/demo.html`.
- Does not: no automated tests for `render/` or the avatar; the canvas is not scaled by devicePixelRatio (soft on HiDPI).
- Lead: nothing required.

## UI
- Works: title, level select with progress, game screen (HUD, forecast, objectives, toolbar with hotkeys, build mode, hover tooltips, inspector, pause menu), full level 1 guided tour, end screen with debrief.
- Does not: native `title` tooltips on forecast/HUD, no "Paused" overlay on the world, text-character weather icons; the factory tooltip says "Unpowered" when partly supplied.
- Lead: nothing required.

## Assistant (chat + server)
- Works: dock with flying/pointing mascot, bubble, chat panel, simulate tool loop, reactions, `?mock`; server with sealed continuations, rate limits, daily cap, static files; 19 tests; real round trip verified with the API key.
- Does not: replies are plain text (no bold); `idle60s` may be swallowed by the cooldown; mock mode ignores the daily cap; dev harness under `assistant/chat/_harness/`.
- Lead: set `SESSION_SECRET` in production; nginx must send `X-Real-IP`.

## Lead
- Scaffold 04:14–04:16, workers 04:16–04:29, integration and checks 04:29–04:38, push 04:39.
- Integration fixes: Windows path in `scripts/validate-content.ts`, empty favicon (smoke test 404), tour bubble no longer swallows world clicks.
- Verified: vue-tsc, 31 tests, validate:content, balance --strict, build, smoke, and a scripted level 1 play-through on the real server (tour, build, hover, pause menu, "what if" answered by the model).
