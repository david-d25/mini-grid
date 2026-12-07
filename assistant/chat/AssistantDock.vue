<script setup lang="ts">
// The assistant dock: a flying mascot with one speech bubble, a chat panel and event reactions.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { AssistantDockProps } from '../../contracts/modules';
import type { Mascot, PhraseEvent } from '../../contracts/assistant';
import { MAX_INPUT_CHARS } from '../../contracts/assistant';
import type { Vec } from '../../contracts/state';
import { createMascot } from '../avatar';
import { C, FONT, FONT_SIZES, INK, OUTLINE_PX, PAPER, RADIUS_PX, shade } from '../../contracts/theme';
import { ask, type ChatMsg } from './api';
import { compactState } from './snapshot';
import { runSimulate } from './simulate';
import { Reactions } from './reactions';
import { pickPhrase } from './phrases';

const props = defineProps<AssistantDockProps>();
const emit = defineEmits<{ highlight: [ids: string[]]; tourNext: [] }>();

const BOX_W = 140;
const BOX_H = 160;
const MARGIN = 12;
const TOP_BAR = 72;
const STANDOFF = 150;
const REACTION_MS = 9000;
const REPLY_MS = 14000;
const SUGGESTIONS = ['Why is a factory dark?', 'What if I add a solar farm?', 'Where should I build next?'];

const rootEl = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const listEl = ref<HTMLDivElement | null>(null);
const inputEl = ref<HTMLInputElement | null>(null);
const parentSize = ref({ w: 1280, h: 720 });
const parentOrigin = ref({ x: 0, y: 0 });

const messages = ref<ChatMsg[]>([]);
const greeting = ref('');
const draft = ref('');
const waiting = ref(false);
const panelOpen = ref(false);
const reply = ref<string | null>(null);
const reaction = ref<string | null>(null);
let replyTimer = 0;
let reactionTimer = 0;

let mascot: Mascot | null = null;
let raf = 0;
let ro: ResizeObserver | null = null;
let unsub: (() => void) | null = null;
let reactions: Reactions | null = null;
let cursor: Vec | null = null;

const touring = computed(() => !!props.tour);
const target = computed(() => props.tour?.target ?? null);

/** Top-left of the mascot box in the parent's CSS px. */
const boxPos = computed<Vec>(() => {
  const { w, h } = parentSize.value;
  const home = { x: w - BOX_W - MARGIN, y: h - BOX_H - MARGIN };
  const t = target.value;
  if (!t) return home;
  let dx = w / 2 - t.x;
  let dy = h / 2 - t.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }
  const cx = t.x + dx * STANDOFF;
  const cy = t.y + dy * STANDOFF;
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  return {
    x: clamp(cx - BOX_W / 2, MARGIN, Math.max(MARGIN, w - BOX_W - MARGIN)),
    y: clamp(cy - BOX_H / 2, TOP_BAR, Math.max(TOP_BAR, h - BOX_H - MARGIN)),
  };
});

/** Angle (deg) from the box centre to the target, for the pointer arrow. */
const arrowAngle = computed(() => {
  const t = target.value;
  if (!t) return 0;
  const c = { x: boxPos.value.x + BOX_W / 2, y: boxPos.value.y + BOX_H / 2 };
  return (Math.atan2(t.y - c.y, t.x - c.x) * 180) / Math.PI;
});

/** Bubble side: away from the target; at home, to the left (the corner is on the right). */
const bubbleSide = computed<'left' | 'right' | 'above' | 'below'>(() => {
  const t = target.value;
  if (!t) return 'left';
  const b = boxPos.value;
  const cx = b.x + BOX_W / 2;
  const side = t.x < cx ? 'right' : 'left';
  const room = side === 'right' ? parentSize.value.w - (b.x + BOX_W) : b.x;
  if (room >= 270) return side;
  return t.y < b.y + BOX_H / 2 ? 'below' : 'above';
});

const bubbleText = computed<string | null>(() => {
  if (props.tour) return props.tour.text;
  if (panelOpen.value) return null;
  return reply.value ?? reaction.value;
});

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
/** Escaped text with **bold** as <b>. */
function rich(s: string) {
  return escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}

function updateState() {
  if (!mascot) return;
  if (touring.value) mascot.setState('idle');
  else if (waiting.value) mascot.setState('thinking');
  else if (reaction.value && !reply.value && !panelOpen.value) mascot.setState('attention');
  else mascot.setState('idle');
}

function showReaction(text: string, _ev: PhraseEvent) {
  if (touring.value) return;
  reaction.value = text;
  clearTimeout(reactionTimer);
  reactionTimer = window.setTimeout(() => {
    reaction.value = null;
    updateState();
  }, REACTION_MS);
  updateState();
}

function showReply(text: string) {
  reply.value = text;
  clearTimeout(replyTimer);
  replyTimer = window.setTimeout(() => {
    reply.value = null;
    updateState();
  }, REPLY_MS);
}

function onBubbleClick() {
  if (props.tour) {
    if (props.tour.continue) emit('tourNext');
    return;
  }
  reply.value = null;
  reaction.value = null;
  updateState();
}

function onMascotClick() {
  if (props.tour) {
    if (props.tour.continue) emit('tourNext');
    return;
  }
  reactions?.input();
  panelOpen.value = !panelOpen.value;
  reaction.value = null;
  reply.value = null;
  if (panelOpen.value) {
    if (!messages.value.length) greeting.value = pickPhrase('mascotClicked');
    nextTick(() => inputEl.value?.focus());
  }
  updateState();
}

async function send(text: string) {
  const q = text.trim().slice(0, MAX_INPUT_CHARS);
  if (!q || waiting.value) return;
  draft.value = '';
  messages.value = [...messages.value, { role: 'user', content: q }];
  waiting.value = true;
  updateState();
  scrollDown();
  const sim = props.controller.sim;
  const res = await ask(
    messages.value,
    () => compactState(sim, props.level, props.selected, props.ghost),
    (args) => runSimulate(sim, args),
  );
  waiting.value = false;
  messages.value = [...messages.value, { role: 'assistant', content: res.text }];
  mascot?.setMood(res.mood ?? 'neutral');
  if (res.highlight?.length) emit('highlight', res.highlight);
  if (!panelOpen.value) showReply(res.text);
  updateState();
  scrollDown();
}

function scrollDown() {
  nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
  });
}

function measure() {
  const parent = rootEl.value?.offsetParent as HTMLElement | null;
  if (!parent) return;
  const r = parent.getBoundingClientRect();
  parentSize.value = { w: parent.clientWidth, h: parent.clientHeight };
  parentOrigin.value = { x: r.left, y: r.top };
}

function onPointerMove(e: PointerEvent) {
  cursor = { x: e.clientX, y: e.clientY };
  reactions?.input();
}
function onKey() {
  reactions?.input();
}

watch(
  () => props.tour?.key,
  () => {
    if (props.tour) {
      panelOpen.value = false;
      reaction.value = null;
      reply.value = null;
    }
    updateState();
  },
);

onMounted(() => {
  mascot = createMascot(canvas.value!);
  measure();
  const parent = rootEl.value?.offsetParent as HTMLElement | null;
  if (parent && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(measure);
    ro.observe(parent);
  }
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('keydown', onKey);
  reactions = new Reactions(() => props.controller.sim.state(), showReaction);
  unsub = props.controller.onEvent((e) => {
    if (!touring.value) reactions?.onEvent(e);
  });
  if (!props.tour) reactions.fire('levelStart');
  const loop = (t: number) => {
    if (mascot) {
      const o = parentOrigin.value;
      const tg = target.value;
      if (props.tour && tg) mascot.pointAt({ x: tg.x + o.x, y: tg.y + o.y });
      else {
        mascot.pointAt(null);
        mascot.lookAt(cursor);
      }
      mascot.frame(t / 1000);
    }
    if (!touring.value) reactions?.poll();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  updateState();
});

onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  clearTimeout(replyTimer);
  clearTimeout(reactionTimer);
  ro?.disconnect();
  unsub?.();
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('keydown', onKey);
  mascot?.destroy();
});

const outline = `${OUTLINE_PX}px solid ${INK}`;
const radius = `${RADIUS_PX}px`;
const powerDark = shade(C.power, 0.35);
const paperDark = shade(PAPER, 0.05);
const font = FONT;
const fsBody = `${FONT_SIZES.body}px`;
const fsSmall = `${FONT_SIZES.small}px`;
const glow = `drop-shadow(0 0 6px ${C.power})`;
</script>

<template>
  <div ref="rootEl" class="dock-anchor">
    <div class="box" :style="{ transform: `translate(${boxPos.x}px, ${boxPos.y}px)` }">
      <svg
        v-if="tour && tour.target"
        class="arrow"
        width="34"
        height="28"
        viewBox="-2 -2 34 28"
        :style="{ transform: `translate(${BOX_W / 2}px, ${BOX_H / 2}px) rotate(${arrowAngle}deg) translate(86px, -14px)` }"
      >
        <path d="M0 6 L16 6 L16 0 L30 12 L16 24 L16 18 L0 18 Z" :fill="C.power" :stroke="INK" stroke-width="2" stroke-linejoin="round" />
      </svg>

      <canvas
        ref="canvas"
        class="mascot"
        data-ui="mascot"
        :width="BOX_W"
        :height="BOX_H"
        :title="tour ? '' : 'Talk to your Chief Optimisation Officer'"
        @click="onMascotClick"
      ></canvas>

      <div
        v-if="bubbleText"
        :key="tour?.key ?? bubbleText"
        class="bubble"
        :class="[`side-${bubbleSide}`, { clickable: !tour || tour.continue }]"
        data-ui="assistant-bubble"
        @click.stop="onBubbleClick"
      >
        <span v-html="rich(bubbleText)"></span>
        <div v-if="tour && tour.continue" class="continue">Click to continue ▸</div>
      </div>

      <div v-if="panelOpen && !tour" class="panel" data-ui="assistant-chat" @keydown.stop @keyup.stop @pointerdown.stop @wheel.stop>
        <div class="panel-head">
          <span>Chief Optimisation Officer</span>
          <button class="close" title="Close chat" @click="panelOpen = false">×</button>
        </div>
        <div ref="listEl" class="list">
          <div v-if="greeting" class="msg assistant">{{ greeting }}</div>
          <div v-for="(m, i) in messages" :key="i" class="msg" :class="m.role">{{ m.content }}</div>
          <div v-if="waiting" class="msg assistant thinking">Running the numbers…</div>
        </div>
        <div v-if="!waiting" class="chips">
          <button v-for="s in SUGGESTIONS" :key="s" class="chip" @click="send(s)">{{ s }}</button>
        </div>
        <form class="input-row" @submit.prevent="send(draft)">
          <input
            ref="inputEl"
            v-model="draft"
            :maxlength="MAX_INPUT_CHARS"
            placeholder="Ask about your grid…"
            :disabled="waiting"
            @keydown.stop
          />
          <button class="send" type="submit" :disabled="waiting || !draft.trim()">Send</button>
        </form>
        <div class="counter" :class="{ full: draft.length >= MAX_INPUT_CHARS }">{{ draft.length }}/{{ MAX_INPUT_CHARS }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dock-anchor { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 20; font-family: v-bind(font); color: v-bind(INK); }
.box {
  position: absolute; left: 0; top: 0; width: 140px; height: 160px;
  transition: transform 0.9s cubic-bezier(0.45, 0, 0.2, 1);
}
.mascot { display: block; cursor: pointer; }
.mascot:hover { filter: v-bind(glow); }
.arrow { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; overflow: visible; }

.bubble {
  position: absolute; width: 250px; background: v-bind(PAPER); border: v-bind(outline); border-radius: v-bind(radius);
  padding: 10px 12px; font-size: v-bind(fsBody); line-height: 1.4; box-shadow: 0 3px 0 v-bind(INK);
  animation: pop 0.25s ease-out;
}
.bubble:not(.clickable) { pointer-events: none; }
.bubble.clickable { cursor: pointer; }
.bubble.clickable:hover { background: v-bind(paperDark); }
.bubble.side-left { right: 100%; bottom: 55%; margin-right: 6px; }
.bubble.side-right { left: 100%; bottom: 55%; margin-left: 6px; }
.bubble.side-above { right: 0; bottom: 100%; margin-bottom: 6px; }
.bubble.side-below { right: 0; top: 100%; margin-top: 6px; }
.continue { margin-top: 6px; font-size: v-bind(fsSmall); font-weight: 600; color: v-bind(powerDark); text-align: right; }
.bubble:hover .continue { text-decoration: underline; }
@keyframes pop { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: scale(1); } }

.panel {
  position: absolute; right: 0; bottom: 100%; margin-bottom: 6px; width: 320px;
  background: v-bind(PAPER); border: v-bind(outline); border-radius: v-bind(radius); box-shadow: 0 3px 0 v-bind(INK);
  display: flex; flex-direction: column; font-size: v-bind(fsBody);
}
.panel-head { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border-bottom: v-bind(outline); font-weight: 700; background: v-bind(INK); color: v-bind(PAPER); border-radius: 6px 6px 0 0; }
.close { border: none; background: none; font-size: 18px; cursor: pointer; color: v-bind(PAPER); border-radius: 4px; }
.close:hover { background: v-bind('C.power'); color: v-bind(INK); }
.list { max-height: 220px; min-height: 80px; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.msg { padding: 6px 8px; border-radius: v-bind(radius); max-width: 85%; line-height: 1.35; border: v-bind(outline); }
.msg.user { align-self: flex-end; background: v-bind('C.power'); }
.msg.assistant { align-self: flex-start; background: v-bind(paperDark); }
.msg.thinking { font-style: italic; opacity: 0.7; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 8px 6px; }
.chip { font: inherit; font-size: v-bind(fsSmall); border: v-bind(outline); border-radius: 999px; background: v-bind(PAPER); padding: 2px 8px; cursor: pointer; color: v-bind(INK); }
.chip:hover { background: v-bind('C.power'); }
.input-row { display: flex; gap: 6px; padding: 6px 8px 2px; border-top: v-bind(outline); }
.input-row input { flex: 1; font: inherit; border: v-bind(outline); border-radius: 6px; padding: 4px 6px; color: v-bind(INK); background: v-bind(PAPER); }
.input-row input:hover, .input-row input:focus { outline: 2px solid v-bind('C.power'); }
.send { font: inherit; border: v-bind(outline); border-radius: 6px; background: v-bind('C.power'); cursor: pointer; padding: 4px 10px; color: v-bind(INK); }
.send:hover:not(:disabled) { filter: brightness(0.92); }
.send:disabled { opacity: 0.5; cursor: default; }
.counter { font-size: v-bind(fsSmall); text-align: right; padding: 0 10px 6px; opacity: 0.7; }
.counter.full { color: v-bind('C.danger'); opacity: 1; }
</style>
