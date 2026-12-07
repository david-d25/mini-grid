// What each worker's folder exports from its index file. The lead's scaffold creates a stub for each
// (backed by contracts/mocks) before the workers start; each worker replaces only its own stub.
// FROZEN before the timer.

import type { Balance } from './balance';
import type { CreateMascot, DebriefFacts } from './assistant';
import type { LevelDef } from './level';
import type { CreateWorldRenderer } from './render';
import type { GameController, Id, Sim, Vec } from './state';

/** sim/index.ts */
export interface SimModule {
  createSim(): Sim;
  /** Real-time wrapper: runs ticks for the current speed from requestAnimationFrame time. */
  createGameController(sim: Sim, balance: Balance): GameController;
}

/** render/index.ts */
export interface RenderModule {
  createWorldRenderer: CreateWorldRenderer;
}

/** assistant/avatar/index.ts */
export interface AvatarModule {
  createMascot: CreateMascot;
}

/**
 * assistant/chat/index.ts exports `AssistantDock` (a Vue component, assistant/chat/AssistantDock.vue)
 * and `fetchDebrief`. The dock sits in the bottom-right corner of the game screen: mascot canvas,
 * speech bubble, chat panel on click, event reactions from the phrase bank, the simulate tool loop.
 */
export interface AssistantDockProps {
  controller: GameController;
  level: LevelDef;
  /** Id of the object selected in the UI, sent with the snapshot. */
  selected: Id | null;
  /** The guided-tour step on screen, or null. While set, the mascot flies next to `tour.target` and points at it. */
  tour: TourView | null;
  /** The build ghost while the player is placing something (from ViewState.ghost), for "what if I build here?". */
  ghost: { kind: string; pos: Vec; ok: boolean; reason?: string } | null;
}

export interface AssistantDockEmits {
  /** The assistant talks about these objects: the UI puts them in ViewState.highlight for a few seconds. */
  highlight: [ids: Id[]];
  /** The player clicked "Continue" on a tour step with `continue: true`. */
  tourNext: [];
}

export interface TourView {
  /** Changes with every step (the step id). */
  key: string;
  /** The line, with **bold** key words. */
  text: string;
  /** Point to fly to and point at, in CSS px of the game screen (the dock's offset parent). null = home corner. */
  target: Vec | null;
  /** Show "Click to continue" in the bubble and emit tourNext when clicked. */
  continue: boolean;
}

export interface ChatModule {
  /** End-screen debrief. Never throws: on any failure resolves to a canned line from the phrase bank. */
  fetchDebrief(facts: DebriefFacts): Promise<{ text: string; mood: 'neutral' | 'smug' | 'worried' }>;
}
