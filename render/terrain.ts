// Terrain pre-rendering. The map continues past the world edges so it fills the whole canvas.
import { C, INK, shade } from '../contracts/theme';
import { WORLD, type LevelDef, type TerrainShape } from '../contracts/level';
import { lite, rng } from './color';

/** Region in which decoration is generated (covers any plausible aspect ratio). */
export const GEN = { x0: -1200, y0: -700, x1: 2480, y1: 1420 };

export interface Tree { x: number; y: number; r: number; ph: number; tone: number }
export interface Tuft { x: number; y: number; ph: number; h: number }
export interface TerrainDyn { trees: Tree[]; tufts: Tuft[] }

type Pt = [number, number];

function extend(points: Pt[]): Pt[] {
  const m = 36;
  return points.map(([x, y]) => [
    x <= m ? GEN.x0 : x >= WORLD.w - m ? GEN.x1 : x,
    y <= m ? GEN.y0 : y >= WORLD.h - m ? GEN.y1 : y,
  ]);
}

function inPoly(p: Pt[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function blob(ctx: CanvasRenderingContext2D, p: Pt[]) {
  const n = p.length;
  ctx.beginPath();
  ctx.moveTo((p[n - 1][0] + p[0][0]) / 2, (p[n - 1][1] + p[0][1]) / 2);
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  ctx.closePath();
}

function centroid(p: Pt[]): Pt {
  let x = 0, y = 0;
  for (const q of p) { x += q[0]; y += q[1]; }
  return [x / p.length, y / p.length];
}
const scaled = (p: Pt[], k: number): Pt[] => {
  const [cx, cy] = centroid(p);
  return p.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
};

function bbox(p: Pt[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

export function buildTerrain(
  ctx: CanvasRenderingContext2D, level: LevelDef, transform: [number, number, number, number, number, number],
  canvasW: number, canvasH: number,
): TerrainDyn {
  const R = rng(level.seed * 7919 + 13);
  const dyn: TerrainDyn = { trees: [], tufts: [] };
  ctx.setTransform(...transform);
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.fillStyle = C.grass;
  ctx.fillRect(GEN.x0, GEN.y0, GEN.x1 - GEN.x0, GEN.y1 - GEN.y0);

  const shapes: { s: TerrainShape; pts: Pt[]; ext: Pt[] }[] = level.terrain.map((s) => ({ s, pts: s.points as Pt[], ext: extend(s.points as Pt[]) }));
  const solid = shapes.filter((q) => q.s.type !== 'road' && q.s.type !== 'field');
  const blocked = (x: number, y: number, pad = 0) => {
    for (const q of shapes) {
      if (q.s.type === 'road') continue;
      if (inPoly(q.ext, x, y)) return true;
    }
    void pad;
    return false;
  };

  // grass patches
  for (let i = 0; i < 150; i++) {
    const x = GEN.x0 + R() * (GEN.x1 - GEN.x0), y = GEN.y0 + R() * (GEN.y1 - GEN.y0);
    const rx = 50 + R() * 120, ry = rx * (0.4 + R() * 0.4);
    ctx.fillStyle = R() < 0.5 ? C.grassLight : C.grassDark;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, R() * 0.6 - 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // fields, hills
  for (const q of shapes) {
    if (q.s.type === 'field') {
      ctx.save();
      blob(ctx, q.ext);
      ctx.fillStyle = lite(C.hill, 0.2);
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = C.contour;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      const b = bbox(q.pts);
      for (let x = b.x0 - 80; x < b.x1 + 80; x += 9) { ctx.beginPath(); ctx.moveTo(x, b.y0 - 10); ctx.lineTo(x + 50, b.y1 + 10); ctx.stroke(); }
      ctx.restore();
    }
  }
  for (const q of shapes) {
    if (q.s.type !== 'hill') continue;
    ctx.save();
    ctx.translate(5, 6);
    blob(ctx, q.ext);
    ctx.fillStyle = shade(C.grassDark, 0.05);
    ctx.globalAlpha = 0.5;
    ctx.fill();
    ctx.restore();
    blob(ctx, q.ext);
    ctx.fillStyle = C.hill;
    ctx.fill();
    ctx.strokeStyle = C.contour;
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = 0.8;
    for (const k of [0.8, 0.58, 0.34]) { blob(ctx, scaled(q.pts, k)); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  // water: shore band, then water, a few wave marks
  for (const q of shapes) {
    if (q.s.type !== 'water') continue;
    blob(ctx, q.ext);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = C.shore;
    ctx.lineWidth = 26;
    ctx.stroke();
    ctx.fillStyle = C.water;
    ctx.fill();
    ctx.save();
    blob(ctx, q.ext);
    ctx.clip();
    ctx.strokeStyle = C.shore;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    const b = bbox(q.pts);
    for (let i = 0; i < 14; i++) {
      const x = b.x0 + R() * (b.x1 - b.x0), y = b.y0 + R() * (b.y1 - b.y0);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 8, y - 4, x + 16, y); ctx.stroke();
    }
    ctx.restore();
  }
  // roads
  for (const q of shapes) {
    if (q.s.type !== 'road') continue;
    const e = extend(q.pts);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const [w, col] of [[13, shade(C.road, 0.14)], [10, C.road]] as const) {
      ctx.beginPath();
      e.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
    }
  }
  // city: base + small blocks
  for (const q of shapes) {
    if (q.s.type !== 'city') continue;
    blob(ctx, q.ext);
    ctx.fillStyle = lite(C.city, 0.15);
    ctx.fill();
    const b = bbox(q.ext);
    const bx0 = Math.max(b.x0, GEN.x0), bx1 = Math.min(b.x1, GEN.x1), by0 = Math.max(b.y0, GEN.y0), by1 = Math.min(b.y1, GEN.y1);
    const blocks: [number, number, number, number][] = [];
    for (let y = by0 + 8; y < by1 - 8; y += 22) {
      for (let x = bx0 + 8; x < bx1 - 8; x += 26) {
        const w = 12 + R() * 10, h = 9 + R() * 8, px = x + R() * 4, py = y + R() * 4;
        if (inPoly(q.ext, px, py) && inPoly(q.ext, px + w + 6, py + h + 6)) blocks.push([px, py, w, h]);
      }
    }
    for (const [x, y, w, h] of blocks) {
      ctx.fillStyle = shade(C.city, 0.2); ctx.fillRect(x + w, y - 3, 5, h);
      ctx.fillStyle = lite(C.city, 0.4); ctx.fillRect(x, y - 4, w + 5, 4);
      ctx.fillStyle = C.city; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = shade(C.city, 0.35); ctx.lineWidth = 1; ctx.strokeRect(x, y - 4, w + 5, h + 4);
    }
  }
  // tufts: static ones here, dynamic ones for sway
  ctx.strokeStyle = shade(C.grassDark, 0.12);
  ctx.lineWidth = 1.5; ctx.lineCap = 'round';
  for (let i = 0; i < 1400; i++) {
    const x = GEN.x0 + R() * (GEN.x1 - GEN.x0), y = GEN.y0 + R() * (GEN.y1 - GEN.y0);
    if (blocked(x, y)) continue;
    ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x - 4, y - 5); ctx.moveTo(x, y); ctx.lineTo(x, y - 7); ctx.moveTo(x + 3, y); ctx.lineTo(x + 4.5, y - 5); ctx.stroke();
  }
  for (let i = 0; i < 260; i++) {
    const x = GEN.x0 + R() * (GEN.x1 - GEN.x0), y = GEN.y0 + R() * (GEN.y1 - GEN.y0);
    if (!blocked(x, y)) dyn.tufts.push({ x, y, ph: R() * 6.3, h: 6 + R() * 4 });
  }

  // trees: forests (jittered grid inside polygon) and a few clumps in the margins
  const addTree = (x: number, y: number) => dyn.trees.push({ x, y, r: 11 + R() * 5, ph: R() * 6.3, tone: R() });
  for (const q of shapes) {
    if (q.s.type !== 'forest') continue;
    const b = bbox(q.ext);
    let count = 0;
    for (let y = Math.max(b.y0, GEN.y0); y < Math.min(b.y1, GEN.y1) && count < 900; y += 17) {
      for (let x = Math.max(b.x0, GEN.x0); x < Math.min(b.x1, GEN.x1) && count < 900; x += 19) {
        const px = x + R() * 12 - 6, py = y + R() * 10 - 5;
        if (inPoly(q.ext, px, py)) { addTree(px, py); count++; }
      }
    }
  }
  for (let c = 0; c < 26; c++) {
    const cx = GEN.x0 + R() * (GEN.x1 - GEN.x0), cy = GEN.y0 + R() * (GEN.y1 - GEN.y0);
    if (cx > -40 && cx < WORLD.w + 40 && cy > -40 && cy < WORLD.h + 40) continue;
    const n = 3 + Math.floor(R() * 5);
    for (let i = 0; i < n; i++) {
      const x = cx + (R() - 0.5) * 70, y = cy + (R() - 0.5) * 50;
      if (!blocked(x, y) && !(x > 0 && x < WORLD.w && y > 0 && y < WORLD.h)) addTree(x, y);
    }
  }
  void solid; void INK;
  dyn.trees.sort((a, b) => a.y - b.y);
  // tree shadows are static
  ctx.fillStyle = INK;
  ctx.globalAlpha = 0.13;
  for (const t of dyn.trees) { ctx.beginPath(); ctx.ellipse(t.x + 4, t.y + t.r * 0.7, t.r * 1.0, t.r * 0.5, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
  return dyn;
}
