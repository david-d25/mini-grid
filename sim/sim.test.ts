import { describe, expect, it } from 'vitest';
import balanceJson from '../content/balance.json';
import level1 from '../content/levels/1.json';
import level3 from '../content/levels/3.json';
import level5 from '../content/levels/5.json';
import type { Balance } from '../contracts/balance';
import type { LevelDef } from '../contracts/level';
import type { Command, Sim } from '../contracts/state';
import { FlowGraph } from './flow';
import { createSim } from './index';

const B = balanceJson as unknown as Balance;
const L1 = level1 as unknown as LevelDef;
const L3 = level3 as unknown as LevelDef;
const L5 = level5 as unknown as LevelDef;

/** A blank test level: open field, one factory. */
function testLevel(over: Partial<LevelDef> = {}): LevelDef {
  return {
    id: 'test', number: 1, name: 'Test', blurb: '', days: 2, startMinute: 0, startCash: 100000, seed: 1,
    allowed: ['tower', 'solar', 'wind', 'gas', 'battery'], maxTier: 3,
    terrain: [{ type: 'water', points: [[600, 500], [700, 500], [700, 600], [600, 600]] }],
    factories: [{ id: 'f1', name: 'F', pos: { x: 400, y: 304 }, size: 'S', profile: 'allday', arrivesAtTick: 0 }],
    prebuilt: [],
    weather: [{ tick: 0, cloud: 'clear', wind: 'windy' }],
    objectives: [
      { id: 'a', type: 'supplyRatio', min: 0.5, label: 'a' },
      { id: 'b', type: 'operatingProfit', min: 1000, label: 'b' },
      { id: 'c', type: 'noGas', label: 'c' },
    ],
    ...over,
  };
}

function finish(sim: Sim, n = 200) {
  for (let i = 0; i < n; i++) sim.tick();
}

function runTicks(sim: Sim, n: number) {
  for (let i = 0; i < n; i++) sim.tick();
}

describe('max flow', () => {
  it('finds the max flow of a diamond', () => {
    const g = new FlowGraph();
    const [s, a, b, t] = [g.addNode(), g.addNode(), g.addNode(), g.addNode()];
    g.addArc(s, a, 3); g.addArc(s, b, 2); g.addArc(a, b, 1, 1); g.addArc(a, t, 2); g.addArc(b, t, 3);
    expect(g.maxFlow(s, t)).toBeCloseTo(5);
  });
  it('respects a bottleneck and can be augmented later', () => {
    const g = new FlowGraph();
    const [s, a, t] = [g.addNode(), g.addNode(), g.addNode()];
    const e = g.addArc(s, a, 10);
    g.addArc(a, t, 4, 4);
    expect(g.maxFlow(s, t)).toBeCloseTo(4);
    g.res[e] += 5;
    expect(g.maxFlow(s, t)).toBeCloseTo(0);
    expect(g.flowOf(e)).toBeCloseTo(4);
  });
});

describe('grid', () => {
  it('line capacity is min wires and the flow is capped by it', () => {
    const sim = createSim();
    sim.load(testLevel({
      factories: [{ id: 'f1', name: 'F', pos: { x: 448, y: 304 }, size: 'L', profile: 'allday', arrivesAtTick: 0 }],
      prebuilt: [
        { id: 'g1', kind: 'gas', pos: { x: 96, y: 304 }, tier: 3 },
        { id: 'ta', kind: 'tower', pos: { x: 192, y: 304 }, tier: 2 },
        { id: 'tb', kind: 'tower', pos: { x: 304, y: 304 }, tier: 1 },
      ],
    }), B);
    const e = sim.state().edges.find((x) => x.id === 'e-ta-tb')!;
    expect(e.wires).toBe(1);
    expect(e.capacityMW).toBe(B.towers.mwPerWire);
    sim.tick();
    expect(sim.state().factories[0].deliveredMW).toBeCloseTo(3);
    expect(sim.state().edges.find((x) => x.id === 'e-ta-tb')!.saturatedTicks).toBe(1);
  });

  it('solar gives 0 at night', () => {
    const sim = createSim();
    sim.load(testLevel({ prebuilt: [{ id: 's1', kind: 'solar', pos: { x: 304, y: 304 }, tier: 1 }] }), B);
    sim.tick(); // 00:15
    expect(sim.state().weather.sun).toBe(0);
    expect(sim.state().sources[0].availableMW).toBe(0);
    runTicks(sim, 51); // 13:00
    expect(sim.state().sources[0].availableMW).toBeGreaterThan(0);
  });

  it('penalty maths: undelivered demand costs price x penaltyShare', () => {
    const sim = createSim();
    sim.load(testLevel(), B);
    sim.tick(); // 00:15, nothing built: full demand unserved
    const price = B.economy.priceByHour[0];
    const expected = B.factories.peakMW.S * 0.25 * price * B.economy.penaltyShare;
    expect(sim.state().totals.penaltyEur).toBeCloseTo(expected);
    expect(sim.state().cash).toBeCloseTo(100000 - expected);
  });

  it('gas only covers the deficit and costs fuel for what it burns', () => {
    const sim = createSim();
    sim.load(testLevel({
      prebuilt: [
        { id: 'g1', kind: 'gas', pos: { x: 304, y: 400 }, tier: 1 },
        { id: 'w1', kind: 'wind', pos: { x: 304, y: 208 }, tier: 1 },
        { id: 't1', kind: 'tower', pos: { x: 320, y: 304 }, tier: 2 },
      ],
    }), B);
    sim.tick();
    const s = sim.state();
    const wind = s.sources.find((x) => x.id === 'w1')!;
    const gas = s.sources.find((x) => x.id === 'g1')!;
    expect(wind.outputMW).toBeCloseTo(wind.availableMW);
    expect(gas.outputMW).toBeCloseTo(B.factories.peakMW.S - wind.availableMW);
    expect(s.totals.fuelEur).toBeCloseTo(gas.outputMW * 0.25 * B.sources.gas.fuelEurPerMWh);
    expect(s.totals.co2t).toBeCloseTo(gas.outputMW * 0.25 * B.sources.gas.co2tPerMWh);
  });

  it('bankrupt turns gas off and rejects builds', () => {
    const sim = createSim();
    sim.load(testLevel({
      startCash: 10,
      factories: [{ id: 'f1', name: 'F', pos: { x: 400, y: 304 }, size: 'L', profile: 'allday', arrivesAtTick: 0 }],
      prebuilt: [{ id: 'g1', kind: 'gas', pos: { x: 304, y: 400 }, tier: 1 }, { id: 't1', kind: 'tower', pos: { x: 320, y: 304 }, tier: 2 }],
    }), B);
    const ev = sim.tick();
    expect(ev.some((e) => e.t === 'bankrupt')).toBe(true);
    expect(sim.state().cash).toBeLessThanOrEqual(0);
    sim.tick();
    expect(sim.state().sources[0].outputMW).toBe(0);
    const r = sim.apply({ t: 'build', kind: 'tower', pos: { x: 800, y: 300 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('no-cash');
  });

  it('rejects with every reason', () => {
    const sim = createSim();
    sim.load(testLevel({ allowed: ['tower', 'solar'], maxTier: 2, prebuilt: [{ id: 't1', kind: 'tower', pos: { x: 320, y: 304 }, tier: 2 }] }), B);
    const r = (c: Command) => sim.preview(c).reason;
    expect(r({ t: 'build', kind: 'tower', pos: { x: 640, y: 544 } })).toBe('not-buildable');
    expect(sim.preview({ t: 'build', kind: 'tower', pos: { x: 640, y: 544 } }).message).toBe("Can't build on water");
    expect(r({ t: 'build', kind: 'tower', pos: { x: 5, y: 5 } })).toBe('not-buildable');
    expect(r({ t: 'build', kind: 'tower', pos: { x: 336, y: 304 } })).toBe('occupied');
    expect(r({ t: 'build', kind: 'gas', pos: { x: 800, y: 304 } })).toBe('not-allowed');
    expect(r({ t: 'upgrade', id: 't1' })).toBe('max-tier');
    expect(r({ t: 'upgrade', id: 'nope' })).toBe('unknown-id');
    const ok = sim.apply({ t: 'build', kind: 'tower', pos: { x: 480, y: 304 } });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(r({ t: 'upgrade', id: ok.id })).toBe('busy');
    const p = sim.preview({ t: 'build', kind: 'tower', pos: { x: 208, y: 304 } });
    expect(p.newEdges).toContainEqual(['new', 't1']);
  });
});

describe('determinism and cloning', () => {
  const actions: Command[] = [
    { t: 'build', kind: 'solar', pos: { x: 528, y: 288 } },
    { t: 'build', kind: 'tower', pos: { x: 528, y: 400 } },
    { t: 'build', kind: 'wind', pos: { x: 800, y: 300 } },
    { t: 'build', kind: 'tower', pos: { x: 750, y: 400 } },
  ];
  const play = () => {
    const sim = createSim();
    sim.load(L3, B);
    actions.forEach((a) => sim.apply(a));
    finish(sim, 400);
    return sim.state().totals;
  };
  it('same seed and actions give the same totals', () => {
    expect(play()).toEqual(play());
  });
  it('a clone is independent', () => {
    const sim = createSim();
    sim.load(L1, B);
    sim.apply({ t: 'build', kind: 'solar', pos: { x: 704, y: 352 } });
    const c = sim.clone();
    runTicks(c, 50);
    c.apply({ t: 'build', kind: 'tower', pos: { x: 800, y: 352 } });
    expect(sim.state().tick).toBe(0);
    expect(sim.state().towers.length).toBe(0);
    expect(c.state().towers.length).toBe(1);
  });
  it('fires levelEnded once and counts stars', () => {
    const sim = createSim();
    sim.load(L1, B);
    const ev = [] as string[];
    for (let i = 0; i < 300; i++) ev.push(...sim.tick().map((e) => e.t));
    expect(ev.filter((e) => e === 'levelEnded').length).toBe(1);
    expect(sim.state().status).toBe('ended');
  });
});

describe('performance', () => {
  it('level 5 with 20 objects: tick < 1 ms, 2 x 192 ticks on a clone < 100 ms', () => {
    const sim = createSim();
    sim.load(L5, B);
    const spots = [] as { x: number; y: number }[];
    for (let y = 160; y <= 600 && spots.length < 40; y += 96) for (let x = 64; x <= 1200; x += 112) spots.push({ x, y });
    let built = 0;
    for (const p of spots) {
      if (built >= 16) break;
      const r = sim.apply({ t: 'build', kind: built % 3 ? 'tower' : 'solar', pos: p });
      if (r.ok) built++;
    }
    runTicks(sim, 40);
    expect(sim.state().towers.length + sim.state().sources.length).toBeGreaterThanOrEqual(18);
    let t0 = performance.now();
    runTicks(sim, 100);
    const perTick = (performance.now() - t0) / 100;
    expect(perTick).toBeLessThan(1);
    t0 = performance.now();
    for (let k = 0; k < 2; k++) runTicks(sim.clone(), 192);
    expect(performance.now() - t0).toBeLessThan(100);
  });
});
