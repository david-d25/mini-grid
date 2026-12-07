# Mini Grid

A small browser game about running a power grid, in the spirit of Mini Metro: build solar, wind and gas, string towers to the factories, and keep the lights on through night, clouds and the evening price peak. A mascot, the Chief Optimisation Officer, answers "what if" questions by running the game's own simulator.

Live: https://davids-digital.space/minigrid/

## How it is built

Planned first, built fast:

1. **Design phase.** `docs/design.md`, typed contracts in `contracts/`, levels and balance in `content/`, the assistant's prompt with an eval set in `content/assistant/`, and one prompt per coding agent in `prompts/`.
2. **Build.** About 25 minutes with Claude Code: a lead agent and six parallel workers (sim, world renderer, UI, mascot, chat, backend), each owning one folder and building against frozen contracts and mocks, then integration.

The assistant never does what plain code can: the game marks problems itself, and every number the mascot says comes from the simulator (`simulate` runs the state forward twice, with and without the change, and code computes the difference).

See `CLAUDE.md` for commands and folder ownership.
