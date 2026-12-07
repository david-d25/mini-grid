// Real-time wrapper around Sim for the UI: runs as many ticks as the elapsed time and speed allow.

import type { Balance } from '../contracts/balance';
import type { GameController, GameEvent, Sim } from '../contracts/state';

const MAX_FRAME_MS = 250;

export class SimController implements GameController {
  private sp: 0 | 1 | 2 | 4 = 1;
  private last = 0;
  private acc = 0;
  private listeners = new Set<(e: GameEvent) => void>();
  constructor(readonly sim: Sim, private balance: Balance) {}
  private get msPerTick() {
    return this.balance.time.msPerDayAt1x / this.balance.time.ticksPerDay;
  }
  speed() {
    return this.sp;
  }
  setSpeed(s: 0 | 1 | 2 | 4) {
    this.sp = s;
  }
  update(nowMs: number): GameEvent[] {
    const dt = this.last ? Math.max(0, Math.min(MAX_FRAME_MS, nowMs - this.last)) : 0;
    this.last = nowMs;
    this.acc += dt * this.sp;
    const out: GameEvent[] = [];
    while (this.acc >= this.msPerTick && this.sim.state().status === 'running') {
      this.acc -= this.msPerTick;
      out.push(...this.sim.tick());
    }
    if (this.sim.state().status !== 'running') this.acc = 0;
    for (const e of out) for (const l of this.listeners) l(e);
    return out;
  }
  alpha() {
    return Math.min(1, this.acc / this.msPerTick);
  }
  onEvent(l: (e: GameEvent) => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
}
