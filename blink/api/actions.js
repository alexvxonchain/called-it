// Vercel serverless adapter for the Blink. The logic lives in ../lib.mjs.
import { handle } from '../lib.mjs';

export default async function seal(req, res) {
  const body = typeof req.body === 'string' ? req.body : req.body ? JSON.stringify(req.body) : '';
  const out = await handle(req.method, req.url, body);
  res.writeHead(out.status, out.headers).end(out.body);
}
