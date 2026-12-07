<script setup lang="ts">
// Title screen with level 1 running quietly behind it.
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { createGameController, createSim } from '../../sim';
import { createWorldRenderer } from '../../render';
import type { WorldRenderer } from '../../contracts/render';
import { BALANCE, LEVELS } from '../data';

const emit = defineEmits<{ play: [] }>();
const canvas = ref<HTMLCanvasElement | null>(null);
let renderer: WorldRenderer | null = null;
let raf = 0;
const view = { hover: null, selected: null, ghost: null, overlay: null, highlight: [], arrowAt: null };
const fit = () => canvas.value && renderer?.resize(canvas.value.clientWidth, canvas.value.clientHeight);

onMounted(() => {
  const level = LEVELS[2] ?? LEVELS[0];
  const sim = createSim();
  sim.load(level, BALANCE);
  const c = createGameController(sim, BALANCE);
  c.setSpeed(4);
  renderer = createWorldRenderer(canvas.value!, (k, p) => sim.cellFactor(k, p));
  renderer.setLevel(level);
  fit();
  window.addEventListener('resize', fit);
  const loop = (t: number) => {
    c.update(t);
    if (sim.state().status === 'ended') sim.load(level, BALANCE);
    renderer!.render(sim.state(), c.alpha(), view, t / 1000);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  window.removeEventListener('resize', fit);
  renderer?.destroy();
});
</script>

<template>
  <div class="main">
    <canvas ref="canvas" class="bg"></canvas>
    <div class="title card">
      <h1>Mini Grid</h1>
      <p>Keep the lights on. Make money doing it.</p>
      <button class="btn primary big" @click="emit('play')">Play</button>
    </div>
  </div>
</template>

<style scoped>
.main { position: relative; height: 100%; overflow: hidden; }
.bg { position: absolute; inset: 0; width: 100%; height: 100%; filter: saturate(0.85); opacity: 0.85; }
.title { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 28px 48px; text-align: center; box-shadow: 0 6px 0 var(--ink); }
h1 { font-size: 48px; margin: 0; letter-spacing: -1px; }
p { margin: 6px 0 20px; }
.big { font-size: var(--fs-title); padding: 10px 40px; }
</style>
