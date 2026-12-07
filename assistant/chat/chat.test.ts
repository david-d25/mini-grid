import { describe, expect, it, vi } from 'vitest';
import { MockSim, LEVEL_1, BALANCE } from '../../contracts/mocks';
import type { LevelDef } from '../../contracts/level';
import { SAFE_AREA } from '../../contracts/level';
import { compactState, findSites } from './snapshot';
import { runSimulate } from './simulate';
import { Reactions } from './reactions';
import { ask } from './api';
import { REACTION_COOLDOWN_SEC, MAX_SIM_HOURS } from '../../contracts/assistant';
import type { AssistantResponse } from '../../contracts/assistant';

function sim() {
  const s = new MockSim();
  s.load(LEVEL_1, BALANCE);
  return s;
}

describe('snapshot', () => {
  it('builds a compact state with sites', () => {
    const s = sim();
    const c = compactState(s, LEVEL_1, null, null);
    expect(c.time).toMatch(/^\d\d:\d\d$/);
    expect(c.allowed).toEqual(LEVEL_1.allowed);
    const kinds = new Set(c.sites.map((x) => x.kind));
    for (const k of kinds) expect(LEVEL_1.allowed).toContain(k);
    for (const k of kinds) {
      const of = c.sites.filter((x) => x.kind === k);
      expect(of.length).toBeLessThanOrEqual(3);
      for (let i = 0; i < of.length; i++)
        for (let j = i + 1; j < of.length; j++) expect(Math.hypot(of[i].pos.x - of[j].pos.x, of[i].pos.y - of[j].pos.y)).toBeGreaterThanOrEqual(64);
    }
    for (const x of c.sites) {
      expect(x.pos.x).toBeGreaterThanOrEqual(SAFE_AREA.x0);
      expect(x.pos.y).toBeLessThanOrEqual(SAFE_AREA.y1 + 16);
    }
  });
  it('only kinds the level allows', () => {
    const lvl = { ...LEVEL_1, allowed: ['tower', 'wind'] } as LevelDef;
    expect(findSites(sim(), lvl).every((x) => x.kind === 'wind')).toBe(true);
  });
});

describe('runSimulate', () => {
  it('runs baseline and actions on clones without touching the sim', () => {
    const s = sim();
    const before = JSON.stringify(s.state());
    const r = runSimulate(s, { actions: [{ t: 'build', kind: 'solar', pos: { x: 640, y: 352 } }, { t: 'upgrade', id: 'nope' }], hours: 6 });
    expect(JSON.stringify(s.state())).toBe(before);
    expect(r.hours).toBe(6);
    expect(r.rejected).toHaveLength(1);
    expect(r.costEur).toBeGreaterThan(0);
    expect(r.delta.operatingProfitEur).toBe(r.withActions.operatingProfitEur - r.baseline.operatingProfitEur);
    expect(runSimulate(s, { actions: [], hours: 999 }).hours).toBe(MAX_SIM_HOURS);
  });
});

describe('reactions', () => {
  function setup() {
    let t = 0;
    const said: string[] = [];
    const s = sim();
    const r = new Reactions(() => s.state(), (line) => said.push(line), () => t);
    return { r, said, s, advance: (d: number) => (t += d) };
  }
  it('respects the cooldown, except for mascotClicked', () => {
    const { r, said, advance } = setup();
    r.onEvent({ t: 'cashLow' });
    r.onEvent({ t: 'bankrupt' });
    expect(said).toHaveLength(1);
    r.fire('mascotClicked');
    expect(said).toHaveLength(2);
    advance(REACTION_COOLDOWN_SEC);
    r.onEvent({ t: 'bankrupt' });
    expect(said).toHaveLength(3);
  });
  it('never repeats a line twice in a row and fills placeholders', () => {
    const { r, said, s, advance } = setup();
    const f = s.state().factories[0];
    for (let i = 0; i < 6; i++) {
      advance(REACTION_COOLDOWN_SEC);
      if (f) r.onEvent({ t: 'blackout', id: f.id });
      else r.onEvent({ t: 'weatherChanged', weather: { cloud: 'cloudy', wind: 'windy', sun: 0 } });
    }
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
    for (const l of said) expect(l).not.toMatch(/\{\w+\}/);
  });
  it('fires idle60s once per idle stretch', () => {
    const { r, said, advance } = setup();
    advance(61);
    r.poll();
    r.poll();
    expect(said).toHaveLength(1);
  });
});

describe('ask (tool loop)', () => {
  const snap = () => compactState(sim(), LEVEL_1, null, null);
  const fakeFetch = (responses: AssistantResponse[]) => {
    const bodies: unknown[] = [];
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    });
    return { f: f as unknown as typeof fetch, bodies };
  };
  it('runs tool calls and sends results back', async () => {
    const { f, bodies } = fakeFetch([
      { type: 'toolCalls', continuation: 'c', calls: [{ callId: 'x', name: 'simulate', args: { actions: [], hours: 2 } }] },
      { type: 'text', text: 'Done.', mood: 'smug' },
    ]);
    const s = sim();
    const r = await ask([{ role: 'user', content: 'what if' }], snap, (a) => runSimulate(s, a), f);
    expect(r.text).toBe('Done.');
    expect((bodies[1] as { continuation: string }).continuation).toBe('c');
  });
  it('never throws: errors become an asleep line', async () => {
    const bad = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    const r = await ask([{ role: 'user', content: 'hi' }], snap, () => ({}) as never, bad);
    expect(r.type).toBe('text');
    expect(r.text.length).toBeGreaterThan(0);
    const { f } = fakeFetch([{ type: 'error', code: 'rate_limited', retryAfterSec: 5 }]);
    expect((await ask([{ role: 'user', content: 'hi' }], snap, () => ({}) as never, f)).text.length).toBeGreaterThan(0);
  });
});
