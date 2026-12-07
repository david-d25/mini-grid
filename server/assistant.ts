// The assistant endpoint's logic, independent of HTTP so it can be tested with a fake model.
import type { AssistantRequest, AssistantResponse } from '../contracts/assistant';
import { MAX_INPUT_CHARS } from '../contracts/assistant';
import { mockAssistant } from '../contracts/mocks/mockAssistant';
import type { Effort, ModelRequest, ModelResponse, ToolRound } from '../shared/assistant/model';
import { attachResults, buildModelRequest, parseModelResponse } from '../shared/assistant/model';
import { convHash, open, seal } from './token';

export const MAX_BODY = 32 * 1024;
export const MAX_TOKEN = 64 * 1024;

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: AssistantResponse) {
    super(body.type === 'error' ? body.code : 'error');
  }
}
const bad = () => new HttpError(400, { type: 'error', code: 'bad_request' });

const isArr = (x: unknown) => Array.isArray(x);

/** Parses and validates a raw request body. Throws HttpError 400 on anything off-contract. */
export function validate(raw: string): AssistantRequest {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    throw bad();
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw bad();
  const token = typeof o.continuation === 'string' ? o.continuation : '';
  if (o.continuation !== undefined && typeof o.continuation !== 'string') throw bad();
  if (token.length > MAX_TOKEN) throw bad();
  if (Buffer.byteLength(raw) - Buffer.byteLength(token) > MAX_BODY) throw bad();
  if (o.mode === 'debrief') {
    const f = o.facts as Record<string, unknown> | undefined;
    if (!f || typeof f !== 'object' || !isArr(f.objectives) || typeof f.stars !== 'number') throw bad();
    return o as unknown as AssistantRequest;
  }
  if (o.mode !== 'chat') throw bad();
  const msgs = o.messages as { role?: unknown; content?: unknown }[];
  if (!isArr(msgs) || msgs.length < 1) throw bad();
  if (!msgs.every((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')) throw bad();
  const last = msgs[msgs.length - 1];
  if (last.role !== 'user' || (last.content as string).length > MAX_INPUT_CHARS || !(last.content as string).trim()) throw bad();
  const s = o.snapshot as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object' || !isArr(s.factories) || !isArr(s.sources) || !isArr(s.towers) || !isArr(s.saturatedEdges)) throw bad();
  const hasResults = o.toolResults !== undefined;
  const hasCont = o.continuation !== undefined;
  if (hasResults !== hasCont) throw bad();
  if (hasResults && !isArr(o.toolResults)) throw bad();
  return o as unknown as AssistantRequest;
}

export interface Engine {
  /** null = mock mode */
  callModel: ((req: ModelRequest) => Promise<ModelResponse>) | null;
  secret: string;
  model: string;
  effort: Effort;
  systemPrompt: string;
  debriefPrompt?: string;
}

export interface Outcome {
  response: AssistantResponse;
  round: number;
  modelCalled: boolean;
}

/** Runs one request: restores the tool rounds, calls the model, seals a new continuation when it wants tools. */
export async function handleAssistant(req: AssistantRequest, e: Engine): Promise<Outcome> {
  if (!e.callModel) {
    return { response: await mockAssistant(req, 0), round: req.mode === 'chat' && req.toolResults ? 1 : 0, modelCalled: false };
  }
  let rounds: ToolRound[] = [];
  const conv = req.mode === 'chat' ? convHash(req.messages) : '';
  if (req.mode === 'chat' && req.continuation) {
    const opened = open(e.secret, req.continuation, conv);
    if (!opened) throw bad();
    try {
      rounds = attachResults(opened, req.toolResults ?? []);
    } catch {
      throw bad();
    }
  }
  let mreq: ModelRequest;
  try {
    mreq = buildModelRequest(req, rounds, { model: e.model, systemPrompt: e.systemPrompt, effort: e.effort, maxTokens: req.mode === 'debrief' ? 600 : 1024 });
  } catch {
    throw bad();
  }
  const resp = await e.callModel(mreq);
  const parsed = parseModelResponse(resp, req, rounds.length);
  if (parsed.kind === 'tools') {
    return { response: { ...parsed.response, continuation: seal(e.secret, [...rounds, parsed.round], conv) }, round: rounds.length, modelCalled: true };
  }
  return { response: parsed.response, round: rounds.length, modelCalled: true };
}

/** Calls the Anthropic Messages API. Throws HttpError 504 on timeout, 502 on upstream errors. */
export function anthropicCaller(apiKey: string, timeoutMs = 7000, onUsage?: (u: { input: number; output: number }) => void) {
  return async (body: ModelRequest): Promise<ModelResponse> => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      if (!r.ok) {
        const detail = (await r.text().catch(() => '')).slice(0, 300);
        throw Object.assign(new HttpError(502, { type: 'error', code: 'upstream' }), { detail: `status ${r.status} ${detail}` });
      }
      const j = (await r.json()) as ModelResponse & { usage?: { input_tokens?: number; output_tokens?: number } };
      onUsage?.({ input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0 });
      return j;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (ac.signal.aborted) throw new HttpError(504, { type: 'error', code: 'timeout' });
      throw new HttpError(502, { type: 'error', code: 'upstream' });
    } finally {
      clearTimeout(timer);
    }
  };
}
