<script setup lang="ts">
import { ref } from 'vue';
import type { LevelDef } from '../../contracts/level';
import { LEVELS, isUnlocked, loadProgress, resetProgress } from '../data';

const emit = defineEmits<{ back: []; pick: [level: LevelDef] }>();
const progress = ref(loadProgress());
const confirmReset = ref(false);
function doReset() {
  resetProgress();
  progress.value = loadProgress();
  confirmReset.value = false;
}
</script>

<template>
  <div class="select">
    <h1>Choose a level</h1>
    <div class="cards">
      <button
        v-for="(l, i) in LEVELS"
        :key="l.id"
        class="lv card"
        :class="{ locked: !isUnlocked(i, progress) }"
        :disabled="!isUnlocked(i, progress)"
        @click="emit('pick', l)"
      >
        <div class="num">{{ l.number }}</div>
        <div class="name">{{ l.name }}</div>
        <div class="blurb">{{ isUnlocked(i, progress) ? l.blurb : 'Earn 1 star in the previous level' }}</div>
        <div v-if="isUnlocked(i, progress)" class="stars">
          <span v-for="s in 3" :key="s" :class="{ off: s > (progress[l.id] ?? 0) }">★</span>
        </div>
        <div v-else class="lock" aria-label="Locked">
          <svg width="22" height="24" viewBox="0 0 22 24"><rect x="2" y="10" width="18" height="13" rx="3" fill="currentColor" /><path d="M6 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="3" /></svg>
        </div>
      </button>
    </div>
    <div class="foot">
      <button class="btn" @click="emit('back')">Back</button>
      <button class="btn quiet" @click="confirmReset = true">Reset progress</button>
    </div>
    <div v-if="confirmReset" class="modal-back" @click.self="confirmReset = false">
      <div class="modal card">
        <h2>Reset all stars?</h2>
        <p>This cannot be undone.</p>
        <div class="row">
          <button class="btn" @click="confirmReset = false">Cancel</button>
          <button class="btn danger" @click="doReset">Reset</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.select { position: relative; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; background: var(--grass); }
h1 { margin: 0; font-size: var(--fs-hero); }
.cards { display: flex; gap: 16px; flex-wrap: wrap; justify-content: center; max-width: 1100px; }
.lv { width: 180px; min-height: 190px; padding: 14px; font: inherit; color: var(--ink); text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 4px 0 var(--ink); transition: transform 0.12s, box-shadow 0.12s; }
.lv:hover:not(:disabled) { transform: translateY(-3px); box-shadow: 0 7px 0 var(--ink); }
.lv.locked { cursor: not-allowed; background: var(--paper-dim); opacity: 0.8; }
.num { font-size: var(--fs-hero); font-weight: 800; }
.name { font-size: var(--fs-title); font-weight: 700; }
.blurb { font-size: var(--fs-small); flex: 1; }
.stars { font-size: 22px; }
.lock { color: var(--ink); opacity: 0.7; }
.foot { display: flex; gap: 16px; align-items: center; }
.row { display: flex; gap: 10px; justify-content: center; }
</style>
