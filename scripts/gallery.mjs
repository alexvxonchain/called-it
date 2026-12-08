// Receipts of the week: prints a receipt for every post in gallery/calls.json and writes docs/data/gallery.json,
// which the home page draws without calling any API. Runs in a GitHub Action with the Coingecko Pro API
// (COINGECKO_API_KEY secret); without a key it falls back to the public GeckoTerminal API.
import { readFile, writeFile } from 'node:fs/promises';
import { check, useApi } from '../docs/engine.js';

const KEY = (process.env.COINGECKO_API_KEY || '').trim();
if (KEY) useApi('https://pro-api.coingecko.com/api/v3/onchain', { 'x-cg-pro-api-key': KEY });

// Keep the page light: at most n points per series, keeping each bucket's extreme so peaks survive.
function thin(chart, vol, n = 140) {
  if (chart.length <= n) return { chart, vol };
  const size = chart.length / n, c = [], v = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * size), b = Math.floor((i + 1) * size);
    const part = chart.slice(a, b);
    const hi = part.reduce((m, p) => (p[1] > m[1] ? p : m), part[0]);
    const lo = part.reduce((m, p) => (p[1] < m[1] ? p : m), part[0]);
    c.push(i % 2 ? lo : hi);
    v.push(vol.slice(a, b).reduce((s, x) => s + x, 0));
  }
  c[c.length - 1] = chart[chart.length - 1];
  return { chart: c, vol: v };
}

const root = new URL('../', import.meta.url);
const { calls } = JSON.parse(await readFile(new URL('gallery/calls.json', root), 'utf8'));
const out = [];
for (const c of calls) {
  try {
    const r = await check(c.url, c.mint);
    if (r.error || !r.token) { console.log('skip', c.url, r.error); continue; }
    const t = thin(r.chart, r.vol || []);
    const { pools, ...token } = r.token;
    out.push({ ...r, ...t, token, candidates: undefined, tweet: { ...r.tweet, text: r.tweet.text.slice(0, 280) } });
    console.log('ok', r.token.symbol, r.verdict, r.nowX.toFixed(3));
  } catch (e) { console.log('fail', c.url, e.message); }
}
out.sort((a, b) => b.tweet.time - a.tweet.time);
await writeFile(new URL('docs/data/gallery.json', root), JSON.stringify({ generated_at: new Date().toISOString().slice(0, 19) + 'Z', source: KEY ? 'Coingecko Pro API' : 'GeckoTerminal public API', receipts: out }));
console.log(`${out.length} receipts written`);
