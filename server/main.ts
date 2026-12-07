// Mini Grid server: assistant endpoint, health, static files from dist/. Dependency-free Node 22.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AssistantResponse } from '../contracts/assistant';
import type { Balance } from '../contracts/balance';
import { composeSystemPrompt, type Effort } from '../shared/assistant/model';
import { anthropicCaller, handleAssistant, HttpError, MAX_BODY, MAX_TOKEN, validate, type Engine } from './assistant';
import { DailyCap, RateLimiter } from './limits';
import { serveStatic } from './static';

const env = process.env;
const port = Number(env.PORT ?? 8080);
const apiKey = env.ANTHROPIC_API_KEY ?? '';
const model = env.ASSISTANT_MODEL || 'claude-sonnet-5-5';
const effort = (['low', 'medium', 'high'].includes(env.ASSISTANT_EFFORT ?? '') ? env.ASSISTANT_EFFORT : 'medium') as Effort;
const secret = env.SESSION_SECRET ?? '';
if (apiKey && !secret) {
  console.error('SESSION_SECRET is required when ANTHROPIC_API_KEY is set.');
  process.exit(1);
}
const mock = !apiKey;
const ipSalt = randomBytes(16);

const template = readFileSync('content/assistant/system-prompt.md', 'utf8');
const balance = JSON.parse(readFileSync('content/balance.json', 'utf8')) as Balance;
const systemPrompt = composeSystemPrompt(template, balance);

let usage = { input: 0, output: 0 };
const engine: Engine = {
  callModel: mock ? null : anthropicCaller(apiKey, 7000, (u) => (usage = u)),
  secret: secret || randomBytes(32).toString('hex'),
  model,
  effort,
  systemPrompt,
};
const limiter = new RateLimiter(10, 60_000);
const cap = new DailyCap(Number(env.DAILY_CAP) || 1500);

function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }).end(JSON.stringify(body));
}

function clientIp(req: IncomingMessage): string {
  const real = req.headers['x-real-ip'];
  return (typeof real === 'string' && real) || req.socket.remoteAddress || 'unknown';
}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(400, { type: 'error', code: 'bad_request' });
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function assistant(req: IncomingMessage, res: ServerResponse) {
  const t0 = Date.now();
  const ipHash = createHash('sha256').update(ipSalt).update(clientIp(req)).digest('hex').slice(0, 10);
  let mode = '-', round = 0, outcome = 'ok';
  usage = { input: 0, output: 0 };
  try {
    const wait = limiter.take(clientIp(req));
    if (wait) throw new HttpError(429, { type: 'error', code: 'rate_limited', retryAfterSec: wait });
    const body = validate(await readBody(req, MAX_BODY + MAX_TOKEN + 1024));
    mode = body.mode;
    if (!mock) {
      const w = cap.take();
      if (w) throw new HttpError(429, { type: 'error', code: 'rate_limited', retryAfterSec: w });
    }
    const out = await handleAssistant(body, engine);
    round = out.round;
    outcome = out.response.type;
    json(res, 200, out.response);
  } catch (err) {
    if (err instanceof HttpError) {
      outcome = (err.body as Extract<AssistantResponse, { type: 'error' }>).code;
      json(res, err.status, err.body, err.status === 429 ? { 'retry-after': String((err.body as { retryAfterSec?: number }).retryAfterSec ?? 60) } : {});
      const detail = (err as { detail?: string }).detail;
      if (detail) console.error(`upstream: ${detail.replace(/sk-[\w-]+/g, '[key]')}`);
    } else {
      outcome = 'internal';
      console.error('internal error', err instanceof Error ? err.message : 'unknown');
      json(res, 502, { type: 'error', code: 'upstream' });
    }
  }
  console.log(`${new Date().toISOString()} ip=${ipHash} mode=${mode} round=${round} ms=${Date.now() - t0} outcome=${outcome} in=${usage.input} out=${usage.output}`);
}

createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/minigrid/api/assistant') {
    if (req.method !== 'POST') return json(res, 405, { type: 'error', code: 'bad_request' });
    return void assistant(req, res);
  }
  if (path === '/minigrid/api/health') return json(res, 200, { ok: true, model, mock });
  if (path.startsWith('/minigrid/api/')) return json(res, 404, { type: 'error', code: 'bad_request' });
  if (path === '/minigrid') return void res.writeHead(301, { location: '/minigrid/' }).end();
  if (path.startsWith('/minigrid/') && (req.method === 'GET' || req.method === 'HEAD')) return void serveStatic('dist', path, res);
  res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
}).listen(port, () => console.log(`Mini Grid server on :${port} (${mock ? 'mock mode: no ANTHROPIC_API_KEY' : `model ${model}, effort ${effort}`})`));
