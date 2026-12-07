# Sim worker

You own `sim/`. You may also tune numbers in `content/balance.json` and objective targets in `content/levels/*.json`. Build the real simulation behind `contracts/state.ts` (`Sim`, `GameController`) and export it from `sim/index.ts` as `SimModule` in `contracts/modules.ts`. Read `docs/design.md` sections "Systems" and "Balancing", `contracts/state.ts`, `level.ts`, `balance.ts`, `assistant.ts` (`DebriefFacts`). `contracts/mocks/mockSim.ts` shows the expected state shape; replace its fake physics.

## Build, in this order

1. **Level and time**: load level (prebuilt objects, factory arrivals, scripted weather), ticks of 15 min, day/minute, price by hour, forecast marks for the next 48 h, sun curve between sunrise and sunset.
2. **Terrain**: point-in-polygon; `cellFactor(kind, pos)` = 0 on water/forest/city/outside `SAFE_AREA`, else hill/coast/near-forest multipliers from `balance.cells`. Cache on a 16-unit grid per level.
3. **Commands**: `preview` and `apply` for build, upgrade, demolish with every `RejectReason`: not-buildable, occupied (closer than 48 to another object), no-cash, max-tier (`level.maxTier`), busy, not-allowed, unknown-id. Human messages ("Can't build on water", "Not enough cash"). `preview.newEdges` lists the wires a build would create, the new node named `'new'`.
4. **Edges**: a tower links to every source and factory within its reach (wires = its tier) and to up to `maxAutoLinks` nearest towers within the smaller reach of the two (wires = min tier). Recompute on build, upgrade completion and demolish. Edge id `e-<a>-<b>` with ids sorted. Capacity = wires × `mwPerWire`.
5. **Flow**: Dinic max flow each tick. Super-source → sources (available MW), undirected edges with capacity, factories → super-sink (demand). Merit order: run with renewables (+ battery discharge) first, then add gas capacity on the same residual graph for what is still missing. Only gas actually used burns fuel and emits CO₂. Battery (level 5): charges from renewable output left unused, discharges into deficit, round trip from balance. Deterministic tie-breaking (sorted ids).
6. **Economy and events** (fire `objectiveMet` once per objective, when it is met and can no longer change, usually at level end; `progress` of a cap objective is the headroom left): revenue, penalties, fuel, cash, totals, objectives (all types in `ObjectiveDef`, with `final` when a cap is already broken), stars at the end, every `GameEvent` exactly once when it happens. Bankrupt: cash ≤ 0 → gas off, builds rejected with no-cash.
7. **`debriefFacts()`**: keep penalty € per day-hour and unpowered ticks per factory internally.
8. **`clone()`**: independent deep copy, fast. **Seeded PRNG** only (mulberry32 from `level.seed`); no `Math.random`, no `Date`.
9. **`createGameController`**: like `StubController` in `contracts/mocks/stubs.ts`, `msPerDayAt1x` from balance.
10. **Bots** (`sim/bots/balance.ts`, `npm run balance`, `--strict` exits 1 on a missed target). Greedy bot: cheapest allowed source near each unpowered factory plus a straight chain of tier-1 towers, never upgrades. Planner bot, competent from the start: reuse towers already in reach of a factory (or chain from the nearest tower that reaches a source); upgrade the towers on the path until their wires carry the factory's peak; solar for day factories, gas or wind for allday/evening ones; build about 11 game hours ahead of scheduled factories; upgrade towers on edges that stay saturated; keep €1,000 plus 3 hours of gas fuel in reserve. Print per level: bot, stars, which objectives were met, operating profit, supply ratio. The numbers in `content/` were already tuned against such bots (greedy ★, planner ★★ on every level); re-check, and only tune if a target is missed.

## Done when

- `npx vitest run sim` green with tests for: max flow on small graphs, line capacity = min wires, solar 0 at night, penalty maths, gas only for the deficit, bankrupt gas off, determinism (same seed and actions → same totals), clone independence.
- One tick of level 5 with 20 objects < 1 ms; 2 × 192 ticks on a clone < 100 ms.
- `npm run balance` prints the table.
- `npx tsc --noEmit -p .` clean for `sim/`.
