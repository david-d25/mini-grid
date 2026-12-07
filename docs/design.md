# Mini Grid — Design Doc

Exported from the living design doc on Dec 6, 2026. **Where this text and `contracts/` or `content/` disagree, the code and JSON win**: they were refined after the doc was written.

## Overview

Mini Grid is a browser puzzle-strategy game in the spirit of Mini Metro: the player runs a small energy business and builds power sources and lines to keep factories supplied through day, night and changing weather. It is the "30 minutes with Claude Code" piece for the RIZM Product Engineer application, deployed on davids-digital.space/minigrid.

**What the project has to show**

- Product craft end to end, with the weight on UX: every element readable at a glance, clear hover and selection feedback, a map that looks like a map.
- Orchestration of parallel coding agents: a long design phase with frozen contracts, then a short build.
- A grounded LLM feature: an assistant that reads the game state and uses the simulator as a tool, with a personality.

**Audience.** The RIZM hiring team, most likely the CTO, playing 3–5 minutes on a laptop. Desktop first, English UI.

**Success criteria**

- The tutorial is understood in under 2 minutes without walls of text.
- Level 2 is reachable in the first session.
- No console errors; 60 fps on a normal laptop.
- The assistant answers in about 5 s, or falls back gracefully when the API is down.
- The repo shows the contracts, sim tests and the balance bot.

**Time budget.** About 5 minutes of prompting and 25 minutes of build, from the first agent prompt to the final push to GitHub. Deploy to production is outside the timer. The application text states that the build followed a design phase.

## Core gameplay

The player owns a small energy business: factories pay for every MWh delivered, and the player spends money on sources and power lines to deliver it. A level is a map with factories; it runs for a fixed number of game days, then awards 0–3 stars.

**Core loop**

1. Read the map: factories, their demand profiles, terrain, the weather forecast.
2. Build sources (solar, wind, gas) and towers that connect them to factories.
3. Watch the grid run through day, night and weather; spot deficits and overloaded lines.
4. Upgrade, rebuild or add capacity before the next factory or the evening peak arrives.
5. Earn money, repeat until the level ends.

**What limits the player**

| Constraint | How it bites |
| --- | --- |
| Money | Every source, tower and upgrade costs money; gas also burns money per MWh. |
| Nature | Solar follows the sun and clouds; wind varies over time and by location. |
| Topology | Water, forest and city cannot be built on; towers only reach so far; each line carries a limited number of wires. |
| Time | Construction and upgrades take game hours; new factories arrive on a schedule. |

**End of level.** The level ends after its set number of days. Stars are awarded for the three objectives; one star unlocks the next level. There is no game-over screen: zero stars means retry.

**Bankruptcy.** With no cash the player cannot build or upgrade, and gas plants stop because fuel cannot be paid. Income keeps flowing, so the player can recover.

## Systems

The simulation is deterministic: the same level, seed and player actions always give the same result. That makes stars fair and lets bots balance the levels.

### Time

- One tick = 15 game minutes, 96 ticks per day. Prices and demand change on this step.
- One game day = 60 s at 1×. Speeds: pause, 1×, 2×, 4×.
- Rendering interpolates between ticks (sun angle, rotor speed, clouds), so motion stays smooth.

### Map and placement

- World of 1280 × 720 units, fixed camera, the whole map fits the screen. The terrain is drawn wider than the world, so there are never bars at the screen edges; only the world is buildable. Buildable area x 24–1256, y 112–620 (`SAFE_AREA`), leaving room for the HUD.
- Free placement with snapping to a 16-unit grid. An occupancy grid underneath checks collisions.
- Terrain types: grass (buildable), hill (buildable, windier, slightly sunnier), coast (buildable, windiest), forest, water and city (not buildable). Near forest wind is weaker.
- Each buildable cell carries a solar factor and a wind factor (`Sim.cellFactor`). In build mode for a source, the map shows that factor as a soft heat map.

### Power lines

- Towers have 3 tiers. Tier = number of wires: T1 wooden pole with 1 wire, T2 concrete pole with 2, T3 steel lattice tower with 3.
- Each wire carries 3 MW. An edge between two towers has min(tier A, tier B) wires, so capacity is 3, 6 or 9 MW.
- Each tower tier has a reach radius (160 / 220 / 300). Two towers connect if their distance is at most the smaller reach. A tower also connects every source and factory inside its reach; that edge has the tower's own wire count.
- Placing a tower auto-connects it to every source and factory in reach and to up to 3 nearest towers in reach. The placement ghost previews these wires before the click.
- Wires may cross. Lines are capacity-capped: an overloaded edge carries its maximum and no more; nothing breaks.

### Sources

| Source | Output | Running cost | Trade-off |
| --- | --- | --- | --- |
| Solar farm | Peak MW × sun(t) × cloud factor × cell solar factor | None | Cheap; zero at night, weak under clouds |
| Wind turbine | Rated MW × wind(t) × cell wind factor | None | Works at night; unpredictable |
| Gas plant | Up to rated MW, on demand | Fuel per MWh + CO₂ | Reliable; expensive to run; hurts CO₂ objectives |
| Battery (stretch, level 5) | Charges from surplus, discharges into deficit | None | Shifts midday solar to the evening peak |

Each source has 3 tiers; an upgrade raises its output. Objects under construction produce nothing until done (see `contracts/state.ts`, `Construction`).

### Factories and demand

- Three sizes: small 3 MW, medium 6 MW, large 10 MW peak. Size sets the sprite.
- Three demand profiles: Day shift (06:00–22:00, off otherwise), Round-the-clock (always full), Evening shift (full 16:00–06:00, 20% otherwise). Exact curves in `content/balance.json`.
- Hovering a factory shows its profile as a small 24-hour graph.
- Factories arrive on the level's schedule; some exist at the start.

### Economy

- The game sets the price; the player does not. Price depends on the hour, like a real spot market: night €70/MWh, morning €110, midday €60 (solar glut), evening peak €160 (17:00–21:00); exact table in `balance.json`.
- Revenue per tick = delivered MW × 0.25 h × price. Undelivered demand costs a contract penalty of 50% of the price.
- Operating profit = revenue − fuel − penalties (construction is not included).
- Surplus energy is wasted (curtailed) and earns nothing.
- Demolishing refunds 50% of everything invested in the object.

### Weather and day/night

- Sun: zero before 06:00 and after 20:00, a smooth arc in between. The world darkens gradually at dusk.
- Clouds: Clear 1.0, Cloudy 0.5, Overcast 0.2 multiplier on solar. Cloud shadows drift over the map with the wind.
- Wind: Calm 0.1, Breeze 0.5, Windy 0.9, Strong 1.0 of rated output.
- Weather changes follow the level's scripted timeline with a fixed seed.

### Forecast

A Frostpunk-style strip at the top shows the next 48 game hours. "Now" is a fixed marker at its left edge and the bands slide left as time passes; day bands carry a sun, night bands a moon, day boundaries are thin dashed lines. Icons sit at the moments when clouds or wind change. The player plans ahead instead of reacting.

### Construction

Every build or upgrade takes game hours (see Balancing). The object shows scaffolding and a progress ring until it is done.

### Power flow

- Each tick the sim builds a graph: a super-source feeding every source with its available output, edges with their capacities, every factory draining into a super-sink with its current demand.
- Max flow (Dinic) gives the delivered power. Merit order: renewables first, then batteries, gas capacity is added only for the remaining deficit, and only gas actually used costs fuel.
- Edge load = flow ÷ capacity. A load of 100% marks the edge as saturated.
- Allocation among factories is whatever the max flow returns, with deterministic tie-breaking. Fair sharing is out of scope.

## Levels

Five levels, each adding one idea on top of the previous ones. Every level after the tutorial starts with a small pre-built setup unique to it. Objective numbers below are the starting values in `content/levels/*.json`; the balance bots tune them.

| # | Name | Days | Start setup | Events during the level | New idea | Objectives (★ / ★★ / ★★★) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | First Light | 2 | Empty map, 1 small day-shift factory, plenty of cash | None, clear sky | Build a source and connect it | Supply ≥ 60% · Operating profit ≥ €3,000 · Supply ≥ 75% on day 2 |
| 2 | Cloudy Valley | 3 | 1 small solar farm + 1 T1 pole | 2nd day-shift factory on day 1; cloudy day 2 | Clouds, upgrades, line capacity | Supply ≥ 60% · Profit ≥ €5,000 · No factory unpowered for more than 3 h in a row |
| 3 | Night Shift | 4 | Solar farm, 2 poles, a day-shift factory | Round-the-clock factory on day 1; evening-shift factory on day 2 | Night demand: wind or gas | Supply ≥ 70% · Profit ≥ €12,000 · CO₂ ≤ 30 t |
| 4 | River Crossing | 4 | Sources on one bank, factories on the other, one narrow sandbar across | A large factory arrives on the far bank on day 2 | Bottleneck: only T3 towers carry enough | Supply ≥ 65% · Profit ≥ €12,000 · Saturated-edge hours ≤ 12 |
| 5 | Peak Season | 5 | A mixed small grid | Factories every day; a calm, overcast day 3; evening peak prices | Everything at once | Supply ≥ 75% · Profit ≥ €20,000 · Blackout ≤ 2 h on days 4–5 |

**Objective types** (all evaluated at the end of the level; see `ObjectiveDef` in `contracts/level.ts`): supply ratio over the level or over given days, operating profit, CO₂ cap, max continuous unpowered hours, max blackout hours, max saturated-edge hours, no gas used.

### Guided tour (level 1)

First impressions decide whether the player keeps going, so level 1 opens with a guided tour instead of a tutorial overlay. Exactly one thing asks for attention at a time: the mascot.

- At the start there is no HUD at all, and the world is paused.
- The mascot flies to what it talks about, points at it with its arm and a yellow arrow next to it, and explains it in its bubble; key words are bold. "Click to continue" (or Enter) moves on.
- HUD parts appear one by one, at the moment the mascot explains them: toolbar, then clock and speed, cash, power balance, forecast strip, objectives, menu.
- Time runs only in steps that need it (waiting for construction); otherwise the world waits for the player.
- At the end the mascot flies back to its corner: "If anything is unclear, click me and ask."

The script lives in `content/levels/1.json` (`TutorialStep` in `contracts/level.ts`): the Brickworks, pick Solar, place it "about here" (a ring on the ground), pick Tower, place it between farm and factory (until connected), start the clock at 2×, wait for power, then cash, balance, forecast ("dark stripes are night: solar makes nothing"), objectives, done. "Skip tour" in the pause menu reveals everything.

## Balancing

The numbers are starting values; bots replace the playtests that there is no time for. All numbers live in one config file, `content/balance.json`, so a tweak never touches code.

### Starting numbers

| Object | Tier | Output | Cost (€) | Build time (game h) | Other |
| --- | --- | --- | --- | --- | --- |
| Solar farm | T1 / T2 / T3 | 4 / 6 / 8 MW peak | 8,000 / +6,000 / +9,000 | 6 / 4 / 4 | — |
| Wind turbine | T1 / T2 / T3 | 3 / 4.5 / 6 MW rated | 12,000 / +8,000 / +11,000 | 8 / 5 / 5 | — |
| Gas plant | T1 / T2 / T3 | 5 / 8 / 12 MW | 14,000 / +10,000 / +14,000 | 10 / 6 / 6 | Fuel €90/MWh; 0.4 t CO₂/MWh |
| Tower | T1 / T2 / T3 | 1 / 2 / 3 wires × 3 MW | 1,000 / +2,000 / +4,000 | 1 / 2 / 3 | Reach 160 / 220 / 300 units |
| Battery (stretch) | T1 | 4 MW, 8 MWh | 14,000 | 6 | 90% round trip |

Starting cash: level 1 €20k, level 2 €15k, level 3 €30k, level 4 €35k, level 5 €40k.

Sanity check: a clear-sky T1 solar farm makes about 36 MWh a day, worth about €3k at average prices, so it pays back in about 3 days. Levels last 2–5 days, so early decisions matter and late ones still pay.

### Balancing with bots

The sim runs headless in Node (`npm run balance`), so every level can be played thousands of times per minute. Large studios use the same idea: King's playtesting bot lets level designers judge a level before release.

1. **Greedy bot:** for each unpowered factory, builds the cheapest source nearby and a straight chain of T1 towers. Never upgrades.
2. **Planner bot:** matches source to demand profile (solar for day shift, wind or gas for night), upgrades saturated edges, builds ahead of scheduled factories.
3. **Reference solution:** a scripted action list per level proving that three stars are possible.

Targets per level: the greedy bot gets ★, the planner gets ★★, and ★★★ is reachable only by the reference solution. The balance script prints a table per level (stars, profit, supply ratio per bot) and fails if a target is missed.

Pacing checks in the same run: first revenue in level 1 within 30 s of real time; on every level a new deficit appears at least once per game day; no stretch longer than 40 s of real time at 1× without a reason to act.

## Screens and UI/UX

Every action is available with the mouse through a visible button; hotkeys are only shortcuts. Every interactive element reacts to hover, so the player always knows what can be clicked.

### Screens

1. **Main screen:** title, Play button, an animated map in the background.
2. **Level select:** 5 level cards with stars earned; locked cards show a lock and "Earn 1 star in the previous level"; Back returns to the main screen; "Reset progress" asks for confirmation, then clears all stars.
3. **Game screen:** the map, HUD, build toolbar, inspector, assistant.
4. **Pause menu** (menu button or Esc; opening it pauses the game): Resume, Restart, Exit to level select. Exit asks: "Leave the level? Progress on this level will be lost."
5. **End screen:** stars with each objective's result, key stats, the assistant's debrief, Retry and Next level.

Stars per level are saved in localStorage (`PROGRESS_KEY` in `contracts/ui.ts`).

### Game screen layout

- **Top bar:** cash, income per game hour, grid balance (delivered vs demand in MW, surplus or deficit), clock with day number, speed controls (pause, 1×, 2×, 4×), menu button.
- **Under the top bar:** the forecast strip for the next 48 game hours.
- **Top right:** the three objectives with live progress.
- **Bottom centre:** build toolbar: Select, Tower, Solar, Wind, Gas, (Battery), Demolish. Each button shows its icon, name and cost; greyed out when cash is short, with the reason on hover.
- **Left, when something is selected:** inspector panel with stats, a tier badge, Upgrade (with cost and build time) and Demolish (with the refund amount).
- **Bottom right:** the assistant mascot; clicking it opens the chat panel.

### Hover and selection

- Hover: a light outline around the object and a pointer cursor. A tooltip with the name and one key number appears after 300 ms.
- Selected: a stronger outline plus the inspector panel. Click on empty ground or Esc deselects.
- Wires have an invisible hit area of about 9 px around the curve (`WIRE_HIT_PX`), so they are easy to hover.

### Build mode

- A ghost of the object follows the cursor, snapped to the grid: normal colour when the spot is valid, red tint plus a one-line reason when not ("Can't build on water", "Not enough cash").
- The ghost shows its price, its reach circle (towers) and the wires it will create.
- For sources, the map shows the solar or wind factor as a soft heat map; a faint snap grid appears.
- Right click or Esc leaves build mode.

### Feedback on the map

- **Unpowered factory:** windows go dark, no smoke, and a prohibition-sign badge above it: a yellow bolt in a red ring with a red slash.
- **Saturated line:** a small "!" in a triangle at the middle of the edge. Hovering the wire shows a bubble with the reason: "Line at 100%: 2 wires × 3 MW. Upgrade both towers to carry more."
- **Under construction:** scaffolding and a progress ring.
- **Events** (new factory, weather change, cash running low): a short toast at the top that fades after 4 s.
- Line load is not shown otherwise; the map stays clean.

### Controls

| Action | Mouse | Hotkey |
| --- | --- | --- |
| Pause / resume | Pause button | Space |
| Game speed | 1× / 2× / 4× buttons | — |
| Pick a tool | Toolbar button | 1–7 |
| Cancel build, deselect | Right click | Esc |
| Open menu | Menu button | Esc (with nothing selected) |
| Upgrade, demolish | Inspector buttons | — |

There is no undo; demolish refunds 50%.

## Visual style

One style everywhere: flat vector shapes with a dark outline and one darker tone for side faces, drawn in code on Canvas 2D. The map reads like a calm illustrated map; the objects on it are clearly the most contrasting things on screen.

### Rules that keep it consistent

- **One palette** of about 12 colours, defined once in `theme.ts`; no colour is typed anywhere else.
- **One outline:** 2 px, the same dark ink colour for every object, mascot and UI icon.
- **One level of detail:** every object is built from roughly 6–15 shapes. No textures, no gradients except the sky tint.
- **One light direction:** from the upper left; side faces are the darker tone on the right.
- **Readable in black and white:** object types differ by silhouette, states differ by icon or lighting, never by colour alone. Check the screen with a greyscale filter before shipping.

### Projection

The ground is seen from above; objects are drawn with their front face and roof visible, as in Factorio. Logic stays on a flat grid. Objects are drawn in order of their base y, so nearer objects overlap farther ones; wires are drawn on top of everything.

### The map

- **Grass:** a base green with large, low-contrast patches of lighter and darker green and scattered grass tufts.
- **Hills:** soft shaded blobs with 2–3 thin contour lines, like a topographic map.
- **Water:** rivers and lakes in a calm blue with a lighter shoreline band.
- **Forest:** clusters of round tree crowns with a shadow under each.
- **City:** small grey blocks of houses; not buildable.
- **Decoration:** a few dirt roads and fields to break up empty space. Nothing on the map is brighter than the objects.
- The snap grid is invisible except in build mode.

### Objects

- **Towers:** T1 wooden pole with 1 crossarm; T2 concrete pole with 2 insulators; T3 steel lattice tower with 3 insulators. Wires hang between insulator points with a slight sag (`TOWER_ATTACH`, `WIRE_SAG`).
- **Sources:** solar farm = rows of tilted panels, more rows per tier; wind turbine = taller tower and longer blades per tier; gas plant = block with a stack, more stacks per tier.
- **Factories:** small, medium and large buildings with saw-tooth roofs and windows.

### Living world

- **Day and night:** a global tint: warm at dawn and dusk, dark blue at night. Working factories light their windows; towers get small red lamps at night.
- **Wind:** grass tufts and tree crowns sway with an amplitude set by wind speed; turbine rotors spin with their output.
- **Clouds:** soft white shapes above the map with their shadows on the ground, drifting with the wind. A shadow over a solar farm visibly lowers its output.
- **Smoke:** working factories and running gas plants emit puffs; idle ones do not.

### UI

- Panels: off-white cards with the same ink outline and 8 px corners, floating over the map.
- One font family (Inter or the system UI font), sizes 12 / 14 / 18 / 28.
- Icons share the objects' outline and palette.

## AI assistant

The assistant is a small floating handheld-console character with a personality. It never does what a simple algorithm could do: the game itself already marks deficits and saturated lines, and code computes every number. The LLM is used for what needs language and judgement.

### What it does

1. **What-if answers through the simulator.** The player asks a free-form question ("Wind by the coast or gas before the evening peak?"). The model picks up to 3 variants and calls the `simulate` tool for each. The tool runs on the client: it clones the current state and runs N game hours headless twice, without and with the actions, and returns `baseline`, `withActions`, `delta`, `costEur` and `rejected` (`SimulateResult` in `contracts/assistant.ts`). The model compares them and answers in character.
2. **Level debrief.** At the end screen the game computes the facts (where and when money was lost, worst hour, worst factory, CO₂). The model turns them into a short, sharp debrief with one main lesson.
3. **Event reactions.** Blackout, bankruptcy, first star, a third gas plant, a long idle stretch, a click on the mascot. These lines come from a pre-written phrase bank (`content/phrases.json`), not from the live model: instant, free and reviewed by hand. At most one reaction per 45 s of real time.

### Persona and tone

The assistant is the player's "Chief Optimisation Officer": supremely confident, obsessed with the budget, treating the player as a promising intern. Tone is inspired by corporate-villain comedy in games, as a style only: no lines, names or jokes from any existing game appear anywhere. Full rules: `content/style-guide.md`; the prompt: `content/assistant/system-prompt.md`.

**Hard rules:** the delivery may troll, the facts may not. Any number, recommendation or game fact must be correct. No insults about the player as a person, no profanity, English only, chat answers at most 60 words.

### Mascot

- **Shape:** a slim handheld game console with rounded corners, a screen with two eyes, four small buttons on the left and one big button on the right, two arms, a springy antenna. No brand text on it. It floats.
- **Rendering:** fake 3D on Canvas: a front face plus a side face drawn as a parallelogram. Turning = changing the two faces' widths with the cosine and sine of the angle.
- **MVP states:**
  - Idle: floats slowly up and down, blinks, mostly looks into the distance, sometimes at an object or the cursor; the antenna wobbles like a spring on any movement.
  - Attention: leans, waves, an "!" bubble; repeats every N seconds while a message is unread.
  - Thinking (waiting for the LLM): turns, squints one or both eyes, hand to chin, a "…" bubble.
- **Later, if time allows:** talking, laughing, panic during a blackout, asleep when the API is down.

### Safety and cost

- The API key lives only on the server, in environment variables; never in the repo or the client.
- Rate limit: 10 requests per minute per IP, plus a daily cap; input at most 300 characters; output tokens capped.
- The system prompt fixes the persona and the topic; requests to change role or talk about other things get a short in-character refusal. Behaviour is tested with `npm run eval:assistant` (`content/assistant/evals.ts`).
- The tool loop's continuation token is encrypted and authenticated by the server (AES-GCM), so a client can neither read the model's reasoning nor inject fake assistant turns.
- If the API fails or times out (8 s), the game keeps working and the mascot shows a canned "asleep" line.

### Backend

A small Node server in `server/`, written fresh (the kiri repository is a reference only). Model: the latest Claude Sonnet. One stateless endpoint, `POST /minigrid/api/assistant`; the client sends the conversation, a compact state snapshot and any tool results each time, and gets back either text or tool calls. The prompt building and response parsing are shared with the evals in `shared/assistant/model.ts`.

## Architecture and contracts

The simulation is a pure TypeScript module with no DOM: the UI sends it commands, it advances in ticks and exposes a read-only state plus events. Renderer, UI, assistant and bots only read that state, so each can be built in parallel against the contracts.

The UI sends commands; the renderer, UI and assistant read the sim's state and events; the balance bots and the what-if tool run clones of the same sim headless.

### Stack

- Vite + TypeScript, strict mode.
- Vue 3 for screens, HUD, toolbar, inspector, chat panel (RIZM's front-end stack).
- Canvas 2D for the world and the mascot; no game engine.
- Vitest for the sim; one Playwright smoke test that loads level 1 and takes a screenshot.
- Node script for the balance bots.
- Assistant backend: a small Node server, written fresh.

### Repository layout

| Folder | Content | Owner |
| --- | --- | --- |
| `contracts/` | Shared types, events, sprite contract, assistant API, mocks. Frozen before the timer. | Lead |
| `shared/assistant/` | Prompt building and response parsing for the model, used by the server and the evals | Lead (frozen) |
| `sim/` | Graph, max flow, economy, weather, time, level runner; `sim/bots/` for the balance bots | Sim agent |
| `render/` | World canvas: terrain, objects, wires, day/night, clouds, wind, hover outlines | Canvas agent |
| `ui/` | Vue screens and HUD, build tools, ghost, inspector, guided tour | UI agent |
| `assistant/avatar/` | Mascot canvas component | Canvas agent |
| `assistant/chat/` | Flying mascot dock, chat panel, tool loop on the client, event reactions | Assistant agent |
| `server/` | Assistant endpoint, rate limits, static hosting | Assistant agent |
| `content/` | `levels/*.json`, `balance.json`, `phrases.json`, `style-guide.md`, `assistant/` | Written before the timer |
| `deployment/`, `.github/` | Compose file, deploy workflow | Lead, outside the timer |
| `docs/` | This design doc | Lead |

### Contracts

The contracts are code, not prose: read `contracts/*.ts`.

- `state.ts` — game state, commands, events, `Sim` and `GameController` interfaces.
- `level.ts` — level file format, terrain, objectives, tutorial steps.
- `balance.ts` — shape of `balance.json`.
- `sprites.ts` — sprite draw contract, tower insulator points, wire sag and hit width.
- `render.ts` — `WorldRenderer` interface and `ViewState` (hover, selection, ghost, overlay, highlight, tutorial arrow).
- `ui.ts` — `data-ui` ids, hotkeys, progress storage.
- `assistant.ts` — HTTP API, `SimulateResult`, mascot interface, phrase bank events.
- `mocks/` — `MockSim`, `mockAssistant`, `mockState()` so every worker can start immediately.

## Agent plan

One lead and four workers, flat: each worker owns its folders, builds against frozen contracts and mocks, and never waits for another worker. Coordination goes through files, not a live chat between agents. A first run with six workers finished the parallel phase in about 13 minutes; four workers keep that while cutting coordination and token cost.

### Roles

| Agent | Owns | Done when |
| --- | --- | --- |
| Lead (main session) | scaffold, integration, merges, final check | Game runs end to end, smoke test green, pushed to GitHub |
| Sim | `sim/`, `sim/bots/` | Vitest green for max flow, economy, weather, determinism; `npm run balance` meets the targets |
| UI | `ui/` | All screens, HUD, build ghost, inspector, pause menu, end screen, the guided tour revealing the HUD step by step |
| Assistant | `assistant/chat/`, `server/` | Flying, pointing mascot dock with bubble and chat; simulate tool loop; server with encrypted continuation, limits and static files |
| Canvas | `render/`, `assistant/avatar/` | World at 60 fps with all state visuals; mascot with states, moods and pointing in any direction |

Worker prompts are in `prompts/`.

### Rules for every worker

- Write only inside your own folder. `contracts/` is read-only; only the lead changes it, and announces the change in `CHANGES.md`.
- Build against `contracts/mocks/` until the real module lands.
- Unclear contract: write the question in `QUESTIONS.md`, pick the most reasonable reading, keep going; the lead answers there.
- At most one level of sub-agents, and only for an isolated leaf task.
- Finish with your own "done when" check and a 3-line summary in `STATUS.md`.

### The 25 minutes

1. **0–3 min:** the lead creates the scaffold from the contracts and starts all four workers at once, each in its own git worktree.
2. **2–17 min:** workers build in parallel against mocks. The sim agent runs the balance bots and writes the tuned numbers to `balance.json`.
3. **17–22 min:** the lead merges in order sim → world → UI → assistant, swaps mocks for real modules, runs the smoke test.
4. **22–25 min:** fix pass, push to GitHub.

### If time runs out, cut in this order

1. Battery.
2. Sparks and extra mascot states.
3. Level 5.
4. The what-if tool (chat and debrief stay).
5. Upgrades to tier 3 (tiers 1–2 stay).

Never cut: the core loop, hover and selection feedback, the tutorial, the pause menu with exit confirm.

### Cost control

Multi-agent work burns tokens fast: Anthropic reports that multi-agent systems use about 15 times more tokens than a chat. To keep the weekly budget: a flat structure with no nested spawning, short and precise worker prompts, a cheaper model for workers whose components are easy to fix later, the strongest model for the lead and the critical parts (sim, assistant backend), and a hard stop at 25 minutes.

## Decisions, open questions and risks

### Decisions

| Topic | Decision |
| --- | --- |
| kiri backend | Reference only; the backend is written fresh, since kiri's code may be outdated or buggy |
| Assistant model | The latest Claude Sonnet |
| Sound | None |
| Deploy path | `davids-digital.space/minigrid` |
| Worker models | A cheaper model for components that are easy to fix later; the strongest model for critical parts (sim, assistant backend and behaviour, integration) |
| Biggest risk | The assistant and its behaviour: its system prompt is tested against an eval set before the timer |

### Open questions

- Final name of the game and of the mascot ("Mini Grid" is a working title).

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Integration takes longer than 5 minutes | Broken build at minute 25 | Frozen contracts and mocks; merge order sim → world → UI → assistant; cut list |
| Balance numbers are off | Levels too easy or impossible | Balance bots with targets per level; numbers only in `balance.json` |
| Someone talks the assistant into saying something offensive | Damage to the application itself | Fixed persona and topic in the system prompt, eval set, output cap, rate limit, in-character refusals |
| The assistant gives wrong facts while trolling | Looks like a bug | Numbers only from the simulator, deltas computed by code; the hard rule "troll the delivery, never the facts" |
| Token budget burned in one run | No budget left for fixes | Flat structure, no nested spawning, hard stop at 25 minutes |
| Max-flow allocation looks unfair between factories | A factory starves while another is fully served | Accepted for this scope; deterministic tie-breaking keeps it reproducible |

## Sources

- [Anthropic: How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) — token use of multi-agent systems, poor fit for tasks with many dependencies between agents.
- [King's playtesting bot for Candy Crush (WN Hub)](https://wnhub.io/news/Generative_AI/item-43934) — bots used to judge levels before release.
- [Human-Like Playtesting with Deep Learning, King (2018)](https://www.gwern.net/doc/reinforcement-learning/imitation-learning/2018-gudmundsson.pdf) — predicting level difficulty with bots.
