// Contract between the world renderer and anything that draws objects. FROZEN before the timer.

import type { Tier, Vec } from './state';

export interface DrawArgs {
  ctx: CanvasRenderingContext2D;
  /** Base point of the object (bottom centre of its footprint), in canvas pixels. */
  at: Vec;
  /** Seconds since start, for idle animation. */
  t: number;
  /** 0 = day, 1 = full night. */
  night: number;
  /** 0..1 wind strength, for sway and rotor speed. */
  wind: number;
  hover: boolean;
  selected: boolean;
  /** Draw as a semi-transparent build ghost; invalid = red tint. */
  ghost?: 'valid' | 'invalid';
}

export interface Sprite<S> {
  /** Footprint in world units, centred on `at` horizontally, extending up from `at`. */
  footprint: { w: number; h: number };
  /** Visual height above the base point, for hit testing and y-sorting overlap. */
  height: number;
  draw(a: DrawArgs, s: S): void;
}

/**
 * Insulator points relative to the tower base point, one per wire.
 * Wire i of an edge runs from TOWER_ATTACH[tierA][i] to TOWER_ATTACH[tierB][i]
 * for i < edge.wires, with an 8% sag.
 */
export const TOWER_ATTACH: Record<Tier, Vec[]> = {
  1: [{ x: 0, y: -40 }],
  2: [{ x: -6, y: -56 }, { x: 6, y: -56 }],
  3: [{ x: -14, y: -80 }, { x: 0, y: -86 }, { x: 14, y: -80 }],
};

/** Single wire terminal of sources and factories, relative to their base point. All wires of an edge end here. */
export const TERMINAL: Record<'solar' | 'wind' | 'gas' | 'battery' | 'factory', Vec> = {
  solar: { x: 0, y: -14 },
  wind: { x: 0, y: -18 },
  gas: { x: 0, y: -24 },
  battery: { x: 0, y: -16 },
  factory: { x: 0, y: -30 },
};

export const WIRE_SAG = 0.08;
/** Invisible hit area around a wire for hover, in pixels. */
export const WIRE_HIT_PX = 9;
