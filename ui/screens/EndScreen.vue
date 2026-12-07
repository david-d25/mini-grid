<script setup lang="ts">
// End of level: stars, objectives, key stats, the assistant's debrief, Retry / Next level.
import { computed, onMounted, ref } from 'vue';
import { fetchDebrief } from '../../assistant/chat';
import type { LevelDef } from '../../contracts/level';
import type { GameState, Sim } from '../../contracts/state';
import { LEVELS, eur } from '../data';

const props = defineProps<{ level: LevelDef; state: GameState; sim: Sim }>();
const emit = defineEmits<{ retry: []; next: []; select: [] }>();

const debrief = ref<string | null>(null);
onMounted(async () => {
  try {
    debrief.value = (await fetchDebrief(props.sim.debriefFacts())).text;
  } catch {
    debrief.value = 'The grid survived. Mostly.';
  }
});
const t = props.state.totals;
const stats = computed(() => [
  ['Operating profit', eur(t.operatingProfitEur)],
  ['Supplied', `${t.demandMWh > 0 ? Math.round((t.deliveredMWh / t.demandMWh) * 100) : 100}% of demand`],
  ['Blackout hours', String(Math.round(t.blackoutHours))],
  ['CO₂', `${t.co2t.toFixed(1)} t`],
]);
const hasNext = computed(() => LEVELS.findIndex((l) => l.id === props.level.id) < LEVELS.length - 1);
const canNext = computed(() => hasNext.value && props.state.stars >= 1);
</script>

<template>
  <div class="end">
    <div class="panel card">
      <div class="lvl">Level {{ level.number }} · {{ level.name }}</div>
      <div class="stars big">
        <span v-for="s in 3" :key="s" :class="{ off: s > state.stars }">★</span>
      </div>
      <h1>{{ state.stars === 0 ? 'No stars this time' : state.stars === 3 ? 'Perfect grid!' : 'Level complete' }}</h1>
      <div class="objs">
        <div v-for="o in state.objectives" :key="o.id" class="obj" :class="{ met: o.met }">
          <span class="mark">{{ o.met ? '★' : '✕' }}</span>{{ o.label }}
        </div>
      </div>
      <div class="stats">
        <div v-for="s in stats" :key="s[0]" class="stat"><span>{{ s[0] }}</span><b>{{ s[1] }}</b></div>
      </div>
      <div class="debrief card">
        <b>Chief Optimisation Officer:</b>
        <span v-if="debrief === null" class="loading">thinking<span class="dots">...</span></span>
        <span v-else> {{ debrief }}</span>
      </div>
      <div class="row">
        <button class="btn" @click="emit('select')">Levels</button>
        <button class="btn" :class="{ primary: !canNext }" @click="emit('retry')">Retry</button>
        <button v-if="hasNext" class="btn" :class="{ primary: canNext }" :disabled="!canNext" :title="canNext ? '' : 'Earn 1 star to unlock the next level'" @click="emit('next')">Next level</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.end { height: 100%; display: flex; align-items: center; justify-content: center; background: var(--grass); }
.panel { width: 440px; padding: 22px 28px; display: flex; flex-direction: column; gap: 12px; align-items: center; box-shadow: 0 6px 0 var(--ink); }
.lvl { font-size: var(--fs-small); opacity: 0.7; }
.big { font-size: 48px; }
h1 { margin: 0; font-size: var(--fs-hero); }
.objs { align-self: stretch; display: flex; flex-direction: column; gap: 4px; }
.obj { padding: 4px 8px; border-radius: 6px; }
.obj:hover { background: var(--paper-dim); }
.obj .mark { display: inline-block; width: 22px; color: var(--danger); font-weight: 700; }
.obj.met .mark { color: var(--power); -webkit-text-stroke: 1px var(--ink); }
.stats { align-self: stretch; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; }
.stat { display: flex; justify-content: space-between; font-size: var(--fs-small); }
.debrief { align-self: stretch; padding: 10px 12px; background: var(--paper-dim); min-height: 40px; }
.loading { opacity: 0.6; font-style: italic; margin-left: 4px; }
.dots { animation: blink 1s infinite; }
@keyframes blink { 50% { opacity: 0.2; } }
.row { display: flex; gap: 10px; }
</style>
