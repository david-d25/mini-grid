// Shared game types. FROZEN before the timer: only the lead changes this file,
// and every change is announced in CHANGES.md.

export type Id = string;
export type Vec = { x: number; y: number };
export type Tier = 1 | 2 | 3;

export type SourceKind = 'solar' | 'wind' | 'gas' | 'battery';
export type BuildKind = 'tower' | SourceKind;
export type Profile = 'day' | 'allday' | 'evening';
export type FactorySize = 'S' | 'M' | 'L';

export type Cloud = 'clear' | 'cloudy' | 'overcast';
export type Wind = 'calm' | 'breeze' | 'windy' | 'strong';

export interface Construction {
  kind: 'build' | 'upgrade';
  ticksLeft: number;
  ticksTotal: number;
}

export interface Tower {
  id: Id;
  pos: Vec;
  tier: Tier;
  build?: Construction; // while upgrading, the tower keeps working at its old tier
}

export interface Source {
  id: Id;
  kind: SourceKind;
  pos: Vec;
  tier: Tier;
  /** Power the source can give this tick, after sun/cloud/wind and cell factors. */
  availableMW: number;
  /** Power actually delivered into the grid this tick (gas: only what was dispatched). */
  outputMW: number;
  /** Battery only: stored energy. */
  storedMWh?: number;
  build?: Construction;
}

export interface Factory {
  id: Id;
  /** Display name from the level file, e.g. "Brickworks". */
  name: string;
  pos: Vec;
  size: FactorySize;
  profile: Profile;
  demandMW: number;
  deliveredMW: number;
  /** Consecutive ticks with delivered < 90% of demand. 0 when powered. */
  unpoweredTicks: number;
}

export interface Edge {
  id: Id;
  a: Id; // node ids: tower, source or factory
  b: Id;
  wires: 1 | 2 | 3;
  capacityMW: number;
  /** Absolute flow, MW. */
  flowMW: number;
  /** Consecutive ticks at 100% load. 0 when not saturated. */
  saturatedTicks: number;
}

export interface Weather {
  cloud: Cloud;
  wind: Wind;
  /** 0..1, sun height factor for the current tick (0 at night). */
  sun: number;
}

export interface ForecastMark {
  tick: number;
  cloud?: Cloud;
  wind?: Wind;
}

export interface ObjectiveProgress {
  id: string;
  label: string;
  /** 0..1 progress towards the target, for the HUD bar. */
  progress: number;
  /** Current value in the objective's own unit, for the tooltip. */
  value: number;
  met: boolean;
  /** True once the objective can no longer change (e.g. a cap already exceeded). */
  final: boolean;
}

export interface Totals {
  revenueEur: number;
  fuelEur: number;
  penaltyEur: number;
  /** revenue - fuel - penalties; construction spending is NOT included. */
  operatingProfitEur: number;
  deliveredMWh: number;
  demandMWh: number;
  co2t: number;
  /** Hours in which at least one factory got < 90% of its demand. */
  blackoutHours: number;
  /** Sum over edges of hours spent at 100% load. */
  saturatedEdgeHours: number;
  gasUsedMWh: number;
}

export interface GameState {
  levelId: string;
  /** Ticks since level start. 1 tick = 15 game minutes. */
  tick: number;
  /** 1-based day number. */
  day: number;
  /** Minutes since midnight, 0..1439. */
  minuteOfDay: number;
  ticksTotal: number;
  cash: number;
  priceEurPerMWh: number;
  towers: Tower[];
  sources: Source[];
  factories: Factory[];
  edges: Edge[];
  weather: Weather;
  /** Scripted weather changes in the next 48 game hours. */
  forecast: ForecastMark[];
  totals: Totals;
  objectives: ObjectiveProgress[];
  status: 'running' | 'ended';
  stars: 0 | 1 | 2 | 3;
}

export type Command =
  | { t: 'build'; kind: BuildKind; pos: Vec }
  | { t: 'upgrade'; id: Id }
  | { t: 'demolish'; id: Id };

export type RejectReason =
  | 'not-buildable'   // water, forest, city, outside the map
  | 'occupied'        // collides with another object
  | 'no-cash'
  | 'max-tier'
  | 'busy'            // already under construction
  | 'not-allowed'     // this build kind is locked on this level
  | 'unknown-id';

export interface Preview {
  ok: boolean;
  reason?: RejectReason;
  /** Human-readable reason for the ghost tooltip, e.g. "Can't build on water". */
  message?: string;
  cost: number;
  buildHours: number;
  /** Snapped position actually used. */
  pos: Vec;
  /** Reach radius in world units (towers only). */
  reach?: number;
  /** Wires the build would create: pairs of node ids, the new node is 'new'. */
  newEdges: [Id, Id][];
  /** Demolish only: refund amount. */
  refund?: number;
}

export type ApplyResult = { ok: true; id: Id } | { ok: false; reason: RejectReason; message: string };

export type GameEvent =
  | { t: 'factoryArrived'; id: Id }
  | { t: 'factoryPowered'; id: Id }
  | { t: 'blackout'; id: Id }            // a factory just crossed 1 game hour unpowered
  | { t: 'edgeSaturated'; id: Id }       // an edge just hit 100%
  | { t: 'weatherChanged'; weather: Weather }
  | { t: 'cashLow' }                     // cash fell below the cheapest build
  | { t: 'bankrupt' }                    // cash <= 0
  | { t: 'buildDone'; id: Id }
  | { t: 'objectiveMet'; id: string }
  | { t: 'dayStarted'; day: number }
  | { t: 'levelEnded'; stars: 0 | 1 | 2 | 3 };

export interface Sim {
  load(level: import('./level').LevelDef, balance: import('./balance').Balance, seed?: number): void;
  /** Validity, cost and wires for the build ghost. Never changes state. */
  preview(cmd: Command): Preview;
  apply(cmd: Command): ApplyResult;
  /** Advance one tick (15 game minutes). Returns the events of that tick. */
  tick(): GameEvent[];
  state(): Readonly<GameState>;
  /** Solar or wind factor of the cell under a point, 0.7..1.3; 0 if not buildable. */
  cellFactor(kind: 'solar' | 'wind', pos: Vec): number;
  /** Deep copy for bots and the what-if tool. */
  clone(): Sim;
  /** Facts for the end-of-level debrief, computed by code (the sim keeps per-hour losses). */
  debriefFacts(): import('./assistant').DebriefFacts;
}

/** Real-time wrapper around Sim used by the UI. Owned by the sim agent (sim/controller.ts). */
export interface GameController {
  readonly sim: Sim;
  speed(): 0 | 1 | 2 | 4;
  setSpeed(s: 0 | 1 | 2 | 4): void;
  /** Call every animation frame. Runs as many ticks as real time allows. */
  update(nowMs: number): GameEvent[];
  /** 0..1 position between the last tick and the next, for smooth rendering. */
  alpha(): number;
  onEvent(listener: (e: GameEvent) => void): () => void;
}
