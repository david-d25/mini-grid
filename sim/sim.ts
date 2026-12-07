// The real simulation behind contracts/state.ts. Pure and deterministic: no DOM, no Math.random, no Date.

import type { Balance, TierSpec } from '../contracts/balance';
import type { DebriefFacts } from '../contracts/assistant';
import { GRID, type LevelDef, type ObjectiveDef } from '../contracts/level';
import type {
  ApplyResult, BuildKind, Command, Edge, Factory, GameEvent, GameState, Id, Preview, RejectReason, Sim, Source,
  Tier, Tower, Vec,
} from '../contracts/state';
import { FlowGraph } from './flow';
import { mulberry32 } from './rng';
import { TerrainMap } from './terrain';

const MIN_GAP = 48;
const FORECAST_TICKS = 192;
const H = 0.25; // hours per tick

const snap = (p: Vec): Vec => ({ x: Math.round(p.x / GRID) * GRID, y: Math.round(p.y / GRID) * GRID });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const edgeId = (a: Id, b: Id) => (a < b ? `e-${a}-${b}` : `e-${b}-${a}`);
const byId = (a: { id: Id }, b: { id: Id }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const MESSAGES: Record<RejectReason, string> = {
  'not-buildable': "Can't build here",
  occupied: 'Too close to another object',
  'no-cash': 'Not enough cash',
  'max-tier': 'Already at max tier',
  busy: 'Under construction',
  'not-allowed': 'Not available on this level',
  'unknown-id': 'Unknown object',
};

/** Internal data that is not part of GameState but must be cloned. */
interface Internal {
  nextId: number;
  /** Tower-to-tower links, chosen at placement, as sorted [a, b] pairs. */
  links: [Id, Id][];
  dayDelivered: number[];
  dayDemand: number[];
  dayBlackout: number[];
  maxUnpoweredTicks: number;
  firedObjectives: string[];
  wasPowered: Record<Id, boolean>;
  lossByHour: Record<string, number>;
  unpoweredTotal: Record<Id, number>;
  wastedMWh: number;
  rngState: number;
}

export class RealSim implements Sim {
  private s!: GameState;
  private level!: LevelDef;
  private bal!: Balance;
  private terrain!: TerrainMap;
  private x!: Internal;

  load(level: LevelDef, balance: Balance, seed?: number): void {
    this.level = level;
    this.bal = balance;
    this.terrain = new TerrainMap(level, balance);
    const w0 = level.weather[0];
    this.x = {
      nextId: 1, links: [], dayDelivered: [], dayDemand: [], dayBlackout: [], maxUnpoweredTicks: 0, firedObjectives: [],
      wasPowered: {}, lossByHour: {}, unpoweredTotal: {}, wastedMWh: 0, rngState: mulberry32(seed ?? level.seed).state(),
    };
    this.s = {
      levelId: level.id,
      tick: 0,
      day: 1,
      minuteOfDay: level.startMinute,
      ticksTotal: level.days * balance.time.ticksPerDay,
      cash: level.startCash,
      priceEurPerMWh: 0,
      towers: [],
      sources: [],
      factories: [],
      edges: [],
      weather: { cloud: w0?.cloud ?? 'clear', wind: w0?.wind ?? 'breeze', sun: 0 },
      forecast: [],
      totals: {
        revenueEur: 0, fuelEur: 0, penaltyEur: 0, operatingProfitEur: 0, deliveredMWh: 0, demandMWh: 0,
        co2t: 0, blackoutHours: 0, saturatedEdgeHours: 0, gasUsedMWh: 0,
      },
      objectives: level.objectives.map((o) => ({ id: o.id, label: o.label, progress: 0, value: 0, met: false, final: false })),
      status: 'running',
      stars: 0,
    };
    for (const p of level.prebuilt) {
      if (p.kind === 'tower') {
        this.s.towers.push({ id: p.id, pos: p.pos, tier: p.tier });
        this.linkTower(p.id);
      } else {
        const src: Source = { id: p.id, kind: p.kind, pos: p.pos, tier: p.tier, availableMW: 0, outputMW: 0 };
        if (p.kind === 'battery') src.storedMWh = 0;
        this.s.sources.push(src);
      }
    }
    this.arriveFactories();
    this.updateClock();
    this.updateForecast();
    this.rebuildEdges();
    this.updateDemandAndSupply();
    this.updateObjectives(false);
  }

  // ---------- commands ----------

  preview(cmd: Command): Preview {
    const b = this.bal;
    const fail = (reason: RejectReason, base: Omit<Preview, 'ok'>, message?: string): Preview => ({
      ...base, ok: false, reason, message: message ?? MESSAGES[reason],
    });
    if (cmd.t === 'build') {
      const pos = snap(cmd.pos);
      const spec = this.tierSpec(cmd.kind, 1);
      const reach = cmd.kind === 'tower' ? b.towers.tiers[0].reach : undefined;
      const base = { cost: spec.cost, buildHours: spec.buildHours, pos, reach, newEdges: this.edgesForNew(cmd.kind, pos) };
      if (!this.level.allowed.includes(cmd.kind)) return fail('not-allowed', base);
      const cell = this.terrain.cell(pos);
      if (!cell.buildable) return fail('not-buildable', base, this.terrainMessage(pos));
      if (this.nodes().some((n) => dist(n.pos, pos) < MIN_GAP)) return fail('occupied', base);
      if (this.s.cash <= 0 || this.s.cash < spec.cost) return fail('no-cash', base);
      return { ok: true, ...base };
    }
    const obj = this.findBuilt(cmd.id);
    const zero = { cost: 0, buildHours: 0, pos: obj?.pos ?? { x: 0, y: 0 }, newEdges: [] as [Id, Id][] };
    if (!obj) {
      if (this.s.factories.some((f) => f.id === cmd.id)) return fail('not-allowed', zero, "Factories can't be changed");
      return fail('unknown-id', zero);
    }
    if (cmd.t === 'demolish') {
      return { ok: true, ...zero, refund: Math.round(this.invested(obj) * b.economy.demolishRefund) };
    }
    if (obj.build) return fail('busy', zero);
    if (obj.tier >= this.level.maxTier || obj.tier >= 3) return fail('max-tier', zero);
    const kind: BuildKind = 'kind' in obj ? obj.kind : 'tower';
    const spec = this.tierSpec(kind, (obj.tier + 1) as Tier);
    const base = {
      ...zero, cost: spec.cost, buildHours: spec.buildHours,
      reach: kind === 'tower' ? this.tierSpec("tower", (obj.tier + 1) as Tier).reach : undefined,
    };
    if (this.s.cash <= 0 || this.s.cash < spec.cost) return fail('no-cash', base);
    return { ok: true, ...base };
  }

  apply(cmd: Command): ApplyResult {
    if (this.s.status === 'ended') return { ok: false, reason: 'not-allowed', message: 'The level has ended' };
    const p = this.preview(cmd);
    if (!p.ok) return { ok: false, reason: p.reason ?? 'not-allowed', message: p.message ?? 'Rejected' };
    const ticks = Math.max(1, Math.round(p.buildHours / H));
    if (cmd.t === 'build') {
      const id = this.newId(cmd.kind);
      const build = { kind: 'build' as const, ticksLeft: ticks, ticksTotal: ticks };
      if (cmd.kind === 'tower') {
        this.s.towers.push({ id, pos: p.pos, tier: 1, build });
        this.linkTower(id);
      } else {
        const src: Source = { id, kind: cmd.kind, pos: p.pos, tier: 1, availableMW: 0, outputMW: 0, build };
        if (cmd.kind === 'battery') src.storedMWh = 0;
        this.s.sources.push(src);
      }
      this.s.cash -= p.cost;
      this.rebuildEdges();
      return { ok: true, id };
    }
    if (cmd.t === 'upgrade') {
      const obj = this.findBuilt(cmd.id)!;
      obj.build = { kind: 'upgrade', ticksLeft: ticks, ticksTotal: ticks };
      this.s.cash -= p.cost;
      return { ok: true, id: cmd.id };
    }
    this.s.towers = this.s.towers.filter((t) => t.id !== cmd.id);
    this.s.sources = this.s.sources.filter((t) => t.id !== cmd.id);
    this.x.links = this.x.links.filter(([a, b]) => a !== cmd.id && b !== cmd.id);
    this.s.cash += p.refund ?? 0;
    this.rebuildEdges();
    return { ok: true, id: cmd.id };
  }

  // ---------- tick ----------

  tick(): GameEvent[] {
    const s = this.s;
    const b = this.bal;
    const ev: GameEvent[] = [];
    if (s.status === 'ended') return ev;
    const prevDay = s.day;
    s.tick += 1;
    this.updateClock();
    if (s.day !== prevDay) ev.push({ t: 'dayStarted', day: s.day });

    for (const w of this.level.weather) {
      if (w.tick === s.tick && w.tick > 0) {
        s.weather = { ...s.weather, cloud: w.cloud ?? s.weather.cloud, wind: w.wind ?? s.weather.wind };
        ev.push({ t: 'weatherChanged', weather: { ...s.weather } });
      }
    }
    this.updateForecast();
    for (const id of this.arriveFactories()) ev.push({ t: 'factoryArrived', id });

    let relink = false;
    for (const o of [...s.towers, ...s.sources].sort(byId)) {
      if (!o.build) continue;
      o.build.ticksLeft -= 1;
      if (o.build.ticksLeft <= 0) {
        if (o.build.kind === 'upgrade') {
          o.tier = Math.min(3, o.tier + 1) as Tier;
          if (!('kind' in o)) this.linkTower(o.id);
        }
        o.build = undefined;
        relink = true;
        ev.push({ t: 'buildDone', id: o.id });
      }
    }
    if (relink) this.rebuildEdges();

    this.updateDemandAndSupply();
    const r = this.runFlow();

    // Edges.
    for (const e of s.edges) {
      const sat = e.flowMW > 0 && e.flowMW >= e.capacityMW * b.thresholds.saturatedLoad - 1e-9;
      if (sat && e.saturatedTicks === 0) ev.push({ t: 'edgeSaturated', id: e.id });
      e.saturatedTicks = sat ? e.saturatedTicks + 1 : 0;
      if (sat) s.totals.saturatedEdgeHours += H;
    }

    // Factories.
    let demand = 0, delivered = 0, anyUnpowered = false;
    for (const f of s.factories) {
      demand += f.demandMW;
      delivered += f.deliveredMW;
      if (f.demandMW <= 0) {
        f.unpoweredTicks = 0;
        continue;
      }
      const powered = f.deliveredMW >= f.demandMW * b.thresholds.poweredShare - 1e-9;
      if (powered) {
        if (!this.x.wasPowered[f.id]) ev.push({ t: 'factoryPowered', id: f.id });
        this.x.wasPowered[f.id] = true;
        f.unpoweredTicks = 0;
      } else {
        this.x.wasPowered[f.id] = false;
        f.unpoweredTicks += 1;
        anyUnpowered = true;
        this.x.unpoweredTotal[f.id] = (this.x.unpoweredTotal[f.id] ?? 0) + 1;
        this.x.maxUnpoweredTicks = Math.max(this.x.maxUnpoweredTicks, f.unpoweredTicks);
        if (f.unpoweredTicks === 4) ev.push({ t: 'blackout', id: f.id });
      }
    }

    // Economy.
    const t = s.totals;
    const price = s.priceEurPerMWh;
    const revenue = delivered * H * price;
    const penalty = Math.max(0, demand - delivered) * H * price * b.economy.penaltyShare;
    const gasMWh = r.gasMW * H;
    const fuel = gasMWh * b.sources.gas.fuelEurPerMWh;
    t.revenueEur += revenue;
    t.penaltyEur += penalty;
    t.fuelEur += fuel;
    t.gasUsedMWh += gasMWh;
    t.co2t += gasMWh * b.sources.gas.co2tPerMWh;
    t.deliveredMWh += delivered * H;
    t.demandMWh += demand * H;
    t.operatingProfitEur = t.revenueEur - t.fuelEur - t.penaltyEur;
    if (anyUnpowered) t.blackoutHours += H;
    const d = s.day;
    this.x.dayDelivered[d] = (this.x.dayDelivered[d] ?? 0) + delivered * H;
    this.x.dayDemand[d] = (this.x.dayDemand[d] ?? 0) + demand * H;
    if (anyUnpowered) this.x.dayBlackout[d] = (this.x.dayBlackout[d] ?? 0) + H;
    const key = `${d}:${Math.floor(s.minuteOfDay / 60)}`;
    if (penalty > 0) this.x.lossByHour[key] = (this.x.lossByHour[key] ?? 0) + penalty;
    this.x.wastedMWh += r.curtailedMW * H;

    const before = s.cash;
    s.cash += revenue - penalty - fuel;
    if (before >= b.economy.cashLowBelow && s.cash < b.economy.cashLowBelow) ev.push({ t: 'cashLow' });
    if (before > 0 && s.cash <= 0) ev.push({ t: 'bankrupt' });

    const ended = s.tick >= s.ticksTotal;
    ev.push(...this.updateObjectives(ended));
    if (ended) {
      s.status = 'ended';
      s.stars = s.objectives.filter((o) => o.met).length as 0 | 1 | 2 | 3;
      ev.push({ t: 'levelEnded', stars: s.stars });
    }
    return ev;
  }

  state(): Readonly<GameState> {
    return this.s;
  }

  cellFactor(kind: 'solar' | 'wind', pos: Vec): number {
    const c = this.terrain.cell(pos);
    return c.buildable ? c[kind] : 0;
  }

  clone(): Sim {
    const c = new RealSim();
    c.level = this.level;
    c.bal = this.bal;
    c.terrain = this.terrain;
    c.s = structuredClone(this.s);
    c.x = structuredClone(this.x);
    return c;
  }

  debriefFacts(): DebriefFacts {
    const s = this.s;
    const losses = Object.entries(this.x.lossByHour).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const [worstKey, worstLoss] = losses[0] ?? ['1:0', 0];
    const [day, hour] = worstKey.split(':').map(Number);
    const unp = Object.entries(this.x.unpoweredTotal).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const worst = unp[0] ? s.factories.find((f) => f.id === unp[0][0]) : undefined;
    return {
      level: this.level.name,
      allowed: [...this.level.allowed],
      stars: s.stars,
      objectives: s.objectives.map((o) => ({ label: o.label, met: o.met, value: o.value })),
      worstHour: { day, hour, lostEur: Math.round(worstLoss) },
      worstFactory: worst ? { name: worst.name, unpoweredHours: unp[0][1] * H } : null,
      lostToPenaltiesEur: Math.round(s.totals.penaltyEur),
      wastedMWh: Math.round(this.x.wastedMWh * 10) / 10,
      gasShare: s.totals.deliveredMWh ? s.totals.gasUsedMWh / s.totals.deliveredMWh : 0,
      saturatedEdgeHours: s.totals.saturatedEdgeHours,
    };
  }

  // ---------- internals ----------

  private updateClock(): void {
    const s = this.s;
    const abs = this.level.startMinute + s.tick * 15;
    s.day = 1 + Math.floor(abs / 1440);
    s.minuteOfDay = abs % 1440;
    const hour = Math.floor(s.minuteOfDay / 60);
    s.priceEurPerMWh = this.bal.economy.priceByHour[hour];
    const h = s.minuteOfDay / 60;
    const { sunrise, sunset } = this.bal.weather;
    s.weather.sun = h > sunrise && h < sunset ? Math.sin((Math.PI * (h - sunrise)) / (sunset - sunrise)) : 0;
  }

  private updateForecast(): void {
    const s = this.s;
    s.forecast = this.level.weather
      .filter((w) => w.tick > s.tick && w.tick <= s.tick + FORECAST_TICKS)
      .map((w) => ({ tick: w.tick, cloud: w.cloud, wind: w.wind }));
  }

  private arriveFactories(): Id[] {
    const out: Id[] = [];
    for (const f of this.level.factories) {
      if (f.arrivesAtTick <= this.s.tick && !this.s.factories.some((x) => x.id === f.id)) {
        this.s.factories.push({ id: f.id, name: f.name, pos: f.pos, size: f.size, profile: f.profile, demandMW: 0, deliveredMW: 0, unpoweredTicks: 0 });
        if (this.s.tick > 0) out.push(f.id);
      }
    }
    if (out.length) this.rebuildEdges();
    return out;
  }

  private tierSpec(kind: BuildKind, tier: Tier): TierSpec & { reach?: number; mwh?: number } {
    return kind === 'tower' ? this.bal.towers.tiers[tier - 1] : this.bal.sources[kind].tiers[tier - 1];
  }

  private nodes(): { id: Id; pos: Vec }[] {
    return [...this.s.towers, ...this.s.sources, ...this.s.factories];
  }

  private findBuilt(id: Id): Tower | Source | undefined {
    return this.s.towers.find((t) => t.id === id) ?? this.s.sources.find((t) => t.id === id);
  }

  private newId(kind: BuildKind): Id {
    const taken = new Set(this.nodes().map((n) => n.id));
    let id: Id;
    do id = `${kind}-${this.x.nextId++}`;
    while (taken.has(id));
    return id;
  }

  private invested(obj: Tower | Source): number {
    const kind: BuildKind = 'kind' in obj ? obj.kind : 'tower';
    const upTo = obj.build?.kind === 'upgrade' ? obj.tier + 1 : obj.tier;
    let sum = 0;
    for (let t = 1; t <= upTo; t++) sum += this.tierSpec(kind, t as Tier).cost;
    return sum;
  }

  private terrainMessage(pos: Vec): string {
    const { x, y } = pos;
    const t = this.level.terrain.find((sh) => ['water', 'forest', 'city'].includes(sh.type) && inPoly(x, y, sh.points));
    if (t?.type === 'water') return "Can't build on water";
    if (t?.type === 'forest') return "Can't build in the forest";
    if (t?.type === 'city') return "Can't build in the city";
    return "Can't build outside the map";
  }

  private reach(t: Tower): number {
    return this.bal.towers.tiers[t.tier - 1].reach;
  }

  /** Tower-to-tower link candidates for a tower at pos with the given reach, nearest first. */
  private nearestTowers(pos: Vec, reach: number, tier: Tier, exclude: Id | null): Tower[] {
    return this.s.towers
      .filter((o) => o.id !== exclude && dist(o.pos, pos) <= Math.min(reach, this.bal.towers.tiers[o.tier - 1].reach))
      .sort((a, b) => dist(a.pos, pos) - dist(b.pos, pos) || byId(a, b))
      .slice(0, this.bal.towers.maxAutoLinks);
  }

  /** Adds links from a tower to its nearest towers in reach, up to maxAutoLinks of its own. */
  private linkTower(id: Id): void {
    const t = this.s.towers.find((o) => o.id === id);
    if (!t) return;
    const have = this.x.links.filter(([a, b]) => a === id || b === id).length;
    let room = this.bal.towers.maxAutoLinks - have;
    for (const o of this.nearestTowers(t.pos, this.reach(t), t.tier, id)) {
      if (room <= 0) break;
      const pair: [Id, Id] = id < o.id ? [id, o.id] : [o.id, id];
      if (this.x.links.some(([a, b]) => a === pair[0] && b === pair[1])) continue;
      this.x.links.push(pair);
      room--;
    }
  }

  private edgesForNew(kind: BuildKind, pos: Vec): [Id, Id][] {
    const out: [Id, Id][] = [];
    if (kind === 'tower') {
      const reach = this.bal.towers.tiers[0].reach;
      for (const o of this.nearestTowers(pos, reach, 1, null)) out.push(['new', o.id]);
      for (const n of [...this.s.sources, ...this.s.factories].sort(byId)) if (dist(n.pos, pos) <= reach) out.push(['new', n.id]);
    } else {
      for (const t of [...this.s.towers].sort(byId)) if (dist(t.pos, pos) <= this.reach(t)) out.push(['new', t.id]);
    }
    return out;
  }

  private rebuildEdges(): void {
    const s = this.s;
    const mpw = this.bal.towers.mwPerWire;
    const old = new Map(s.edges.map((e) => [e.id, e]));
    const edges: Edge[] = [];
    const add = (a: Id, b: Id, wires: number) => {
      const [x, y] = a < b ? [a, b] : [b, a];
      const id = edgeId(x, y);
      const prev = old.get(id);
      const w = Math.max(1, Math.min(3, wires)) as 1 | 2 | 3;
      edges.push({ id, a: x, b: y, wires: w, capacityMW: w * mpw, flowMW: prev?.flowMW ?? 0, saturatedTicks: prev?.saturatedTicks ?? 0 });
    };
    const towers = new Map(s.towers.map((t) => [t.id, t]));
    for (const [a, b] of this.x.links) {
      const ta = towers.get(a), tb = towers.get(b);
      if (ta && tb) add(a, b, Math.min(ta.tier, tb.tier));
    }
    for (const t of s.towers) {
      const r = this.reach(t);
      for (const n of [...s.sources, ...s.factories]) if (dist(t.pos, n.pos) <= r) add(t.id, n.id, t.tier);
    }
    edges.sort(byId);
    s.edges = edges;
  }

  private updateDemandAndSupply(): void {
    const s = this.s;
    const b = this.bal;
    const hour = Math.floor(s.minuteOfDay / 60);
    for (const f of s.factories) f.demandMW = b.factories.peakMW[f.size] * b.factories.profiles[f.profile][hour];
    const bankrupt = s.cash <= 0;
    for (const src of s.sources) {
      if (src.build?.kind === 'build') {
        src.availableMW = 0;
        continue;
      }
      const spec = b.sources[src.kind].tiers[src.tier - 1];
      switch (src.kind) {
        case 'solar':
          src.availableMW = spec.mw * s.weather.sun * b.weather.cloudFactor[s.weather.cloud] * this.cellFactor('solar', src.pos);
          break;
        case 'wind':
          src.availableMW = spec.mw * b.weather.windFactor[s.weather.wind] * this.cellFactor('wind', src.pos);
          break;
        case 'gas':
          src.availableMW = bankrupt ? 0 : spec.mw;
          break;
        case 'battery':
          src.availableMW = Math.min(spec.mw, (src.storedMWh ?? 0) / H);
          break;
      }
    }
  }

  /** Max flow with merit order. Sets deliveredMW, outputMW, edge flows and battery charge. */
  private runFlow(): { gasMW: number; curtailedMW: number } {
    const s = this.s;
    const b = this.bal;
    const g = new FlowGraph();
    const S = g.addNode(), T = g.addNode();
    const idx = new Map<Id, number>();
    const active = (o: { build?: { kind: string } }) => o.build?.kind !== 'build';
    const towers = [...s.towers].filter(active).sort(byId);
    const sources = [...s.sources].filter(active).sort(byId);
    const factories = [...s.factories].sort(byId);
    for (const n of [...towers, ...sources, ...factories]) idx.set(n.id, g.addNode());

    const edgeArc = new Map<Id, number>();
    for (const e of s.edges) {
      const u = idx.get(e.a), v = idx.get(e.b);
      if (u === undefined || v === undefined) continue;
      edgeArc.set(e.id, g.addArc(u, v, e.capacityMW, e.capacityMW));
    }
    const factArc = new Map<Id, number>();
    for (const f of factories) factArc.set(f.id, g.addArc(idx.get(f.id)!, T, f.demandMW));

    const srcArc = new Map<Id, number>();
    for (const src of sources) srcArc.set(src.id, g.addArc(S, idx.get(src.id)!, 0));

    // 1. Renewables.
    for (const src of sources) if (src.kind === 'solar' || src.kind === 'wind') g.res[srcArc.get(src.id)!] = src.availableMW;
    g.maxFlow(S, T);

    // 1b. Batteries charge from what renewables have left.
    const chargeArc = new Map<Id, number>();
    for (const src of sources) {
      if (src.kind !== 'battery') continue;
      const spec = b.sources.battery.tiers[src.tier - 1];
      const room = Math.max(0, spec.mwh - (src.storedMWh ?? 0)) / (H * b.sources.battery.roundTrip);
      chargeArc.set(src.id, g.addArc(idx.get(src.id)!, T, Math.min(spec.mw, room)));
    }
    if (chargeArc.size) {
      g.maxFlow(S, T);
      for (const e of chargeArc.values()) g.res[e] = 0; // freeze: no more charging this tick
    }

    // 2. Batteries discharge into the deficit (only those that did not charge).
    for (const src of sources) {
      if (src.kind !== 'battery') continue;
      if (g.flowOf(chargeArc.get(src.id)!) > 1e-9) continue;
      g.res[srcArc.get(src.id)!] = src.availableMW;
    }
    g.maxFlow(S, T);

    // 3. Gas for what is still missing.
    for (const src of sources) if (src.kind === 'gas') g.res[srcArc.get(src.id)!] = src.availableMW;
    g.maxFlow(S, T);

    // Read back.
    let gasMW = 0, curtailedMW = 0;
    for (const src of s.sources) {
      const arc = srcArc.get(src.id);
      const out = arc === undefined ? 0 : g.flowOf(arc);
      src.outputMW = out;
      if (src.kind === 'gas') gasMW += out;
      if (src.kind === 'solar' || src.kind === 'wind') curtailedMW += Math.max(0, src.availableMW - out);
      if (src.kind === 'battery') {
        const spec = b.sources.battery.tiers[src.tier - 1];
        const ch = chargeArc.has(src.id) ? g.flowOf(chargeArc.get(src.id)!) : 0;
        curtailedMW -= ch;
        src.storedMWh = Math.min(spec.mwh, Math.max(0, (src.storedMWh ?? 0) + ch * H * b.sources.battery.roundTrip - out * H));
      }
    }
    for (const f of s.factories) f.deliveredMW = g.flowOf(factArc.get(f.id)!);
    for (const e of s.edges) {
      const arc = edgeArc.get(e.id);
      e.flowMW = arc === undefined ? 0 : Math.abs(g.netFlow(arc));
    }
    return { gasMW, curtailedMW: Math.max(0, curtailedMW) };
  }

  /** Updates objective progress; returns objectiveMet events. */
  private updateObjectives(ended: boolean): GameEvent[] {
    const s = this.s;
    const t = s.totals;
    const ev: GameEvent[] = [];
    const sumDays = (arr: number[], from = 1, to = Infinity) => {
      let v = 0;
      for (let d = from; d <= Math.min(to, arr.length - 1); d++) v += arr[d] ?? 0;
      return v;
    };
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    this.level.objectives.forEach((def: ObjectiveDef, i) => {
      const o = s.objectives[i];
      let value = 0, met = false, progress = 0, final = ended;
      const windowOver = 'toDay' in def && def.toDay !== undefined && s.day > def.toDay;
      switch (def.type) {
        case 'supplyRatio': {
          const dem = sumDays(this.x.dayDemand, def.fromDay, def.toDay);
          value = dem > 0 ? sumDays(this.x.dayDelivered, def.fromDay, def.toDay) / dem : 0;
          met = value >= def.min;
          progress = clamp01(def.min > 0 ? value / def.min : 1);
          final ||= windowOver;
          break;
        }
        case 'operatingProfit':
          value = t.operatingProfitEur;
          met = value >= def.min;
          progress = clamp01(def.min > 0 ? value / def.min : 1);
          break;
        case 'co2Max':
          value = t.co2t;
          met = value <= def.max;
          progress = clamp01(def.max > 0 ? 1 - value / def.max : met ? 1 : 0);
          final ||= !met;
          break;
        case 'maxContinuousUnpoweredHours':
          value = this.x.maxUnpoweredTicks * H;
          met = value <= def.max;
          progress = clamp01(def.max > 0 ? 1 - value / def.max : met ? 1 : 0);
          final ||= !met;
          break;
        case 'blackoutHoursMax':
          value = sumDays(this.x.dayBlackout, def.fromDay, def.toDay);
          met = value <= def.max;
          progress = clamp01(def.max > 0 ? 1 - value / def.max : met ? 1 : 0);
          final ||= !met || windowOver;
          break;
        case 'saturatedEdgeHoursMax':
          value = t.saturatedEdgeHours;
          met = value <= def.max;
          progress = clamp01(def.max > 0 ? 1 - value / def.max : met ? 1 : 0);
          final ||= !met;
          break;
        case 'noGas':
          value = t.gasUsedMWh;
          met = value <= 0;
          progress = met ? 1 : 0;
          final ||= !met;
          break;
      }
      o.value = value;
      o.met = met;
      o.progress = progress;
      o.final = final;
      if (met && final && !this.x.firedObjectives.includes(def.id)) {
        this.x.firedObjectives.push(def.id);
        ev.push({ t: 'objectiveMet', id: def.id });
      }
    });
    return ev;
  }
}

function inPoly(x: number, y: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
