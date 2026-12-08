// Local server for the Blink: node dev.mjs, then open https://dial.to/?action=solana-action:http://localhost:8787/api/seal
import http from 'node:http';
import { handle } from './lib.mjs';
http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const p = new URL(req.url, 'http://x').pathname;
  const url = p === '/actions.json' ? req.url : p === '/seal' ? req.url.replace('/seal', '/api/seal') : req.url;
  const out = await handle(req.method, url, body);
  res.writeHead(out.status, out.headers).end(out.body);
}).listen(8787, () => console.log('Blink on http://localhost:8787/api/seal'));
