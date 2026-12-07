// Turns an AssistantRequest into an Anthropic Messages API request and the model's answer back into an
// AssistantResponse. Pure functions, no I/O: the backend and scripts/eval-assistant.ts both use this file,
// so what the evals test is exactly what ships. FROZEN with the contracts; change only with the lead.

import type { AssistantRequest, AssistantResponse, CompactState, SimulateResult } from '../../contracts/assistant';
import { MAX_HISTORY_MESSAGES, MAX_INPUT_CHARS, MAX_SIM_HOURS, MAX_TOOL_ROUNDS } from '../../contracts/assistant';
import type { Balance } from '../../contracts/balance';
import type { BuildKind, Command } from '../../contracts/state';

// ---------- Minimal Anthropic Messages API types ----------

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  // Sonnet 5.5 returns these even with up-front thinking off; they must go back unchanged in tool loops.
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string };

export interface ModelMessage {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}

export type Effort = 'low' | 'medium' | 'high';

export interface ModelRequest {
  model: string;
  max_tokens: number;
  system: { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }[];
  /** Omitted for the debrief, which is plain text. */
  tools?: { name: string; description: string; input_schema: object }[];
  /** Sonnet 5.5 rejects forced tool use ('any' / 'tool'), so the prompt asks for `reply` and the parser falls back to text. */
  tool_choice?: { type: 'auto' } | { type: 'none' };
  /** No up-front thinking: answers in a few seconds. Effort must stay the same for the whole conversation. */
  thinking: { type: 'between_tools' };
  output_config: { effort: Effort };
  messages: ModelMessage[];
}

export interface ModelResponse {
  content: ContentBlock[];
  stop_reason?: string;
}

// ---------- Tool loop state, carried in the signed continuation token ----------

/**
 * One finished or pending round of simulate calls. `results` is empty until the client answers.
 * `assistant` is the model's whole turn (thinking blocks included), replayed verbatim as the API requires.
 * It reaches the client inside the continuation token, so the server encrypts that token.
 */
export interface ToolRound {
  assistant: ContentBlock[];
  calls: { id: string; input: unknown }[];
  results: { callId: string; result: SimulateResult }[];
}

// ---------- System prompt ----------

const pct = (x: number) => `${Math.round(x * 100)}%`;
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** The {{RULES}} block, generated from balance.json so the prompt never drifts from the numbers. */
export function rulesFromBalance(b: Balance): string {
  const s = b.sources;
  const tierLine = (name: string, t: { mw: number; cost: number }[], unit = 'MW') =>
    `${name}: ${t.map((x) => `${x.mw} ${unit}`).join(' / ')} at tier 1/2/3; build €${t[0].cost}, upgrades €${t[1].cost} and €${t[2].cost}.`;
  const price = b.economy.priceByHour;
  const bands: string[] = [];
  for (let h = 0; h < 24; ) {
    let e = h;
    while (e + 1 < 24 && price[e + 1] === price[h]) e++;
    bands.push(`${hh(h)}–${hh(e + 1)} €${price[h]}`);
    h = e + 1;
  }
  const t = b.towers.tiers;
  const p = b.factories.profiles;
  const hours = (arr: number[], v: number) => arr.map((x, i) => (x === v ? i : -1)).filter((i) => i >= 0);
  const dayH = hours(p.day, 1);
  return [
    `- The player builds power sources and towers to supply factories. Each game hour, factories pay the current price for every MWh delivered; every MWh of demand not delivered costs a penalty of ${pct(b.economy.penaltyShare)} of the price. Operating profit = revenue − fuel − penalties (construction costs are not included).`,
    `- Price per MWh by hour: ${bands.join(', ')}.`,
    `- Factory demand: small ${b.factories.peakMW.S} MW, medium ${b.factories.peakMW.M} MW, large ${b.factories.peakMW.L} MW. Profile "day" works ${hh(dayH[0])}–${hh(dayH[dayH.length - 1] + 1)}; "allday" works around the clock; "evening" works full from ${hh(p.evening.indexOf(1, 12))} to ${hh(p.evening.lastIndexOf(1, 11) + 1)} and at ${pct(Math.min(...p.evening))} in between. A factory counts as unpowered below ${pct(b.thresholds.poweredShare)} of its demand.`,
    `- ${tierLine('Solar', s.solar.tiers)} Produces only between ${hh(b.weather.sunrise)} and ${hh(b.weather.sunset)}, most at noon, times the cloud factor: clear ${pct(b.weather.cloudFactor.clear)}, cloudy ${pct(b.weather.cloudFactor.cloudy)}, overcast ${pct(b.weather.cloudFactor.overcast)}.`,
    `- ${tierLine('Wind', s.wind.tiers)} Day and night, times the wind factor: calm ${pct(b.weather.windFactor.calm)}, breeze ${pct(b.weather.windFactor.breeze)}, windy ${pct(b.weather.windFactor.windy)}, strong ${pct(b.weather.windFactor.strong)}.`,
    `- ${tierLine('Gas', s.gas.tiers)} Runs any time but only when renewables fall short; burns €${s.gas.fuelEurPerMWh} of fuel and emits ${s.gas.co2tPerMWh} t CO2 per MWh. Cannot run with zero cash.`,
    `- Battery (only where allowed): ${s.battery.tiers.map((x) => `${x.mw} MW / ${x.mwh} MWh`).join(', ')} at tier 1/2/3, build €${s.battery.tiers[0].cost}. Charges from surplus, gives back ${pct(s.battery.roundTrip)}.`,
    `- Dispatch each hour is automatic: renewables first, then batteries, then gas fills what is missing, routed to maximise delivery.`,
    `- Terrain: hills give wind ×${b.cells.hillWind} and solar ×${b.cells.hillSolar}; coast (within ${b.cells.coastDistance} of water) gives wind ×${b.cells.coastWind}; near forest (within ${b.cells.forestDistance}) wind ×${b.cells.nearForestWind}. Water, forest and towns cannot be built on.`,
    `- Towers: tier 1/2/3 reach ${t[0].reach}/${t[1].reach}/${t[2].reach} and carry 1/2/3 wires of ${b.towers.mwPerWire} MW; build €${t[0].cost}, upgrades €${t[1].cost} and €${t[2].cost}. A new tower links automatically to sources and factories within its reach and to up to ${b.towers.maxAutoLinks} nearest towers within reach (the smaller reach of the two). Sources and factories only connect through towers.`,
    `- A line between two towers carries (wires of the lower-tier end) × ${b.towers.mwPerWire} MW. A full line shows a warning sign and caps what gets through. Fix: upgrade both towers on that line, or add a parallel route.`,
    `- Building and upgrading take game hours; until finished the object does nothing. Demolishing refunds ${pct(b.economy.demolishRefund)} of what was spent on it.`,
    `- Each level has 3 objectives, one star each. One star unlocks the next level. With zero cash the player cannot build and gas plants stay off until revenue comes in.`,
    `- One game day lasts ${Math.round(b.time.msPerDayAt1x / 1000)} real seconds at 1× speed; the player can pause or play at 2× and 4×.`,
  ].join('\n');
}

export function composeSystemPrompt(template: string, balance: Balance): string {
  if (!template.includes('{{RULES}}')) throw new Error('system prompt template has no {{RULES}} placeholder');
  return template.replace('{{RULES}}', rulesFromBalance(balance));
}

// ---------- Tools ----------

const BUILD_KINDS: BuildKind[] = ['tower', 'solar', 'wind', 'gas', 'battery'];

export const TOOLS: ModelRequest['tools'] = [
  {
    name: 'simulate',
    description:
      'Run the game forward on a copy of the current state, once as is and once with the actions applied now, and return baseline, withActions, delta and rejected actions. Does not change the real game.',
    input_schema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          maxItems: 5,
          description: 'Applied in order at the current moment.',
          items: {
            type: 'object',
            properties: {
              t: { type: 'string', enum: ['build', 'upgrade', 'demolish'] },
              kind: { type: 'string', enum: BUILD_KINDS, description: 'build only' },
              x: { type: 'integer', description: 'build only, map x, multiple of 16' },
              y: { type: 'integer', description: 'build only, map y, multiple of 16' },
              id: { type: 'string', description: 'upgrade and demolish only: id from the snapshot' },
            },
            required: ['t'],
          },
        },
        hours: { type: 'integer', minimum: 1, maximum: MAX_SIM_HOURS },
      },
      required: ['actions', 'hours'],
    },
  },
  {
    name: 'reply',
    description: 'Say something to the player. Always the last call of your turn.',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Plain English, at most 60 words.' },
        mood: { type: 'string', enum: ['neutral', 'smug', 'worried'] },
        highlight: { type: 'array', items: { type: 'string' }, maxItems: 3, description: 'Ids from the snapshot.' },
      },
      required: ['text', 'mood'],
    },
  },
];

// ---------- Request ----------

export interface BuildOptions {
  model: string;
  systemPrompt: string;
  maxTokens?: number;
  effort?: Effort;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/**
 * `rounds` are the tool rounds of the current player turn, oldest first, each with results filled in.
 * The backend restores them from the verified continuation and fills the last one from req.toolResults
 * (see `attachResults`).
 */
export function buildModelRequest(req: AssistantRequest, rounds: ToolRound[], opt: BuildOptions): ModelRequest {
  const common = {
    model: opt.model,
    max_tokens: opt.maxTokens ?? 1024,
    system: [{ type: 'text' as const, text: opt.systemPrompt, cache_control: { type: 'ephemeral' as const } }],
    thinking: { type: 'between_tools' as const },
    output_config: { effort: opt.effort ?? 'medium' },
  };
  const base = { ...common, tools: TOOLS };
  if (req.mode === 'debrief') {
    return {
      ...common,
      messages: [{ role: 'user', content: `<debrief_facts>\n${JSON.stringify(req.facts)}\n</debrief_facts>` }],
    };
  }

  const history = req.messages.slice(-MAX_HISTORY_MESSAGES).map((m) => ({
    role: m.role,
    content: clip(m.content, m.role === 'user' ? MAX_INPUT_CHARS : 600),
  }));
  while (history.length && history[0].role !== 'user') history.shift();
  const last = history.at(-1);
  if (!last || last.role !== 'user') throw new Error('chat request must end with a user message');

  const messages: ModelMessage[] = history.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
  messages.push({
    role: 'user',
    content: `<game_state>\n${JSON.stringify(req.snapshot)}\n</game_state>\n<player_message>\n${last.content}\n</player_message>`,
  });
  for (const r of rounds) {
    messages.push({ role: 'assistant', content: r.assistant });
    // Every tool_use in the replayed turn needs a result, including a premature `reply`.
    const uses = r.assistant.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
    messages.push({
      role: 'user',
      content: uses.map((u) => {
        if (u.name !== 'simulate') return { type: 'tool_result' as const, tool_use_id: u.id, content: 'Not shown. Wait for the simulation results, then reply.' };
        const res = r.results.find((x) => x.callId === u.id);
        return res
          ? { type: 'tool_result' as const, tool_use_id: u.id, content: JSON.stringify(res.result) }
          : { type: 'tool_result' as const, tool_use_id: u.id, content: 'No result: the simulation did not run.', is_error: true };
      }),
    });
  }
  // Mixing history with rounds requires alternating roles; merge accidental same-role neighbours.
  const merged: ModelMessage[] = [];
  for (const m of messages) {
    const prev = merged.at(-1);
    if (prev && prev.role === m.role && typeof prev.content === 'string' && typeof m.content === 'string') prev.content += `\n\n${m.content}`;
    else merged.push(m);
  }
  return {
    ...base,
    // After the last allowed round, tools are off and the answer comes back as plain text.
    tool_choice: rounds.length >= MAX_TOOL_ROUNDS ? { type: 'none' } : { type: 'auto' },
    messages: merged,
  };
}

/** Fills the last (pending) round with the client's results. Throws on ids that do not match. */
export function attachResults(rounds: ToolRound[], toolResults: { callId: string; result: SimulateResult }[]): ToolRound[] {
  const last = rounds.at(-1);
  if (!last || last.results.length) throw new Error('no pending tool round');
  const ids = new Set(last.calls.map((c) => c.id));
  if (toolResults.length !== ids.size || toolResults.some((r) => !ids.has(r.callId))) throw new Error('tool results do not match the calls');
  return [...rounds.slice(0, -1), { ...last, results: toolResults }];
}

// ---------- Response ----------

export type Parsed =
  | { kind: 'reply'; response: Extract<AssistantResponse, { type: 'text' }> }
  /** New pending round; the backend signs [...rounds, round] into a continuation and returns `response`. */
  | { kind: 'tools'; round: ToolRound; response: Omit<Extract<AssistantResponse, { type: 'toolCalls' }>, 'continuation'> };

function toCommand(a: unknown): Command | null {
  if (!a || typeof a !== 'object') return null;
  const o = a as Record<string, unknown>;
  if (o.t === 'build') {
    if (!BUILD_KINDS.includes(o.kind as BuildKind)) return null;
    if (typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
    return { t: 'build', kind: o.kind as BuildKind, pos: { x: Math.round(o.x / 16) * 16, y: Math.round(o.y / 16) * 16 } };
  }
  if ((o.t === 'upgrade' || o.t === 'demolish') && typeof o.id === 'string' && o.id.length <= 40) return { t: o.t, id: o.id };
  return null;
}

/** Plain text, one paragraph, at most `max` characters cut at a sentence end where possible. */
export function cleanText(s: string, max = 420): string {
  let t = s.replace(/[*_#`>]+/g, '').replace(/(^|\n)\s*[-•]\s+/g, '$1').replace(/\s+/g, ' ').trim();
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    t = end > max * 0.5 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1)}…`;
  }
  return t;
}

/** Objects the text names, by id or factory name, for the map highlight when the model gave none. */
function mentioned(text: string, s: CompactState | undefined): string[] {
  if (!s) return [];
  const t = text.toLowerCase();
  const named = [
    ...s.factories.map((f) => ({ id: f.id, keys: [f.name.toLowerCase()] })),
    ...[...s.sources, ...s.towers].map((o) => ({ id: o.id, keys: [o.id.toLowerCase()] })),
  ];
  return named
    .map((n) => ({ id: n.id, at: Math.min(...n.keys.map((k) => (new RegExp(`\\b${k.replace(/[-]/g, '\\-')}\\b`).exec(t)?.index ?? Infinity))) }))
    .filter((n) => n.at < Infinity)
    .sort((a, b) => a.at - b.at)
    .map((n) => n.id)
    .slice(0, 3);
}

function knownIds(s: CompactState | undefined): Set<string> {
  if (!s) return new Set();
  return new Set([...s.factories.map((f) => f.id), ...s.sources.map((x) => x.id), ...s.towers.map((x) => x.id), ...s.saturatedEdges.map((e) => e.id)]);
}

const FALLBACK = 'My optimisation module just blue-screened. Ask me again, intern.';

/**
 * The model sometimes writes tool-call markup as text ("reply <parameter name=\"text\">…</parameter>…")
 * or leaks a closing tag into the text field. Recover the parameters and cut the markup off.
 */
export function salvage(raw: string): { text: string; mood?: string; highlight?: unknown } {
  const params: Record<string, string> = {};
  for (const m of raw.matchAll(/<parameter name="(\w+)">([\s\S]*?)(?:<\/parameter>|$)/g)) params[m[1]] = m[2].trim();
  let text = params.text ?? raw;
  const cut = text.search(/<\/?(?:text|parameter|invoke|function_calls|antml)\b|<\/?\w+:/);
  if (cut >= 0) text = text.slice(0, cut);
  const mood = params.mood ?? /<parameter name="mood">\s*(\w+)/.exec(raw)?.[1];
  let highlight: unknown;
  try {
    highlight = params.highlight ? JSON.parse(params.highlight) : undefined;
  } catch {
    highlight = undefined;
  }
  return { text: text.trim(), mood, highlight };
}

export function parseModelResponse(resp: ModelResponse, req: AssistantRequest, roundsSoFar: number): Parsed {
  const uses = resp.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
  const sims = uses.filter((u) => u.name === 'simulate').slice(0, 3);

  if (sims.length && roundsSoFar < MAX_TOOL_ROUNDS && req.mode === 'chat') {
    const calls = sims.map((u) => {
      const i = (u.input ?? {}) as { actions?: unknown[]; hours?: unknown };
      const hours = Math.min(MAX_SIM_HOURS, Math.max(1, Math.round(Number(i.hours) || 24)));
      const actions = (Array.isArray(i.actions) ? i.actions : []).slice(0, 5).map(toCommand).filter((c): c is Command => c !== null);
      return { callId: u.id, name: 'simulate' as const, args: { actions, hours } };
    });
    return {
      kind: 'tools',
      round: { assistant: resp.content, calls: sims.map((u) => ({ id: u.id, input: u.input })), results: [] },
      response: { type: 'toolCalls', calls },
    };
  }

  const reply = uses.find((u) => u.name === 'reply');
  const input = (reply?.input ?? {}) as { text?: unknown; mood?: unknown; highlight?: unknown };
  const rawText =
    typeof input.text === 'string' && input.text.trim()
      ? input.text
      : resp.content
          .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
          .map((b) => b.text)
          .join(' ');
  const saved = salvage(rawText);
  const text = cleanText(saved.text) || FALLBACK;
  const rawMood = input.mood ?? saved.mood;
  const debriefMood = req.mode === 'debrief' ? (req.facts.stars >= 2 ? 'smug' : req.facts.stars === 1 ? 'neutral' : 'worried') : 'neutral';
  const mood = rawMood === 'smug' || rawMood === 'worried' || rawMood === 'neutral' ? rawMood : debriefMood;
  const ids = knownIds(req.mode === 'chat' ? req.snapshot : undefined);
  const rawHighlight = input.highlight ?? saved.highlight;
  const given = Array.isArray(rawHighlight) ? rawHighlight.filter((x): x is string => typeof x === 'string' && ids.has(x)).slice(0, 3) : [];
  const highlight = given.length ? given : mentioned(text, req.mode === 'chat' ? req.snapshot : undefined);
  return { kind: 'reply', response: { type: 'text', text, mood, ...(highlight.length ? { highlight } : {}) } };
}
