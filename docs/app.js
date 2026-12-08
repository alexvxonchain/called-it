import { GT, check, fmtPrice, fmtX, fmtPct, fmtAgo, resolveAddress, resolveTicker } from './engine.js';
import { drawReceipt } from './receipt.js';
import { sealCall } from './seal.js';

const $ = (id) => document.getElementById(id);
const out = $('out'), status = $('status'), canvas = $('rc');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
let last = null;

function setStatus(s, err = false, busy = false) { status.textContent = s; status.className = 'status' + (err ? ' err' : '') + (busy ? ' busy' : ''); }

function shareUrl(res) {
  const u = new URL(location.href.split('?')[0].split('#')[0]);
  u.searchParams.set('p', res.tweet.id);
  if (res.tweet.handle) u.searchParams.set('h', res.tweet.handle);
  if (res.token) u.searchParams.set('m', res.token.mint);
  return u.toString();
}

// Print animation: the paper feeds out in steps, like a thermal printer.
function feed(el) { el.classList.remove('printing'); void el.offsetWidth; el.classList.add('printing'); }

async function show(res, note) {
  last = res;
  await drawReceipt(canvas, res);
  feed($('pf'));
  const t = res.token;
  setStatus(note || (res.picked ? `Checked the token you picked: $${t.symbol}.` : t.exact ? `Matched by address in the post: $${t.symbol}.` : `Matched by ticker $${t.symbol}: the deepest Solana pool with that symbol${t.sameTicker > 1 ? `, ${t.sameTicker} different tokens use it` : ''}. Paste the address if the poster meant another one.`));
  const cand = res.candidates || { addrs: [], tags: [] };
  const others = [...cand.addrs, ...cand.tags.map((x) => '$' + x)].filter((c) => c !== t.mint && c.toUpperCase() !== '$' + t.symbol.toUpperCase());
  $('alts').innerHTML = others.length ? 'Other tokens in this post: ' + others.slice(0, 6).map((c) => `<button data-pick="${esc(c)}">${esc(c.startsWith('$') ? c : c.slice(0, 4) + '…' + c.slice(-4))}</button>`).join('') : '';
  $('actions').hidden = false;
  const link = shareUrl(res);
  history.replaceState(null, '', link);
  $('share').href = `https://x.com/intent/post?text=${encodeURIComponent(`Call receipt for $${t.symbol}: ${res.verdict.toLowerCase()}`)}&url=${encodeURIComponent(link)}`;
  const pf = t.pricedFrom || t.pool;
  $('how').innerHTML = `Price at the call is the 1-minute candle at ${new Date(res.tweet.time * 1000).toISOString().slice(11, 16)} UTC${res.gapMin > 1 ? ` (last trade ${res.gapMin} min before the post)` : ''} in pool <code>${pf.address.slice(0, 6)}…</code> (${esc(pf.name)}). Peak and low use ${res.candle} candle highs and lows after the post. Context lines show token age at the call, volume right after it, and holders, authorities and GT score as they are now. <a href="https://www.geckoterminal.com/solana/pools/${t.pool.address}?utm_source=calledit&utm_medium=referral" target="_blank" rel="noopener">Open the pool</a> · <a href="${esc(res.tweet.url)}" target="_blank" rel="noopener">Open the post</a>.`;
}

async function run(url, pick) {
  const go = $('go');
  go.disabled = true;
  out.hidden = false;
  $('actions').hidden = true;
  $('alts').innerHTML = '';
  $('how').innerHTML = '';
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setStatus('Reading the post and pricing the call', false, true);
  try {
    const res = await check(url, pick || undefined);
    if (res.error && !res.token) { setStatus(res.error, true); $('m').closest('details').open = true; return; }
    if (res.error) { setStatus(`$${res.token.symbol}: ${res.error}`, true); return; }
    await show(res);
  } catch (e) {
    setStatus(String(e.message || e), true);
  } finally {
    go.disabled = false;
  }
}

$('f').addEventListener('submit', (e) => { e.preventDefault(); run($('u').value.trim(), $('m').value.trim()); });
$('alts').addEventListener('click', (e) => { const p = e.target.dataset.pick; if (p) run(last.tweet.url, p); });
$('ex').addEventListener('click', (e) => { const u = e.target.dataset.u; if (u) { $('u').value = u; run(u); } });
$('dl').addEventListener('click', () => {
  const a = document.createElement('a');
  a.download = `called-it-${last.token.symbol}-${last.tweet.id}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
});
$('copy').addEventListener('click', async () => { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied'; setTimeout(() => ($('copy').textContent = 'Copy link'), 1500); });

// ---------- reveal sections on scroll ----------
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
document.querySelectorAll('.rv').forEach((el) => io.observe(el));

// ---------- receipts of the week: ticker, stats, printer, wall ----------
function countUp(el, to, fmt, ms = 1400) {
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); el.textContent = fmt(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  setTimeout(() => (el.textContent = fmt(to)), ms + 300); // background tabs pause animation frames
}

async function gallery() {
  let g;
  try { g = await (await fetch('data/gallery.json', { cache: 'no-store' })).json(); } catch { return; }
  const R = g.receipts || [];
  if (!R.length) return;

  // Ticker: every receipt, twice, so the loop is seamless.
  const item = (r) => `<span><b>$${esc(r.token.symbol)}</b> @${esc(r.tweet.handle)} · peak ${fmtX(r.peakX)} · now <b class="${r.nowX >= 1 ? 'up' : 'dn'}">${fmtX(r.nowX)}</b> · ${esc(r.verdict)}</span>`;
  $('tick').innerHTML = R.map(item).join('') + R.map(item).join('');

  // Hero stats from the same receipts.
  const below = R.filter((r) => r.nowX < 1).length;
  const med = median(R.map((r) => r.nowX));
  $('stats').innerHTML = `<div><b id="s1">0</b><span>calls printed this week</span></div><div><b id="s2" class="hot">0</b><span>below the call price now</span></div><div><b id="s3">0</b><span>median now vs call</span></div>`;
  countUp($('s1'), R.length, (v) => Math.round(v));
  countUp($('s2'), below, (v) => Math.round(v));
  countUp($('s3'), med, (v) => v.toFixed(2) + 'x');

  // Examples: three real posts to try in one click.
  $('ex').innerHTML = 'Try a real call: ' + R.slice(0, 3).map((r) => `<button data-u="${esc(r.tweet.url)}">$${esc(r.token.symbol)} by @${esc(r.tweet.handle)}</button>`).join('');

  // The printer prints one receipt after another.
  const demo = $('demo');
  let i = 0;
  const loop = async () => {
    const r = R[i++ % R.length];
    demo.classList.remove('tearing', 'printing');
    await drawReceipt(demo, r, { dpr: 1.25 });
    void demo.offsetWidth;
    demo.classList.add('printing');
    setTimeout(() => { demo.classList.add('tearing'); setTimeout(loop, 650); }, 6200);
  };
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) loop(); else { await drawReceipt(demo, R[0], { dpr: 1.25 }); demo.style.transform = 'none'; }

  // The wall: tilted mini receipts, drawn lazily as they scroll in.
  $('wall-meta').textContent = `${R.length} real calls from crypto X, printed by a GitHub Action with the ${g.source} (updated ${g.generated_at.slice(0, 10)}). Click one to open it.`;
  const grid = $('wall-grid');
  const lazy = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting) return;
    lazy.unobserve(e.target);
    await drawReceipt(e.target.querySelector('canvas'), R[e.target.dataset.i], { dpr: 0.6 });
  }), { rootMargin: '300px' });
  R.forEach((r, k) => {
    const f = document.createElement('figure');
    f.dataset.i = k;
    f.style.transform = `rotate(${(((k * 7919) % 9) - 4) * 1.1}deg)`;
    f.innerHTML = `<canvas width="432" height="816"></canvas><figcaption>$${esc(r.token.symbol)} · @${esc(r.tweet.handle)} · ${esc(r.verdict)}</figcaption>`;
    f.addEventListener('click', () => { out.hidden = false; out.scrollIntoView({ behavior: 'smooth' }); $('u').value = r.tweet.url; show(r, `From the receipts of the week: $${r.token.symbol}, printed ${g.generated_at.slice(0, 10)} with the ${g.source}. Print it again for live prices.`); });
    grid.appendChild(f);
    lazy.observe(f);
  });
}
gallery();

// ---------- caller report card ----------
function spark(chart, entry, w = 120, h = 30) {
  if (!chart || chart.length < 2) return '';
  const vals = chart.map((p) => p[1]).concat(entry);
  const lo = Math.min(...vals), hi = Math.max(...vals), t0 = chart[0][0], t1 = chart[chart.length - 1][0];
  const X = (t) => ((t - t0) / Math.max(1, t1 - t0)) * w, Y = (v) => h - ((v - lo) / Math.max(1e-30, hi - lo)) * h;
  const d = chart.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><line x1="0" x2="${w}" y1="${Y(entry)}" y2="${Y(entry)}" stroke="#7b766d" stroke-dasharray="2 3"/><path d="${d}" fill="none" stroke="#1d1b18" stroke-width="1.6"/></svg>`;
}

let reportRes = [];
function renderCard(R, notes, progress) {
  const card = $('card');
  if (!R.length) { card.innerHTML = (progress ? `<p class="sub">${progress}</p>` : '') + (notes.join('') || (progress ? '' : '<p>No receipts could be printed.</p>')); return; }
  const handles = [...new Set(R.map((r) => r.tweet.handle).filter(Boolean))];
  const above = R.filter((r) => r.nowX >= 1).length;
  const best = R.reduce((a, r) => (r.peakX > a.peakX ? r : a));
  const worst = R.reduce((a, r) => (r.lowX < a.lowX ? r : a));
  const tally = Object.entries(R.reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const t0 = R[0].tweet;
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  card.innerHTML = `
    <div class="who">${t0.avatar && handles.length === 1 ? `<img src="${esc(t0.avatar)}" alt="">` : ''}<div><div class="sub">CALLER REPORT CARD${progress ? ' · ' + progress : ''}</div><h3>${handles.length === 1 ? '@' + esc(handles[0]) : `${handles.length} accounts`}</h3><div class="sub">${R.length} call${R.length > 1 ? 's' : ''} · ${day(Math.min(...R.map((r) => r.tweet.time)))} to ${day(Math.max(...R.map((r) => r.tweet.time)))}</div></div></div>
    <div class="grade">${above}/${R.length}</div>
    <div class="kpis">
      <div><b>${above}/${R.length}</b><span>above the call now</span></div>
      <div><b>${fmtX(median(R.map((r) => r.nowX)))}</b><span>median now vs call</span></div>
      <div><b class="g">${fmtX(best.peakX)}</b><span>best peak · $${esc(best.token.symbol)}</span></div>
      <div><b class="r">${fmtPct(worst.lowX)}</b><span>worst low · $${esc(worst.token.symbol)}</span></div>
    </div>
    <table><tr><th>Called</th><th>Token</th><th>At call</th><th>Peak</th><th>Now</th><th>Since the call</th><th></th></tr>
    ${R.map((r, k) => `<tr><td>${day(r.tweet.time)}</td><td>$${esc(r.token.symbol)}</td><td>${fmtPrice(r.entry)}</td><td>${fmtX(r.peakX)} <span class="sub">+${fmtAgo(r.peakAt - r.tweet.time)}</span></td><td class="${r.nowX >= 1 ? 'g' : 'r'}">${fmtX(r.nowX)}</td><td>${spark(r.chart, r.entry)}</td><td><span class="open" data-k="${k}">receipt</span></td></tr>`).join('')}
    </table>
    ${notes.join('')}
    <div class="foot"><span>${tally.map(([v, n]) => `${n}× ${esc(v.toLowerCase())}`).join(' · ')}</span><span>Data by Coingecko API · a record of prices, not advice</span></div>`;
}

$('rg').addEventListener('click', async () => {
  const urls = [...new Set($('rl').value.split(/\s+/).filter((s) => /status(es)?\/\d+/.test(s)))].slice(0, 10);
  const card = $('card');
  card.hidden = false;
  if (!urls.length) { card.innerHTML = '<p>Paste at least one link to a post on X.</p>'; return; }
  $('rg').disabled = true;
  reportRes = [];
  const notes = [];
  for (const [k, u] of urls.entries()) {
    renderCard(reportRes, notes, `printing ${k + 1} of ${urls.length}…`);
    try {
      const r = await check(u);
      if (r.error || !r.token) notes.push(`<p class="sub">Skipped ${esc(u.split('/status/')[1] || u)}: ${esc(r.error)}</p>`);
      else reportRes.push(r);
    } catch (e) { notes.push(`<p class="sub">Skipped ${esc(u.split('/status/')[1] || u)}: ${esc(e.message)}</p>`); }
  }
  $('rg').disabled = false;
  renderCard(reportRes, notes, '');
  // Shareable report card: ?r=handle/id,handle/id
  if (reportRes.length) {
    const u = new URL(location.href.split('?')[0].split('#')[0]);
    u.searchParams.set('r', reportRes.map((r) => `${r.tweet.handle || 'i'}/${r.tweet.id}`).join(','));
    history.replaceState(null, '', u.toString() + '#report');
  }
});
$('card').addEventListener('click', (e) => { const k = e.target.dataset.k; if (k != null) { out.hidden = false; out.scrollIntoView({ behavior: 'smooth' }); show(reportRes[k]); } });

// Shared links: ?p=<post id>&h=<handle>&m=<mint>
const q = new URLSearchParams(location.search);
if (q.get('r')) {
  $('rl').value = q.get('r').split(',').slice(0, 10).map((x) => `https://x.com/${x.split('/')[0]}/status/${x.split('/')[1]}`).join('\n');
  $('report').scrollIntoView();
  $('rg').click();
} else if (q.get('p')) {
  const url = `https://x.com/${q.get('h') || 'i'}/status/${q.get('p')}`;
  $('u').value = url;
  run(url, q.get('m'));
}

// ---------- seal a call ----------
let sealTok = null;
$('sq').addEventListener('click', async () => {
  const v = $('sm').value.trim();
  $('sw').hidden = true;
  $('sr').textContent = '';
  if (!v) return;
  $('sp').textContent = 'Looking up the token…';
  try {
    const tok = v.startsWith('$') || v.length < 20 ? await resolveTicker(v.replace('$', '')) : await resolveAddress(v);
    if (!tok) { $('sp').textContent = 'No Solana pool found for that token.'; return; }
    const d = await (await fetch(`${GT}/networks/solana/tokens/${tok.mint}`)).json();
    const price = Number(d.data.attributes.price_usd);
    sealTok = { ...tok, price, at: Math.floor(Date.now() / 1000) };
    $('sp').innerHTML = `You are sealing <b>$${esc(tok.symbol)}</b> (${tok.mint.slice(0, 4)}…${tok.mint.slice(-4)}) at <b>${fmtPrice(price)}</b> right now${tok.exact ? '' : `, matched by ticker to the deepest Solana pool`}. The transaction is signed by your wallet, so the call is tied to your address.`;
    $('sw').hidden = false;
  } catch (e) { $('sp').textContent = String(e.message || e); }
});
$('sw').addEventListener('click', async () => {
  $('sw').disabled = true;
  $('sr').textContent = 'Waiting for your wallet…';
  try {
    const { signature, memo } = await sealCall(sealTok, $('sn').value.trim());
    $('sr').innerHTML = `Sealed. <b>${esc(memo)}</b><br><a href="https://solscan.io/tx/${signature}" target="_blank" rel="noopener">View the transaction</a>. It shows up on the <a href="ledger.html">sealed calls page</a> within the hour.`;
    const st = $('stamp');
    st.classList.remove('slam'); void st.offsetWidth; st.classList.add('slam');
  } catch (e) {
    $('sr').textContent = String(e.message || e);
  } finally { $('sw').disabled = false; }
});
