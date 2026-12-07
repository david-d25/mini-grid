import { createMascot } from './index';

const canvas = document.getElementById('m') as HTMLCanvasElement;
const target = document.getElementById('t') as HTMLElement;
const dpr = window.devicePixelRatio || 1;
canvas.width = Math.round(240 * dpr);
canvas.height = Math.round(280 * dpr);
const m = createMascot(canvas);
let looking = false;
let mouse = { x: 0, y: 0 };

const corners: Record<string, [string, string]> = {
  tl: ['10px', '10px'], tr: [`${innerWidth - 250}px`, '10px'], bl: ['10px', `${innerHeight - 290}px`], br: [`${innerWidth - 250}px`, `${innerHeight - 290}px`], c: [`${innerWidth / 2 - 120}px`, `${innerHeight / 2 - 140}px`],
};
function move(k: string) { const [l, t] = corners[k]; canvas.style.left = l; canvas.style.top = t; }
move('bl');
target.style.display = 'none';

document.querySelectorAll<HTMLButtonElement>('button[data-state]').forEach((b) => b.addEventListener('click', () => m.setState(b.dataset.state as 'idle')));
document.querySelectorAll<HTMLButtonElement>('button[data-mood]').forEach((b) => b.addEventListener('click', () => m.setMood(b.dataset.mood as 'neutral')));
document.querySelectorAll<HTMLButtonElement>('button[data-corner]').forEach((b) => b.addEventListener('click', () => move(b.dataset.corner!)));
document.getElementById('look')!.addEventListener('click', (e) => { looking = !looking; (e.target as HTMLElement).textContent = `Look at cursor: ${looking ? 'on' : 'off'}`; if (!looking) m.lookAt(null); });
document.getElementById('clear')!.addEventListener('click', () => { m.pointAt(null); target.style.display = 'none'; });
addEventListener('mousemove', (e) => { mouse = { x: e.clientX, y: e.clientY }; });
addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) return;
  m.pointAt({ x: e.clientX, y: e.clientY });
  target.style.display = 'block'; target.style.left = `${e.clientX}px`; target.style.top = `${e.clientY}px`;
});
(window as unknown as { mascot: unknown }).mascot = m;
function loop(ms: number) {
  if (looking) m.lookAt(mouse);
  m.frame(ms / 1000);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
