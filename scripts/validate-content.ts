// Checks content/ against the contracts and basic playability rules. Run: npm run validate:content
// Exits with code 1 on any error. Warnings are printed but do not fail.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LevelDef, TerrainShape } from '../contracts/level';
import { SAFE_AREA } from '../contracts/level';
import type { Balance } from '../contracts/balance';
import type { PhraseBank, PhraseEvent } from '../contracts/assistant';

const root = fileURLToPath(new URL('..', import.meta.url));
const errors: string[] = [];
const warnings: string[] = [];
const err = (m: string) => errors.push(m);
const warn = (m: string) => warnings.push(m);

const balance = JSON.parse(readFileSync(join(root, 'content/balance.json'), 'utf8')) as Balance;

// ---------- balance ----------
const b = balance;
if (b.economy.priceByHour.length !== 24) err('balance: priceByHour must have 24 values');
for (const [k, v] of Object.entries(b.factories.profiles)) if (v.length !== 24) err(`balance: profile ${k} must have 24 values`);
for (const [k, v] of Object.entries(b.sources)) if (v.tiers.length !== 3) err(`balance: ${k} must have 3 tiers`);
if (b.towers.tiers.length !== 3) err('balance: towers must have 3 tiers');
b.towers.tiers.forEach((t, i) => {
  if (t.mw !== (i + 1) * b.towers.mwPerWire) err(`balance: tower tier ${i + 1} mw must equal wires x mwPerWire`);
});

// ---------- geometry ----------
type P = [number, number];
const inPoly = (x: number, y: number, pts: P[]) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const blocked = (terrain: TerrainShape[], x: number, y: number) =>
  terrain.some((t) => (t.type === 'water' || t.type === 'forest' || t.type === 'city') && inPoly(x, y, t.points));
const dist = (a: { x: number; y: number }, c: { x: number; y: number }) => Math.hypot(a.x - c.x, a.y - c.y);

// ---------- levels ----------
const files = readdirSync(join(root, 'content/levels')).filter((f) => f.endsWith('.json')).sort();
if (files.length !== 5) err(`levels: expected 5 files, found ${files.length}`);
const ids = new Set<string>();

for (const file of files) {
  const L = JSON.parse(readFileSync(join(root, 'content/levels', file), 'utf8')) as LevelDef;
  const tag = `level ${file}`;
  if (ids.has(L.id)) err(`${tag}: duplicate level id ${L.id}`);
  ids.add(L.id);
  if (`${L.number}.json` !== file) err(`${tag}: number ${L.number} does not match file name`);
  if (L.objectives.length !== 3) err(`${tag}: needs exactly 3 objectives`);
  const total = L.days * b.time.ticksPerDay;
  if (L.weather[0]?.tick !== 0 || !L.weather[0].cloud || !L.weather[0].wind) err(`${tag}: weather[0] must be tick 0 with cloud and wind`);
  L.weather.forEach((w, i) => {
    if (i > 0 && w.tick <= L.weather[i - 1].tick) err(`${tag}: weather ticks must increase`);
    if (w.tick >= total) err(`${tag}: weather tick ${w.tick} after level end ${total}`);
  });
  for (const k of L.allowed) if (!['tower', 'solar', 'wind', 'gas', 'battery'].includes(k)) err(`${tag}: unknown allowed kind ${k}`);
  if (!L.allowed.includes('tower')) err(`${tag}: towers must be allowed`);

  const objs = [
    ...L.factories.map((f) => ({ id: f.id, pos: f.pos, what: 'factory' })),
    ...L.prebuilt.map((p) => ({ id: p.id, pos: p.pos, what: p.kind })),
  ];
  const seen = new Set<string>();
  for (const o of objs) {
    if (seen.has(o.id)) err(`${tag}: duplicate object id ${o.id}`);
    seen.add(o.id);
    const { x, y } = o.pos;
    if (x % 16 || y % 16) err(`${tag}: ${o.id} at (${x},${y}) is not on the 16-unit grid`);
    if (x < SAFE_AREA.x0 || x > SAFE_AREA.x1 || y < SAFE_AREA.y0 || y > SAFE_AREA.y1) err(`${tag}: ${o.id} outside SAFE_AREA`);
    for (const [dx, dy] of [[0, 0], [-16, 0], [16, 0], [0, -16]]) {
      if (blocked(L.terrain, x + dx, y + dy)) { err(`${tag}: ${o.id} (${o.what}) sits on unbuildable terrain`); break; }
    }
  }
  for (let i = 0; i < objs.length; i++)
    for (let j = i + 1; j < objs.length; j++)
      if (dist(objs[i].pos, objs[j].pos) < 48) err(`${tag}: ${objs[i].id} and ${objs[j].id} are closer than 48 units`);

  for (const f of L.factories) if (f.arrivesAtTick >= total) err(`${tag}: factory ${f.id} arrives after level end`);

  // Prebuilt connectivity: which factories are wired to a prebuilt source at tick 0?
  const towers = L.prebuilt.filter((p) => p.kind === 'tower');
  const reach = (tier: number) => b.towers.tiers[tier - 1].reach;
  const adj = new Map<string, string[]>();
  const link = (a: string, c: string) => { adj.set(a, [...(adj.get(a) ?? []), c]); adj.set(c, [...(adj.get(c) ?? []), a]); };
  for (let i = 0; i < towers.length; i++) {
    for (let j = i + 1; j < towers.length; j++)
      if (dist(towers[i].pos, towers[j].pos) <= Math.min(reach(towers[i].tier), reach(towers[j].tier))) link(towers[i].id, towers[j].id);
    for (const o of objs) if (o.what !== 'tower' && dist(towers[i].pos, o.pos) <= reach(towers[i].tier)) link(towers[i].id, o.id);
  }
  const sources = L.prebuilt.filter((p) => p.kind !== 'tower');
  for (const s of sources) if (!adj.has(s.id)) warn(`${tag}: prebuilt source ${s.id} is not wired at start`);
  for (const t of towers) if (!adj.has(t.id)) warn(`${tag}: prebuilt tower ${t.id} connects to nothing`);
  const reachable = new Set<string>();
  const stack = sources.map((s) => s.id);
  while (stack.length) { const n = stack.pop()!; if (reachable.has(n)) continue; reachable.add(n); stack.push(...(adj.get(n) ?? [])); }
  const wired = L.factories.filter((f) => f.arrivesAtTick === 0 && reachable.has(f.id)).map((f) => f.id);
  console.log(`${tag} "${L.name}": ${L.days} days, ${L.factories.length} factories, wired at start: [${wired.join(', ')}]`);
  if (L.tutorial) {
    const ids = new Set<string>();
    for (const s of L.tutorial) {
      if (ids.has(s.id)) err(`${tag}: duplicate tutorial step ${s.id}`);
      ids.add(s.id);
      if (s.text.replace(/\*\*/g, '').length > 180) warn(`${tag}: tutorial step ${s.id} longer than 180 chars`);
      if ((s.text.match(/\*\*/g) ?? []).length % 2) err(`${tag}: tutorial step ${s.id} has unbalanced **`);
      if (!s.focus || !('ui' in s.focus || 'world' in s.focus || 'home' in s.focus)) err(`${tag}: tutorial step ${s.id} needs a focus`);
    }
  }
}

// ---------- phrases ----------
try {
  const bank = JSON.parse(readFileSync(join(root, 'content/phrases.json'), 'utf8')) as PhraseBank;
  const need: PhraseEvent[] = ['levelStart', 'firstBuild', 'factoryPowered', 'blackout', 'edgeSaturated', 'cashLow', 'bankrupt', 'weatherChanged', 'starEarned', 'idle60s', 'mascotClicked', 'manyGasPlants', 'assistantAsleep'];
  for (const k of need) {
    const lines = bank[k];
    if (!lines || lines.length < 4) err(`phrases: ${k} needs at least 4 lines`);
    for (const line of lines ?? []) if (line.length > 180) warn(`phrases: line in ${k} longer than 180 chars`);
  }
} catch (e) {
  err(`phrases: ${(e as Error).message}`);
}

for (const w of warnings) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);
console.log(errors.length ? `\n${errors.length} error(s)` : '\ncontent OK');
process.exit(errors.length ? 1 : 0);
