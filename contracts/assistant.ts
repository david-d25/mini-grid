// Assistant contracts: HTTP API, client tool loop, mascot component. FROZEN before the timer.

import type { Command, Id, Vec } from './state';

// ---------- HTTP API: POST /minigrid/api/assistant ----------

export interface CompactState {
  level: string;
  day: number;
  time: string; // "18:45"
  cash: number;
  priceEurPerMWh: number;
  weather: { cloud: string; wind: string };
  forecast: { inHours: number; cloud?: string; wind?: string }[];
  factories: { id: Id; name: string; pos: Vec; profile: string; demandMW: number; deliveredMW: number; unpoweredHours: number }[];
  /** Objects under construction have building: true and produce nothing yet. */
  sources: { id: Id; kind: string; tier: number; pos: Vec; outputMW: number; availableMW: number; building?: true }[];
  towers: { id: Id; tier: number; pos: Vec; building?: true }[];
  saturatedEdges: { id: Id; between: [Id, Id]; capacityMW: number }[];
  totals: { operatingProfitEur: number; supplyRatio: number; co2t: number; blackoutHours: number };
  objectives: { label: string; met: boolean; value: number }[];
  /** Build kinds allowed on this level, and the highest tier. */
  allowed: string[];
  maxTier: number;
  /** Object the player has selected, if any ("what if I upgrade this?"). */
  selected?: Id;
  /**
   * Buildable spots found by code (see BuildSite), so the model never guesses coordinates or terrain.
   * Up to 3 per allowed source kind, best first.
   */
  sites: BuildSite[];
  /** The player's build ghost, if they are placing something right now ("what if I build here?"). */
  ghost?: { kind: string; pos: Vec; ok: boolean; reason?: string };
}

/**
 * A good place for a new source, computed by the client: a 32-unit scan of SAFE_AREA where
 * sim.preview(build) is ok (or fails only for cash), at least 64 apart. Score = factor, doubled when the
 * site links to the grid at once; ties broken by distance to the nearest unpowered factory.
 */
export interface BuildSite {
  kind: 'solar' | 'wind' | 'gas' | 'battery';
  pos: Vec;
  /** cellFactor for solar/wind (0.7–1.3: hill, coast, forest edge); 1 for gas and battery. */
  factor: number;
  /** Ids it would link to immediately (preview.newEdges). Empty: it also needs a tower. */
  connectsTo: Id[];
  cost: number;
}

export interface SimMetrics {
  operatingProfitEur: number;
  supplyRatio: number;
  co2t: number;
  blackoutHours: number;
  saturatedEdgeHours: number;
  cashEnd: number;
}

/**
 * What the client returns for one simulate call. The client runs the same hours twice on sim.clone():
 * once as is (baseline) and once with the actions applied at the start. Deltas are computed by code,
 * so the model never does arithmetic.
 */
export interface SimulateResult {
  hours: number;
  /** Price of the accepted actions: builds and upgrades from sim.preview().cost, demolish refunds negative. */
  costEur: number;
  baseline: SimMetrics;
  withActions: SimMetrics;
  /** withActions minus baseline. */
  delta: SimMetrics;
  /** Actions the sim rejected (with reason). They were skipped; the model must not claim they worked. */
  rejected: { action: Command; reason: string }[];
}

export interface DebriefFacts {
  level: string;
  /** Build kinds this level allows, so the advice stays possible. */
  allowed: string[];
  stars: 0 | 1 | 2 | 3;
  objectives: { label: string; met: boolean; value: number }[];
  worstHour: { day: number; hour: number; lostEur: number };
  worstFactory: { name: string; unpoweredHours: number } | null;
  lostToPenaltiesEur: number;
  wastedMWh: number;
  gasShare: number;
  saturatedEdgeHours: number;
}

export type AssistantRequest =
  | {
      mode: 'chat';
      messages: { role: 'user' | 'assistant'; content: string }[];
      snapshot: CompactState;
      /** Results of the previous response's tool calls, in the same order. */
      toolResults?: { callId: string; result: SimulateResult }[];
      /** Opaque token from the previous 'toolCalls' response, to continue the same turn. */
      continuation?: string;
    }
  | { mode: 'debrief'; facts: DebriefFacts };

export type AssistantResponse =
  | { type: 'text'; text: string; mood?: 'neutral' | 'smug' | 'worried'; highlight?: Id[] }
  | {
      type: 'toolCalls';
      calls: { callId: string; name: 'simulate'; args: { actions: Command[]; hours: number } }[];
      continuation: string;
    }
  | { type: 'error'; code: 'rate_limited' | 'timeout' | 'upstream' | 'bad_request'; retryAfterSec?: number };

/** Client keeps tool rounds per user question at or below this. */
export const MAX_TOOL_ROUNDS = 3;
/** Max hours a single simulate call may run. */
export const MAX_SIM_HOURS = 48;
export const MAX_INPUT_CHARS = 300;
export const CLIENT_TIMEOUT_MS = 8000;
/** Client sends at most this many previous messages (the backend trims too). */
export const MAX_HISTORY_MESSAGES = 8;

// ---------- Mascot component (assistant/avatar) ----------

export type MascotState = 'idle' | 'attention' | 'thinking';
// Later, if time allows: 'talking' | 'laughing' | 'panic' | 'asleep'

export interface Mascot {
  setState(s: MascotState): void;
  /** Point to look at in the mascot canvas's page coordinates; null = look into the distance. */
  lookAt(p: Vec | null): void;
  /**
   * Point at something (page coordinates): the mascot turns its body toward it, looks at it and stretches the
   * arm on that side toward it, in any direction. null = arms back to rest. Takes priority over lookAt.
   */
  pointAt(p: Vec | null): void;
  /** Called by the host every animation frame. */
  frame(nowSec: number): void;
  /** Mood tints the eyes' shape slightly; optional. */
  setMood(m: 'neutral' | 'smug' | 'worried'): void;
  destroy(): void;
}

export type CreateMascot = (canvas: HTMLCanvasElement) => Mascot;

// ---------- Phrase bank (content/phrases.json) ----------

export type PhraseEvent =
  | 'levelStart'
  | 'firstBuild'
  | 'factoryPowered'
  | 'blackout'
  | 'edgeSaturated'
  | 'cashLow'
  | 'bankrupt'
  | 'weatherChanged'
  | 'starEarned'
  | 'idle60s'
  | 'mascotClicked'
  | 'manyGasPlants'
  | 'assistantAsleep';

/** Placeholders: {factory} (factory display name), {count}, {cloud}, {wind} (see WEATHER_WORDS). */
export type PhraseBank = Record<PhraseEvent, string[]>;

/** Display words substituted for {cloud} and {wind}. */
export const WEATHER_WORDS = {
  cloud: { clear: 'clear', cloudy: 'cloudy', overcast: 'overcast' },
  wind: { calm: 'calm', breeze: 'light', windy: 'strong', strong: 'gale-force' },
} as const;

/** manyGasPlants fires when the player's gas plant count reaches this, and again at each further plant. */
export const MANY_GAS_PLANTS = 3;
/** Minimum real seconds between two event reactions. */
export const REACTION_COOLDOWN_SEC = 45;
