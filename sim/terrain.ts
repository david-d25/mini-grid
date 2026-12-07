// Terrain queries: point in polygon, buildability and cell factors, cached on the 16-unit grid per level.

import type { Balance } from '../contracts/balance';
import { GRID, SAFE_AREA, type LevelDef, type TerrainShape } from '../contracts/level';
import type { Vec } from '../contracts/state';

type P = [number, number];

export function inPolygon(x: number, y: number, pts: P[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(x: number, y: number, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

/** Distance from a point to a closed polygon (0 inside). */
export function polyDist(x: number, y: number, pts: P[]): number {
  if (inPolygon(x, y, pts)) return 0;
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) d = Math.min(d, segDist(x, y, pts[j], pts[i]));
  return d;
}

export interface Cell {
  buildable: boolean;
  solar: number;
  wind: number;
}

const BLOCKING = new Set(['water', 'forest', 'city']);

function computeCell(terrain: TerrainShape[], b: Balance, x: number, y: number): Cell {
  const inSafe = x >= SAFE_AREA.x0 && x <= SAFE_AREA.x1 && y >= SAFE_AREA.y0 && y <= SAFE_AREA.y1;
  const blocked = terrain.some((t) => BLOCKING.has(t.type) && inPolygon(x, y, t.points));
  if (!inSafe || blocked) return { buildable: false, solar: 0, wind: 0 };
  const c = b.cells;
  const hill = terrain.some((t) => t.type === 'hill' && inPolygon(x, y, t.points));
  const coast = terrain.some((t) => t.type === 'water' && polyDist(x, y, t.points) <= c.coastDistance);
  const nearForest = terrain.some((t) => t.type === 'forest' && polyDist(x, y, t.points) <= c.forestDistance);
  const solar = hill ? c.hillSolar : 1;
  let wind = coast ? c.coastWind : hill ? c.hillWind : 1;
  if (nearForest) wind *= c.nearForestWind;
  return { buildable: true, solar, wind };
}

/** Per-level cache, shared by clones (terrain never changes). */
export class TerrainMap {
  private cache = new Map<number, Cell>();
  constructor(private level: LevelDef, private balance: Balance) {}

  cell(pos: Vec): Cell {
    const gx = Math.round(pos.x / GRID), gy = Math.round(pos.y / GRID);
    const key = gx * 10000 + gy;
    let c = this.cache.get(key);
    if (!c) {
      c = computeCell(this.level.terrain, this.balance, gx * GRID, gy * GRID);
      this.cache.set(key, c);
    }
    return c;
  }
}
