// Client side of POST /minigrid/api/assistant, with the simulate tool loop. Never throws.
import type { AssistantRequest, AssistantResponse, CompactState, DebriefFacts, SimulateResult } from '../../contracts/assistant';
import { CLIENT_TIMEOUT_MS, MAX_HISTORY_MESSAGES, MAX_TOOL_ROUNDS } from '../../contracts/assistant';
import { mockAssistant } from '../../contracts/mocks/mockAssistant';
import type { Command } from '../../contracts/state';
import { pickPhrase } from './phrases';

export const API_URL = '/minigrid/api/assistant';
export type ChatMsg = { role: 'user' | 'assistant'; content: string };
export type TextReply = Extract<AssistantResponse, { type: 'text' }>;

const useMock = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('mock');

export async function post(req: AssistantRequest, fetchImpl: typeof fetch = fetch): Promise<AssistantResponse> {
  if (useMock()) return mockAssistant(req);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CLIENT_TIMEOUT_MS);
  try {
    const r = await fetchImpl(API_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal: ac.signal });
    const j = (await r.json().catch(() => null)) as AssistantResponse | null;
    if (!j || typeof j !== 'object' || !('type' in j)) return { type: 'error', code: 'upstream' };
    return j;
  } catch {
    return { type: 'error', code: ac.signal.aborted ? 'timeout' : 'upstream' };
  } finally {
    clearTimeout(timer);
  }
}

const asleep = (): TextReply => ({ type: 'text', text: pickPhrase('assistantAsleep'), mood: 'worried' });

/** One player question: request, run tool calls, send results back, up to MAX_TOOL_ROUNDS rounds. */
export async function ask(
  messages: ChatMsg[],
  snapshot: () => CompactState,
  simulate: (args: { actions: Command[]; hours: number }) => SimulateResult,
  fetchImpl: typeof fetch = fetch,
): Promise<TextReply> {
  const history = messages.slice(-MAX_HISTORY_MESSAGES);
  const snap = snapshot();
  let req: Extract<AssistantRequest, { mode: 'chat' }> = { mode: 'chat', messages: history, snapshot: snap };
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const res = await post(req, fetchImpl);
      if (res.type === 'text') return res;
      if (res.type === 'error' || round === MAX_TOOL_ROUNDS) return asleep();
      const toolResults = res.calls.map((c) => ({ callId: c.callId, result: simulate(c.args) }));
      req = { mode: 'chat', messages: history, snapshot: snap, toolResults, continuation: res.continuation };
    }
  } catch {
    /* fall through */
  }
  return asleep();
}

export async function debrief(facts: DebriefFacts, fetchImpl: typeof fetch = fetch): Promise<{ text: string; mood: 'neutral' | 'smug' | 'worried' }> {
  try {
    const res = await post({ mode: 'debrief', facts }, fetchImpl);
    if (res.type === 'text' && res.text) return { text: res.text, mood: res.mood ?? 'neutral' };
  } catch {
    /* canned below */
  }
  const mood = facts.stars >= 2 ? 'smug' : facts.stars === 1 ? 'neutral' : 'worried';
  return { text: pickPhrase('assistantAsleep') || 'The grid survived. Mostly. My report is still compiling.', mood };
}
