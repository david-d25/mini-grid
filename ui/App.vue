<script setup lang="ts">
// Stub shell: replaced by the UI worker. Play opens level 1 through the module stubs.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue';
import { createGameController, createSim } from '../sim';
import { createWorldRenderer } from '../render';
import { AssistantDock } from '../assistant/chat';
import { BALANCE, LEVEL_1 } from '../contracts/mocks';
import type { GameController } from '../contracts/state';
import type { ViewState, WorldRenderer } from '../contracts/render';
import type { TourView } from '../contracts/modules';
import { FONT, INK, PAPER } from '../contracts/theme';

const playing = ref(false);
const canvas = ref<HTMLCanvasElement | null>(null);
const root = ref<HTMLDivElement | null>(null);
const controller = shallowRef<GameController | null>(null);
const step = ref(0);
let renderer: WorldRenderer | null = null;
let raf = 0;
const view: ViewState = { hover: null, selected: null, ghost: null, overlay: null, highlight: [], arrowAt: null };

const tour = computed<TourView | null>(() => {
  const s = LEVEL_1.tutorial?.[step.value];
  if (!s) return null;
  return { key: s.id, text: s.text, target: null, continue: 'click' in s.waitFor };
});

async function play() {
  playing.value = true;
  await nextTick();
  const sim = createSim();
  sim.load(LEVEL_1, BALANCE);
  controller.value = createGameController(sim, BALANCE);
  renderer = createWorldRenderer(canvas.value!, (k, p) => sim.cellFactor(k, p));
  renderer.setLevel(LEVEL_1);
  const fit = () => renderer?.resize(root.value!.clientWidth, root.value!.clientHeight);
  fit();
  window.addEventListener('resize', fit);
  const loop = (t: number) => {
    const c = controller.value!;
    c.update(t);
    renderer!.render(c.sim.state(), c.alpha(), view, t / 1000);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}
onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  renderer?.destroy();
});
</script>

<template>
  <div class="app" :style="{ fontFamily: FONT, color: INK, background: PAPER }">
    <div v-if="!playing" class="title">
      <h1>Mini Grid</h1>
      <button @click="play">Play</button>
    </div>
    <div v-else ref="root" class="game">
      <canvas ref="canvas"></canvas>
      <AssistantDock
        v-if="controller"
        :controller="controller"
        :level="LEVEL_1"
        :selected="null"
        :tour="tour"
        :ghost="null"
        @tour-next="step++"
      />
    </div>
  </div>
</template>

<style>
html, body, #app { margin: 0; height: 100%; }
.app { height: 100%; }
.title { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; }
.title button { font-size: 18px; padding: 8px 24px; cursor: pointer; }
.title button:hover { filter: brightness(0.92); }
.game { position: relative; width: 100%; height: 100%; overflow: hidden; }
.game canvas { display: block; }
</style>
