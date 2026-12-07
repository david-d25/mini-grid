// Mock of POST /minigrid/api/assistant for building the chat panel before the backend lands.
// Rules: a chat message containing "what if" (any case) and no toolResults -> one simulate tool call;
// with toolResults -> a text answer that quotes the returned numbers; anything else -> canned text.

import type { AssistantRequest, AssistantResponse } from '../assistant';

export async function mockAssistant(req: AssistantRequest, delayMs = 900): Promise<AssistantResponse> {
  await new Promise((r) => setTimeout(r, delayMs));
  if (req.mode === 'debrief') {
    const f = req.facts;
    return {
      type: 'text',
      mood: f.stars >= 2 ? 'smug' : 'worried',
      text: `${f.stars} star${f.stars === 1 ? '' : 's'}. You lost €${Math.round(f.lostToPenaltiesEur)} to penalties, mostly around ${f.worstHour.hour}:00 on day ${f.worstHour.day}. Build for the evening, not for the brochure.`,
    };
  }
  const last = req.messages.at(-1)?.content.toLowerCase() ?? '';
  if (req.toolResults?.length) {
    const r = req.toolResults[0].result;
    const d = r.delta.operatingProfitEur;
    return {
      type: 'text',
      mood: d >= 0 ? 'smug' : 'worried',
      text: `I ran ${r.hours} hours. Operating profit ${d >= 0 ? '+' : '-'}€${Math.abs(Math.round(d))}, supply ${(r.withActions.supplyRatio * 100).toFixed(0)}%. Science approves, mostly.`,
    };
  }
  if (last.includes('what if')) {
    return {
      type: 'toolCalls',
      continuation: 'mock-continuation',
      calls: [{ callId: 'call-1', name: 'simulate', args: { hours: 12, actions: [{ t: 'build', kind: 'solar', pos: { x: 640, y: 480 } }] } }],
    };
  }
  return { type: 'text', mood: 'neutral', text: 'An excellent question, intern. The answer is more megawatts in the right place. Ask me a "what if".' };
}
