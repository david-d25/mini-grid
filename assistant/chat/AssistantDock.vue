<script setup lang="ts">
// Stub: replaced by the assistant worker.
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { AssistantDockProps } from '../../contracts/modules';
import type { Mascot } from '../../contracts/assistant';
import { createMascot } from '../avatar';
import { INK, PAPER } from '../../contracts/theme';

const props = defineProps<AssistantDockProps>();
const emit = defineEmits<{ highlight: [ids: string[]]; tourNext: [] }>();
const canvas = ref<HTMLCanvasElement | null>(null);
let mascot: Mascot | null = null;
let raf = 0;

onMounted(() => {
  mascot = createMascot(canvas.value!);
  const loop = (t: number) => {
    mascot?.frame(t / 1000);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  mascot?.destroy();
});
</script>

<template>
  <div class="dock" data-ui="mascot">
    <div v-if="props.tour" class="bubble" @click="props.tour.continue && emit('tourNext')">
      {{ props.tour.text }}
      <div v-if="props.tour.continue"><em>Click to continue</em></div>
    </div>
    <canvas ref="canvas" width="140" height="160"></canvas>
  </div>
</template>

<style scoped>
.dock { position: absolute; right: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-end; }
.bubble { max-width: 280px; background: v-bind(PAPER); color: v-bind(INK); padding: 8px 10px; border-radius: 8px; cursor: pointer; }
</style>
