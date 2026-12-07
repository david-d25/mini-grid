// Levels, balance, progress and small formatting helpers for the UI.
import l1 from '../content/levels/1.json';
import l2 from '../content/levels/2.json';
import l3 from '../content/levels/3.json';
import l4 from '../content/levels/4.json';
import l5 from '../content/levels/5.json';
import balanceJson from '../content/balance.json';
import type { LevelDef } from '../contracts/level';
import type { Balance } from '../contracts/balance';
import { PROGRESS_KEY, type Progress } from '../contracts/ui';

export const LEVELS = [l1, l2, l3, l4, l5] as unknown as LevelDef[];
export const BALANCE = balanceJson as unknown as Balance;

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    return raw ? (JSON.parse(raw) as Progress) : {};
  } catch {
    return {};
  }
}

export function saveStars(levelId: string, stars: 0 | 1 | 2 | 3): Progress {
  const p = loadProgress();
  p[levelId] = Math.max(p[levelId] ?? 0, stars) as 0 | 1 | 2 | 3;
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  return p;
}

export function resetProgress(): void {
  localStorage.removeItem(PROGRESS_KEY);
}

export function isUnlocked(index: number, p: Progress): boolean {
  return index === 0 || (p[LEVELS[index - 1].id] ?? 0) >= 1;
}

export const eur = (n: number) => `€${Math.round(n).toLocaleString('en-US')}`;
export const mw = (n: number) => `${n.toFixed(1)} MW`;

export const KIND_NAMES: Record<string, string> = {
  tower: 'Tower',
  solar: 'Solar farm',
  wind: 'Wind farm',
  gas: 'Gas plant',
  battery: 'Battery',
};

/** Cost and build time of tier 1 of a build kind. */
export function tier1(kind: string): { cost: number; buildHours: number } {
  const t = kind === 'tower' ? BALANCE.towers.tiers[0] : BALANCE.sources[kind as 'solar'].tiers[0];
  return { cost: t.cost, buildHours: t.buildHours };
}
