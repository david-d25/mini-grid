# Mini Grid

Browser energy puzzle game (Mini Metro-like) with an LLM mascot. Design: `docs/design.md`. Where the doc and code differ, `contracts/` and `content/` win.

## Stack

Vite + TypeScript (strict) + Vue 3 for UI; Canvas 2D for the world and the mascot; Vitest; one Playwright smoke test; a dependency-free Node server in `server/`. Served under the base path `/minigrid/`; the API is `/minigrid/api/*`.

## Commands

| Command | What |
| --- | --- |
| `npm run dev` | Vite dev server; proxies `/minigrid/api` to `localhost:8080` |
| `npm run server` | Assistant server on :8080, reads `.env` if present; without `ANTHROPIC_API_KEY` it answers from the mock |
| `npm run build` | Client to `dist/`, server bundle to `dist-server/` |
| `npm test` | Vitest |
| `npm run balance` | Balance bots, prints a table per level |
| `npm run smoke` | Playwright: loads level 1, screenshot |
| `npm run check:contracts` | Typecheck contracts, shared code, content, scripts |
| `npm run validate:content` | Validate levels, balance and phrases |
| `npm run eval:assistant` | Assistant behaviour evals against the real model (needs `.env`) |

## Seeing your work

Playwright's browser downloads are blocked here; use the system Chrome: `chromium.launch({ channel: 'chrome' })` in a short script, or `npm run smoke`. Look at your screenshots before saying something looks right.

## Folders and owners

| Folder | Owner | Notes |
| --- | --- | --- |
| `contracts/` | lead | **Frozen.** Types, theme, mocks, stubs, module entry points (`modules.ts`) |
| `shared/assistant/` | lead | **Frozen.** Prompt building and parsing, shared by server and evals |
| `content/` | lead; sim worker may tune numbers | Levels, balance, phrases, style guide, assistant prompt and evals |
| `sim/` | sim worker | Pure TS, no DOM. `sim/bots/` for balance bots |
| `ui/` | UI worker | Vue app shell, screens, HUD, tools, inspector, guided tour |
| `assistant/chat/`, `server/` | assistant worker | `AssistantDock.vue` (flying mascot, bubble, chat), simulate tool loop, reactions; HTTP server and assistant endpoint |
| `render/`, `assistant/avatar/` | canvas worker | World renderer and mascot, Canvas 2D, no Vue |
| `src/`, `index.html`, configs, `package.json`, `tests/` | lead | |
| `deployment/`, `.github/`, `Dockerfile` | lead | |

## Rules

- Write only in the folders you own. Need a change elsewhere (a contract, a dependency, a script)? Write it in `QUESTIONS.md` and carry on with the most reasonable reading.
- Import other modules only through their index file (`sim/index.ts`, `render/index.ts`, `assistant/avatar/index.ts`, `assistant/chat/index.ts`), as typed in `contracts/modules.ts`.
- Numbers live in `content/balance.json`, colours in `contracts/theme.ts`. Never hard-code either.
- UI text in English. Every action reachable with the mouse; hotkeys are shortcuts only. Every interactive thing reacts to hover.
- The sim is deterministic: no `Math.random`, no `Date` inside `sim/`.
- Secrets: `ANTHROPIC_API_KEY` and `SESSION_SECRET` only in `.env` (git-ignored) and the server's environment. Never in code, logs or the client.
- When you finish: run your "done when" check, then add 3 lines to `STATUS.md` (what works, what does not, what the lead must do).
