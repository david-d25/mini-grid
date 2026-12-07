<script setup lang="ts">
// Game screen: world canvas, HUD, toolbar, inspector, toasts, pause menu and the guided tour.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { createGameController, createSim } from '../../sim';
import { createWorldRenderer } from '../../render';
import { AssistantDock } from '../../assistant/chat';
import type { LevelDef, HudPart, TutorialStep } from '../../contracts/level';
import { HUD_PARTS } from '../../contracts/level';
import type { BuildKind, Source, Tower, GameController, GameEvent, Id, Preview, Sim, Vec } from '../../contracts/state';
import type { Pick, ViewState, WorldRenderer } from '../../contracts/render';
import type { TourView } from '../../contracts/modules';
import { HOTKEYS, type UiId } from '../../contracts/ui';
import Forecast from '../game/Forecast.vue';
import ToolIcon from '../game/ToolIcon.vue';
import { BALANCE, KIND_NAMES, eur, mw, tier1 } from '../data';

const props = defineProps<{ level: LevelDef }>();
const emit = defineEmits<{ ended: [sim: Sim]; exit: []; restart: [] }>();

type Tool = 'select' | 'demolish' | BuildKind;
const TOOL_ORDER: Tool[] = ['select', 'tower', 'solar', 'wind', 'gas', 'battery', 'demolish'];

const root = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const controller = shallowRef<GameController | null>(null);
const sim: Sim = createSim();
sim.load(props.level, BALANCE);
let renderer: WorldRenderer | null = null;
let raf = 0;
let hudTimer = 0;
let finished = false;
const view: ViewState = { hover: null, selected: null, ghost: null, overlay: null, highlight: [], arrowAt: null };

/** Bumped ~10x per second; HUD computeds read sim.state() after reading it. */
const tick = shallowRef(0);
const nowH = ref(props.level.startMinute / 60);
// Shallow copy so computeds that depend on it see a new value (the sim may mutate one state object).
const st = computed(() => (tick.value, { ...sim.state() }));
const speed = computed(() => (tick.value, controller.value?.speed() ?? 0));

// ---------------- tour ----------------
const steps: TutorialStep[] = props.level.tutorial ?? [];
const stepIdx = ref(steps.length ? 0 : -1);
const step = computed(() => (stepIdx.value >= 0 ? steps[stepIdx.value] : null));
const inTour = computed(() => !!step.value);
const revealed = ref<HudPart[]>(steps.length ? [] : [...HUD_PARTS]);
const shown = (p: HudPart) => revealed.value.includes(p);
const target = shallowRef<Vec | null>(null);
const ringRect = shallowRef<{ x: number; y: number; w: number; h: number } | null>(null);
let stepStartTick = 0;

function enterStep() {
  const s = step.value;
  if (!s) return;
  for (const p of s.reveal ?? []) if (!revealed.value.includes(p)) revealed.value = [...revealed.value, p];
  controller.value?.setSpeed(s.speed ?? 0);
  view.arrowAt = 'world' in s.focus ? s.focus.world : null;
  stepStartTick = sim.state().tick;
  if ('event' in s.waitFor && factoriesPowered()) queueMicrotask(() => advance());
  nextTick(updateTarget);
}
function advance() {
  const s = step.value;
  if (!s) return;
  if ('command' in s.waitFor || 'connected' in s.waitFor) setTool('select', true);
  stepIdx.value++;
  if (stepIdx.value >= steps.length) endTour();
  else enterStep();
}
function endTour() {
  stepIdx.value = -1;
  revealed.value = [...HUD_PARTS];
  view.arrowAt = null;
  ringRect.value = null;
  target.value = null;
  controller.value?.setSpeed(1);
}
function skipTour() {
  endTour();
  menuOpen.value = false;
}
function updateTarget() {
  const s = step.value;
  if (!s || !root.value) {
    target.value = null;
    ringRect.value = null;
    return;
  }
  const f = s.focus;
  if ('ui' in f) {
    const el = root.value.querySelector(`[data-ui="${f.ui}"]`);
    if (el) {
      const r = el.getBoundingClientRect(), o = root.value.getBoundingClientRect();
      const x = r.left - o.left, y = r.top - o.top;
      const prev = ringRect.value;
      if (!prev || Math.abs(prev.x - x) + Math.abs(prev.y - y) + Math.abs(prev.w - r.width) > 0.5) {
        ringRect.value = { x, y, w: r.width, h: r.height };
        target.value = { x: x + r.width / 2, y: y + r.height / 2 };
      }
    } else {
      ringRect.value = null;
      target.value = null;
    }
  } else if ('world' in f) {
    ringRect.value = null;
    const p = renderer ? renderer.toScreen(f.world) : null;
    if (!p || !target.value || Math.abs(p.x - target.value.x) + Math.abs(p.y - target.value.y) > 0.5) target.value = p;
  } else {
    ringRect.value = null;
    target.value = null;
  }
}
const tourView = computed<TourView | null>(() => {
  const s = step.value;
  if (!s) return null;
  return { key: s.id, text: s.text, target: target.value, continue: 'click' in s.waitFor };
});
function factoriesPowered() {
  const s = sim.state();
  return s.factories.some((f) => f.demandMW > 0 && f.deliveredMW >= f.demandMW * BALANCE.thresholds.poweredShare);
}
function allConnected() {
  const s = sim.state();
  const adj = new Map<Id, Id[]>();
  for (const e of s.edges) {
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  const seen = new Set<Id>(s.sources.map((x) => x.id));
  const queue = [...seen];
  while (queue.length) {
    for (const n of adj.get(queue.pop()!) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return s.factories.length > 0 && s.factories.every((f) => seen.has(f.id));
}
function checkTour(ev?: { tool?: Tool; build?: BuildKind; event?: GameEvent }) {
  const s = step.value;
  if (!s) return;
  const w = s.waitFor;
  let done = false;
  if ('tool' in w) done = ev?.tool === w.tool;
  else if ('command' in w) done = ev?.build === w.kind;
  else if ('connected' in w) done = allConnected();
  else if ('event' in w) done = ev?.event?.t === 'factoryPowered' || factoriesPowered();
  else if ('speedAtLeast' in w) done = (controller.value?.speed() ?? 0) >= w.speedAtLeast;
  else if ('ticks' in w) done = sim.state().tick - stepStartTick >= w.ticks;
  if (done) advance();
}

// ---------------- speed ----------------
function setSpeed(s: 0 | 1 | 2 | 4) {
  controller.value?.setSpeed(s);
  tick.value++;
  checkTour();
}
const SPEEDS: { s: 0 | 1 | 2 | 4; id: UiId; label: string; title: string }[] = [
  { s: 0, id: 'speed-pause', label: '❚❚', title: 'Pause (Space)' },
  { s: 1, id: 'speed-1', label: '1×', title: 'Normal speed' },
  { s: 2, id: 'speed-2', label: '2×', title: 'Fast' },
  { s: 4, id: 'speed-4', label: '4×', title: 'Fastest' },
];
let speedBeforePause: 0 | 1 | 2 | 4 = 1;
function togglePause() {
  const cur = controller.value?.speed() ?? 0;
  if (cur === 0) setSpeed(speedBeforePause || 1);
  else {
    speedBeforePause = cur;
    setSpeed(0);
  }
}

// ---------------- tools / build mode ----------------
const tool = ref<Tool>('select');
const tools = computed(() =>
  TOOL_ORDER.filter((t) => t === 'select' || t === 'demolish' || props.level.allowed.includes(t)).map((t) => {
    const hotkey = Object.keys(HOTKEYS).find((k) => HOTKEYS[k] === `tool-${t}`) ?? '';
    const isBuild = t !== 'select' && t !== 'demolish';
    const cost = isBuild ? tier1(t).cost : 0;
    const short = isBuild && st.value.cash < cost;
    return {
      t,
      id: `tool-${t}` as UiId,
      name: t === 'select' ? 'Select' : t === 'demolish' ? 'Demolish' : KIND_NAMES[t],
      cost: isBuild ? eur(cost) : '',
      hotkey,
      short,
      reason: short ? `Not enough cash: need ${eur(cost)}, you have ${eur(st.value.cash)}` : '',
    };
  }),
);
const isBuildTool = computed(() => tool.value !== 'select' && tool.value !== 'demolish');
const cursor = shallowRef<Vec>({ x: 0, y: 0 });
const ghost = shallowRef<{ kind: BuildKind; preview: Preview } | null>(null);
const demolishPreview = shallowRef<{ pick: Pick; preview: Preview } | null>(null);

function setTool(t: Tool, quiet = false) {
  tool.value = t;
  view.ghost = null;
  ghost.value = null;
  demolishPreview.value = null;
  view.overlay = t === 'solar' || t === 'wind' ? t : null;
  if (t !== 'select') select(null);
  if (!quiet) checkTour({ tool: t });
}

// ---------------- hover / selection ----------------
const hover = shallowRef<Pick | null>(null);
const tooltipOn = ref(false);
let tooltipTimer = 0;
const selected = shallowRef<Pick | null>(null);
const confirmDemolish = ref(false);
function select(p: Pick | null) {
  selected.value = p;
  view.selected = p;
  confirmDemolish.value = false;
}
function setHover(p: Pick | null) {
  const same = p?.id === hover.value?.id;
  hover.value = p;
  view.hover = p;
  if (!same) {
    tooltipOn.value = false;
    clearTimeout(tooltipTimer);
    if (p) tooltipTimer = window.setTimeout(() => (tooltipOn.value = true), 300);
  }
}

function canvasPoint(e: MouseEvent): Vec {
  const r = canvas.value!.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function onMove(e: MouseEvent) {
  if (!renderer) return;
  const p = canvasPoint(e);
  cursor.value = p;
  if (isBuildTool.value) {
    const kind = tool.value as BuildKind;
    const preview = sim.preview({ t: 'build', kind, pos: renderer.toWorld(p) });
    view.ghost = { kind, preview };
    ghost.value = { kind, preview };
    setHover(null);
    return;
  }
  const pk = renderer.pick(p);
  if (tool.value === 'demolish') {
    const ok = pk && pk.kind !== 'edge' && pk.kind !== 'factory' ? pk : null;
    setHover(ok);
    demolishPreview.value = ok ? { pick: ok, preview: sim.preview({ t: 'demolish', id: ok.id }) } : null;
    return;
  }
  setHover(pk);
}
function onLeave() {
  setHover(null);
  view.ghost = null;
  ghost.value = null;
  demolishPreview.value = null;
}
const flash = ref('');
let flashTimer = 0;
function flashMsg(m: string) {
  flash.value = m;
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => (flash.value = ''), 1600);
}
function onClick(e: MouseEvent) {
  if (!renderer) return;
  const p = canvasPoint(e);
  if (isBuildTool.value) {
    const kind = tool.value as BuildKind;
    const res = sim.apply({ t: 'build', kind, pos: renderer.toWorld(p) });
    if (!res.ok) return flashMsg(res.message);
    tick.value++;
    checkTour({ build: kind });
    if (step.value && 'connected' in step.value.waitFor) checkTour();
    // One placement per pick: back to the select tool after every successful build.
    if (tool.value !== 'select') setTool('select', true);
    onMove(e);
    return;
  }
  if (tool.value === 'demolish') {
    const d = demolishPreview.value;
    if (!d) return;
    const res = sim.apply({ t: 'demolish', id: d.pick.id });
    if (!res.ok) flashMsg(res.message);
    tick.value++;
    onMove(e);
    return;
  }
  select(renderer.pick(p));
}
function onContext() {
  if (tool.value !== 'select') setTool('select', true);
  else select(null);
}

// tooltip content
const tooltip = computed(() => {
  tick.value;
  const p = hover.value;
  if (!p || !tooltipOn.value || tool.value !== 'select') return null;
  const s = st.value;
  if (p.kind === 'edge') {
    const e = s.edges.find((x) => x.id === p.id);
    if (!e) return null;
    const pct = Math.round((e.flowMW / Math.max(0.001, e.capacityMW)) * 100);
    return {
      title: `Line (${e.wires} wire${e.wires > 1 ? 's' : ''})`,
      line: `Load ${mw(e.flowMW)} of ${mw(e.capacityMW)} (${pct}%)`,
      warn: e.saturatedTicks > 0 ? `Line at 100%: ${e.wires} wires × ${BALANCE.towers.mwPerWire} MW. Upgrade both towers to carry more.` : '',
      profile: null as number[] | null,
    };
  }
  if (p.kind === 'factory') {
    const f = s.factories.find((x) => x.id === p.id);
    if (!f) return null;
    const peak = BALANCE.factories.peakMW[f.size];
    return {
      title: f.name,
      line: `Needs ${mw(f.demandMW)}, gets ${mw(f.deliveredMW)}`,
      warn: f.unpoweredTicks > 0 ? 'Unpowered: we pay penalties every hour' : '',
      profile: BALANCE.factories.profiles[f.profile].map((v) => v * peak),
    };
  }
  if (p.kind === 'tower') {
    const t = s.towers.find((x) => x.id === p.id);
    if (!t) return null;
    return { title: `Tower T${t.tier}`, line: `${BALANCE.towers.tiers[t.tier - 1].mw} MW per wire line`, warn: t.build ? 'Under construction' : '', profile: null };
  }
  const src = s.sources.find((x) => x.id === p.id);
  if (!src) return null;
  return {
    title: `${KIND_NAMES[src.kind]} T${src.tier}`,
    line: src.kind === 'battery' ? `Stored ${(src.storedMWh ?? 0).toFixed(1)} MWh` : `Output ${mw(src.outputMW)} of ${mw(src.availableMW)} available`,
    warn: src.build ? 'Under construction' : '',
    profile: null,
  };
});
function sparkPath(vals: number[]) {
  const max = Math.max(1, ...vals);
  return vals.map((v, i) => `${i ? 'L' : 'M'}${(i / 23) * 120},${30 - (v / max) * 26}`).join(' ');
}

// inspector
interface InspectorView {
  title: string;
  tier: number;
  rows: [string, string][];
  up: Preview | null;
  del: Preview | null;
  building: string;
}
const inspector = computed<InspectorView | null>(() => {
  const p = selected.value;
  if (!p) return null;
  const s = st.value;
  if (p.kind === 'factory') {
    const f = s.factories.find((x) => x.id === p.id);
    if (!f) return null;
    return { title: f.name, tier: 0, rows: [['Demand', mw(f.demandMW)], ['Delivered', mw(f.deliveredMW)], ['Size', f.size], ['Works', f.profile]], up: null, del: null, building: '' };
  }
  if (p.kind === 'edge') {
    const e = s.edges.find((x) => x.id === p.id);
    if (!e) return null;
    return { title: 'Line', tier: 0, rows: [['Wires', String(e.wires)], ['Capacity', mw(e.capacityMW)], ['Flow', mw(e.flowMW)]], up: null, del: null, building: '' };
  }
  const src: Source | undefined = p.kind === 'source' ? s.sources.find((x) => x.id === p.id) : undefined;
  const tower: Tower | undefined = p.kind === 'tower' ? s.towers.find((x) => x.id === p.id) : undefined;
  const obj = src ?? tower;
  if (!obj) return null;
  const rows: [string, string][] = [];
  if (src) {
    rows.push(['Output', mw(src.outputMW)], ['Available', mw(src.availableMW)]);
    if (src.storedMWh !== undefined) rows.push(['Stored', `${src.storedMWh.toFixed(1)} MWh`]);
  } else {
    const t = BALANCE.towers.tiers[obj.tier - 1];
    rows.push(['Per wire', `${t.mw} MW`], ['Reach', `${t.reach}`]);
  }
  const b = obj.build;
  return {
    title: src ? KIND_NAMES[src.kind] : 'Tower',
    tier: obj.tier,
    rows,
    up: sim.preview({ t: 'upgrade', id: obj.id }),
    del: sim.preview({ t: 'demolish', id: obj.id }),
    building: b ? `${b.kind === 'build' ? 'Building' : 'Upgrading'}: ${Math.round((1 - b.ticksLeft / b.ticksTotal) * 100)}%` : '',
  };
});
function upgrade() {
  const p = selected.value;
  if (!p) return;
  const r = sim.apply({ t: 'upgrade', id: p.id });
  if (!r.ok) flashMsg(r.message);
  tick.value++;
}
function demolishSelected() {
  const p = selected.value;
  if (!p) return;
  if (!confirmDemolish.value) {
    confirmDemolish.value = true;
    return;
  }
  const r = sim.apply({ t: 'demolish', id: p.id });
  if (!r.ok) flashMsg(r.message);
  select(null);
  tick.value++;
}

// ---------------- HUD numbers ----------------
const hud = computed(() => {
  const s = st.value;
  const demand = s.factories.reduce((a, f) => a + f.demandMW, 0);
  const delivered = s.factories.reduce((a, f) => a + f.deliveredMW, 0);
  const available = s.sources.reduce((a, x) => a + (x.build?.kind === 'build' ? 0 : x.availableMW), 0);
  const gasMW = s.sources.filter((x) => x.kind === 'gas').reduce((a, x) => a + x.outputMW, 0);
  const income = delivered * s.priceEurPerMWh - gasMW * BALANCE.sources.gas.fuelEurPerMWh;
  const hh = String(Math.floor(s.minuteOfDay / 60)).padStart(2, '0');
  const mm = String(s.minuteOfDay % 60).padStart(2, '0');
  return {
    cash: eur(s.cash),
    income: `${income >= 0 ? '+' : '−'}${eur(Math.abs(income))}/h`,
    incomeUp: income >= 0,
    demand,
    delivered,
    short: demand - delivered > 0.05 ? demand - delivered : 0,
    spare: Math.max(0, available - delivered),
    time: `${hh}:${mm}`,
    day: `Day ${s.day} of ${props.level.days}`,
    progress: s.tick / Math.max(1, s.ticksTotal),
  };
});
const endH = computed(() => props.level.startMinute / 60 + st.value.ticksTotal / 4);

// ---------------- toasts ----------------
const toasts = ref<{ id: number; text: string; bad: boolean }[]>([]);
let toastId = 0;
function toast(text: string, bad = false) {
  const id = ++toastId;
  toasts.value = [...toasts.value.slice(-2), { id, text, bad }];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), 4000);
}
function onEvent(e: GameEvent) {
  const s = sim.state();
  if (e.t === 'factoryArrived') toast(`New customer: ${s.factories.find((f) => f.id === e.id)?.name ?? 'a factory'} wants power`);
  else if (e.t === 'weatherChanged') toast(`Weather: ${e.weather.cloud}, ${e.weather.wind} wind`);
  else if (e.t === 'cashLow') toast('Cash is low: you cannot afford new builds', true);
  else if (e.t === 'bankrupt') toast('Bankrupt! Cash is below zero', true);
  else if (e.t === 'levelEnded') {
    finished = true;
    setTimeout(() => emit('ended', sim), 700);
  }
  checkTour({ event: e });
}

// ---------------- dock ----------------
const dockGhost = computed(() => {
  const g = ghost.value;
  return g ? { kind: g.kind, pos: g.preview.pos, ok: g.preview.ok, reason: g.preview.message } : null;
});
let highlightTimer = 0;
function onHighlight(ids: Id[]) {
  view.highlight = ids;
  clearTimeout(highlightTimer);
  highlightTimer = window.setTimeout(() => (view.highlight = []), 6000);
}
function onTourNext() {
  if (step.value && 'click' in step.value.waitFor) advance();
}

// ---------------- pause menu ----------------
const menuOpen = ref(false);
const confirmExit = ref(false);
let speedBeforeMenu: 0 | 1 | 2 | 4 = 0;
function openMenu() {
  if (menuOpen.value) return;
  speedBeforeMenu = controller.value?.speed() ?? 0;
  controller.value?.setSpeed(0);
  menuOpen.value = true;
  confirmExit.value = false;
}
function resume() {
  menuOpen.value = false;
  confirmExit.value = false;
  controller.value?.setSpeed(speedBeforeMenu);
}

// ---------------- keys ----------------
function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (menuOpen.value) return resume();
    if (tool.value !== 'select') return setTool('select', true);
    if (selected.value) return select(null);
    return openMenu();
  }
  if (menuOpen.value) return;
  if (e.key === 'Enter') {
    if (step.value && 'click' in step.value.waitFor) {
      e.preventDefault();
      advance();
    }
    return;
  }
  const id = HOTKEYS[e.key];
  if (!id) return;
  const part: HudPart = id === 'speed-pause' ? 'speed' : 'toolbar';
  if (!shown(part)) return;
  e.preventDefault();
  if (id === 'speed-pause') return togglePause();
  const t = id.replace('tool-', '') as Tool;
  if (tools.value.some((x) => x.t === t)) setTool(t);
}

// ---------------- lifecycle ----------------
function fit() {
  if (canvas.value && renderer) renderer.resize(canvas.value.clientWidth, canvas.value.clientHeight);
}
let offEvent: (() => void) | null = null;
onMounted(() => {
  const c = createGameController(sim, BALANCE);
  controller.value = c;
  renderer = createWorldRenderer(canvas.value!, (k, p) => sim.cellFactor(k, p));
  renderer.setLevel(props.level);
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('keydown', onKey);
  offEvent = c.onEvent(onEvent);
  if (steps.length) enterStep();
  else c.setSpeed(1);
  hudTimer = window.setInterval(() => {
    tick.value++;
    updateTarget();
    const w = step.value?.waitFor;
    if (w && ('connected' in w || 'ticks' in w || 'speedAtLeast' in w || 'event' in w)) checkTour();
  }, 100);
  const loop = (t: number) => {
    if (!finished) c.update(t);
    const s = sim.state();
    nowH.value = props.level.startMinute / 60 + (s.tick + (s.status === 'running' ? c.alpha() : 0)) / 4;
    renderer!.render(s, c.alpha(), view, t / 1000);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  clearInterval(hudTimer);
  window.removeEventListener('resize', fit);
  window.removeEventListener('keydown', onKey);
  offEvent?.();
  renderer?.destroy();
});

const cursorStyle = computed(() =>
  isBuildTool.value ? 'crosshair' : tool.value === 'demolish' ? (hover.value ? 'pointer' : 'not-allowed') : hover.value ? 'pointer' : 'default',
);
const showPausedChip = computed(() => speed.value === 0 && !inTour.value && !menuOpen.value && !finished);
</script>

<template>
  <div ref="root" class="game" @contextmenu.prevent>
    <canvas
      ref="canvas"
      :style="{ cursor: cursorStyle }"
      @mousemove="onMove"
      @mouseleave="onLeave"
      @click="onClick"
      @contextmenu.prevent="onContext"
    ></canvas>

    <!-- top bar -->
    <div class="top">
      <div class="bar">
        <Transition name="pop">
          <div v-if="shown('cash')" class="chip card" data-ui="hud-cash" title="Cash, and income per game hour">
            <span class="big">{{ hud.cash }}</span>
            <span :class="hud.incomeUp ? 'up' : 'down'">{{ hud.income }}</span>
          </div>
        </Transition>
        <Transition name="pop">
          <div v-if="shown('balance')" class="chip card" :class="{ bad: hud.short > 0 }" data-ui="hud-balance" title="Power delivered vs needed">
            <svg width="12" height="16" viewBox="0 0 12 16"><path d="M7 0 0 9h5l-1 7 8-10H7z" fill="var(--power)" stroke="var(--ink)" stroke-width="1" /></svg>
            <span class="big">{{ hud.delivered.toFixed(1) }} / {{ hud.demand.toFixed(1) }} MW</span>
            <span v-if="hud.short > 0" class="down">{{ hud.short.toFixed(1) }} MW short</span>
            <span v-else class="up">{{ hud.spare.toFixed(1) }} MW spare</span>
          </div>
        </Transition>
        <Transition name="pop">
          <div v-if="shown('clock')" class="chip card clock" data-ui="hud-clock" title="Game time and level progress">
            <span class="big">{{ hud.time }}</span>
            <span>{{ hud.day }}</span>
            <div class="prog"><div :style="{ width: hud.progress * 100 + '%' }"></div></div>
          </div>
        </Transition>
        <Transition name="pop">
          <div v-if="shown('speed')" class="chip card speeds">
            <button
              v-for="sp in SPEEDS"
              :key="sp.s"
              class="sbtn"
              :class="{ on: speed === sp.s }"
              :data-ui="sp.id"
              :title="sp.title"
              @click="setSpeed(sp.s)"
            >{{ sp.label }}</button>
          </div>
        </Transition>
        <Transition name="pop">
          <button v-if="shown('menu')" class="btn menu" data-ui="menu-button" title="Pause menu (Esc)" @click="openMenu">Menu</button>
        </Transition>
        <div v-if="showPausedChip" class="paused card">Paused</div>
      </div>
      <Transition name="pop">
        <Forecast v-if="shown('forecast')" :now-h="nowH" :end-h="endH" :marks="st.forecast" :start-minute="level.startMinute" />
      </Transition>
    </div>

    <!-- objectives -->
    <Transition name="pop">
      <div v-if="shown('objectives')" class="objectives card" data-ui="objectives">
        <div class="ohead">Goals</div>
        <div v-for="o in st.objectives" :key="o.id" class="obj" :class="{ met: o.met }" :title="`Now: ${Math.round(o.value * 100) / 100}`">
          <span class="star">{{ o.met ? '★' : '☆' }}</span>
          <div class="otext">
            <div>{{ o.label }}</div>
            <div class="obar"><div :style="{ width: Math.min(100, o.progress * 100) + '%' }"></div></div>
          </div>
        </div>
      </div>
    </Transition>

    <!-- inspector -->
    <div v-if="inspector && tool === 'select'" class="inspector card">
      <div class="ihead">
        <b>{{ inspector.title }}</b>
        <span v-if="inspector.tier" class="tier">T{{ inspector.tier }}</span>
        <button class="x" title="Close (Esc)" @click="select(null)">✕</button>
      </div>
      <div v-if="inspector.building" class="building">{{ inspector.building }}</div>
      <div v-for="r in inspector.rows" :key="r[0]" class="irow"><span>{{ r[0] }}</span><b>{{ r[1] }}</b></div>
      <template v-if="inspector.up">
        <button class="btn" :disabled="!inspector.up.ok" :title="inspector.up.message ?? ''" @click="upgrade">
          {{ inspector.up.ok || inspector.up.cost ? `Upgrade · ${eur(inspector.up.cost)} · ${inspector.up.buildHours} h` : "Upgrade" }}
        </button>
        <div v-if="!inspector.up.ok" class="reason">{{ inspector.up.message }}</div>
      </template>
      <button v-if="inspector.del" class="btn" :class="{ danger: confirmDemolish }" :disabled="!inspector.del.ok" @click="demolishSelected">
        {{ confirmDemolish ? `Click again to demolish (+${eur(inspector.del.refund ?? 0)})` : `Demolish · refund ${eur(inspector.del.refund ?? 0)}` }}
      </button>
    </div>

    <!-- toolbar -->
    <Transition name="rise">
      <div v-if="shown('toolbar')" class="toolbar card">
        <button
          v-for="t in tools"
          :key="t.t"
          class="tool"
          :class="{ on: tool === t.t, short: t.short }"
          :data-ui="t.id"
          :title="t.short ? t.reason : `${t.name} (${t.hotkey})`"
          @click="setTool(t.t)"
        >
          <span class="hk">{{ t.hotkey }}</span>
          <ToolIcon :kind="t.t" />
          <span class="tname">{{ t.name }}</span>
          <span class="tcost">{{ t.cost }}</span>
        </button>
      </div>
    </Transition>

    <!-- cursor labels -->
    <div v-if="ghost && isBuildTool" class="cursor-label card" :class="{ bad: !ghost.preview.ok }" :style="{ left: cursor.x + 18 + 'px', top: cursor.y + 18 + 'px' }">
      <template v-if="ghost.preview.ok">{{ eur(ghost.preview.cost) }} · {{ ghost.preview.buildHours }} h to build</template>
      <template v-else>{{ ghost.preview.message }}</template>
    </div>
    <div v-else-if="demolishPreview && tool === 'demolish'" class="cursor-label card" :class="{ bad: !demolishPreview.preview.ok }" :style="{ left: cursor.x + 18 + 'px', top: cursor.y + 18 + 'px' }">
      {{ demolishPreview.preview.ok ? `Demolish: refund ${eur(demolishPreview.preview.refund ?? 0)}` : demolishPreview.preview.message }}
    </div>
    <div v-else-if="tooltip" class="cursor-label card tip" :style="{ left: cursor.x + 18 + 'px', top: cursor.y + 18 + 'px' }">
      <b>{{ tooltip.title }}</b>
      <div>{{ tooltip.line }}</div>
      <svg v-if="tooltip.profile" width="120" height="32" class="spark"><path :d="sparkPath(tooltip.profile)" fill="none" stroke="var(--ink)" stroke-width="1.5" /></svg>
      <div v-if="tooltip.profile" class="small">Demand over 24 h</div>
      <div v-if="tooltip.warn" class="warn">{{ tooltip.warn }}</div>
    </div>
    <div v-if="flash" class="flash card">{{ flash }}</div>

    <!-- toasts -->
    <TransitionGroup name="toast" tag="div" class="toasts">
      <div v-for="t in toasts" :key="t.id" class="toast card" :class="{ bad: t.bad }">{{ t.text }}</div>
    </TransitionGroup>

    <!-- tour ring -->
    <div
      v-if="ringRect"
      class="ring"
      :style="{ left: ringRect.x - 6 + 'px', top: ringRect.y - 6 + 'px', width: ringRect.w + 12 + 'px', height: ringRect.h + 12 + 'px' }"
    ></div>

    <AssistantDock
      v-if="controller"
      :controller="controller"
      :level="level"
      :selected="selected?.id ?? null"
      :tour="tourView"
      :ghost="dockGhost"
      @highlight="onHighlight"
      @tour-next="onTourNext"
    />

    <!-- pause menu -->
    <div v-if="menuOpen" class="modal-back" @click.self="resume">
      <div v-if="!confirmExit" class="modal card">
        <h2>Paused</h2>
        <button class="btn primary" @click="resume">Resume</button>
        <button class="btn" @click="emit('restart')">Restart</button>
        <button v-if="inTour" class="btn" @click="skipTour">Skip tour</button>
        <button class="btn" @click="confirmExit = true">Exit</button>
      </div>
      <div v-else class="modal card">
        <h2>Leave the level?</h2>
        <p>Progress on this level will be lost.</p>
        <div class="row">
          <button class="btn" @click="confirmExit = false">Stay</button>
          <button class="btn danger" @click="emit('exit')">Leave</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.game { position: relative; width: 100%; height: 100%; overflow: hidden; background: var(--ink); }
canvas { display: block; width: 100%; height: 100%; }
.top { position: absolute; left: 12px; top: 10px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; pointer-events: none; }
.top > *, .bar > * { pointer-events: auto; }
.bar { display: flex; gap: 8px; align-items: stretch; }
.chip { display: flex; align-items: center; gap: 8px; padding: 6px 12px; transition: background 0.1s; }
.chip:hover { background: var(--paper-hover); }
.chip.bad { box-shadow: inset 0 0 0 2px var(--danger); }
.big { font-weight: 700; font-size: var(--fs-title); font-variant-numeric: tabular-nums; }
.up { color: var(--money); font-weight: 600; }
.down { color: var(--danger); font-weight: 600; }
.clock { position: relative; }
.prog { position: absolute; left: 8px; right: 8px; bottom: 3px; height: 3px; background: var(--paper-dim); border-radius: 2px; }
.prog div { height: 100%; background: var(--ink); border-radius: 2px; }
.speeds { padding: 4px; gap: 4px; }
.sbtn { font: inherit; font-weight: 700; min-width: 36px; height: 30px; border: var(--outline) solid transparent; background: transparent; border-radius: 6px; cursor: pointer; color: var(--ink); }
.sbtn:hover { background: var(--paper-hover); border-color: var(--ink); }
.sbtn.on { background: var(--ink); color: var(--paper); }
.menu { font-weight: 700; }
.paused { padding: 4px 12px; font-weight: 700; background: var(--power); display: flex; align-items: center; }

.objectives { position: absolute; right: 12px; top: 10px; width: 250px; padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
.ohead { font-weight: 700; }
.obj { display: flex; gap: 8px; align-items: flex-start; font-size: var(--fs-small); padding: 2px; border-radius: 4px; }
.obj:hover { background: var(--paper-dim); }
.obj .star { font-size: 16px; line-height: 1; color: var(--ink); }
.obj.met .star { color: var(--power); -webkit-text-stroke: 1px var(--ink); }
.otext { flex: 1; }
.obar { height: 4px; background: var(--paper-dim); border-radius: 2px; margin-top: 3px; }
.obar div { height: 100%; background: var(--ink); border-radius: 2px; transition: width 0.3s; }
.obj.met .obar div { background: var(--money); }

.inspector { position: absolute; left: 12px; top: 130px; width: 220px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.ihead { display: flex; align-items: center; gap: 6px; font-size: var(--fs-title); }
.tier { font-size: var(--fs-small); background: var(--ink); color: var(--paper); border-radius: 4px; padding: 1px 6px; }
.x { margin-left: auto; border: none; background: transparent; cursor: pointer; font-size: 14px; color: var(--ink); border-radius: 4px; }
.x:hover { background: var(--paper-hover); }
.irow { display: flex; justify-content: space-between; font-size: var(--fs-small); }
.building { font-size: var(--fs-small); color: var(--solar); font-weight: 600; }
.reason { font-size: var(--fs-small); color: var(--danger); }

.toolbar { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); display: flex; gap: 4px; padding: 6px; box-shadow: 0 4px 0 var(--ink); }
.tool { position: relative; font: inherit; color: var(--ink); background: transparent; border: var(--outline) solid transparent; border-radius: 6px; width: 78px; padding: 4px 2px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; transition: background 0.1s, transform 0.1s; }
.tool:hover { background: var(--paper-hover); border-color: var(--ink); transform: translateY(-2px); }
.tool.on { background: var(--power); border-color: var(--ink); }
.tool.short { opacity: 0.45; }
.tool.short .tcost { color: var(--danger); }
.hk { position: absolute; left: 4px; top: 2px; font-size: 10px; opacity: 0.6; }
.tname { font-size: var(--fs-small); font-weight: 600; white-space: nowrap; }
.tcost { font-size: 11px; opacity: 0.8; min-height: 13px; }

.cursor-label { position: absolute; pointer-events: none; padding: 4px 8px; font-size: var(--fs-small); white-space: nowrap; z-index: 20; }
.cursor-label.bad { color: var(--paper); background: var(--danger); }
.tip { white-space: normal; max-width: 240px; }
.warn { color: var(--danger); font-weight: 600; }
.small { font-size: 10px; opacity: 0.7; }
.spark { display: block; margin-top: 2px; }
.flash { position: absolute; left: 50%; bottom: 110px; transform: translateX(-50%); padding: 6px 12px; background: var(--danger); color: var(--paper); pointer-events: none; }

.toasts { position: absolute; left: 50%; top: 110px; transform: translateX(-50%); display: flex; flex-direction: column; gap: 6px; align-items: center; pointer-events: none; z-index: 30; }
.toast { padding: 6px 14px; font-weight: 600; box-shadow: 0 3px 0 var(--ink); }
.toast.bad { background: var(--danger); color: var(--paper); }

.ring { position: absolute; pointer-events: none; border: 3px solid var(--power); border-radius: 12px; animation: pulse 1.2s ease-in-out infinite; z-index: 40; }
@keyframes pulse {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--power) 70%, transparent); transform: scale(1); }
  50% { box-shadow: 0 0 0 8px color-mix(in srgb, var(--power) 0%, transparent); transform: scale(1.04); }
}
.row { display: flex; gap: 10px; justify-content: center; }

.pop-enter-active { transition: transform 0.35s cubic-bezier(0.3, 1.6, 0.5, 1), opacity 0.25s; }
.pop-enter-from { transform: scale(0.6); opacity: 0; }
.rise-enter-active { transition: transform 0.4s cubic-bezier(0.3, 1.4, 0.5, 1), opacity 0.25s; }
.rise-enter-from { transform: translate(-50%, 60px); opacity: 0; }
.toast-enter-active, .toast-leave-active { transition: all 0.25s; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(-10px); }
</style>
