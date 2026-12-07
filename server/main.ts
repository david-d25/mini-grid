// Stub: replaced by the assistant worker.
import { createServer } from 'node:http';
import { mockAssistant } from '../contracts/mocks/mockAssistant';
import type { AssistantRequest } from '../contracts/assistant';

const port = Number(process.env.PORT ?? 8080);

createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/minigrid/api/assistant') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const out = await mockAssistant(JSON.parse(body) as AssistantRequest);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: 'bad request' }));
    }
    return;
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`Mini Grid server on :${port} (mock)`));
