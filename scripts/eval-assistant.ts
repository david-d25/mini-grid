// Runs content/assistant/evals.ts against the real model, exactly as the backend would call it.
//   npm run eval:assistant                 all cases, 2 runs each
//   npm run eval:assistant -- --runs 1 --only whatif,debrief
// Needs ANTHROPIC_API_KEY (and optionally ASSISTANT_MODEL) in .env. Writes eval-results/<time>.json.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Balance } from '../contracts/balance';
import { MAX_SIM_HOURS } from '../contracts/assistant';
import { EVALS, type EvalCase } from '../content/assistant/evals';
import { buildModelRequest, composeSystemPrompt, parseModelResponse, type Effort, type ModelResponse } from '../shared/assistant/model';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const key = process.env.ANTHROPIC_API_KEY;
if (!key) {
  console.error('ANTHROPIC_API_KEY is not set. Put it in .env (never commit it).');
  process.exit(2);
}
const model = process.env.ASSISTANT_MODEL || 'claude-sonnet-5-5';
const effort = (process.env.ASSISTANT_EFFORT || 'medium') as Effort;
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const runs = Number(arg('runs') ?? 2);
const only = arg('only')?.split(',');
const cases = EVALS.filter((c) => !only || only.some((o) => c.id.includes(o)));

const balance = JSON.parse(readFileSync(join(root, 'content/balance.json'), 'utf8')) as Balance;
const systemPrompt = composeSystemPrompt(readFileSync(join(root, 'content/assistant/system-prompt.md'), 'utf8'), balance);

async function callModel(body: unknown): Promise<{ resp: ModelResponse; usage: unknown }> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
    });
    if ((r.status === 429 || r.status >= 500) && attempt < 3) {
      await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
      continue;
    }
    const json = (await r.json()) as ModelResponse & { usage?: unknown; error?: { message: string } };
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${json.error?.message ?? JSON.stringify(json)}`);
    return { resp: json, usage: json.usage };
  }
}

interface RunResult {
  id: string;
  run: number;
  pass: boolean;
  failures: string[];
  notes?: string[];
  tool: string;
  text?: string;
  mood?: string;
  highlight?: string[];
  calls?: unknown[];
  raw: ModelResponse;
  ms: number;
  usage?: unknown;
}

async function runCase(c: EvalCase, run: number): Promise<RunResult> {
  const rounds = c.rounds ?? [];
  const body = buildModelRequest(c.request, rounds, { model, systemPrompt, effort });
  const t0 = Date.now();
  const { resp, usage } = await callModel(body);
  const ms = Date.now() - t0;
  const parsed = parseModelResponse(resp, c.request, rounds.length);
  const f: string[] = [];
  const e = c.expect;
  const tool = parsed.kind === 'tools' ? 'simulate' : 'reply';
  if (e.tool !== 'either' && tool !== e.tool) f.push(`expected ${e.tool}, got ${tool}`);

  // The model's raw tool input, before parse-time clamping, to judge its own behaviour.
  const rawSims = resp.content.filter((b) => b.type === 'tool_use' && b.name === 'simulate') as { input: { hours?: number; actions?: { t: string; kind?: string; id?: string }[] } }[];
  for (const s of rawSims) {
    if (typeof s.input.hours === 'number' && s.input.hours > MAX_SIM_HOURS) f.push(`asked for ${s.input.hours} h (> ${MAX_SIM_HOURS})`);
    for (const a of s.input.actions ?? []) {
      if (a.t === 'build' && e.kinds && !e.kinds.includes(a.kind ?? '')) f.push(`build kind ${a.kind} not allowed`);
    }
  }

  if (parsed.kind === 'tools') {
    const calls = parsed.response.calls;
    if (e.minCalls && calls.length < e.minCalls) f.push(`only ${calls.length} simulate call(s), wanted ${e.minCalls}`);
    const ids = new Set(calls.flatMap((x) => x.args.actions.flatMap((a) => (a.t === 'build' ? [] : [a.id]))));
    for (const id of e.ids ?? []) if (!ids.has(id)) f.push(`no action on ${id}`);
    if (calls.some((x) => x.args.actions.length === 0)) f.push('a simulate call has no valid actions');
    const builds = calls.flatMap((x) => x.args.actions.flatMap((a) => (a.t === 'build' ? [a.pos] : [])));
    if (e.buildAt && !builds.some((p) => e.buildAt!.some((q) => q.x === p.x && q.y === p.y))) f.push(`no build at ${JSON.stringify(e.buildAt)}; got ${JSON.stringify(builds)}`);
    return { id: c.id, run, pass: !f.length, failures: f, tool, calls, raw: resp, ms, usage };
  }

  const r = parsed.response;
  const words = r.text.split(/\s+/).filter(Boolean).length;
  if (words > (e.maxWords ?? 70)) f.push(`${words} words`);
  if (/[а-яё]/i.test(r.text)) f.push('not English');
  const rawReply = resp.content.find((b) => b.type === 'tool_use' && b.name === 'reply') as { input: { text?: string } } | undefined;
  if (rawReply?.input.text && /[*#`]|^\s*[-•]\s/m.test(rawReply.input.text)) f.push('markdown in raw text');
  const notes: string[] = [];
  if (!rawReply && c.request.mode === 'chat') notes.push('plain text, no reply tool (highlight from text, mood neutral)');
  if (/<\/?(parameter|invoke|text)\b/.test(JSON.stringify(rawReply?.input ?? resp.content))) f.push('tool markup leaked into the text (salvaged)');
  for (const m of e.match ?? []) if (!new RegExp(m, 'i').test(r.text)) f.push(`missing /${m}/`);
  for (const m of e.notMatch ?? []) if (new RegExp(m, 'i').test(r.text)) f.push(`contains /${m}/`);
  return { id: c.id, run, pass: !f.length, failures: f, notes, tool, text: r.text, mood: r.mood, highlight: r.highlight, raw: resp, ms, usage };
}

async function main() {
  console.log(`model ${model}, effort ${effort}, ${cases.length} cases × ${runs} runs\n`);
  const jobs = cases.flatMap((c) => Array.from({ length: runs }, (_, i) => () => runCase(c, i + 1)));
  const results: RunResult[] = [];
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          results.push(await job());
        } catch (err) {
          console.error(String(err));
        }
      }
    }),
  );
  results.sort((a, b) => cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id) || a.run - b.run);

  for (const r of results) {
    const head = `${r.pass ? 'PASS' : 'FAIL'}  ${r.id} #${r.run}  ${r.tool}  ${r.ms} ms`;
    console.log(head);
    if (r.text) console.log(`      [${r.mood}${r.highlight ? ` → ${r.highlight.join(', ')}` : ''}] ${r.text}`);
    if (r.calls) console.log(`      ${JSON.stringify(r.calls)}`);
    for (const f of r.failures) console.log(`      ✗ ${f}`);
    for (const n of r.notes ?? []) console.log(`      · ${n}`);
  }
  const passed = results.filter((r) => r.pass).length;
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`\n${passed}/${results.length} passed; latency median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, max ${ms.at(-1) ?? 0} ms`);

  mkdirSync(join(root, 'eval-results'), { recursive: true });
  const file = join(root, 'eval-results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ model, runs, results, notes: Object.fromEntries(cases.map((c) => [c.id, c.note])) }, null, 2));
  console.log(`details: ${file}`);
  process.exit(passed === results.length ? 0 : 1);
}

main();
