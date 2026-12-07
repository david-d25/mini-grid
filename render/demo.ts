import { createWorldRenderer } from './index';
import { MockSim, BALANCE, LEVEL_1 } from '../contracts/mocks';
import level3 from '../content/levels/3.json';
import type { LevelDef } from '../contracts/level';
import type { Pick, ViewState } from '../contracts/render';
import type { BuildKind } from '../contracts/state';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info')!;
let sim = new MockSim();
const rend = createWorldRenderer(canvas, (k, p) => (sim as unknown as { cellFactor(k: string, p: unknown): number }).cellFactor(k, p));
const view: ViewState = { hover: null, selected: null, ghost: null, overlay: null, highlight: [], arrowAt: null };
let ghostKind: BuildKind | '' = '';
let mouse = { x: 0, y: 0 };
let speedMul = 1;

function load(l: LevelDef) {
  sim = new MockSim();
  sim.load(l, BALANCE);
  rend.setLevel(l);
  const f = sim.state().factories[0];
  const p = (dx: number, dy: number) => ({ x: Math.round((f.pos.x + dx) / 16) * 16, y: Math.round((f.pos.y + dy) / 16) * 16 });
  const tries: [BuildKind, number, number][] = [['solar', -260, 40], ['tower', -140, 20], ['tower', -60, 10], ['wind', -230, -110], ['gas', -200, 130], ['battery', -100, 120]];
  for (const [k, dx, dy] of tries) sim.apply({ t: 'build', kind: k, pos: p(dx, dy) });
  for (let i = 0; i < 16; i++) sim.tick();
  // an unpowered factory: remove wires to the second factory if any
  const st = sim.state() as { edges: { a: string; b: string }[]; factories: { id: string }[] };
  const second = st.factories[1];
  if (second) st.edges = st.edges.filter((e) => e.a !== second.id && e.b !== second.id);
  console.log('factories', st.factories.length);
}
load(LEVEL_1);

function resize() { rend.resize(window.innerWidth, window.innerHeight); }
addEventListener('resize', resize);
resize();

canvas.addEventListener('mousemove', (e) => {
  mouse = { x: e.clientX, y: e.clientY };
  view.hover = rend.pick(mouse);
  updateGhost();
});
canvas.addEventListener('click', () => { view.selected = view.hover as Pick | null; });
function updateGhost() {
  if (!ghostKind) { view.ghost = null; return; }
  const w = rend.toWorld(mouse);
  const pv = sim.preview({ t: 'build', kind: ghostKind, pos: w });
  view.ghost = { kind: ghostKind, preview: pv };
}
document.querySelectorAll<HTMLButtonElement>('button[data-level]').forEach((b) => b.addEventListener('click', () => load(b.dataset.level === '1' ? LEVEL_1 : (level3 as unknown as LevelDef))));
document.querySelectorAll<HTMLButtonElement>('button[data-ghost]').forEach((b) => b.addEventListener('click', () => { ghostKind = b.dataset.ghost as BuildKind | ''; updateGhost(); }));
document.querySelectorAll<HTMLButtonElement>('button[data-overlay]').forEach((b) => b.addEventListener('click', () => { view.overlay = (b.dataset.overlay || null) as 'solar' | 'wind' | null; }));
const toggleGrey = () => { canvas.style.filter = canvas.style.filter ? '' : 'grayscale(1)'; };
document.getElementById('grey')!.addEventListener('click', toggleGrey);
document.getElementById('fast')!.addEventListener('click', () => { speedMul = speedMul === 1 ? 4 : 1; });
document.getElementById('night')!.addEventListener('click', () => { for (let i = 0; i < 96 && sim.state().minuteOfDay !== 22 * 60; i++) sim.tick(); });
addEventListener('keydown', (e) => { if (e.key === 'g' || e.key === 'G') toggleGrey(); });

let acc = 0, last = 0, frames = 0, fpsT = 0, fps = 0;
function loop(ms: number) {
  const dt = last ? ms - last : 0;
  last = ms;
  acc += dt * speedMul;
  while (acc > 100) { acc -= 100; if (sim.state().status === 'running') sim.tick(); }
  rend.render(sim.state(), acc / 100, view, ms / 1000);
  frames++; fpsT += dt;
  if (fpsT > 500) { fps = Math.round((frames * 1000) / fpsT); frames = 0; fpsT = 0; }
  const s = sim.state();
  info.textContent = `${fps} fps | ${String(Math.floor(s.minuteOfDay / 60)).padStart(2, '0')}:${String(s.minuteOfDay % 60).padStart(2, '0')} | ${s.weather.cloud}/${s.weather.wind} | hover ${view.hover?.kind ?? '-'} ${view.hover?.id ?? ''}`;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
(window as unknown as { demo: unknown }).demo = { view, sim: () => sim, rend };
