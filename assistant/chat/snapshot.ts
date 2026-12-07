// Compact game state for the model: what it needs, nothing it could misread.
import type { BuildSite, CompactState } from '../../contracts/assistant';
import { SAFE_AREA, type LevelDef } from '../../contracts/level';
import type { GameState, Id, Sim, Vec } from '../../contracts/state';

const SITE_KINDS = ['solar', 'wind', 'gas', 'battery'] as const;
const STEP = 32;
const MIN_APART = 64;
const PER_KIND = 3;

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Best buildable spots per allowed source kind, see BuildSite. */
export function findSites(sim: Sim, level: LevelDef): BuildSite[] {
  const s = sim.state();
  const unpowered = s.factories.filter((f) => f.demandMW > 0 && f.deliveredMW < f.demandMW * 0.9);
  const targets = unpowered.length ? unpowered : s.factories;
  const out: BuildSite[] = [];
  for (const kind of SITE_KINDS) {
    if (!level.allowed.includes(kind)) continue;
    const cands: (BuildSite & { score: number; d: number })[] = [];
    for (let y = SAFE_AREA.y0 + STEP / 2; y <= SAFE_AREA.y1; y += STEP) {
      for (let x = SAFE_AREA.x0 + STEP / 2; x <= SAFE_AREA.x1; x += STEP) {
        const p = sim.preview({ t: 'build', kind, pos: { x, y } });
        if (!p.ok && p.reason !== 'no-cash') continue;
        const factor = kind === 'solar' || kind === 'wind' ? sim.cellFactor(kind, p.pos) : 1;
        if (factor <= 0) continue;
        const connectsTo = [...new Set(p.newEdges.map(([a, b]) => (a === 'new' ? b : a)).filter((id) => id !== 'new'))];
        const score = factor * (connectsTo.length ? 2 : 1);
        const d = targets.length ? Math.min(...targets.map((f) => dist(f.pos, p.pos))) : 0;
        cands.push({ kind, pos: p.pos, factor: r1(factor), connectsTo, cost: p.cost, score, d });
      }
    }
    cands.sort((a, b) => b.score - a.score || a.d - b.d);
    const picked: BuildSite[] = [];
    for (const c of cands) {
      if (picked.length >= PER_KIND) break;
      if (picked.some((q) => dist(q.pos, c.pos) < MIN_APART)) continue;
      picked.push({ kind: c.kind, pos: c.pos, factor: c.factor, connectsTo: c.connectsTo, cost: c.cost });
    }
    out.push(...picked);
  }
  return out;
}

let cache: { sim: Sim; tick: number; cash: number; n: number; sites: BuildSite[] } | null = null;

function cachedSites(sim: Sim, level: LevelDef, s: Readonly<GameState>): BuildSite[] {
  const n = s.towers.length + s.sources.length + s.factories.length;
  if (cache && cache.sim === sim && cache.tick === s.tick && cache.cash === s.cash && cache.n === n) return cache.sites;
  const sites = findSites(sim, level);
  cache = { sim, tick: s.tick, cash: s.cash, n, sites };
  return sites;
}

export function compactState(
  sim: Sim,
  level: LevelDef,
  selected: Id | null,
  ghost: { kind: string; pos: Vec; ok: boolean; reason?: string } | null,
): CompactState {
  const s = sim.state();
  const ticksPerHour = 4;
  const t = s.totals;
  return {
    level: s.levelId,
    day: s.day,
    time: hhmm(s.minuteOfDay),
    cash: Math.round(s.cash),
    priceEurPerMWh: s.priceEurPerMWh,
    weather: { cloud: s.weather.cloud, wind: s.weather.wind },
    forecast: s.forecast.map((f) => ({
      inHours: r1((f.tick - s.tick) / ticksPerHour),
      ...(f.cloud ? { cloud: f.cloud } : {}),
      ...(f.wind ? { wind: f.wind } : {}),
    })),
    factories: s.factories.map((f) => ({
      id: f.id,
      name: f.name,
      pos: f.pos,
      profile: f.profile,
      demandMW: r1(f.demandMW),
      deliveredMW: r1(f.deliveredMW),
      unpoweredHours: r1(f.unpoweredTicks / ticksPerHour),
    })),
    sources: s.sources.map((x) => ({
      id: x.id,
      kind: x.kind,
      tier: x.tier,
      pos: x.pos,
      outputMW: r1(x.outputMW),
      availableMW: r1(x.availableMW),
      ...(x.build?.kind === 'build' ? { building: true as const } : {}),
    })),
    towers: s.towers.map((x) => ({ id: x.id, tier: x.tier, pos: x.pos, ...(x.build?.kind === 'build' ? { building: true as const } : {}) })),
    saturatedEdges: s.edges.filter((e) => e.saturatedTicks > 0).map((e) => ({ id: e.id, between: [e.a, e.b] as [Id, Id], capacityMW: e.capacityMW })),
    totals: {
      operatingProfitEur: Math.round(t.operatingProfitEur),
      supplyRatio: t.demandMWh > 0 ? Math.round((t.deliveredMWh / t.demandMWh) * 1000) / 1000 : 1,
      co2t: r1(t.co2t),
      blackoutHours: t.blackoutHours,
    },
    objectives: s.objectives.map((o) => ({ label: o.label, met: o.met, value: o.value })),
    allowed: [...level.allowed],
    maxTier: level.maxTier,
    ...(selected ? { selected } : {}),
    sites: cachedSites(sim, level, s),
    ...(ghost ? { ghost } : {}),
  };
}
