// Level file format: content/levels/<n>.json. FROZEN before the timer.

import type { BuildKind, Cloud, FactorySize, Profile, SourceKind, Tier, Vec, Wind } from './state';

/** World is 1280 x 720 units. The HUD covers y < 112 and y > 620: keep objects inside SAFE_AREA. */
export const WORLD = { w: 1280, h: 720 } as const;
export const SAFE_AREA = { x0: 24, y0: 112, x1: 1256, y1: 620 } as const;
export const GRID = 16; // snap step and occupancy cell size

export type TerrainType =
  | 'water'   // not buildable; cells within 48 units of water count as coast (wind x1.3)
  | 'forest'  // not buildable; cells within 32 units of forest: wind x0.8
  | 'city'    // not buildable
  | 'hill'    // buildable; wind x1.2, solar x1.1
  | 'field'   // buildable, decoration
  | 'road';   // buildable, decoration (polyline drawn with width 10)

export interface TerrainShape {
  type: TerrainType;
  /** Closed polygon in world units (for 'road': an open polyline). */
  points: [number, number][];
}

export interface FactoryDef {
  id: string;
  pos: Vec;
  size: FactorySize;
  profile: Profile;
  /** Tick (since level start) when the factory appears. 0 = present at start. */
  arrivesAtTick: number;
  /** Short display name, e.g. "Brickworks". */
  name: string;
}

export interface PrebuiltDef {
  id: string;
  kind: 'tower' | SourceKind;
  pos: Vec;
  tier: Tier;
}

export interface WeatherChange {
  tick: number;
  cloud?: Cloud;
  wind?: Wind;
}

export type ObjectiveDef =
  | { id: string; type: 'supplyRatio'; min: number; fromDay?: number; toDay?: number; label: string }
  | { id: string; type: 'operatingProfit'; min: number; label: string }
  | { id: string; type: 'co2Max'; max: number; label: string }
  | { id: string; type: 'maxContinuousUnpoweredHours'; max: number; label: string }
  | { id: string; type: 'blackoutHoursMax'; max: number; fromDay?: number; toDay?: number; label: string }
  | { id: string; type: 'saturatedEdgeHoursMax'; max: number; label: string }
  | { id: string; type: 'noGas'; label: string };

/** HUD parts a guided tour reveals one by one. A level with a tutorial starts with none of them. */
export type HudPart = 'toolbar' | 'cash' | 'balance' | 'clock' | 'speed' | 'forecast' | 'objectives' | 'menu';
export const HUD_PARTS: HudPart[] = ['toolbar', 'cash', 'balance', 'clock', 'speed', 'forecast', 'objectives', 'menu'];

/**
 * One step of the guided tour. The mascot flies to `focus`, points at it and says `text`;
 * nothing else on screen competes for attention.
 */
export interface TutorialStep {
  id: string;
  /** One or two short sentences said by the mascot. **Double asterisks** mark key words in bold. */
  text: string;
  /** Where the mascot flies and points: a UI element (data-ui id), a world position, or home (its corner). */
  focus: { ui: string } | { world: Vec } | { home: true };
  /** HUD parts that appear at this step and stay. */
  reveal?: HudPart[];
  /** Game speed while this step runs. Default 0: the world waits while the mascot talks. */
  speed?: 0 | 1 | 2 | 4;
  /** The step completes when this happens. */
  waitFor:
    | { click: true } // "Click to continue" in the bubble, or Enter
    | { tool: BuildKind } // the player picks this tool
    | { command: 'build'; kind: BuildKind }
    | { connected: true } // every arrived factory is linked to some source through the edges
    | { event: 'factoryPowered' }
    | { speedAtLeast: 1 | 2 | 4 }
    | { ticks: number };
}

export interface LevelDef {
  id: string;
  number: 1 | 2 | 3 | 4 | 5;
  name: string;
  /** One-line description for the level card. */
  blurb: string;
  days: number;
  /** Minute of day at tick 0 (e.g. 420 = 07:00). */
  startMinute: number;
  startCash: number;
  seed: number;
  /** Build kinds available on this level; upgrades are always allowed for built kinds. */
  allowed: BuildKind[];
  /** Highest tier the player may upgrade to on this level. */
  maxTier: Tier;
  terrain: TerrainShape[];
  factories: FactoryDef[];
  prebuilt: PrebuiltDef[];
  /** Initial weather at tick 0 is the first entry (tick 0). */
  weather: WeatherChange[];
  objectives: [ObjectiveDef, ObjectiveDef, ObjectiveDef];
  tutorial?: TutorialStep[];
}
