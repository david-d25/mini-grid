// Balance bots. Pure TS: they only use the Sim interface.

import type { Balance } from '../../contracts/balance';
import type { LevelDef } from '../../contracts/level';
import type { BuildKind, Factory, Id, Sim, Vec } from '../../contracts/state';

export interface Bot {
  name: string;
  /** Called once per tick before sim.tick(). */
  act(sim: Sim, level: LevelDef, bal: Balance): void;
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Buildable spots on rings around a centre, nearest first; optional score sorts within the result. */
function findSpot(sim: Sim, kind: BuildKind, center: Vec, rMin: number, rMax: number, ok: (p: Vec) => boolean = () => true, score?: (p: Vec) => number): Vec | null {
  const cands: Vec[] = [];
  for (let r = rMin; r <= rMax; r += 16) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const p = { x: Math.round((center.x + Math.cos(a) * r) / 16) * 16, y: Math.round((center.y + Math.sin(a) * r) / 16) * 16 };
      if (!ok(p)) continue;
      const pv = sim.preview({ t: 'build', kind, pos: p });
      if (pv.ok || pv.reason === 'no-cash') cands.push(pv.pos);
    }
    if (cands.length && !score) break;
  }
  if (!cands.length) return null;
  if (score) cands.sort((a, b) => score(b) - score(a));
  return cands[0];
}

/** Ids of sources reachable from a node through the edges. */
function connectedSources(sim: Sim, from: Id): Id[] {
  const s = sim.state();
  const adj = new Map<Id, Id[]>();
  for (const e of s.edges) {
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push(e.b);
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push(e.a);
  }
  const srcIds = new Set(s.sources.map((x) => x.id));
  const seen = new Set([from]);
  const q = [from];
  const out: Id[] = [];
  while (q.length) {
    const u = q.shift()!;
    if (srcIds.has(u)) out.push(u);
    if (s.factories.some((f) => f.id === u) && u !== from) continue; // factories do not relay
    for (const v of adj.get(u) ?? []) if (!seen.has(v)) { seen.add(v); q.push(v); }
  }
  return out;
}

function cost(bal: Balance, kind: BuildKind): number {
  return kind === 'tower' ? bal.towers.tiers[0].cost : bal.sources[kind].tiers[0].cost;
}

/** Greedy: cheapest allowed source near each unconnected factory plus a T1 tower. Never upgrades. */
export function greedyBot(): Bot {
  const handled = new Set<Id>();
  return {
    name: 'greedy',
    act(sim, level, bal) {
      for (const f of sim.state().factories) {
        if (handled.has(f.id) || connectedSources(sim, f.id).length) continue;
        const kinds = level.allowed.filter((k) => k !== 'tower' && k !== 'battery') as BuildKind[];
        const kind = kinds.sort((a, b) => cost(bal, a) - cost(bal, b))[0];
        if (!kind || sim.state().cash < cost(bal, kind) + cost(bal, 'tower')) continue;
        const tp = findSpot(sim, 'tower', f.pos, 64, 128);
        if (!tp) continue;
        const sp = findSpot(sim, kind, tp, 64, 144, (p) => dist(p, f.pos) > 64);
        if (!sp) continue;
        sim.apply({ t: 'build', kind: 'tower', pos: tp });
        sim.apply({ t: 'build', kind, pos: sp });
        handled.add(f.id);
      }
    },
  };
}

/**
 * Planner: builds ahead of scheduled factories, a hub tower near each factory upgraded to carry its peak,
 * sources matched to the profile around the hub, upgrades towers on saturated edges, keeps a reserve.
 */
export function plannerBot(): Bot {
  const planned = new Map<Id, { hub?: Id; chainTip?: Id; sources: number }>();
  const LEAD_TICKS = 44;
  return {
    name: 'planner',
    act(sim, level, bal) {
      const s = sim.state();
      const gasMW = s.sources.filter((x) => x.kind === 'gas').reduce((a, x) => a + bal.sources.gas.tiers[x.tier - 1].mw, 0);
      const reserve = 1000 + gasMW * 3 * bal.sources.gas.fuelEurPerMWh;
      const can = (c: number) => sim.state().cash - c >= reserve;
      const co2Tight = level.objectives.some((o) => o.type === 'co2Max' || o.type === 'noGas');
      const pickKind = (f: { profile: string }): BuildKind => {
        if (f.profile === 'day' && level.allowed.includes('solar')) return 'solar';
        if (level.allowed.includes('gas') && !co2Tight) return 'gas';
        if (level.allowed.includes('wind')) return 'wind';
        return level.allowed.includes('gas') ? 'gas' : 'solar';
      };
      const upcoming = level.factories.filter((f) => f.arrivesAtTick <= s.tick + LEAD_TICKS);
      for (const f of upcoming) {
        const plan = planned.get(f.id) ?? { sources: 0 };
        planned.set(f.id, plan);
        const peak = bal.factories.peakMW[f.size];
        const kind = pickKind(f);
        const unit = kind === 'solar' ? bal.sources.solar.tiers[0].mw * 0.8 : kind === 'wind' ? bal.sources.wind.tiers[0].mw * 0.6 : bal.sources.gas.tiers[0].mw;
        const need = Math.max(1, Math.ceil(peak / unit));
        if (!plan.hub) {
          // Reuse a tower already in reach of the factory.
          const reuse = sim.state().towers
            .filter((t) => dist(t.pos, f.pos) <= bal.towers.tiers[t.tier - 1].reach)
            .sort((a, b) => dist(a.pos, f.pos) - dist(b.pos, f.pos))[0];
          if (reuse) plan.hub = reuse.id;
        }
        if (!plan.hub) {
          if (!can(cost(bal, 'tower'))) continue;
          const tp = findSpot(sim, 'tower', f.pos, 64, 112);
          if (!tp) continue;
          const r = sim.apply({ t: 'build', kind: 'tower', pos: tp });
          if (r.ok) plan.hub = r.id;
        }
        const hub = sim.state().towers.find((t) => t.id === plan.hub);
        if (!hub) continue;
        // Upgrade the hub until its wires carry the peak.
        const wiresNeeded = Math.min(level.maxTier, Math.ceil(peak / bal.towers.mwPerWire));
        if (hub.tier < wiresNeeded && !hub.build) {
          const pv = sim.preview({ t: 'upgrade', id: hub.id });
          if (pv.ok && can(pv.cost)) sim.apply({ t: 'upgrade', id: hub.id });
        }
        // Chain T1 towers from the hub toward the nearest tower that reaches a source, if close enough.
        if (!connectedSources(sim, hub.id).length && !hub.build && can(cost(bal, 'tower'))) {
          const fed = sim.state().towers
            .filter((t) => t.id !== hub.id && !t.build && connectedSources(sim, t.id).length)
            .sort((a, b) => dist(a.pos, hub.pos) - dist(b.pos, hub.pos))[0];
          const lastHop = plan.chainTip ? sim.state().towers.find((t) => t.id === plan.chainTip) : hub;
          if (fed && lastHop && dist(fed.pos, hub.pos) < 480) {
            const d = dist(lastHop.pos, fed.pos);
            if (d > bal.towers.tiers[0].reach) {
              const k = Math.min(1, 144 / d);
              const target = { x: lastHop.pos.x + (fed.pos.x - lastHop.pos.x) * k, y: lastHop.pos.y + (fed.pos.y - lastHop.pos.y) * k };
              const tp = findSpot(sim, 'tower', target, 0, 48, (p) => dist(p, lastHop.pos) <= bal.towers.tiers[0].reach);
              if (tp) {
                const r = sim.apply({ t: 'build', kind: 'tower', pos: tp });
                if (r.ok) plan.chainTip = r.id;
              }
            }
          }
        }
        if (plan.sources < need && connectedSources(sim, f.id).length < need + 1 && can(cost(bal, kind))) {
          const sp = findSpot(sim, kind, hub.pos, 64, 144, (p) => dist(p, f.pos) > 56,
            kind === 'gas' ? undefined : (p) => sim.cellFactor(kind as 'solar' | 'wind', p) - dist(p, hub.pos) / 1000);
          if (sp && sim.apply({ t: 'build', kind, pos: sp }).ok) plan.sources++;
        }
      }
      // Upgrade towers on edges that stay saturated.
      for (const e of sim.state().edges) {
        if (e.saturatedTicks < 4) continue;
        const towers = sim.state().towers.filter((t) => t.id === e.a || t.id === e.b).sort((a, b) => a.tier - b.tier);
        const t = towers[0];
        if (!t || t.build || t.tier >= level.maxTier) continue;
        const pv = sim.preview({ t: 'upgrade', id: t.id });
        if (pv.ok && can(pv.cost)) sim.apply({ t: 'upgrade', id: t.id });
      }
    },
  };
}

export interface BotResult {
  bot: string;
  stars: number;
  met: boolean[];
  profit: number;
  supply: number;
}

export function playLevel(sim: Sim, level: LevelDef, bal: Balance, bot: Bot): BotResult {
  sim.load(level, bal);
  while (sim.state().status === 'running') {
    bot.act(sim, level, bal);
    sim.tick();
  }
  const s = sim.state();
  return {
    bot: bot.name,
    stars: s.stars,
    met: s.objectives.map((o) => o.met),
    profit: s.totals.operatingProfitEur,
    supply: s.totals.demandMWh ? s.totals.deliveredMWh / s.totals.demandMWh : 0,
  };
}

export type { Factory };
