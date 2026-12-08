// Draws a call receipt on a canvas, styled like a thermal till receipt. The same canvas is the PNG people share.
import { fmtAgo, fmtPct, fmtPrice, fmtUsd, fmtX } from './engine.js';

const W = 720, PAD = 46, INK = '#1d1b18', FADE = '#7b766d', PAPER = '#f6f3ec', RED = '#c2341d', GREEN = '#1f7a3d';
const MONO = "'IBM Plex Mono', ui-monospace, monospace";

const shortAddr = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '');
const utc = (t) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => res(i);
    i.onerror = () => res(null);
    // GeckoTerminal-hosted logos send no CORS header; a public image proxy adds one so the PNG stays downloadable.
    i.src = src.startsWith('https://assets.geckoterminal.com/') ?`https://images.weserv.nl/?url=${encodeURIComponent(src)}` : src;
  });
}

// Deterministic barcode from the post ID: thin and thick bars, like the real thing.
function barcode(ctx, x, y, w, h, seed) {
  let a = 0;
  for (const ch of String(seed)) a = (Math.imul(a, 31) + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let cx = x;
  while (cx < x + w) {
    const bw = rnd() < 0.6 ? 2 : rnd() < 0.7 ? 4 : 6;
    if (cx + bw > x + w) break;
    ctx.fillRect(cx, y, bw, h);
    cx += bw + (rnd() < 0.6 ? 2 : 4);
  }
}

export async function drawReceipt(canvas, res, { dpr = 2 } = {}) {
  const { tweet, token: tok } = res;
  // Context: what kind of bet the call was. Only the facts the data has.
  const c = res.ctx || {};
  const facts = [];
  if (c.ageAtCall != null && c.ageAtCall >= 0) facts.push(['TOKEN AGE AT CALL', c.ageAtCall < 3600 ? `${Math.max(1, Math.round(c.ageAtCall / 60))} min` : fmtAgo(c.ageAtCall)]);
  if (res.vol1 != null) facts.push([`VOLUME, 1ST ${res.vol1Span === 'day' ? 'DAY' : 'HOUR'} AFTER`, fmtUsd(res.vol1)]);
  if (c.holders != null) facts.push(['HOLDERS NOW', c.holders.toLocaleString('en-US') + (c.top10 != null ? `  · top 10: ${Math.round(c.top10)}%` : '')]);
  if (c.mintAuth != null || c.freezeAuth != null) facts.push(['MINT / FREEZE AUTHORITY', `${c.mintAuth ? 'mint ON' : 'mint off'} · ${c.freezeAuth ? 'freeze ON' : 'freeze off'}`]);
  if (c.gtScore != null) facts.push(['GT SCORE NOW', `${Math.round(c.gtScore)} / 100`]);
  // Easter egg: the builder's own posts get a receipt too, numbers untouched.
  const builder = (tweet.handle || '').toLowerCase() === 'alexyzone';
  const H = 1404 + (facts.length ? facts.length * 44 + 70 : 0) + (builder ? 34 : 0);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.aspectRatio = `${W} / ${H}`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  await document.fonts.ready;

  // Paper with torn zigzag edges top and bottom.
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.moveTo(0, 12);
  for (let x = 0; x <= W; x += 24) ctx.lineTo(x + 12, x % 48 ? 12 : 0), ctx.lineTo(x + 24, 12);
  ctx.lineTo(W, H - 12);
  for (let x = W; x >= 0; x -= 24) ctx.lineTo(x - 12, H), ctx.lineTo(x - 24, H - 12);
  ctx.closePath();
  ctx.fill();

  let y = 74;
  const text = (s, x, yy, { size = 24, weight = 500, color = INK, align = 'left' } = {}) => {
    ctx.font = `${weight} ${size}px ${MONO}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, yy);
  };
  const row = (k, v, { color = INK, size = 25, weight = 600 } = {}) => {
    text(k, PAD, y, { size: 22, color: FADE });
    text(v, W - PAD, y, { size, weight, color, align: 'right' });
    y += 44;
  };
  const rule = (dash = true) => {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash ? [6, 7] : []);
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 36;
  };

  text('CALL RECEIPT', W / 2, y, { size: 44, weight: 700, align: 'center' });
  y += 38;
  text(`No. ${tweet.id.slice(-8)}   ·   alexyz.xyz/called-it`, W / 2, y, { size: 19, color: FADE, align: 'center' });
  y += 44;
  rule(false);

  // Who called it, and when.
  const [av, ti] = await Promise.all([loadImg(tweet.avatar), loadImg(tok.image)]);
  if (av) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(PAD + 30, y + 4, 30, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(av, PAD, y - 26, 60, 60);
    ctx.restore();
  }
  const tx = av ? PAD + 78 : PAD;
  text(tweet.name ? tweet.name.slice(0, 28) : 'Post on X', tx, y, { size: 26, weight: 700 });
  text(tweet.handle ? '@' + tweet.handle : '', tx, y + 32, { size: 21, color: FADE });
  y += 74;
  text('CALLED ' + utc(tweet.time), PAD, y, { size: 21, color: FADE });
  y += 46;
  rule();

  // What was called.
  if (ti) ctx.drawImage(ti, W - PAD - 56, y - 38, 56, 56);
  text('$' + tok.symbol, PAD, y, { size: 40, weight: 700 });
  y += 34;
  text(`${(tok.name || '').slice(0, 30)}   ${shortAddr(tok.mint)}`, PAD, y, { size: 20, color: FADE });
  y += 30;
  text(`priced from ${(tok.pricedFrom || tok.pool).name} · ${(tok.pricedFrom || tok.pool).dex}`, PAD, y, { size: 19, color: FADE });
  y += 48;
  rule();

  // The numbers.
  row('PRICE AT CALL', fmtPrice(res.entry));
  row(`PEAK AFTER (+${fmtAgo(res.peakAt - tweet.time)})`, `${fmtPrice(res.peak)}  ${fmtX(res.peakX)}`, { color: res.peakX >= 1.5 ? GREEN : INK });
  if (res.lowX >= 0.999) row('LOWEST AFTER', 'never below the call', { size: 21 });
  else row(`LOWEST AFTER (+${fmtAgo(res.lowAt - tweet.time)})`, `${fmtPrice(res.low)}  ${fmtX(res.lowX)}`, { color: res.lowX <= 0.6 ? RED : INK });
  y += 6;
  ctx.fillStyle = INK;
  ctx.fillRect(PAD, y - 34, W - PAD * 2, 62);
  text('NOW', PAD + 18, y + 7, { size: 26, weight: 700, color: PAPER });
  text(`${fmtPrice(res.now)}   ${fmtPct(res.nowX)}`, W - PAD - 18, y + 8, { size: 28, weight: 700, color: PAPER, align: 'right' });
  y += 58;
  // The same call in plain money: what $100 at the call became.
  const usd = (x) => '$' + (100 * x >= 1000 ? Math.round(100 * x).toLocaleString('en-US') : (100 * x).toFixed(100 * x < 10 ? 2 : 0));
  text(`$100 AT THE CALL → ${usd(res.peakX)} AT PEAK → ${usd(res.nowX)} NOW`, W / 2, y, { size: 19, weight: 600, align: 'center' });
  y += 52;

  // Price since the call, the call marked at the left edge.
  const cx = PAD, cw = W - PAD * 2, ch = 190, top = y;
  const pts = res.chart;
  const vals = pts.map((p) => p[1]).concat([res.entry]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const t0 = tweet.time, t1 = pts[pts.length - 1][0];
  const X = (t) => cx + ((t - t0) / Math.max(1, t1 - t0)) * cw;
  const Y = (v) => top + ch - ((v - lo) / Math.max(1e-30, hi - lo)) * ch;
  ctx.strokeStyle = FADE;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 6]);
  ctx.beginPath();
  ctx.moveTo(cx, Y(res.entry));
  ctx.lineTo(cx + cw, Y(res.entry));
  ctx.stroke();
  ctx.setLineDash([]);
  // Volume as faint bars along the bottom of the chart.
  const vol = res.vol || [];
  const vmax = Math.max(...vol, 0);
  if (vmax > 0) {
    ctx.fillStyle = 'rgba(29,27,24,.13)';
    const bw = Math.max(1.5, cw / pts.length - 1);
    pts.forEach(([t], i) => { const vh = (vol[i] / vmax) * 52; ctx.fillRect(X(Math.max(t, t0)), top + ch - vh, bw, vh); });
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(X(t0), Y(res.entry));
  for (const [t, v] of pts) ctx.lineTo(X(Math.max(t, t0)), Y(v));
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(X(t0), Y(res.entry), 7, 0, Math.PI * 2);
  ctx.fill();
  text('call', X(t0) + 12, Y(res.entry) - 12, { size: 18, color: FADE });
  y = top + ch + 32;
  text(`${res.candle} candles · ${fmtAgo(t1 - t0)} since the call`, PAD, y, { size: 17, color: FADE });
  y += 44;
  rule();

  if (facts.length) {
    text('CONTEXT', PAD, y, { size: 20, weight: 700, color: FADE });
    y += 44;
    for (const [k, v] of facts) row(k, v, { size: 21, weight: 600 });
    y += 4;
    rule();
  }

  text('VERDICT', W / 2, y, { size: 20, color: FADE, align: 'center' });
  y += 44;
  text(res.verdict.toUpperCase(), W / 2, y, { size: 32, weight: 700, align: 'center' });
  y += 52;
  if (builder) { text('* yes, the builder gets a receipt too', W / 2, y - 8, { size: 17, color: FADE, align: 'center' }); y += 34; }
  rule();

  ctx.fillStyle = INK;
  barcode(ctx, PAD + 60, y - 6, W - PAD * 2 - 120, 70, tweet.id);
  y += 96;
  text('Data by Coingecko API · GeckoTerminal', W / 2, y, { size: 18, color: FADE, align: 'center' });
  y += 28;
  text('A record of what happened, not advice.', W / 2, y, { size: 18, color: FADE, align: 'center' });
  return canvas;
}
