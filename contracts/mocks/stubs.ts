// Throwaway stand-ins for the sim controller, world renderer and mascot, so the scaffold runs and every
// worker sees a working screen from minute 0. Each worker replaces the stub for its own module.

import type { Balance } from '../balance';
import type { Mascot, MascotState } from '../assistant';
import { WORLD, type LevelDef } from '../level';
import type { Pick, ViewState, WorldRenderer } from '../render';
import type { GameController, GameEvent, GameState, Sim, Vec } from '../state';
import { C, INK, PAPER } from '../theme';

export class StubController implements GameController {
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
    const dt = this.last ? Math.min(250, nowMs - this.last) : 0;
    this.last = nowMs;
    this.acc += dt * this.sp;
    const out: GameEvent[] = [];
    while (this.acc >= this.msPerTick && this.sim.state().status === 'running') {
      this.acc -= this.msPerTick;
      out.push(...this.sim.tick());
    }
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

const TERRAIN_FILL: Record<string, string> = { water: C.water, forest: C.forest, city: C.city, hill: C.hill, road: C.road };

/** Debug renderer: flat shapes, no art. Enough to click on things. */
export function createStubRenderer(canvas: HTMLCanvasElement): WorldRenderer {
  const ctx = canvas.getContext('2d')!;
  let level: LevelDef | null = null;
  let scale = 1, ox = 0, oy = 0;
  let last: Readonly<GameState> | null = null;
  const nodes = () => (last ? [...last.towers, ...last.sources, ...last.factories] : []);
  const posOf = (id: string) => nodes().find((n) => n.id === id)?.pos;
  const r: WorldRenderer = {
    setLevel(l) {
      level = l;
    },
    resize(w, h) {
      canvas.width = w;
      canvas.height = h;
      scale = Math.min(w / WORLD.w, h / WORLD.h);
      ox = (w - WORLD.w * scale) / 2;
      oy = (h - WORLD.h * scale) / 2;
    },
    toWorld: (p) => ({ x: (p.x - ox) / scale, y: (p.y - oy) / scale }),
    toScreen: (p) => ({ x: p.x * scale + ox, y: p.y * scale + oy }),
    render(state, _alpha, view: ViewState) {
      last = state;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, ox, oy);
      ctx.fillStyle = C.grass;
      ctx.fillRect(0, 0, WORLD.w, WORLD.h);
      for (const t of level?.terrain ?? []) {
        ctx.beginPath();
        t.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (t.type === 'road') {
          ctx.strokeStyle = C.road;
          ctx.lineWidth = 10;
          ctx.stroke();
        } else {
          ctx.fillStyle = TERRAIN_FILL[t.type] ?? C.grassDark;
          ctx.fill();
        }
      }
      for (const e of state.edges) {
        const a = posOf(e.a), b = posOf(e.b);
        if (!a || !b) continue;
        ctx.strokeStyle = e.saturatedTicks > 0 ? C.danger : INK;
        ctx.lineWidth = e.wires;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const isOn = (p: Pick | null, id: string) => !!p && p.id === id;
      for (const n of nodes()) {
        const isFactory = 'profile' in n;
        ctx.fillStyle = isFactory ? (n.deliveredMW < n.demandMW * 0.9 && n.demandMW > 0 ? C.roof : C.brick) : 'kind' in n ? (n.kind === 'solar' ? C.solar : n.kind === 'gas' ? C.concrete : C.metal) : C.wood;
        const s = isFactory ? 22 : 'kind' in n ? 16 : 6;
        ctx.fillRect(n.pos.x - s, n.pos.y - s, s * 2, s * 2);
        ctx.lineWidth = isOn(view.selected, n.id) ? 4 : isOn(view.hover, n.id) || view.highlight.includes(n.id) ? 3 : 2;
        ctx.strokeStyle = isOn(view.hover, n.id) || isOn(view.selected, n.id) ? PAPER : INK;
        ctx.strokeRect(n.pos.x - s, n.pos.y - s, s * 2, s * 2);
      }
      if (view.ghost) {
        const g = view.ghost.preview;
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = g.ok ? C.money : C.danger;
        ctx.fillRect(g.pos.x - 14, g.pos.y - 14, 28, 28);
        if (g.reach) {
          ctx.strokeStyle = PAPER;
          ctx.beginPath();
          ctx.arc(g.pos.x, g.pos.y, g.reach, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      if (view.arrowAt) {
        ctx.fillStyle = C.power;
        ctx.beginPath();
        ctx.moveTo(view.arrowAt.x, view.arrowAt.y - 8);
        ctx.lineTo(view.arrowAt.x - 10, view.arrowAt.y - 28);
        ctx.lineTo(view.arrowAt.x + 10, view.arrowAt.y - 28);
        ctx.fill();
      }
    },
    pick(screen: Vec): Pick | null {
      const p = r.toWorld(screen);
      for (const n of nodes()) {
        const s = 'profile' in n ? 22 : 'kind' in n ? 16 : 8;
        if (Math.abs(p.x - n.pos.x) <= s && Math.abs(p.y - n.pos.y) <= s) {
          return { kind: 'profile' in n ? 'factory' : 'kind' in n ? 'source' : 'tower', id: n.id };
        }
      }
      return null;
    },
    destroy() {},
  };
  return r;
}

/** Placeholder mascot: a paper rectangle with two eyes that follow lookAt. */
export function createStubMascot(canvas: HTMLCanvasElement): Mascot {
  const ctx = canvas.getContext('2d')!;
  let state: MascotState = 'idle';
  let look: Vec | null = null;
  return {
    setState: (s) => void (state = s),
    lookAt: (p) => void (look = p),
    pointAt: (p) => void (look = p),
    setMood: () => {},
    destroy: () => {},
    frame(t) {
      const { width: w, height: h } = canvas;
      ctx.clearRect(0, 0, w, h);
      const y = h / 2 + Math.sin(t * 2) * 4;
      ctx.fillStyle = PAPER;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.fillRect(w / 2 - 30, y - 40, 60, 80);
      ctx.strokeRect(w / 2 - 30, y - 40, 60, 80);
      const rect = canvas.getBoundingClientRect();
      const dx = look ? Math.sign(look.x - (rect.left + w / 2)) * 3 : 0;
      ctx.fillStyle = state === 'attention' ? C.danger : INK;
      for (const ex of [-10, 10]) ctx.fillRect(w / 2 + ex - 3 + dx, y - 22, 6, state === 'thinking' ? 2 : 8);
    },
  };
}
