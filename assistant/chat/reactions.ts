// Event reactions from the phrase bank: one at a time, with a cooldown.
import type { PhraseEvent } from '../../contracts/assistant';
import { MANY_GAS_PLANTS, REACTION_COOLDOWN_SEC, WEATHER_WORDS } from '../../contracts/assistant';
import type { GameEvent, GameState } from '../../contracts/state';
import { pickPhrase } from './phrases';

export const IDLE_SEC = 60;

export class Reactions {
  private lastAt = -Infinity;
  private firstBuildSeen = false;
  private lastGasCount = 0;
  private lastInput: number;
  private idleFired = false;
  private lastLine = '';

  constructor(private state: () => Readonly<GameState>, private say: (text: string, ev: PhraseEvent) => void, private now: () => number = () => performance.now() / 1000) {
    this.lastInput = now();
    this.lastGasCount = this.gasCount();
  }

  private gasCount() {
    return this.state().sources.filter((s) => s.kind === 'gas').length;
  }

  private factoryName(id: string) {
    return this.state().factories.find((f) => f.id === id)?.name ?? 'A factory';
  }

  /** Fires a reaction if the cooldown allows (mascotClicked always). Returns the line or null. */
  fire(ev: PhraseEvent, vars: Record<string, string | number> = {}): string | null {
    const t = this.now();
    if (ev !== 'mascotClicked' && t - this.lastAt < REACTION_COOLDOWN_SEC) return null;
    let line = pickPhrase(ev, vars);
    if (line && line === this.lastLine) line = pickPhrase(ev, vars);
    if (!line) return null;
    if (ev !== 'mascotClicked') this.lastAt = t;
    this.lastLine = line;
    this.say(line, ev);
    return line;
  }

  onEvent(e: GameEvent): void {
    switch (e.t) {
      case 'buildDone': {
        const gas = this.gasCount();
        if (gas > this.lastGasCount && gas >= MANY_GAS_PLANTS) {
          this.lastGasCount = gas;
          this.fire('manyGasPlants', { count: gas });
          return;
        }
        this.lastGasCount = gas;
        if (!this.firstBuildSeen) {
          this.firstBuildSeen = true;
          this.fire('firstBuild');
        }
        return;
      }
      case 'factoryPowered':
        this.fire('factoryPowered', { factory: this.factoryName(e.id) });
        return;
      case 'blackout':
        this.fire('blackout', { factory: this.factoryName(e.id) });
        return;
      case 'edgeSaturated':
        this.fire('edgeSaturated');
        return;
      case 'cashLow':
        this.fire('cashLow');
        return;
      case 'bankrupt':
        this.fire('bankrupt');
        return;
      case 'weatherChanged':
        this.fire('weatherChanged', { cloud: WEATHER_WORDS.cloud[e.weather.cloud], wind: WEATHER_WORDS.wind[e.weather.wind] });
        return;
      case 'objectiveMet':
        this.fire('starEarned');
        return;
    }
  }

  /** Player did something (pointer or key). */
  input(): void {
    this.lastInput = this.now();
    this.idleFired = false;
  }

  /** Call regularly; fires idle60s once per idle stretch. */
  poll(): void {
    if (!this.idleFired && this.now() - this.lastInput >= IDLE_SEC) {
      this.idleFired = true;
      this.fire('idle60s');
    }
  }
}
