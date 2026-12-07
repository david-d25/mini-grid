// Continuation token: AES-256-GCM sealed { rounds, exp, conv }, so the client can neither read the model's
// thinking nor forge assistant turns.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { ToolRound } from '../shared/assistant/model';

export const TOKEN_TTL_MS = 10 * 60 * 1000;

const keyOf = (secret: string) => createHash('sha256').update(secret).digest();

/** SHA-256 of the conversation's messages, binding a token to the turn it was issued for. */
export function convHash(messages: { role: string; content: string }[]): string {
  return createHash('sha256').update(JSON.stringify(messages.map((m) => [m.role, m.content]))).digest('base64url');
}

export function seal(secret: string, rounds: ToolRound[], conv: string, now = Date.now()): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ rounds, exp: now + TOKEN_TTL_MS, conv }), 'utf8'), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]).toString('base64url');
}

/** Returns the rounds, or null when the token is invalid, tampered with, expired or for another conversation. */
export function open(secret: string, token: string, conv: string, now = Date.now()): ToolRound[] | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 12 + 16 + 2) return null;
    const d = createDecipheriv('aes-256-gcm', keyOf(secret), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    const plain = Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8');
    const o = JSON.parse(plain) as { rounds: ToolRound[]; exp: number; conv: string };
    if (typeof o.exp !== 'number' || o.exp < now || o.conv !== conv || !Array.isArray(o.rounds)) return null;
    return o.rounds;
  } catch {
    return null;
  }
}
