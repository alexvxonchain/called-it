import { GT, check, findCandidates, fmtPrice, parseTweetUrl, resolveAddress, resolveTicker } from './engine.js';
import { drawReceipt } from './receipt.js';
import { REGISTRY, MEMO_PREFIX, sealCall } from './seal.js';

const $ = (id) => document.getElementById(id);
const out = $('out'), status = $('status'), canvas = $('rc');
let last = null;

// Real posts that called Solana tokens, to try the tool in one click.
const EXAMPLES = [];

function setStatus(s, err = false) { status.textContent = s; status.className = 'status' + (err ? ' err' : ''); }

function shareUrl(res) {
  const u = new URL(location.href.split('?')[0].split('#')[0]);
  u.searchParams.set('p', res.tweet.id);
  if (res.tweet.handle) u.searchParams.set('h', res.tweet.handle);
  if (res.token) u.searchParams.set('m', res.token.mint);
  return u.toString();
}

async function run(url, pick) {
  const go = $('go');
  go.disabled = true;
  out.hidden = false;
  $('actions').hidden = true;
  $('alts').innerHTML = '';
  $('how').innerHTML = '';
  setStatus('Reading the post and pricing the call…');
  try {
    const res = await check(url, pick || undefined);
    last = res;
    if (res.error && !res.token) { setStatus(res.error, true); $('m').closest('details').open = true; return; }
    if (res.error) { setStatus(`$${res.token.symbol}: ${res.error}`, true); return; }
    await drawReceipt(canvas, res);
    const t = res.token;
    setStatus(res.picked ? `Checked the token you picked: $${t.symbol}.` : t.exact ? `Matched by address in the post: $${t.symbol}.` : `Matched by ticker $${t.symbol}: the deepest Solana pool with that symbol${t.sameTicker > 1 ? `, ${t.sameTicker} different tokens use it` : ''}. Paste the address if the poster meant another one.`);
    const others = [...res.candidates.addrs, ...res.candidates.tags.map((x) => '$' + x)].filter((c) => c !== t.mint && c.toUpperCase() !== '$' + t.symbol.toUpperCase());
    if (others.length) $('alts').innerHTML = 'Other tokens in this post: ' + others.slice(0, 6).map((c) => `<button data-pick="${c}">${c.startsWith('$') ? c : c.slice(0, 4) + '…' + c.slice(-4)}</button>`).join('');
    $('actions').hidden = false;
    const link = shareUrl(res);
    history.replaceState(null, '', link);
    $('share').href = `https://x.com/intent/post?text=${encodeURIComponent(`Call receipt for $${t.symbol}: ${res.verdict.toLowerCase()}`)}&url=${encodeURIComponent(link)}`;
    $('how').innerHTML = `Price at the call is the 1-minute candle at ${new Date(res.tweet.time * 1000).toISOString().slice(11, 16)} UTC${res.gapMin > 1 ? ` (last trade ${res.gapMin} min before the post)` : ''} in pool <code>${(t.pricedFrom || t.pool).address.slice(0, 6)}…</code> (${(t.pricedFrom || t.pool).name}, $${Math.round(t.pool.liquidity).toLocaleString('en-US')} liquidity now). Peak and low use ${res.candle} candle highs and lows after the post. <a href="https://www.geckoterminal.com/solana/pools/${t.pool.address}?utm_source=callreceipts&utm_medium=referral" target="_blank" rel="noopener">Open the pool</a>.`;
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
  a.download = `call-receipt-${last.token.symbol}-${last.tweet.id}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
});
$('copy').addEventListener('click', async () => { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied'; setTimeout(() => ($('copy').textContent = 'Copy link'), 1500); });

if (EXAMPLES.length) $('ex').innerHTML = 'Try: ' + EXAMPLES.map((x) => `<button data-u="${x.u}">${x.label}</button>`).join('');

// Shared links: ?p=<post id>&h=<handle>&m=<mint>
const q = new URLSearchParams(location.search);
if (q.get('p')) {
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
    $('sp').innerHTML = `You are sealing <b>$${tok.symbol}</b> (${tok.mint.slice(0, 4)}…${tok.mint.slice(-4)}) at <b>${fmtPrice(price)}</b> right now${tok.exact ? '' : `, matched by ticker to the deepest Solana pool`}. The transaction is signed by your wallet, so the call is tied to your address.`;
    $('sw').hidden = false;
  } catch (e) { $('sp').textContent = String(e.message || e); }
});
$('sw').addEventListener('click', async () => {
  $('sw').disabled = true;
  $('sr').textContent = 'Waiting for your wallet…';
  try {
    const { signature, memo } = await sealCall(sealTok, $('sn').value.trim());
    $('sr').innerHTML = `Sealed. <b>${memo}</b><br><a href="https://solscan.io/tx/${signature}" target="_blank" rel="noopener">View the transaction</a>. It shows up on the <a href="ledger.html">sealed calls page</a> within the hour.`;
  } catch (e) {
    $('sr').textContent = String(e.message || e);
  } finally { $('sw').disabled = false; }
});
