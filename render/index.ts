// World renderer: pre-rendered terrain, sprites, wires, markers, living world. Canvas 2D, no Vue.
import type { RenderModule } from '../contracts/modules';
import type { Pick, ViewState, WorldRenderer } from '../contracts/render';
import type { Edge, Factory, GameState, Id, Source, Tower, Vec } from '../contracts/state';
import { WORLD, type LevelDef, GRID } from '../contracts/level';
import { TERMINAL, TOWER_ATTACH, WIRE_HIT_PX, WIRE_SAG, type DrawArgs } from '../contracts/sprites';
import { C, FONT, INK, PAPER, TINT, shade } from '../contracts/theme';
import { lite, mix, rgb, rng } from './color';
import balance from '../content/balance.json';
import { buildTerrain, type TerrainDyn } from './terrain';
import { factorySprites, sourceSprites, towerSprites, type ObjSprite } from './sprites';

const TAU = Math.PI * 2;
const WIND_AMT = { calm: 0.1, breeze: 0.35, windy: 0.7, strong: 1 } as const;
const CLOUD_AMT = { clear: 2, cloudy: 5.5, overcast: 10 } as const;
const DASH = [3, 9];
/** Game ticks per real second at 1x; clouds drift in proportion to the observed game speed. */
const TICKS_PER_SEC_1X = balance.time.ticksPerDay / (balance.time.msPerDayAt1x / 1000);
const PAUSED_CLOUD_SPEED = 0.3; // clouds still drift a little while paused
const NO_DASH: number[] = [];

interface Node {
  id: Id;
  kind: 'tower' | 'source' | 'factory';
  skind: 'tower' | 'solar' | 'wind' | 'gas' | 'battery' | 'factory';
  tier: number;
  x: number; // base point
  y: number;
  obj: Tower | Source | Factory;
  sprite: ObjSprite<never>;
  w: number;
  h: number;
  height: number;
}

const CROWN = [shade(C.forest, 0.14), C.forest];
const CROWN_HI = [lite(C.forest, 0.22), lite(C.forest, 0.34)];
const NIGHT_RGB = rgb(TINT.night), DUSK_RGB = rgb(TINT.dusk);

/** Day/night: returns night 0..1 and writes the multiply colour into `tintOut`. */
function dayLight(minute: number, tintOut: number[]): number {
  const h = (minute / 60) % 24;
  let night: number, a: number[], b: number[], t: number;
  const W = [255, 255, 255];
  if (h < 5 || h >= 21) { night = 1; a = b = NIGHT_RGB; t = 0; }
  else if (h < 6.5) { t = (h - 5) / 1.5; night = 1 - 0.5 * t; a = NIGHT_RGB; b = DUSK_RGB; }
  else if (h < 8) { t = (h - 6.5) / 1.5; night = 0.5 - 0.5 * t; a = DUSK_RGB; b = W; }
  else if (h < 17) { night = 0; a = b = W; t = 0; }
  else if (h < 18.5) { t = (h - 17) / 1.5; night = 0.5 * t; a = W; b = DUSK_RGB; }
  else { t = (h - 18.5) / 2.5; night = 0.5 + 0.5 * t; a = DUSK_RGB; b = NIGHT_RGB; }
  for (let i = 0; i < 3; i++) tintOut[i] = 255 - (255 - (a[i] + (b[i] - a[i]) * t)) * 0.72;
  return night;
}

function quadPt(ax: number, ay: number, cx: number, cy: number, bx: number, by: number, t: number, out: number[]) {
  const u = 1 - t;
  out[0] = u * u * ax + 2 * u * t * cx + t * t * bx;
  out[1] = u * u * ay + 2 * u * t * cy + t * t * by;
}

export const createWorldRenderer: RenderModule['createWorldRenderer'] = (canvas, cellFactor) => {
  const ctx = canvas.getContext('2d')!;
  const terrainCv = document.createElement('canvas');
  const tctx = terrainCv.getContext('2d')!;
  let level: LevelDef | null = null;
  let dyn: TerrainDyn = { trees: [], tufts: [] };
  let dirty = true;
  let cssW = 0, cssH = 0, dpr = 1, scale = 1, ox = 0, oy = 0;
  let clouds: { fx: number; fy: number; s: number; v: number; seed: number }[] = [];
  let cloudAmt = 2;
  let lastNow = 0;
  let cloudDrift = 0, lastGame = -1, gameRate = 0;
  const rotors = new Map<Id, number>();
  const nodes = new Map<Id, Node>();
  let lastState: Readonly<GameState> | null = null;
  const overlays = new Map<string, HTMLCanvasElement>();
  const tint = [255, 255, 255];
  const tmp = [0, 0];

  function resize(w: number, h: number) {
    cssW = w; cssH = h;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    terrainCv.width = canvas.width;
    terrainCv.height = canvas.height;
    scale = Math.min(w / WORLD.w, h / WORLD.h);
    ox = (w - WORLD.w * scale) / 2;
    oy = (h - WORLD.h * scale) / 2;
    dirty = true;
  }
  const vis = () => ({ x0: -ox / scale, y0: -oy / scale, x1: (cssW - ox) / scale, y1: (cssH - oy) / scale });

  function setLevel(l: LevelDef) {
    level = l;
    dirty = true;
    overlays.clear();
    rotors.clear();
    const R = rng(l.seed + 4242);
    clouds = [];
    for (let i = 0; i < 10; i++) clouds.push({ fx: R(), fy: R(), s: 0.8 + R() * 0.9, v: 0.6 + R() * 0.8, seed: R() * 100 });
  }

  function rebuildNodes(st: Readonly<GameState>) {
    nodes.clear();
    for (const t of st.towers) {
      const sp = towerSprites[t.tier];
      nodes.set(t.id, { id: t.id, kind: 'tower', skind: 'tower', tier: t.tier, x: t.pos.x, y: t.pos.y + sp.footprint.h / 2, obj: t, sprite: sp as ObjSprite<never>, w: sp.footprint.w, h: sp.footprint.h, height: sp.height });
    }
    for (const s of st.sources) {
      const sp = sourceSprites[s.kind];
      nodes.set(s.id, { id: s.id, kind: 'source', skind: s.kind, tier: s.tier, x: s.pos.x, y: s.pos.y + sp.footprint.h / 2, obj: s, sprite: sp as ObjSprite<never>, w: sp.footprint.w, h: sp.footprint.h, height: sp.height });
    }
    for (const f of st.factories) {
      const sp = factorySprites[f.size];
      nodes.set(f.id, { id: f.id, kind: 'factory', skind: 'factory', tier: 1, x: f.pos.x, y: f.pos.y + sp.footprint.h / 2, obj: f, sprite: sp as ObjSprite<never>, w: sp.footprint.w, h: sp.footprint.h, height: sp.height });
    }
  }

  function attach(n: Node, i: number, out: number[]) {
    if (n.kind === 'tower') {
      const a = TOWER_ATTACH[n.tier as 1 | 2 | 3];
      const p = a[Math.min(i, a.length - 1)];
      out[0] = n.x + p.x; out[1] = n.y + p.y;
    } else {
      const p = TERMINAL[n.skind as 'solar'];
      out[0] = n.x + p.x; out[1] = n.y + p.y;
    }
  }
  const pa = [0, 0], pb = [0, 0];
  /** Control point of the sagging wire, given endpoints. */
  function ctrl(ax: number, ay: number, bx: number, by: number, out: number[]) {
    const len = Math.hypot(bx - ax, by - ay);
    out[0] = (ax + bx) / 2;
    out[1] = (ay + by) / 2 + 2 * WIRE_SAG * len;
  }
  const pc = [0, 0];

  function drawWire(e: Edge, mode: 'normal' | 'outline', t: number, st: string) {
    const a = nodes.get(e.a), b = nodes.get(e.b);
    if (!a || !b) return;
    for (let i = 0; i < e.wires; i++) {
      attach(a, i, pa); attach(b, i, pb);
      ctrl(pa[0], pa[1], pb[0], pb[1], pc);
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.quadraticCurveTo(pc[0], pc[1], pb[0], pb[1]);
      if (mode === 'outline') { ctx.stroke(); continue; }
      const sat = e.saturatedTicks > 0;
      ctx.setLineDash(NO_DASH);
      ctx.lineWidth = sat ? 4 : 2.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      if (sat) { ctx.lineWidth = 1.8; ctx.strokeStyle = C.danger; ctx.stroke(); }
      else if (e.flowMW > 0.05) {
        ctx.setLineDash(DASH);
        ctx.lineDashOffset = -t * 16;
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = C.power;
        ctx.stroke();
        ctx.setLineDash(NO_DASH);
      }
    }
    void st;
  }

  function edgeMid(e: Edge, out: number[]) {
    const a = nodes.get(e.a), b = nodes.get(e.b);
    if (!a || !b) return false;
    attach(a, 0, pa); attach(b, 0, pb);
    ctrl(pa[0], pa[1], pb[0], pb[1], pc);
    quadPt(pa[0], pa[1], pc[0], pc[1], pb[0], pb[1], 0.5, out);
    return true;
  }

  function outlineNode(n: Node, style: 'hover' | 'selected' | 'highlight', t: number) {
    const x = n.x - n.w / 2 - 5, y = n.y - n.height - 5, w = n.w + 10, h = n.height + 10;
    ctx.save();
    ctx.setLineDash(NO_DASH);
    ctx.lineJoin = 'round';
    let col: string, wd: number;
    if (style === 'selected') { col = C.power; wd = 3.5; }
    else if (style === 'hover') { col = PAPER; wd = 2.5; }
    else { col = C.power; wd = 3; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 6); }
    const rr = (lw: number, c: string) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.lineWidth = lw; ctx.strokeStyle = c; ctx.stroke(); };
    rr(wd + 3, INK);
    rr(wd, col);
    ctx.restore();
  }

  function drawBadge(x: number, y: number, t: number) {
    const r = 13 + Math.sin(t * 4) * 0.8;
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = 'round';
    // tail
    ctx.beginPath(); ctx.moveTo(-6, r - 3); ctx.lineTo(0, r + 9); ctx.lineTo(6, r - 3); ctx.closePath();
    ctx.fillStyle = PAPER; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fillStyle = PAPER; ctx.fill();
    // bolt
    ctx.beginPath();
    ctx.moveTo(2.5, -9); ctx.lineTo(-5.5, 1.2); ctx.lineTo(-0.8, 1.2); ctx.lineTo(-3, 9.5); ctx.lineTo(5.8, -2); ctx.lineTo(0.8, -2); ctx.closePath();
    ctx.fillStyle = C.power; ctx.fill(); ctx.lineWidth = 1.6; ctx.stroke();
    // ring + slash with ink edge
    const k = r * 0.707;
    for (const [w, col] of [[7.5, INK], [4.5, C.danger]] as const) {
      ctx.lineWidth = w; ctx.strokeStyle = col; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.arc(0, 0, r - 2.2, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-k + 1.5, -k + 1.5); ctx.lineTo(k - 1.5, k - 1.5); ctx.stroke();
    }
    ctx.lineWidth = 2; ctx.strokeStyle = INK;
    ctx.beginPath(); ctx.arc(0, 0, r + 0.4, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  function drawWarn(x: number, y: number) {
    ctx.save();
    ctx.translate(x, y - 2);
    ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(9, 7); ctx.lineTo(-9, 7); ctx.closePath();
    ctx.fillStyle = C.power; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = INK; ctx.fillRect(-1, -4, 2, 6); ctx.fillRect(-1, 3.5, 2, 2);
    ctx.restore();
  }

  function drawProgress(n: Node, p: number) {
    const x = n.x, y = n.y - n.height * 0.5 - 4;
    ctx.save();
    ctx.setLineDash(NO_DASH);
    ctx.beginPath(); ctx.arc(x, y, 12, 0, TAU); ctx.fillStyle = PAPER; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
    ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 8, -Math.PI / 2, -Math.PI / 2 + TAU * p); ctx.lineWidth = 4; ctx.strokeStyle = C.money; ctx.lineCap = 'butt'; ctx.stroke();
    ctx.restore();
  }
  function drawScaffold(n: Node) {
    const x0 = n.x - n.w / 2 + 2, x1 = n.x + n.w / 2 - 2, y1 = n.y, y0 = n.y - n.height * 0.75;
    ctx.save();
    ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.setLineDash(NO_DASH);
    ctx.beginPath();
    ctx.moveTo(x0, y1); ctx.lineTo(x0, y0); ctx.moveTo(x1, y1); ctx.lineTo(x1, y0); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0);
    const rows = 3;
    for (let i = 0; i < rows; i++) {
      const ya = y1 + (y0 - y1) * (i / rows), yb = y1 + (y0 - y1) * ((i + 1) / rows);
      ctx.moveTo(x0, ya); ctx.lineTo(x1, yb); ctx.moveTo(x1, ya); ctx.lineTo(x0, yb);
      ctx.moveTo(x0, yb); ctx.lineTo(x1, yb);
    }
    ctx.stroke();
    ctx.restore();
  }

  const args: DrawArgs = { ctx, at: { x: 0, y: 0 }, t: 0, night: 0, wind: 0, hover: false, selected: false };
  const srcDraw = { src: null as unknown as Source, rot: 0 };
  function drawNode(n: Node, t: number, night: number, wind: number, glow: boolean) {
    args.at.x = n.x; args.at.y = n.y; args.t = t; args.night = night; args.wind = wind;
    let s: unknown = n.obj;
    if (n.kind === 'source') { srcDraw.src = n.obj as Source; srcDraw.rot = rotors.get(n.id) ?? 0; s = srcDraw; }
    if (glow) { n.sprite.glow?.(args, s as never); return; }
    const build = (n.obj as Tower | Source).build;
    ctx.save();
    if (build && build.kind === 'build') ctx.globalAlpha = 0.4;
    n.sprite.draw(args, s as never);
    ctx.restore();
  }

  function overlayCanvas(kind: 'solar' | 'wind'): HTMLCanvasElement {
    let c = overlays.get(kind);
    if (c) return c;
    const cols = Math.ceil(WORLD.w / GRID), rows = Math.ceil(WORLD.h / GRID);
    c = document.createElement('canvas');
    c.width = cols; c.height = rows;
    const cx = c.getContext('2d')!;
    const img = cx.createImageData(cols, rows);
    const hi = rgb(kind === 'solar' ? C.power : PAPER), lo = rgb(INK);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const f = cellFactor(kind, { x: i * GRID + GRID / 2, y: j * GRID + GRID / 2 });
        const o = (j * cols + i) * 4;
        if (f <= 0) continue;
        const t = Math.max(0, Math.min(1, (f - 0.7) / 0.6));
        for (let k = 0; k < 3; k++) img.data[o + k] = lo[k] + (hi[k] - lo[k]) * t;
        img.data[o + 3] = 55 + 105 * t;
      }
    }
    cx.putImageData(img, 0, 0);
    overlays.set(kind, c);
    return c;
  }

  function drawGhost(g: NonNullable<ViewState['ghost']>, t: number, night: number, wind: number) {
    const p = g.preview;
    const ok = p.ok;
    const edges = p.newEdges;
    const sp: ObjSprite<never> = (g.kind === 'tower' ? towerSprites[1] : sourceSprites[g.kind]) as ObjSprite<never>;
    const n: Node = {
      id: 'ghost', kind: g.kind === 'tower' ? 'tower' : 'source', skind: g.kind, tier: 1, x: p.pos.x, y: p.pos.y + sp.footprint.h / 2,
      obj: g.kind === 'tower' ? { id: 'ghost', pos: p.pos, tier: 1 } : { id: 'ghost', kind: g.kind, pos: p.pos, tier: 1, availableMW: 0, outputMW: 0 },
      sprite: sp, w: sp.footprint.w, h: sp.footprint.h, height: sp.height,
    };
    // faint grid
    ctx.save();
    ctx.strokeStyle = PAPER; ctx.globalAlpha = 0.28; ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let x = 0; x <= WORLD.w; x += GRID) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); }
    for (let y = 0; y <= WORLD.h; y += GRID) { ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); }
    ctx.stroke();
    ctx.restore();
    // reach
    if (p.reach) {
      ctx.save();
      ctx.beginPath(); ctx.arc(p.pos.x, p.pos.y, p.reach, 0, TAU);
      ctx.fillStyle = PAPER; ctx.globalAlpha = 0.16; ctx.fill();
      ctx.globalAlpha = 0.9; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -t * 10; ctx.stroke();
      ctx.restore();
    }
    // preview wires
    ctx.save();
    ctx.lineWidth = 2; ctx.strokeStyle = ok ? C.money : C.danger; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -t * 12;
    for (const [ea, eb] of edges) {
      const other = nodes.get(ea === 'new' ? eb : ea);
      if (!other) continue;
      attach(n, 0, pa); attach(other, 0, pb);
      ctrl(pa[0], pa[1], pb[0], pb[1], pc);
      ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.quadraticCurveTo(pc[0], pc[1], pb[0], pb[1]); ctx.stroke();
    }
    ctx.restore();
    // footprint marker + sprite
    ctx.save();
    ctx.beginPath(); ctx.ellipse(n.x, n.y - n.h / 2, n.w / 2, n.h / 2 + 2, 0, 0, TAU);
    ctx.fillStyle = ok ? C.money : C.danger; ctx.globalAlpha = 0.35; ctx.fill();
    ctx.globalAlpha = 0.6;
    drawNode(n, t, night, wind, false);
    ctx.restore();
    if (!ok) {
      ctx.save();
      ctx.strokeStyle = C.danger; ctx.lineWidth = 2.5; ctx.setLineDash(NO_DASH);
      ctx.beginPath(); ctx.ellipse(n.x, n.y - n.h / 2, n.w / 2 + 2, n.h / 2 + 4, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }

  function render(state: Readonly<GameState>, alpha: number, view: ViewState, nowSec: number) {
    if (!cssW) resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
    if (!level) return;
    lastState = state;
    const dt = Math.min(0.1, Math.max(0, nowSec - lastNow));
    lastNow = nowSec;
    const t = nowSec;
    const T = [dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy] as [number, number, number, number, number, number];
    if (dirty) { dyn = buildTerrain(tctx, level, T, terrainCv.width, terrainCv.height); dirty = false; }
    rebuildNodes(state);
    const windAmt = WIND_AMT[state.weather.wind];
    const night = dayLight(state.minuteOfDay + alpha * 15, tint);
    cloudAmt += (CLOUD_AMT[state.weather.cloud] - cloudAmt) * Math.min(1, dt * 0.6);
    // Game speed from how fast game time advances, smoothed; clouds speed up at 2x / 4x.
    const game = state.tick + alpha;
    if (lastGame >= 0 && dt > 0 && game >= lastGame) gameRate += ((game - lastGame) / dt - gameRate) * Math.min(1, dt * 2);
    lastGame = game;
    cloudDrift += dt * Math.max(PAUSED_CLOUD_SPEED, gameRate / TICKS_PER_SEC_1X);
    for (const s of state.sources) {
      if (s.kind !== 'wind') continue;
      const om = s.outputMW > 0.05 ? 0.6 + Math.min(1, s.outputMW / 9) * 4.4 : 0;
      rotors.set(s.id, ((rotors.get(s.id) ?? 0) + om * dt) % TAU);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(terrainCv, 0, 0);
    ctx.setTransform(...T);
    const v = vis();

    // living terrain: sway
    const sw = 0.5 + windAmt * 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = mix(C.grassDark, INK, 0.2); ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const f of dyn.tufts) {
      if (f.x < v.x0 - 10 || f.x > v.x1 + 10 || f.y < v.y0 - 10 || f.y > v.y1 + 10) continue;
      const s = Math.sin(t * (1.2 + windAmt * 2) + f.ph) * sw * 1.4;
      ctx.moveTo(f.x - 2, f.y); ctx.lineTo(f.x - 3 + s, f.y - f.h * 0.8);
      ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + s * 1.2, f.y - f.h);
      ctx.moveTo(f.x + 2, f.y); ctx.lineTo(f.x + 3.5 + s, f.y - f.h * 0.7);
    }
    ctx.stroke();
    for (const tr of dyn.trees) {
      if (tr.x < v.x0 - 30 || tr.x > v.x1 + 30 || tr.y < v.y0 - 30 || tr.y > v.y1 + 40) continue;
      const s = Math.sin(t * (0.9 + windAmt * 1.6) + tr.ph) * sw * 0.8;
      const k = tr.tone < 0.5 ? 0 : 1;
      ctx.fillStyle = CROWN[k];
      ctx.beginPath(); ctx.arc(tr.x + s, tr.y - tr.r * 0.8, tr.r, 0, TAU); ctx.fill();
      ctx.fillStyle = CROWN_HI[k];
      ctx.beginPath(); ctx.arc(tr.x + s - tr.r * 0.28, tr.y - tr.r * 1.0, tr.r * 0.55, 0, TAU); ctx.fill();
    }

    // heat map overlay
    if (view.overlay) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(overlayCanvas(view.overlay), 0, 0, WORLD.w, WORLD.h);
      ctx.restore();
    }

    // cloud shadows
    const span = (v.x1 - v.x0) + 500;
    const cloudPos = (c: (typeof clouds)[number], out: number[]) => {
      const sp = (14 + windAmt * 70) * c.v;
      out[0] = ((c.fx * span + cloudDrift * sp) % span) + v.x0 - 250;
      out[1] = v.y0 + 40 + c.fy * (v.y1 - v.y0 - 80) + Math.sin(t * 0.07 + c.seed) * 12;
    };
    const cloudShape = (cx: number, cy: number, s: number) => {
      ctx.beginPath();
      for (const [dx, dy, r] of CLOUD_SHAPE) { ctx.moveTo(cx + dx * s + r * s, cy + dy * s); ctx.arc(cx + dx * s, cy + dy * s, r * s, 0, TAU); }
      ctx.fill();
    };
    ctx.fillStyle = INK;
    for (let i = 0; i < clouds.length; i++) {
      const a = Math.max(0, Math.min(1, cloudAmt - i));
      if (a <= 0.01) continue;
      cloudPos(clouds[i], tmp);
      ctx.globalAlpha = 0.11 * a;
      cloudShape(tmp[0] + 36, tmp[1] + 56, clouds[i].s);
    }
    ctx.globalAlpha = 1;

    // objects sorted by base y
    const list: Node[] = [];
    for (const n of nodes.values()) list.push(n);
    list.sort((a, b) => a.y - b.y);
    for (const n of list) drawNode(n, t, night, windAmt, false);
    for (const n of list) {
      const b = (n.obj as Tower | Source).build;
      if (!b) continue;
      if (b.kind === 'build') drawScaffold(n);
      drawProgress(n, Math.max(0, Math.min(1, 1 - (b.ticksLeft - alpha) / b.ticksTotal)));
    }
    // ghost
    if (view.ghost) drawGhost(view.ghost, t, night, windAmt);

    // wires
    ctx.lineCap = 'round';
    for (const e of state.edges) drawWire(e, 'normal', t, '');

    // view outlines
    for (const id of view.highlight) { const n = nodes.get(id); if (n) outlineNode(n, 'highlight', t); else outlineEdge(id, 'highlight'); }
    if (view.hover && !(view.selected && view.selected.id === view.hover.id)) outlinePick(view.hover, 'hover');
    if (view.selected) outlinePick(view.selected, 'selected');

    // night tint, then lights
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (night > 0.001 || tint[0] < 254) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgb(${tint[0] | 0},${tint[1] | 0},${tint[2] | 0})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.setTransform(...T);
    if (night > 0.25) {
      ctx.globalAlpha = Math.min(1, (night - 0.25) / 0.5);
      for (const n of list) if (!(n.obj as Tower).build || (n.obj as Tower).build!.kind !== 'build') drawNode(n, t, night, windAmt, true);
      ctx.globalAlpha = 1;
    }

    // markers
    for (const f of state.factories) {
      if (f.unpoweredTicks <= 0) continue;
      const n = nodes.get(f.id)!;
      drawBadge(n.x, n.y - n.height - 22, t);
    }
    for (const e of state.edges) {
      if (e.saturatedTicks > 0 && edgeMid(e, tmp)) drawWarn(tmp[0], tmp[1]);
    }
    if (view.arrowAt) {
      const a = view.arrowAt;
      const p = (t * 0.9) % 1;
      ctx.save();
      for (const [lw, col] of [[8, INK], [4.5, C.power]] as const) {
        const r = 20 + Math.sin(t * 5) * 3;
        ctx.lineWidth = lw; ctx.strokeStyle = col;
        ctx.beginPath(); ctx.ellipse(a.x, a.y, r, r * 0.55, 0, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1 - p; ctx.lineWidth = 3; ctx.strokeStyle = C.power;
      ctx.beginPath(); ctx.ellipse(a.x, a.y, 20 + p * 30, (20 + p * 30) * 0.55, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    // clouds on top
    ctx.fillStyle = PAPER;
    for (let i = 0; i < clouds.length; i++) {
      const a = Math.max(0, Math.min(1, cloudAmt - i));
      if (a <= 0.01) continue;
      cloudPos(clouds[i], tmp);
      ctx.globalAlpha = 0.42 * a * (1 - night * 0.55);
      cloudShape(tmp[0], tmp[1], clouds[i].s);
    }
    ctx.globalAlpha = 1;
  }

  function outlineEdge(id: Id, style: 'hover' | 'selected' | 'highlight') {
    const e = lastState?.edges.find((q) => q.id === id);
    if (!e) return;
    ctx.save();
    ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
    const col = style === 'hover' ? PAPER : C.power;
    if (style === 'highlight') ctx.globalAlpha = 0.5 + 0.5 * Math.sin(lastNow * 6);
    const fake = e;
    ctx.lineWidth = 8; ctx.strokeStyle = INK; drawWire(fake, 'outline', 0, '');
    ctx.lineWidth = 4.5; ctx.strokeStyle = col; drawWire(fake, 'outline', 0, '');
    ctx.restore();
  }
  function outlinePick(p: Pick, style: 'hover' | 'selected') {
    if (p.kind === 'edge') outlineEdge(p.id, style);
    else { const n = nodes.get(p.id); if (n) outlineNode(n, style, lastNow); }
  }

  const CLOUD_SHAPE: [number, number, number][] = [[0, 0, 26], [34, -8, 32], [72, 2, 24], [20, 14, 22], [52, 16, 24], [-18, 10, 17]];

  function pick(screen: Vec): Pick | null {
    if (!lastState) return null;
    const wx = (screen.x - ox) / scale, wy = (screen.y - oy) / scale;
    let best: Node | null = null;
    for (const n of nodes.values()) {
      if (wx < n.x - n.w / 2 - 2 || wx > n.x + n.w / 2 + 2 || wy < n.y - n.height || wy > n.y + 3) continue;
      if (!best || n.y > best.y) best = n;
    }
    if (best) return { kind: best.kind, id: best.id };
    const tol = WIRE_HIT_PX / scale;
    let bestE: Edge | null = null, bestD = tol;
    for (const e of lastState.edges) {
      const a = nodes.get(e.a), b = nodes.get(e.b);
      if (!a || !b) continue;
      for (let i = 0; i < e.wires; i++) {
        attach(a, i, pa); attach(b, i, pb);
        ctrl(pa[0], pa[1], pb[0], pb[1], pc);
        let px = pa[0], py = pa[1];
        for (let s = 1; s <= 16; s++) {
          quadPt(pa[0], pa[1], pc[0], pc[1], pb[0], pb[1], s / 16, tmp);
          const dx = tmp[0] - px, dy = tmp[1] - py;
          const l2 = dx * dx + dy * dy;
          let u = l2 > 0 ? ((wx - px) * dx + (wy - py) * dy) / l2 : 0;
          u = Math.max(0, Math.min(1, u));
          const d = Math.hypot(wx - (px + dx * u), wy - (py + dy * u));
          if (d < bestD) { bestD = d; bestE = e; }
          px = tmp[0]; py = tmp[1];
        }
      }
    }
    return bestE ? { kind: 'edge', id: bestE.id } : null;
  }

  const r: WorldRenderer = {
    setLevel,
    render,
    pick,
    toWorld: (p) => ({ x: (p.x - ox) / scale, y: (p.y - oy) / scale }),
    toScreen: (p) => ({ x: p.x * scale + ox, y: p.y * scale + oy }),
    resize,
    destroy() { overlays.clear(); nodes.clear(); },
  };
  void FONT;
  return r;
};
