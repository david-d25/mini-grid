# Lead

You are the lead of a 30-minute build of Mini Grid. Read `CLAUDE.md`, then skim `docs/design.md` and `contracts/`. Everything is designed; your job is scaffold, four parallel workers, integration, push. A smaller game that works beats a bigger one that does not.

## Time box

Run `date` first and keep track against it. Targets: scaffold done by minute 3; workers get 15 minutes; at minute 18 tell any worker still running to commit what works now and report; integration and checks by minute 25; push by minute 30 even if polish remains (list it in `STATUS.md`). Report how long each phase took.

## 1. Scaffold (minutes 0–3)

1. `npm ci` (dependencies are already in `package.json`).
2. `vite.config.ts` (import `defineConfig` from `vitest/config`): `base: '/minigrid/'`, `plugins: [vue()]`, `server.proxy: { '/minigrid/api': 'http://localhost:8080' }`, `test.include` for `sim/`, `assistant/`, `server/`, `render/`, `ui/` `**/*.test.ts`.
3. `tsconfig.json`: strict, `moduleResolution: Bundler`, `resolveJsonModule`, `isolatedModules`, `lib` ES2023 + DOM, `types: ['vite/client', 'node']`, `skipLibCheck`, include everything but `dist*` and `node_modules`. `src/env.d.ts` declaring `*.vue`.
4. `index.html` (title "Mini Grid", `<div id="app">`), `src/main.ts` mounting `ui/App.vue`.
5. Stubs over `contracts/mocks`, a few lines each:
   - `sim/index.ts`: `createSim = () => new MockSim()`, `createGameController = (s, b) => new StubController(s, b)`
   - `render/index.ts`: `createWorldRenderer = (canvas) => createStubRenderer(canvas)`
   - `assistant/avatar/index.ts`: `createMascot = createStubMascot`
   - `assistant/chat/index.ts` + `AssistantDock.vue` (stub mascot in a 140×160 canvas at bottom right, shows `tour.text`), `fetchDebrief` returning a canned line
   - `ui/App.vue`: Play button opening level 1 through the stubs with a `position: relative` game root
   - `server/main.ts`: `node:http` on `PORT ?? 8080`, `POST /minigrid/api/assistant` → `mockAssistant(body)`
6. `playwright.config.ts` (`channel: 'chrome'`, `testDir: 'tests'`, `webServer` = `vite build && vite preview --port 4173`, baseURL `/minigrid/`) and `tests/smoke.spec.ts`: open `./?mock`, Play, First Light, click through the tour with Enter where it waits for a click, place a solar farm when the toolbar shows, screenshot, assert no console errors.
7. `.env`: if missing, ask the human to put `ANTHROPIC_API_KEY` there; add `SESSION_SECRET=$(openssl rand -hex 32)` if missing. Never print it.
8. `npm run dev` shows the stub level; commit "Scaffold".

## 2. Workers (minute 3)

Make one git worktree per worker and link `node_modules` (built-in agent isolation may be unavailable):

```sh
for n in sim canvas ui assistant; do git worktree add -b w/$n ../wt/$n HEAD && ln -s "$PWD/node_modules" ../wt/$n/node_modules; done
```

Spawn all four in ONE message, in the background. Each prompt: "You are the <Name> worker of Mini Grid. Your worktree is <abs path>/wt/<n> (branch w/<n>, node_modules linked). Work only there: absolute paths or `cd` into it in every command. Read CLAUDE.md and prompts/<n>.md and do the task. Dev server port <port>. About 15 minutes; core first. No sub-agents. Do not edit STATUS.md or QUESTIONS.md; put questions and status in your final report. Commit on w/<n> with message '<Name>: <summary>' and a body ending with exactly one trailer: Co-Authored-By: Claude <Model> 5.5 <noreply@anthropic.com>. Do not push."

| Worker | Prompt | Model | Port |
| --- | --- | --- | --- |
| Sim | `prompts/sim.md` | opus | — |
| UI | `prompts/ui.md` | opus | 5175 |
| Assistant (chat + server) | `prompts/assistant.md` | opus | 5177, server 8081; may symlink the main `.env` |
| Canvas (world + mascot) | `prompts/canvas.md` | sonnet | 5174 |

## 3. While they work

Answer questions only if a worker reports being blocked. Keep your own context small: do not read worker files until merging.

## 4. Integrate (as workers finish)

Merge each branch as it lands, in any order (folders do not overlap): `git merge --no-ff w/<n>`, then `npx vue-tsc --noEmit && npx vitest run`. Conflicts in configs are yours. When all four are in: `npm run validate:content && npm run build && npm run smoke`, add `dist-server` to `.gitignore` if not there. Then play it with a script in the system Chrome against `npm run server` with the real key: the full level 1 tour to the end, build, hover a factory, pause menu, ask the mascot one "what if". Look at the screenshots.

## 5. Fix and push

Fix only what breaks the core loop, the tour, hover feedback, the pause menu or the assistant round trip. Use the cut list in `docs/design.md` if needed. Write `STATUS.md` (three lines per worker), commit, push to `main`. Report what works and what was cut, with the time each phase took.
