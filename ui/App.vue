<script setup lang="ts">
// App shell: Main -> Level select -> Game -> End screen.
import { ref, shallowRef } from 'vue';
import { C, FONT, FONT_SIZES, INK, PAPER, RADIUS_PX, OUTLINE_PX, shade } from '../contracts/theme';
import type { LevelDef } from '../contracts/level';
import type { GameState, Sim } from '../contracts/state';
import MainScreen from './screens/MainScreen.vue';
import LevelSelect from './screens/LevelSelect.vue';
import GameScreen from './screens/GameScreen.vue';
import EndScreen from './screens/EndScreen.vue';
import { LEVELS, saveStars } from './data';

type Screen = 'main' | 'select' | 'game' | 'end';
const screen = ref<Screen>('main');
const level = shallowRef<LevelDef>(LEVELS[0]);
const runKey = ref(0);
const ended = shallowRef<{ state: GameState; sim: Sim } | null>(null);

function play(l: LevelDef) {
  level.value = l;
  runKey.value++;
  screen.value = 'game';
}
function onEnded(sim: Sim) {
  const state = structuredClone(sim.state()) as GameState;
  saveStars(level.value.id, state.stars);
  ended.value = { state, sim };
  screen.value = 'end';
}
function next() {
  const i = LEVELS.findIndex((l) => l.id === level.value.id);
  if (LEVELS[i + 1]) play(LEVELS[i + 1]);
  else screen.value = 'select';
}

const cssVars = {
  '--ink': INK,
  '--paper': PAPER,
  '--paper-dim': shade(PAPER, 0.06),
  '--paper-hover': shade(PAPER, 0.1),
  '--danger': C.danger,
  '--money': C.money,
  '--power': C.power,
  '--solar': C.solar,
  '--night': C.solar,
  '--day': C.road,
  '--grass': C.grass,
  '--radius': `${RADIUS_PX}px`,
  '--outline': `${OUTLINE_PX}px`,
  '--fs-small': `${FONT_SIZES.small}px`,
  '--fs-body': `${FONT_SIZES.body}px`,
  '--fs-title': `${FONT_SIZES.title}px`,
  '--fs-hero': `${FONT_SIZES.hero}px`,
  fontFamily: FONT,
};
</script>

<template>
  <div class="app" :style="cssVars">
    <MainScreen v-if="screen === 'main'" @play="screen = 'select'" />
    <LevelSelect v-else-if="screen === 'select'" @back="screen = 'main'" @pick="play" />
    <GameScreen
      v-else-if="screen === 'game'"
      :key="runKey"
      :level="level"
      @ended="onEnded"
      @exit="screen = 'select'"
      @restart="play(level)"
    />
    <EndScreen
      v-else-if="screen === 'end' && ended"
      :level="level"
      :state="ended.state"
      :sim="ended.sim"
      @retry="play(level)"
      @next="next"
      @select="screen = 'select'"
    />
  </div>
</template>

<style>
html, body, #app { margin: 0; height: 100%; overflow: hidden; }
.app { height: 100%; color: var(--ink); background: var(--paper); font-size: var(--fs-body); user-select: none; }
.card {
  background: var(--paper);
  border: var(--outline) solid var(--ink);
  border-radius: var(--radius);
}
.btn {
  font: inherit;
  font-size: var(--fs-body);
  color: var(--ink);
  background: var(--paper);
  border: var(--outline) solid var(--ink);
  border-radius: var(--radius);
  padding: 6px 14px;
  cursor: pointer;
  transition: transform 0.1s, background 0.1s, box-shadow 0.1s;
  box-shadow: 0 2px 0 var(--ink);
}
.btn:hover:not(:disabled) { background: var(--paper-hover); transform: translateY(-1px); box-shadow: 0 3px 0 var(--ink); }
.btn:active:not(:disabled) { transform: translateY(1px); box-shadow: 0 1px 0 var(--ink); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
.btn.primary { background: var(--power); font-weight: 700; }
.btn.primary:hover:not(:disabled) { filter: brightness(1.05); background: var(--power); }
.btn.danger { background: var(--danger); color: var(--paper); }
.btn.quiet { border-color: transparent; box-shadow: none; background: transparent; text-decoration: underline; opacity: 0.75; }
.btn.quiet:hover { opacity: 1; background: var(--paper-dim); }
.modal-back { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--ink) 40%, transparent); z-index: 50; }
.modal { padding: 20px 24px; min-width: 260px; display: flex; flex-direction: column; gap: 10px; text-align: center; }
.modal h2 { margin: 0 0 6px; font-size: var(--fs-title); }
.stars { color: var(--power); letter-spacing: 2px; -webkit-text-stroke: 1px var(--ink); }
.stars .off { color: var(--paper-dim); }
</style>
