// npm run balance [-- --strict]: plays every level with the greedy and planner bots and prints a table.
// Targets: greedy gets at least 1 star, planner at least 2. --strict exits 1 on a missed target.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Balance } from '../../contracts/balance';
import type { LevelDef } from '../../contracts/level';
import { createSim } from '../index';
import { greedyBot, plannerBot, playLevel } from './bots';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '../..');
const bal = JSON.parse(readFileSync(join(root, 'content/balance.json'), 'utf8')) as Balance;
const files = readdirSync(join(root, 'content/levels')).filter((f) => f.endsWith('.json')).sort();
const strict = process.argv.includes('--strict');
const targets: Record<string, number> = { greedy: 1, planner: 2 };
let missed = 0;

for (const file of files) {
  const level = JSON.parse(readFileSync(join(root, 'content/levels', file), 'utf8')) as LevelDef;
  console.log(`\nLevel ${level.number}: ${level.name}`);
  const rows = [greedyBot(), plannerBot()].map((bot) => {
    const t0 = performance.now();
    const r = playLevel(createSim(), level, bal, bot);
    const ok = r.stars >= targets[r.bot];
    if (!ok) missed++;
    return {
      bot: r.bot,
      stars: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars),
      objectives: level.objectives.map((o, i) => `${o.id}:${r.met[i] ? 'yes' : 'no'}`).join(' '),
      profit: Math.round(r.profit),
      supply: `${(r.supply * 100).toFixed(1)}%`,
      target: ok ? 'ok' : `MISSED (want ${targets[r.bot]})`,
      ms: Math.round(performance.now() - t0),
    };
  });
  console.table(rows);
}
console.log(missed ? `\n${missed} target(s) missed.` : '\nAll targets met.');
if (strict && missed) process.exit(1);
