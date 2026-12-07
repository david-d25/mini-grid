// A deliberately naive Sim for building the UI, renderer and assistant before the real sim lands.
// It honours the Sim interface and produces plausible state and events, but its physics are fake:
// - every factory with at least one wire gets an equal share of all available power;
// - edge flow is a rough estimate; cell factors are always 1.
// Do not use it for balancing.

import type {
  ApplyResult, Command, Edge, Factory, GameEvent, GameState, Id, Preview, Sim, Source, Tier, Tower, Vec,
} from '../state';
import type { LevelDef } from '../level';
import { GRID } from '../level';
import type { Balance } from '../balance';
import type { DebriefFacts } from '../assistant';

const snap = (p: Vec): Vec => ({ x: Math.round(p.x / GRID) * GRID, y: Math.round(p.y / GRID) * GRID });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export class MockSim implements Sim {
  private s!: GameState;
  private level!: LevelDef;
  private bal!: Balance;
  private nextId = 1;
  /** Penalty EUR per "day:hour" and unpowered ticks per factory, for debriefFacts(). */
  private lossByHour: Record<string, number> = {};
  private unpoweredTotal: Record<Id, number> = {};

  load(level: LevelDef, balance: Balance): void {
    this.level = level;
    this.bal = balance;
    const w0 = level.weather[0];
    this.s = {
      levelId: level.id,
      tick: 0,
      day: 1,
      minuteOfDay: level.startMinute,
      ticksTotal: level.days * balance.time.ticksPerDay,
      cash: level.startCash,
      priceEurPerMWh: balance.economy.priceByHour[Math.floor(level.startMinute / 60)],
      towers: [],
      sources: [],
      factories: [],
      edges: [],
      weather: { cloud: w0.cloud ?? 'clear', wind: w0.wind ?? 'breeze', sun: 0 },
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
      if (p.kind === 'tower') this.s.towers.push({ id: p.id, pos: p.pos, tier: p.tier });
      else this.s.sources.push({ id: p.id, kind: p.kind, pos: p.pos, tier: p.tier, availableMW: 0, outputMW: 0 });
    }
    this.arriveFactories();
    this.rebuildEdges();
    this.updateForecast();
  }

  preview(cmd: Command): Preview {
    const b = this.bal;
    if (cmd.t === 'build') {
      const pos = snap(cmd.pos);
      const spec = cmd.kind === 'tower' ? b.towers.tiers[0] : b.sources[cmd.kind].tiers[0];
      const allowed = this.level.allowed.includes(cmd.kind);
      const ok = allowed && this.s.cash >= spec.cost;
      const reach = cmd.kind === 'tower' ? b.towers.tiers[0].reach : undefined;
      const newEdges: [Id, Id][] = [];
      if (reach) for (const n of this.nodes()) if (dist(n.pos, pos) <= reach) newEdges.push(['new', n.id]);
      return {
        ok, pos, cost: spec.cost, buildHours: spec.buildHours, reach, newEdges,
        reason: ok ? undefined : allowed ? 'no-cash' : 'not-allowed',
        message: ok ? undefined : allowed ? 'Not enough cash' : 'Not available on this level',
      };
    }
    const obj = this.find(cmd.id);
    if (!obj) return { ok: false, reason: 'unknown-id', message: 'Unknown object', cost: 0, buildHours: 0, pos: { x: 0, y: 0 }, newEdges: [] };
    if (cmd.t === 'demolish') {
      return { ok: true, cost: 0, buildHours: 0, pos: obj.pos, newEdges: [], refund: Math.round(this.invested(obj) * b.economy.demolishRefund) };
    }
    const tier = (obj as Tower).tier;
    if (tier >= this.level.maxTier) return { ok: false, reason: 'max-tier', message: 'Already at max tier', cost: 0, buildHours: 0, pos: obj.pos, newEdges: [] };
    const next = tier as 1 | 2; // index of the next tier in the 0-based tiers array
    const spec = 'kind' in obj ? b.sources[(obj as Source).kind].tiers[next] : b.towers.tiers[next];
    const ok = this.s.cash >= spec.cost;
    return { ok, reason: ok ? undefined : 'no-cash', message: ok ? undefined : 'Not enough cash', cost: spec.cost, buildHours: spec.buildHours, pos: obj.pos, newEdges: [] };
  }

  apply(cmd: Command): ApplyResult {
    const p = this.preview(cmd);
    if (!p.ok) return { ok: false, reason: p.reason ?? 'not-allowed', message: p.message ?? 'Rejected' };
    const ticks = Math.round(p.buildHours * 4);
    if (cmd.t === 'build') {
      const id = `${cmd.kind}-${this.nextId++}`;
      const build = { kind: 'build' as const, ticksLeft: ticks, ticksTotal: ticks };
      if (cmd.kind === 'tower') this.s.towers.push({ id, pos: p.pos, tier: 1, build });
      else this.s.sources.push({ id, kind: cmd.kind, pos: p.pos, tier: 1, availableMW: 0, outputMW: 0, build });
      this.s.cash -= p.cost;
      this.rebuildEdges();
      return { ok: true, id };
    }
    if (cmd.t === 'upgrade') {
      const obj = this.find(cmd.id) as Tower | Source;
      obj.build = { kind: 'upgrade', ticksLeft: ticks, ticksTotal: ticks };
      this.s.cash -= p.cost;
      return { ok: true, id: cmd.id };
    }
    this.s.towers = this.s.towers.filter((t) => t.id !== cmd.id);
    this.s.sources = this.s.sources.filter((t) => t.id !== cmd.id);
    this.s.cash += p.refund ?? 0;
    this.rebuildEdges();
    return { ok: true, id: cmd.id };
  }

  tick(): GameEvent[] {
    const s = this.s;
    const b = this.bal;
    const ev: GameEvent[] = [];
    if (s.status === 'ended') return ev;
    s.tick += 1;
    s.minuteOfDay += 15;
    if (s.minuteOfDay >= 1440) {
      s.minuteOfDay -= 1440;
      s.day += 1;
      ev.push({ t: 'dayStarted', day: s.day });
    }
    const hour = Math.floor(s.minuteOfDay / 60);
    s.priceEurPerMWh = b.economy.priceByHour[hour];

    for (const w of this.level.weather) {
      if (w.tick === s.tick) {
        s.weather = { ...s.weather, cloud: w.cloud ?? s.weather.cloud, wind: w.wind ?? s.weather.wind };
        ev.push({ t: 'weatherChanged', weather: s.weather });
      }
    }
    const h = s.minuteOfDay / 60;
    const { sunrise, sunset } = b.weather;
    s.weather.sun = h > sunrise && h < sunset ? Math.sin((Math.PI * (h - sunrise)) / (sunset - sunrise)) : 0;
    this.updateForecast();
    ev.push(...this.arriveFactories());

    for (const o of [...s.towers, ...s.sources]) {
      if (!o.build) continue;
      o.build.ticksLeft -= 1;
      if (o.build.ticksLeft <= 0) {
        if (o.build.kind === 'upgrade') o.tier = Math.min(3, o.tier + 1) as Tier;
        o.build = undefined;
        ev.push({ t: 'buildDone', id: o.id });
      }
    }
    this.rebuildEdges();

    // Fake physics.
    let supply = 0;
    for (const src of s.sources) {
      if (src.build?.kind === 'build') { src.availableMW = 0; continue; }
      const mw = b.sources[src.kind].tiers[src.tier - 1].mw;
      src.availableMW =
        src.kind === 'solar' ? mw * s.weather.sun * b.weather.cloudFactor[s.weather.cloud]
        : src.kind === 'wind' ? mw * b.weather.windFactor[s.weather.wind]
        : src.kind === 'gas' ? mw : 0;
      if (this.isWired(src.id)) supply += src.availableMW;
    }
    const wired = s.factories.filter((f) => this.isWired(f.id));
    const demand = s.factories.reduce((a, f) => a + f.demandMW, 0);
    for (const f of s.factories) {
      f.demandMW = b.factories.peakMW[f.size] * b.factories.profiles[f.profile][hour];
      const share = wired.includes(f) && wired.length ? supply / wired.length : 0;
      const before = f.unpoweredTicks;
      f.deliveredMW = Math.min(f.demandMW, share);
      const powered = f.demandMW === 0 || f.deliveredMW >= f.demandMW * b.thresholds.poweredShare;
      f.unpoweredTicks = powered ? 0 : f.unpoweredTicks + 1;
      if (before > 0 && powered) ev.push({ t: 'factoryPowered', id: f.id });
      if (f.unpoweredTicks === 4) ev.push({ t: 'blackout', id: f.id });
    }
    const delivered = s.factories.reduce((a, f) => a + f.deliveredMW, 0);
    const lostKey = `${s.day}:${hour}`;
    this.lossByHour[lostKey] = (this.lossByHour[lostKey] ?? 0) + Math.max(0, demand - delivered) * 0.25 * s.priceEurPerMWh * b.economy.penaltyShare;
    for (const f of s.factories) if (f.unpoweredTicks > 0) this.unpoweredTotal[f.id] = (this.unpoweredTotal[f.id] ?? 0) + 1;
    for (const src of s.sources) src.outputMW = supply > 0 && this.isWired(src.id) ? (src.availableMW * delivered) / supply : 0;
    for (const e of s.edges) {
      e.flowMW = Math.min(e.capacityMW, delivered / Math.max(1, s.edges.length) * 2);
      const sat = e.flowMW >= e.capacityMW * b.thresholds.saturatedLoad && e.flowMW > 0;
      if (sat && e.saturatedTicks === 0) ev.push({ t: 'edgeSaturated', id: e.id });
      e.saturatedTicks = sat ? e.saturatedTicks + 1 : 0;
      if (sat) s.totals.saturatedEdgeHours += 0.25;
    }

    const t = s.totals;
    t.deliveredMWh += delivered * 0.25;
    t.demandMWh += demand * 0.25;
    t.revenueEur += delivered * 0.25 * s.priceEurPerMWh;
    t.penaltyEur += Math.max(0, demand - delivered) * 0.25 * s.priceEurPerMWh * b.economy.penaltyShare;
    t.operatingProfitEur = t.revenueEur - t.fuelEur - t.penaltyEur;
    if (s.factories.some((f) => f.unpoweredTicks > 0)) t.blackoutHours += 0.25;
    s.cash += delivered * 0.25 * s.priceEurPerMWh - Math.max(0, demand - delivered) * 0.25 * s.priceEurPerMWh * b.economy.penaltyShare;

    const ratio = t.demandMWh ? t.deliveredMWh / t.demandMWh : 0;
    s.objectives.forEach((o, i) => {
      const def = this.level.objectives[i];
      if (def.type === 'supplyRatio') { o.value = ratio; o.progress = Math.min(1, ratio / def.min); o.met = ratio >= def.min; }
      if (def.type === 'operatingProfit') { o.value = t.operatingProfitEur; o.progress = Math.max(0, Math.min(1, t.operatingProfitEur / def.min)); o.met = t.operatingProfitEur >= def.min; }
    });

    if (s.tick >= s.ticksTotal) {
      s.status = 'ended';
      s.stars = s.objectives.filter((o) => o.met).length as 0 | 1 | 2 | 3;
      ev.push({ t: 'levelEnded', stars: s.stars });
    }
    return ev;
  }

  state(): Readonly<GameState> {
    return this.s;
  }

  cellFactor(): number {
    return 1;
  }

  clone(): Sim {
    const c = new MockSim();
    c.level = this.level;
    c.bal = this.bal;
    c.nextId = this.nextId;
    c.s = structuredClone(this.s);
    c.lossByHour = { ...this.lossByHour };
    c.unpoweredTotal = { ...this.unpoweredTotal };
    return c;
  }

  debriefFacts(): DebriefFacts {
    const s = this.s;
    const [worstKey, worstLoss] = Object.entries(this.lossByHour).sort((a, b) => b[1] - a[1])[0] ?? ['1:0', 0];
    const [day, hour] = worstKey.split(':').map(Number);
    const [worstId, worstTicks] = Object.entries(this.unpoweredTotal).sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
    const worst = s.factories.find((f) => f.id === worstId);
    return {
      level: this.level.name,
      allowed: [...this.level.allowed],
      stars: s.stars,
      objectives: s.objectives.map((o) => ({ label: o.label, met: o.met, value: o.value })),
      worstHour: { day, hour, lostEur: Math.round(worstLoss) },
      worstFactory: worst ? { name: worst.name, unpoweredHours: worstTicks / 4 } : null,
      lostToPenaltiesEur: Math.round(s.totals.penaltyEur),
      wastedMWh: 0,
      gasShare: s.totals.deliveredMWh ? s.totals.gasUsedMWh / s.totals.deliveredMWh : 0,
      saturatedEdgeHours: s.totals.saturatedEdgeHours,
    };
  }

  // ---------- helpers ----------

  private nodes(): { id: Id; pos: Vec }[] {
    return [...this.s.towers, ...this.s.sources, ...this.s.factories];
  }

  private find(id: Id): Tower | Source | Factory | undefined {
    return this.nodes().find((n) => n.id === id) as Tower | Source | Factory | undefined;
  }

  private invested(obj: Tower | Source | Factory): number {
    if ('size' in obj) return 0;
    const tiers = 'kind' in obj ? this.bal.sources[obj.kind].tiers : this.bal.towers.tiers;
    return tiers.slice(0, obj.tier).reduce((a, t) => a + t.cost, 0);
  }

  private isWired(id: Id): boolean {
    return this.s.edges.some((e) => e.a === id || e.b === id);
  }

  private arriveFactories(): GameEvent[] {
    const ev: GameEvent[] = [];
    for (const f of this.level.factories) {
      if (f.arrivesAtTick === this.s.tick && !this.s.factories.some((x) => x.id === f.id)) {
        this.s.factories.push({ id: f.id, name: f.name, pos: f.pos, size: f.size, profile: f.profile, demandMW: 0, deliveredMW: 0, unpoweredTicks: 0 });
        if (this.s.tick > 0) ev.push({ t: 'factoryArrived', id: f.id });
      }
    }
    return ev;
  }

  private updateForecast(): void {
    this.s.forecast = this.level.weather
      .filter((w) => w.tick > this.s.tick && w.tick <= this.s.tick + 192)
      .map((w) => ({ tick: w.tick, cloud: w.cloud, wind: w.wind }));
  }

  private rebuildEdges(): void {
    const b = this.bal;
    const old = new Map(this.s.edges.map((e) => [e.id, e]));
    const edges: Edge[] = [];
    const towers = this.s.towers;
    const add = (a: Id, bId: Id, wires: 1 | 2 | 3) => {
      const id = [a, bId].sort().join('~');
      const prev = old.get(id);
      edges.push({ id, a, b: bId, wires, capacityMW: wires * b.towers.mwPerWire, flowMW: prev?.flowMW ?? 0, saturatedTicks: prev?.saturatedTicks ?? 0 });
    };
    for (let i = 0; i < towers.length; i++) {
      for (let j = i + 1; j < towers.length; j++) {
        const ta = towers[i], tb = towers[j];
        const reach = Math.min(b.towers.tiers[ta.tier - 1].reach, b.towers.tiers[tb.tier - 1].reach);
        if (dist(ta.pos, tb.pos) <= reach) add(ta.id, tb.id, Math.min(ta.tier, tb.tier) as 1 | 2 | 3);
      }
      for (const n of [...this.s.sources, ...this.s.factories]) {
        if (dist(towers[i].pos, n.pos) <= b.towers.tiers[towers[i].tier - 1].reach) add(towers[i].id, n.id, towers[i].tier);
      }
    }
    this.s.edges = edges;
  }
}
