<script setup lang="ts">
// Next 48 game hours: fixed Now at the left, day/night bands sliding smoothly left.
import { computed } from 'vue';
import type { ForecastMark } from '../../contracts/state';
import { BALANCE } from '../data';

const props = defineProps<{
  /** Game hours since midnight of day 1, fractional (smooth). */
  nowH: number;
  /** Game hour at which the level ends. */
  endH: number;
  marks: readonly ForecastMark[];
  startMinute: number;
}>();

const W = 480;
const H = 34;
const SPAN = 48;
const px = W / SPAN;
const x = (h: number) => (h - props.nowH) * px;
const { sunrise, sunset } = BALANCE.weather;

const bands = computed(() => {
  const out: { x: number; w: number; night: boolean; key: string }[] = [];
  const d0 = Math.floor(props.nowH / 24) - 1;
  for (let d = d0; d <= d0 + 4; d++) {
    const segs: [number, number, boolean][] = [
      [d * 24, d * 24 + sunrise, true],
      [d * 24 + sunrise, d * 24 + sunset, false],
      [d * 24 + sunset, d * 24 + 24, true],
    ];
    for (const [a, b, night] of segs) {
      const xa = Math.max(0, x(a)), xb = Math.min(W, x(b));
      if (xb > xa) out.push({ x: xa, w: xb - xa, night, key: `${d}-${a}` });
    }
  }
  return out;
});
const icons = computed(() =>
  bands.value.filter((b) => b.w > 22).map((b) => ({ x: b.x + b.w / 2, night: b.night, key: b.key })),
);
const dayLines = computed(() => {
  const out: { x: number; label: string }[] = [];
  for (let d = Math.floor(props.nowH / 24) + 1; d * 24 < props.nowH + SPAN; d++) out.push({ x: x(d * 24), label: `Day ${d + 1}` });
  return out;
});
const endX = computed(() => Math.max(0, x(props.endH)));
const weather = computed(() =>
  props.marks.map((m) => {
    const h = props.startMinute / 60 + m.tick / 4;
    const what = [m.cloud, m.wind && `${m.wind} wind`].filter(Boolean).join(', ');
    const glyph = m.cloud === 'clear' ? '☀' : m.cloud ? '☁' : '≋';
    return { x: x(h), glyph, tip: `Weather change: ${what}`, key: m.tick };
  }).filter((m) => m.x >= 0 && m.x <= W),
);
</script>

<template>
  <div class="forecast card" data-ui="forecast">
    <svg :width="W + 2" :height="H" :viewBox="`-1 0 ${W + 2} ${H}`">
      <defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="var(--paper-dim)" />
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--ink)" stroke-width="2" opacity="0.35" />
        </pattern>
      </defs>
      <g v-for="b in bands" :key="b.key" class="band" :class="{ night: b.night }">
        <rect :x="b.x" y="0" :width="b.w" :height="H" />
        <title>{{ b.night ? 'Night: solar farms make nothing' : 'Day: solar farms produce' }}</title>
      </g>
      <g v-for="i in icons" :key="'i' + i.key" pointer-events="none" :transform="`translate(${i.x}, 11)`">
        <circle v-if="!i.night" r="5" fill="var(--power)" stroke="var(--ink)" stroke-width="1.5" />
        <path v-else d="M2 -6 A6 6 0 1 0 2 6 A4.5 4.5 0 1 1 2 -6 Z" fill="var(--paper)" />
      </g>
      <g v-for="d in dayLines" :key="d.label" pointer-events="none">
        <line :x1="d.x" :x2="d.x" y1="0" :y2="H" stroke="var(--paper)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7" />
        <text :x="d.x + 3" y="10" class="daylabel">{{ d.label }}</text>
      </g>
      <g v-if="endX < W">
        <rect :x="endX" y="0" :width="W - endX" :height="H" fill="url(#hatch)" />
        <title>The level ends here</title>
      </g>
      <g v-for="m in weather" :key="'w' + m.key" class="wx" :transform="`translate(${m.x}, ${H - 8})`">
        <circle r="8" fill="var(--paper)" stroke="var(--ink)" stroke-width="1.5" />
        <text y="4" text-anchor="middle" class="glyph">{{ m.glyph }}</text>
        <title>{{ m.tip }}</title>
      </g>
      <line x1="0" x2="0" y1="0" :y2="H" stroke="var(--ink)" stroke-width="3" pointer-events="none" />
    </svg>
    <div class="now">Now</div>
    <div class="span">next 48 h</div>
  </div>
</template>

<style scoped>
.forecast { position: relative; padding: 3px 3px 3px 40px; display: inline-flex; align-items: center; }
svg { display: block; border-radius: 4px; overflow: hidden; }
.band rect { fill: var(--day); transition: opacity 0.1s; }
.band.night rect { fill: var(--night); }
.band:hover rect { opacity: 0.8; }
.daylabel { font-size: 9px; fill: var(--paper); opacity: 0.85; }
.glyph { font-size: 10px; fill: var(--ink); }
.wx { cursor: help; }
.wx:hover circle { fill: var(--power); }
.now { position: absolute; left: 6px; top: 50%; transform: translateY(-50%); font-weight: 700; font-size: var(--fs-small); }
.span { position: absolute; right: 6px; bottom: -16px; font-size: 10px; opacity: 0.6; }
</style>
