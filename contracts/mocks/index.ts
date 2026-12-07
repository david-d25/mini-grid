// Ready-made mock state for level 1 with a farm and a tower chain, for renderer and UI work.

import level1 from '../../content/levels/1.json';
import balanceJson from '../../content/balance.json';
import type { LevelDef } from '../level';
import type { Balance } from '../balance';
import type { GameState } from '../state';
import { MockSim } from './mockSim';

export { MockSim } from './mockSim';
export { mockAssistant } from './mockAssistant';

export const LEVEL_1 = level1 as unknown as LevelDef;
export const BALANCE = balanceJson as unknown as Balance;

/** Level 1 at 14:00 on day 1: a finished solar farm and one tower feeding the Brickworks. */
export function mockState(): GameState {
  const sim = new MockSim();
  sim.load(LEVEL_1, BALANCE);
  sim.apply({ t: 'build', kind: 'solar', pos: { x: 640, y: 352 } });
  sim.apply({ t: 'build', kind: 'tower', pos: { x: 768, y: 352 } });
  for (let i = 0; i < 28; i++) sim.tick(); // 07:00 -> 14:00; the farm finishes at 13:00
  return structuredClone(sim.state()) as GameState;
}
export { StubController, createStubRenderer, createStubMascot } from './stubs';
