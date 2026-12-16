// Called It engine: tweet -> token -> price at the call, peak after it, price now.
// Runs in the browser and in Node 18+. Onchain data from the GeckoTerminal public API (by Coingecko),
// tweets from the public vxtwitter API. No keys.

export const GT = 'https://api.geckoterminal.com/api/v2';
// Where onchain data comes from. The browser uses the public GeckoTerminal API; the gallery job swaps in the
// Coingecko Pro API (same paths under /api/v3/onchain) with its key in a header.
export const API = { base: GT, headers: {} };
export function useApi(base, headers = {}) { API.base = base; API.headers = headers; }
const VX = 'https://api.vxtwitter.com';
const B58 = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;
const CASHTAG = /\$([A-Za-z][A-Za-z0-9]{1,11})\b/g;
// Tickers people write that are not a token call on Solana.
const SKIP = new Set(['USD', 'USDC', 'USDT', 'SOL', 'BTC', 'ETH']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The public API allows about 30 calls a minute: space calls to it so a long run never hits the limit.
let nextSlot = 0;
async function pace(url) {
  if (!url.startsWith(GT)) return;
  const now = Date.now(), at = Math.max(now, nextSlot);
  nextSlot = at + 2100;
  if (at > now) await sleep(at - now);
}

async function getJSON(url, tries = 6) {
  for (let i = 0; i < tries; i++) {
    await pace(url);
    let r;
    // A 429 from the public API carries no CORS header, so in a browser it surfaces as a network error: same backoff.
    try { r = await fetch(url, { headers: { Accept: 'application/json', ...(url.startsWith(API.base) ? API.headers : {}) } }); }
    catch (e) { if (i === tries - 1) throw new Error('the data API is busy (rate limit), try again in a minute'); await sleep(5000 * (i + 1)); continue; }
    if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${r.status} on ${url.split('?')[0]}`);
    return r.json();
  }
  throw new Error('rate limited by the data API, try again in a minute');
}

// Tweet IDs carry their own timestamp (Snowflake), so the call time is known even if the tweet text can't be read.
export const tweetTime = (id) => Number((BigInt(id) >> 22n) + 1288834974657n) / 1000;

export function parseTweetUrl(s) {
  const m = String(s).match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{6,25})/i) || String(s).match(/^(\d{15,25})$/);
  if (!m) return null;
  return m.length === 3 ? { handle: m[1], id: m[2] } : { handle: null, id: m[1] };
}

export async function fetchTweet(url) {
  const p = parseTweetUrl(url);
  if (!p) throw new Error('That does not look like a link to a post on X');
  let d = null;
  try { d = await getJSON(`${VX}/${p.handle || 'i'}/status/${p.id}`, 2); } catch { d = null; }
  return {
    id: p.id,
    url: `https://x.com/${(d && d.user_screen_name) || p.handle || 'i'}/status/${p.id}`,
    time: (d && d.date_epoch) || tweetTime(p.id),
    text: (d && d.text) || '',
    handle: (d && d.user_screen_name) || p.handle || '',
    name: (d && d.user_name) || p.handle || '',
    avatar: d && d.user_profile_image_url ? d.user_profile_image_url.replace('_normal', '_200x200') : '',
    readable: !!(d && d.text),
  };
}

// Every Solana address and cashtag in the text, addresses first (they are exact, tickers are not).
export function findCandidates(text) {
  const t = String(text || '');
  const addrs = [...new Set(t.match(B58) || [])].filter((a) => !/^[0-9]+$/.test(a));
  const tags = [...new Set([...t.matchAll(CASHTAG)].map((m) => m[1].toUpperCase()))].filter((x) => !SKIP.has(x));
  return { addrs, tags };
}

const poolInfo = (p) => ({
  address: p.attributes.address,
  name: p.attributes.name,
  liquidity: Number(p.attributes.reserve_in_usd || 0),
  created: p.attributes.pool_created_at ? Date.parse(p.attributes.pool_created_at) / 1000 : null,
  dex: p.relationships && p.relationships.dex ? p.relationships.dex.data.id : '',
  base: p.relationships ? p.relationships.base_token.data.id.replace('solana_', '') : '',
});

// Only pools where the token is the base side: candles are fetched with token=base, so a pool where the token
// is the quote (MONERO / SOL for SOL) would price the other token. Curves rank below AMM pools, then by depth.
export const ownPools = (pools, mint) =>
  pools.filter((p) => p.base === mint).sort((a, b) => isCurve(a) - isCurve(b) || b.liquidity - a.liquidity);

// Address -> token and its deepest pool. Accepts a mint or a pool address.
export async function resolveAddress(addr) {
  const t = await getJSON(`${API.base}/networks/solana/tokens/${addr}`);
  if (t && t.data) {
    const pl = await getJSON(`${API.base}/networks/solana/tokens/${addr}/pools?page=1&include=dex`);
    const pools = ownPools((pl && pl.data ? pl.data : []).map(poolInfo), addr);
    if (!pools.length) return null;
    return { mint: addr, symbol: t.data.attributes.symbol, name: t.data.attributes.name, image: t.data.attributes.image_url, pool: pools[0], pools, exact: true };
  }
  const p = await getJSON(`${API.base}/networks/solana/pools/${addr}?include=base_token`);
  if (p && p.data) {
    const bt = (p.included || []).find((x) => x.type === 'token');
    const pi = poolInfo(p.data);
    return { mint: pi.base, symbol: bt ? bt.attributes.symbol : '?', name: bt ? bt.attributes.name : '', image: bt ? bt.attributes.image_url : '', pool: pi, pools: [pi], exact: true };
  }
  return null;
}

// The pool to price the call from: the deepest pool that already existed when the post went out.
// Launchpad tokens often traded on a bonding curve at the time of the call and moved to an AMM pool later:
// then the curve prices the call and the deepest pool takes over from the moment it was created.
// Launchpad bonding curves. After a token graduates its curve keeps a stale liquidity figure, so curves always
// rank below real AMM pools.
const isCurve = (p) => /pump-fun|launchlab|dbc|moonshot|boop|bonk-fun|letsbonk/i.test(p.dex || '');
export function pickPools(tok, t0) {
  const all = tok.pools || [tok.pool];
  const ranked = [...all.filter((p) => !isCurve(p)), ...all.filter(isCurve)];
  const deepest = ranked[0];
  const existed = ranked.filter((p) => !p.created || p.created <= t0 + 60);
  if (!existed.length) return { first: deepest, then: null };
  const first = existed[0];
  return { first, then: first === deepest ? null : deepest };
}

// Cashtag -> the deepest Solana pool whose base token has that symbol. Not exact: several tokens share tickers.
export async function resolveTicker(sym) {
  const s = await getJSON(`${API.base}/search/pools?query=${encodeURIComponent(sym)}&network=solana&include=base_token`);
  if (!s || !s.data) return null;
  const toks = Object.fromEntries((s.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]));
  const pools = s.data
    .map((p) => ({ p: poolInfo(p), tok: toks[p.relationships.base_token.data.id] }))
    .filter((x) => x.tok && x.tok.symbol.toUpperCase() === sym.toUpperCase())
    .sort((a, b) => b.p.liquidity - a.p.liquidity);
  if (!pools.length) return null;
  const mints = new Set(pools.map((x) => x.p.base));
  const top = pools[0];
  return { mint: top.p.base, symbol: top.tok.symbol, name: top.tok.name, image: top.tok.image_url, pool: top.p, pools: pools.filter((x) => x.p.base === top.p.base).map((x) => x.p), exact: false, sameTicker: mints.size };
}

async function ohlcv(pool, tf, agg, before, limit = 1000) {
  const u = `${API.base}/networks/solana/pools/${pool}/ohlcv/${tf}?aggregate=${agg}&limit=${limit}&currency=usd&token=base${before ? `&before_timestamp=${Math.floor(before)}` : ''}`;
  const d = await getJSON(u);
  return d && d.data ? d.data.attributes.ohlcv_list : [];
}

// The receipt: price when the post went out, the best and worst it did after, and where it is now.
export async function buildReceipt(pool, t0, then = null) {
  const now = Date.now() / 1000;
  // Entry: the 1-minute candle that contains the post. Its open is the last trade price before or at the post.
  const entryC = (await ohlcv(pool, 'minute', 1, t0 + 60, 30)).filter((c) => c[0] <= t0 + 1).sort((a, b) => b[0] - a[0]);
  if (!entryC.length) return { error: 'no trades in this pool at the time of the post (the pool may be newer than the post)' };
  const entry = entryC[0][0] >= t0 - 60 ? entryC[0][1] : entryC[0][4];
  const gapMin = Math.round((t0 - entryC[0][0]) / 60);

  // After the post: candles sized so the whole window fits in a few calls.
  const age = now - t0;
  const [tf, agg, step] = age < 2 * 86400 ? ['minute', 5, 300] : age < 30 * 86400 ? ['hour', 1, 3600] : ['day', 1, 86400];
  const series_of = async (addr, from, to) => {
    let got = [];
    let before = to + step;
    for (let i = 0; i < 6 && before > from; i++) {
      const part = await ohlcv(addr, tf, agg, before);
      if (!part.length) break;
      got = got.concat(part);
      before = Math.min(...part.map((c) => c[0]));
      if (part.length < 1000) break;
    }
    return got.filter((c) => c[0] >= from - step + 1 && c[0] <= to);
  };
  let after;
  if (then && then.created && then.created > t0) {
    after = (await series_of(pool, t0, then.created)).concat(await series_of(then.address, then.created, now));
  } else after = await series_of(pool, t0, now);
  after = after.filter((c) => c[0] >= t0 - step + 1).sort((a, b) => a[0] - b[0]);
  if (!after.length) return { error: 'no trades after the post' };
  // The first candle can start before the post: never let its high or low count.
  const series = after.map((c, i) => ({ t: c[0], h: i === 0 ? Math.max(entry, c[4]) : c[2], l: i === 0 ? Math.min(entry, c[4]) : c[3], c: c[4], v: Number(c[5] || 0) }));
  let peak = series[0], low = series[0];
  for (const s of series) { if (s.h > peak.h) peak = s; if (s.l < low.l) low = s; }
  const last = series[series.length - 1];
  return {
    entry, gapMin,
    peak: peak.h, peakAt: Math.max(peak.t, t0), peakX: peak.h / entry,
    low: low.l, lowAt: Math.max(low.t, t0), lowX: low.l / entry,
    now: last.c, nowAt: last.t, nowX: last.c / entry,
    chart: series.map((s) => [s.t, s.c]),
    vol: series.map((s) => s.v),
    // Volume traded in the first hour after the post (first day for old calls, read from daily candles).
    vol1: series.filter((s) => s.t < t0 + (tf === 'day' ? 86400 : 3600)).reduce((a, s) => a + s.v, 0),
    vol1Span: tf === 'day' ? 'day' : 'hour',
    candle: tf === 'minute' ? '5m' : tf === 'hour' ? '1h' : '1d',
  };
}

export function verdict(r) {
  if (r.peakX >= 1.5 && r.nowX < 0.5) return 'Pumped, then dumped';
  if (r.peakX >= 2 && r.nowX < 1) return 'Ran, then gave it back';
  if (r.peakX >= 2) return 'It ran';
  if (r.nowX >= 1.15) return 'Up since the call';
  if (r.peakX < 1.1 && r.nowX < 0.7) return 'Straight down from the call';
  if (r.nowX < 0.85) return 'Down since the call';
  return 'Went nowhere';
}

export const fmtX = (x) => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toFixed(2)) + 'x';
export const fmtPct = (x) => `${x >= 1 ? '+' : ''}${((x - 1) * 100).toFixed(x >= 10 ? 0 : 1)}%`;
export function fmtPrice(p) {
  if (!isFinite(p)) return '?';
  if (p >= 1) return '$' + p.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const z = Math.max(0, -Math.floor(Math.log10(p)) - 1);
  return '$' + p.toFixed(Math.min(z + 4, 14));
}
export function fmtAgo(sec) {
  const s = Math.abs(sec);
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

// What the token looked like: holders, top 10 share, GT score, authorities. These are values now, not at the call.
export async function tokenInfo(mint) {
  try {
    const d = await getJSON(`${API.base}/networks/solana/tokens/${mint}/info`);
    const a = d && d.data && d.data.attributes;
    if (!a) return null;
    const h = a.holders || {};
    return {
      holders: h.count != null ? Number(h.count) : null,
      top10: h.distribution_percentage && h.distribution_percentage.top_10 != null ? Number(h.distribution_percentage.top_10) : null,
      gtScore: a.gt_score != null ? Number(a.gt_score) : null,
      mintAuth: a.mint_authority ? a.mint_authority !== 'no' : null,
      freezeAuth: a.freeze_authority ? a.freeze_authority !== 'no' : null,
      honeypot: a.is_honeypot === 'yes' ? true : a.is_honeypot === 'no' ? false : null,
    };
  } catch { return null; }
}

export const fmtUsd = (v) => (!isFinite(v) ? '?' : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v)}`);

// One call from start to finish. `pick` overrides which token to check (an address or a ticker).
export async function check(url, pick) {
  const tw = await fetchTweet(url);
  const cand = findCandidates(tw.text);
  let tok = null;
  const tryList = pick ? [pick] : [...cand.addrs, ...cand.tags.map((x) => '$' + x)];
  for (const c of tryList) {
    tok = c.startsWith('$') ? await resolveTicker(c.slice(1)) : await resolveAddress(c);
    if (tok) break;
  }
  if (!tok) return { tweet: tw, candidates: cand, error: tw.readable ? 'no Solana token found in this post, paste the token address' : 'could not read this post, paste the token address' };
  const pp = pickPools(tok, tw.time);
  tok.pricedFrom = pp.first;
  const r = await buildReceipt(pp.first.address, tw.time, pp.then);
  const info = r.error ? null : await tokenInfo(tok.mint);
  // Age of the token's first pool when the post went out: a call 4 minutes after launch is a different bet.
  const born = Math.min(...(tok.pools || [tok.pool]).map((p) => p.created || Infinity));
  const ctx = { ageAtCall: isFinite(born) ? tw.time - born : null, ...(info || {}) };
  return { tweet: tw, candidates: cand, token: tok, picked: !!pick, ...r, ctx, verdict: r.error ? null : verdict(r) };
}
