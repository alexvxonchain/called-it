import { GT, check, fmtPrice, fmtX, fmtPct, fmtAgo, resolveAddress, resolveTicker } from './engine.js';
import { drawReceipt } from './receipt.js';
import { sealCall } from './seal.js';
import { setSound, soundOn, printSound, tearSound, stampSound } from './sound.js';

const $ = (id) => document.getElementById(id);
const out = $('out'), status = $('status'), canvas = $('rc');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
let last = null;

// ---------- receipts printed in this browser: kept so a caller can be found again by handle ----------
const HIST = 'calledit-history';
let weekR = [];
const thinChart = (c, n = 140) => (c && c.length > n ? c.filter((_, i) => i % Math.ceil(c.length / n) === 0).concat([c[c.length - 1]]) : c || []);
function remember(r) {
  if (!r || !r.token || !r.tweet || !r.tweet.handle) return;
  try {
    const h = JSON.parse(localStorage.getItem(HIST) || '[]').filter((x) => x.tweet.id !== r.tweet.id);
    const { pools, ...token } = r.token;
    h.unshift({ ...r, token, candidates: undefined, vol: undefined, chart: thinChart(r.chart), tweet: { ...r.tweet, text: (r.tweet.text || '').slice(0, 280) } });
    localStorage.setItem(HIST, JSON.stringify(h.slice(0, 60)));
  } catch {}
}
function printedBy(handle) {
  let h = [];
  try { h = JSON.parse(localStorage.getItem(HIST) || '[]'); } catch {}
  const want = handle.replace(/^@/, '').toLowerCase();
  const seen = new Set();
  return [...h, ...weekR]
    .filter((r) => (r.tweet.handle || '').toLowerCase() === want && !seen.has(r.tweet.id) && seen.add(r.tweet.id))
    .sort((a, b) => b.tweet.time - a.tweet.time)
    .slice(0, 10);
}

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

// The call in plain money: what an amount put in at the call was worth at the peak, the low and now.
const money = (v) => '$' + (v >= 1000 ? Math.round(v).toLocaleString('en-US') : v >= 10 ? v.toFixed(0) : v.toFixed(2));
function whatIf() {
  if (!last) return;
  const a = Math.max(1, Number($('amt').value) || 100);
  const r = last;
  $('wf').innerHTML = `${r.peakX < 1.005 ? `<div><b>${money(a)}</b><span>never went above</span></div>` : `<div><b class="g">${money(a * r.peakX)}</b><span>at the peak, +${fmtAgo(r.peakAt - r.tweet.time)}</span></div>`}<div><b class="r">${money(a * r.lowX)}</b><span>at the lowest</span></div><div><b class="${r.nowX >= 1 ? 'g' : 'r'}">${money(a * r.nowX)}</b><span>now</span></div>`;
}
$('amt').addEventListener('input', () => { $('amtr').value = $('amt').value; whatIf(); });
$('amtr').addEventListener('input', () => { $('amt').value = $('amtr').value; whatIf(); });

async function show(res, note) {
  last = res;
  remember(res);
  await drawReceipt(canvas, res);
  feed($('pf'));
  printSound(2.6, 36);
  $('whatif').hidden = false;
  $('gloss').hidden = false;
  whatIf();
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

// ---------- paper feed bar: fills as you scroll, like tape out of the printer ----------
const bar = document.getElementById('feedbar');
const onScroll = () => { const h = document.documentElement; bar.style.transform = `scaleX(${Math.min(1, h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight))})`; };
addEventListener('scroll', onScroll, { passive: true });
onScroll();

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

// Small token logo for the ticker and captions. Plain <img> needs no CORS, so the logo URL is used as is.
const tk = (r) => (/^https?:/.test(r.token.image || '') ? `<img class="tk" src="${esc(r.token.image)}" alt="" onerror="this.remove()">` : '');

async function gallery() {
  let g;
  try { g = await (await fetch('data/gallery.json', { cache: 'no-store' })).json(); } catch { return; }
  const R = g.receipts || [];
  weekR = R;
  if (!R.length) return;

  // Ticker: every receipt, twice, so the loop is seamless.
  const item = (r) => `<span>${tk(r)}<b>$${esc(r.token.symbol)}</b> @${esc(r.tweet.handle)} · peak ${fmtX(r.peakX)} · now <b class="${r.nowX >= 1 ? 'up' : 'dn'}">${fmtX(r.nowX)}</b> · ${esc(r.verdict)}</span>`;
  $('tick').innerHTML = R.map(item).join('') + R.map(item).join('');

  // Hero stats from the same receipts.
  const below = R.filter((r) => r.nowX < 1).length;
  const med = median(R.map((r) => r.nowX));
  $('stats').innerHTML = `<div><b id="s1">0</b><span class="tip" tabindex="0" data-tip="Real posts on X that called a Solana token, priced by a daily job with the Coingecko Pro API.">calls printed this week</span></div><div><b id="s2" class="hot">0</b><span class="tip" tabindex="0" data-tip="How many of those tokens trade below the price they had when the post went out.">below the call price now</span></div><div><b id="s3">0</b><span class="tip" tabindex="0" data-tip="The middle result: 0.08x means the typical call is now worth 8% of its price at the call.">median now vs call</span></div>`;
  countUp($('s1'), R.length, (v) => Math.round(v));
  countUp($('s2'), below, (v) => Math.round(v));
  countUp($('s3'), med, (v) => v.toFixed(2) + 'x');

  // Examples: three real posts to try in one click.
  $('ex').innerHTML = 'Try a real call: ' + R.slice(0, 3).map((r) => `<button data-u="${esc(r.tweet.url)}">$${esc(r.token.symbol)} by @${esc(r.tweet.handle)}</button>`).join('');

  // The printer prints one receipt after another.
  const demo = $('demo');
  let i = 0, heroVisible = true;
  new IntersectionObserver(([e]) => (heroVisible = e.isIntersecting && !document.hidden), { threshold: 0.4 }).observe(demo.parentElement);
  const loop = async () => {
    const r = R[i++ % R.length];
    demo.classList.remove('tearing', 'printing');
    await drawReceipt(demo, r, { dpr: 1.25 });
    void demo.offsetWidth;
    demo.classList.add('printing');
    if (heroVisible) printSound(3.2, 40, 0.45);
    setTimeout(() => { demo.classList.add('tearing'); if (heroVisible) tearSound(0.5); setTimeout(loop, 650); }, 6200);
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
  buildBoard(R);
  R.forEach((r, k) => {
    const f = document.createElement('figure');
    f.dataset.i = k;
    f.style.transform = `rotate(${(((k * 7919) % 9) - 4) * 1.1}deg)`;
    f.innerHTML = `<canvas width="432" height="816"></canvas><figcaption>${tk(r)}$${esc(r.token.symbol)} · @${esc(r.tweet.handle)} · ${esc(r.verdict)}</figcaption>`;
    f.addEventListener('click', () => { out.hidden = false; out.scrollIntoView({ behavior: 'smooth' }); $('u').value = r.tweet.url; show(r, `From the receipts of the week: $${r.token.symbol}, printed ${g.generated_at.slice(0, 10)} with the ${g.source}. Print it again for live prices.`); });
    grid.appendChild(f);
    lazy.observe(f);
  });
}
const galleryReady = gallery();

// ---------- callers board + battle ----------
// One account's record from a set of receipts.
function record(R) {
  const above = R.filter((r) => r.nowX >= 1).length;
  return {
    handle: R[0].tweet.handle, name: R[0].tweet.name, avatar: R[0].tweet.avatar, R,
    calls: R.length, above, med: median(R.map((r) => r.nowX)),
    best: R.reduce((a, r) => (r.peakX > a.peakX ? r : a)), worst: R.reduce((a, r) => (r.lowX < a.lowX ? r : a)),
  };
}
const rank = (a, b) => b.med - a.med || b.above / b.calls - a.above / a.calls || b.best.peakX - a.best.peakX;
let callers = [];
function buildBoard(R) {
  const by = {};
  for (const r of R) (by[r.tweet.handle] ||= []).push(r);
  callers = Object.values(by).map(record).sort(rank);
  $('board').innerHTML = '<tr><th></th><th>Caller</th><th>Calls</th><th><span class="tip" tabindex="0" data-tip="Calls whose token trades above the price at the call today.">Above the call now</span></th><th><span class="tip" tabindex="0" data-tip="The middle of where this account&#39;s calls are now, as a multiple of the price at the call.">Median now</span></th><th>Best peak</th><th>Worst low</th></tr>' +
    callers.map((c, k) => `<tr><td class="rk">${k + 1}</td><td>@${esc(c.handle)}</td><td>${c.calls}</td><td>${c.above}/${c.calls}</td><td class="${c.med >= 1 ? 'up' : 'down'}">${fmtX(c.med)}</td><td>${fmtX(c.best.peakX)} $${esc(c.best.token.symbol)}</td><td>${fmtPct(c.worst.lowX)}</td></tr>`).join('');
  const opts = '<option value="">Pick a caller from this week</option>' + callers.map((c) => `<option value="${esc(c.handle)}">@${esc(c.handle)} · ${c.calls} call${c.calls > 1 ? 's' : ''}</option>`).join('');
  $('ba').innerHTML = opts; $('bb').innerHTML = opts;
  if (callers[0]) $('ba').value = callers[0].handle;
  if (callers[1]) $('bb').value = callers[callers.length - 1].handle;
}

function corner(c, win, tie) {
  return `<div class="corner ${tie ? '' : win ? 'win' : 'lose'}">${win && !tie ? '<div class="winner">WINNER</div>' : ''}
    <div class="sub">CORNER</div><h3>@${esc(c.handle)}</h3><div class="sub">${c.calls} call${c.calls > 1 ? 's' : ''}</div>
    <div class="kpis"><div><b>${fmtX(c.med)}</b><span>median now</span></div><div><b>${c.above}/${c.calls}</b><span>above the call</span></div>
    <div><b class="g">${fmtX(c.best.peakX)}</b><span>best peak · $${esc(c.best.token.symbol)}</span></div><div><b class="r">${fmtPct(c.worst.lowX)}</b><span>worst low · $${esc(c.worst.token.symbol)}</span></div></div>
    <table>${c.R.slice(0, 5).map((r) => `<tr><td>$${esc(r.token.symbol)}</td><td>${fmtX(r.peakX)} peak</td><td class="${r.nowX >= 1 ? 'g' : 'r'}">${fmtX(r.nowX)} now</td><td>${spark(r.chart, r.entry, 90, 24)}</td></tr>`).join('')}</table></div>`;
}

async function side(sel, ta, label) {
  const urls = [...new Set($(ta).value.split(/\s+/).filter((s) => /status(es)?\/\d+/.test(s)))].slice(0, 5);
  if (!urls.length) { const c = callers.find((x) => x.handle === $(sel).value); return c || null; }
  const R = [];
  for (const [k, u] of urls.entries()) {
    $('ring').innerHTML = `<p class="verdict">Printing corner ${label}: ${k + 1} of ${urls.length}…</p>`;
    try { const r = await check(u); if (!r.error && r.token) R.push(r); } catch {}
  }
  return R.length ? record(R) : null;
}

$('bgo').addEventListener('click', async () => {
  const ring = $('ring');
  ring.hidden = false;
  $('bgo').disabled = true;
  try {
    const a = await side('ba', 'bla', 'A'), b = await side('bb', 'blb', 'B');
    if (!a || !b) { ring.innerHTML = '<p class="verdict">Pick a caller or paste at least one post for each corner.</p>'; return; }
    if (a.handle === b.handle && a.calls === b.calls) { ring.innerHTML = '<p class="verdict">That is the same caller in both corners.</p>'; return; }
    const d = rank(a, b), tie = d === 0, aWins = d < 0;
    const w = aWins ? a : b, l = aWins ? b : a;
    ring.innerHTML = corner(a, aWins, tie) + corner(b, !aWins, tie) +
      `<p class="verdict">${tie ? 'A draw.' : `@${esc(w.handle)} wins on median now: ${fmtX(w.med)} against ${fmtX(l.med)}.`} Ranked by the median of where each account's calls are now, then by how many are above the call. A record of prices, not advice.</p>`;
    setTimeout(stampSound, 200);
    ring.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } finally { $('bgo').disabled = false; }
});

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
      else { reportRes.push(r); remember(r); }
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
$('ff').addEventListener('submit', (e) => {
  e.preventDefault();
  const handle = $('fh').value.trim().replace(/^@/, '').replace(/^https?:\/\/(x|twitter)\.com\//i, '').split(/[/?#\s]/)[0];
  if (!handle) return;
  const found = printedBy(handle);
  const card = $('card');
  card.hidden = false;
  if (!found.length) {
    $('fmsg').textContent = `No receipts for @${handle} yet. Paste links to their posts below and build the card: after that the handle finds it here.`;
    card.hidden = true;
    $('rl').focus();
    return;
  }
  $('fmsg').textContent = `@${found[0].tweet.handle}: ${found.length} printed call${found.length > 1 ? 's' : ''}. Prices are from when each receipt was printed; build the card again for live prices.`;
  reportRes = found;
  renderCard(reportRes, [], '');
  $('rl').value = found.map((r) => r.tweet.url).join('\n');
});
$('card').addEventListener('click', (e) => { const k = e.target.dataset.k; if (k != null) { out.hidden = false; out.scrollIntoView({ behavior: 'smooth' }); show(reportRes[k]); } });

// ---------- bookmarklet: sends the post you are reading to this page ----------
const home = location.href.split('?')[0].split('#')[0];
$('bml').href = `javascript:void(location.href='${home}?u='+encodeURIComponent(location.href))`;
$('bml').addEventListener('click', (e) => { e.preventDefault(); $('bml').textContent = 'Drag me to your bookmarks bar ↑'; });

// ---------- sound ----------
const snd = $('snd');
const paintSnd = () => { snd.textContent = soundOn() ? '♪ on' : '♪ off'; snd.setAttribute('aria-pressed', soundOn()); };
snd.addEventListener('click', () => { setSound(!soundOn()); paintSnd(); if (soundOn()) printSound(0.6, 8, 0.7); });
try { if (localStorage.getItem('calledit-sound') === '1') { const arm = () => { setSound(true); paintSnd(); removeEventListener('pointerdown', arm); }; addEventListener('pointerdown', arm); } } catch {}

// Shared links: ?p=<post id>&h=<handle>&m=<mint>, ?u=<any post url> (bookmarklet), ?r=<report card>
const q = new URLSearchParams(location.search);
if (q.get('u')) {
  $('u').value = q.get('u');
  run(q.get('u'));
} else if (q.get('c')) {
  $('fh').value = q.get('c');
  $('report').scrollIntoView();
  galleryReady.then(() => $('ff').requestSubmit());
} else if (q.get('r')) {
  $('rl').value = q.get('r').split(',').slice(0, 10).map((x) => `https://x.com/${x.split('/')[0]}/status/${x.split('/')[1]}`).join('\n');
  $('report').scrollIntoView();
  $('rg').click();
} else if (q.get('p')) {
  const url = `https://x.com/${q.get('h') || 'i'}/status/${q.get('p')}`;
  $('u').value = url;
  run(url, q.get('m'));
}

// ---------- Blink: seal from a post on X ----------
// Where the Solana Action server runs (see blink/). Empty until it is deployed, then the block shows.
const BLINK = '';
if (BLINK) {
  $('blinkbox').hidden = false;
  $('bk').addEventListener('click', async () => {
    const v = $('sm').value.trim();
    const action = `${BLINK}/api/seal${v ? `?token=${encodeURIComponent(v)}` : ''}`;
    const link = `https://dial.to/?action=solana-action:${encodeURIComponent(action)}`;
    $('bko').innerHTML = `<b>${esc(link)}</b><br><a href="${esc(link)}" target="_blank" rel="noopener">Open it</a> · <a href="https://x.com/intent/post?text=${encodeURIComponent(`Sealing my call on Solana. No edits, no deletes.`)}&url=${encodeURIComponent(link)}" target="_blank" rel="noopener">Post it on X</a>`;
    try { await navigator.clipboard.writeText(link); $('bk').textContent = 'Copied'; setTimeout(() => ($('bk').textContent = 'Make a Blink link'), 1500); } catch {}
  });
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
    setTimeout(stampSound, 250);
  } catch (e) {
    $('sr').textContent = String(e.message || e);
  } finally { $('sw').disabled = false; }
});
