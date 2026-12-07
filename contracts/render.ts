// Contract between the UI (input, state) and the world renderer (drawing, picking). FROZEN before the timer.

import type { BuildKind, GameState, Id, Preview, Vec } from './state';
import type { LevelDef } from './level';

export type Pick =
  | { kind: 'tower' | 'source' | 'factory'; id: Id }
  | { kind: 'edge'; id: Id };

export interface ViewState {
  hover: Pick | null;
  selected: Pick | null;
  /** Build ghost following the cursor, from sim.preview(). */
  ghost: { kind: BuildKind; preview: Preview } | null;
  /** Soft heat map of the cell factor while placing a source. */
  overlay: 'solar' | 'wind' | null;
  /** Ids outlined because the assistant talks about them. */
  highlight: Id[];
  /** Tutorial arrow target in world units, if any. */
  arrowAt: Vec | null;
}

export interface WorldRenderer {
  /** Static terrain is pre-rendered once per level. */
  setLevel(level: LevelDef): void;
  /** Draw one frame. alpha = 0..1 between ticks (GameController.alpha()). */
  render(state: Readonly<GameState>, alpha: number, view: ViewState, nowSec: number): void;
  /** Topmost thing under a canvas point (objects before edges). */
  pick(screen: Vec): Pick | null;
  /** Canvas pixels -> world units (handles devicePixelRatio and letterboxing). */
  toWorld(screen: Vec): Vec;
  toScreen(world: Vec): Vec;
  resize(widthPx: number, heightPx: number): void;
  destroy(): void;
}

export type CreateWorldRenderer = (
  canvas: HTMLCanvasElement,
  cellFactor: (kind: 'solar' | 'wind', pos: Vec) => number,
) => WorldRenderer;
