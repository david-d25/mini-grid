import { describe, expect, it } from 'vitest';
import { resolve, sep } from 'node:path';
import { convHash, open, seal, TOKEN_TTL_MS } from './token';
import { DailyCap, RateLimiter } from './limits';
import { resolveStatic } from './static';
import { handleAssistant, HttpError, validate, type Engine } from './assistant';
import type { ToolRound, ModelRequest, ModelResponse } from '../shared/assistant/model';
import type { CompactState } from '../contracts/assistant';

const rounds: ToolRound[] = [{ assistant: [{ type: 'tool_use', id: 'c1', name: 'simulate', input: { actions: [], hours: 4 } }], calls: [{ id: 'c1', input: {} }], results: [] }];
const msgs = [{ role: 'user' as const, content: 'what if I build solar?' }];

describe('continuation token', () => {
  const conv = convHash(msgs);
  it('seals and opens', () => {
    expect(open('s', seal('s', rounds, conv), conv)).toEqual(rounds);
  });
  it('rejects tampering', () => {
    const t = seal('s', rounds, conv);
    const b = Buffer.from(t, 'base64url');
    b[20] ^= 1;
    expect(open('s', b.toString('base64url'), conv)).toBeNull();
    expect(open('other', t, conv)).toBeNull();
    expect(open('s', 'garbage', conv)).toBeNull();
  });
  it('rejects expiry and other conversations', () => {
    const t = seal('s', rounds, conv, 0);
    expect(open('s', t, conv, TOKEN_TTL_MS + 1)).toBeNull();
    expect(open('s', seal('s', rounds, conv), convHash([{ role: 'user', content: 'other' }]))).toBeNull();
  });
});

describe('limits', () => {
  it('allows 10 per minute per key', () => {
    const r = new RateLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect(r.take('a', 1000 + i)).toBe(0);
    expect(r.take('a', 2000)).toBeGreaterThan(0);
    expect(r.take('b', 2000)).toBe(0);
    expect(r.take('a', 61_001)).toBe(0);
  });
  it('daily cap resets at UTC midnight', () => {
    const c = new DailyCap(2);
    const t = Date.UTC(2026, 0, 1, 10);
    expect(c.take(t)).toBe(0);
    expect(c.take(t)).toBe(0);
    expect(c.take(t)).toBeGreaterThan(0);
    expect(c.take(Date.UTC(2026, 0, 2, 0, 1))).toBe(0);
  });
});

describe('static path resolution', () => {
  const root = resolve('dist');
  it('maps index and files', () => {
    expect(resolveStatic('dist', '/minigrid/')).toBe(resolve(root, 'index.html'));
    expect(resolveStatic('dist', '/minigrid/assets/a.js')).toBe(resolve(root, 'assets', 'a.js'));
  });
  it('blocks traversal', () => {
    for (const p of ['/minigrid/../package.json', '/minigrid/%2e%2e/package.json', '/minigrid/..%2f..%2f.env', '/minigrid/%2e%2e%5c.env', '/minigrid/%00', '/minigrid/%E0%A4%A']) {
      const r = resolveStatic('dist', p);
      expect(r === null || r.startsWith(root + sep)).toBe(true);
    }
    expect(resolveStatic('dist', '/other/x')).toBeNull();
  });
});

const snapshot = { factories: [], sources: [], towers: [], saturatedEdges: [] } as unknown as CompactState;

describe('validation', () => {
  const ok = { mode: 'chat', messages: msgs, snapshot };
  it('accepts a good chat request', () => expect(validate(JSON.stringify(ok)).mode).toBe('chat'));
  it('rejects bad ones', () => {
    const bads = [
      'not json',
      JSON.stringify({ ...ok, mode: 'x' }),
      JSON.stringify({ ...ok, messages: [] }),
      JSON.stringify({ ...ok, messages: [{ role: 'assistant', content: 'hi' }] }),
      JSON.stringify({ ...ok, messages: [{ role: 'user', content: 'x'.repeat(301) }] }),
      JSON.stringify({ ...ok, snapshot: { factories: [] } }),
      JSON.stringify({ ...ok, continuation: 'abc' }),
      JSON.stringify({ ...ok, toolResults: [] }),
      JSON.stringify({ ...ok, pad: 'x'.repeat(33 * 1024) }),
    ];
    for (const b of bads) expect(() => validate(b)).toThrow(HttpError);
  });
});

describe('handleAssistant', () => {
  const base: Omit<Engine, 'callModel'> = { secret: 'k', model: 'm', effort: 'medium', systemPrompt: 'sys' };
  it('mock: what-if gives toolCalls, results give text', async () => {
    const e = { ...base, callModel: null };
    const a = await handleAssistant({ mode: 'chat', messages: msgs, snapshot }, e);
    expect(a.response.type).toBe('toolCalls');
    const result = { hours: 12, costEur: 0, baseline: {} as never, withActions: { supplyRatio: 0.9 } as never, delta: { operatingProfitEur: 50 } as never, rejected: [] };
    const b = await handleAssistant({ mode: 'chat', messages: msgs, snapshot, toolResults: [{ callId: 'call-1', result }], continuation: 'mock-continuation' }, e);
    expect(b.response.type).toBe('text');
  });
  it('real path: seals rounds and continues', async () => {
    const seen: ModelRequest[] = [];
    let n = 0;
    const callModel = async (r: ModelRequest): Promise<ModelResponse> => {
      seen.push(r);
      return n++ === 0
        ? { content: [{ type: 'tool_use', id: 'tu1', name: 'simulate', input: { actions: [{ t: 'build', kind: 'solar', x: 640, y: 480 }], hours: 12 } }] }
        : { content: [{ type: 'tool_use', id: 'tu2', name: 'reply', input: { text: 'Plus €50.', mood: 'smug' } }] };
    };
    const e = { ...base, callModel };
    const a = await handleAssistant({ mode: 'chat', messages: msgs, snapshot }, e);
    if (a.response.type !== 'toolCalls') throw new Error('expected toolCalls');
    expect(a.response.calls[0].args.actions[0]).toEqual({ t: 'build', kind: 'solar', pos: { x: 640, y: 480 } });
    const result = { hours: 12, costEur: 1, baseline: {} as never, withActions: {} as never, delta: {} as never, rejected: [] };
    const b = await handleAssistant({ mode: 'chat', messages: msgs, snapshot, toolResults: [{ callId: 'tu1', result }], continuation: a.response.continuation }, e);
    expect(b.response).toMatchObject({ type: 'text', text: 'Plus €50.', mood: 'smug' });
    expect(seen[1].messages.length).toBe(3);
    await expect(handleAssistant({ mode: 'chat', messages: msgs, snapshot, toolResults: [{ callId: 'nope', result }], continuation: a.response.continuation }, e)).rejects.toThrow(HttpError);
    await expect(handleAssistant({ mode: 'chat', messages: [{ role: 'user', content: 'x' }], snapshot, toolResults: [{ callId: 'tu1', result }], continuation: a.response.continuation }, e)).rejects.toThrow(HttpError);
  });
});
