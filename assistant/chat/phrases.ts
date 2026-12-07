// Phrase bank access: random line, never the same twice in a row per event.
import phrasesJson from '../../content/phrases.json';
import type { PhraseBank, PhraseEvent } from '../../contracts/assistant';

export const PHRASES = phrasesJson as unknown as PhraseBank;
const last = new Map<PhraseEvent, string>();

export function fill(line: string, vars: Record<string, string | number> = {}): string {
  return line.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** A line for the event, not the one used last time for it. `rand` is injectable for tests. */
export function pickPhrase(ev: PhraseEvent, vars: Record<string, string | number> = {}, rand: () => number = Math.random): string {
  const lines = PHRASES[ev] ?? [];
  if (!lines.length) return '';
  const prev = last.get(ev);
  const pool = lines.length > 1 ? lines.filter((l) => l !== prev) : lines;
  const line = pool[Math.floor(rand() * pool.length) % pool.length];
  last.set(ev, line);
  return fill(line, vars);
}
