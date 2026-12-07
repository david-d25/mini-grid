// The simulate tool: the same hours run twice on clones, without and with the actions.
import type { SimMetrics, SimulateResult } from '../../contracts/assistant';
import { MAX_SIM_HOURS } from '../../contracts/assistant';
import type { Command, GameState, Sim } from '../../contracts/state';

type T = GameState['totals'];

function metrics(a: T, b: T, cashEnd: number): SimMetrics {
  const del = b.deliveredMWh - a.deliveredMWh;
  const dem = b.demandMWh - a.demandMWh;
  return {
    operatingProfitEur: Math.round(b.operatingProfitEur - a.operatingProfitEur),
    supplyRatio: dem > 0 ? Math.round((del / dem) * 1000) / 1000 : 1,
    co2t: Math.round((b.co2t - a.co2t) * 10) / 10,
    blackoutHours: b.blackoutHours - a.blackoutHours,
    saturatedEdgeHours: Math.round((b.saturatedEdgeHours - a.saturatedEdgeHours) * 10) / 10,
    cashEnd: Math.round(cashEnd),
  };
}

function run(sim: Sim, ticks: number): SimMetrics {
  const start = structuredClone(sim.state().totals) as T;
  for (let i = 0; i < ticks && sim.state().status === 'running'; i++) sim.tick();
  const s = sim.state();
  return metrics(start, s.totals, s.cash);
}

export function runSimulate(sim: Sim, args: { actions: Command[]; hours: number }): SimulateResult {
  const hours = Math.min(MAX_SIM_HOURS, Math.max(1, Math.round(Number(args.hours) || 1)));
  const ticks = hours * 4;
  const baseline = run(sim.clone(), ticks);
  const other = sim.clone();
  const rejected: SimulateResult['rejected'] = [];
  let costEur = 0;
  for (const action of args.actions ?? []) {
    const p = other.preview(action);
    const r = other.apply(action);
    if (!r.ok) {
      rejected.push({ action, reason: r.message || r.reason });
      continue;
    }
    costEur += action.t === 'demolish' ? -(p.refund ?? 0) : p.cost;
  }
  const withActions = run(other, ticks);
  const delta: SimMetrics = {
    operatingProfitEur: withActions.operatingProfitEur - baseline.operatingProfitEur,
    supplyRatio: Math.round((withActions.supplyRatio - baseline.supplyRatio) * 1000) / 1000,
    co2t: Math.round((withActions.co2t - baseline.co2t) * 10) / 10,
    blackoutHours: withActions.blackoutHours - baseline.blackoutHours,
    saturatedEdgeHours: Math.round((withActions.saturatedEdgeHours - baseline.saturatedEdgeHours) * 10) / 10,
    cashEnd: withActions.cashEnd - baseline.cashEnd,
  };
  return { hours, costEur: Math.round(costEur), baseline, withActions, delta, rejected };
}
