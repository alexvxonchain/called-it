// Called It Blink: a Solana Action that seals a call straight from a post on X.
// GET  /api/seal                 -> form: token + note
// GET  /api/seal?token=<mint>    -> "Seal $SYM at $price" for one token (what a caller posts with their call)
// POST /api/seal?token=..&note=..  body {account} -> unsigned transaction for that wallet to sign
// The transaction is the same one the site builds: a 0-lamport self-transfer carrying the Called It registry key
// plus a Memo `calledit:v1|<mint>|<price>|<unix>|<note>`, so Blink seals land on the same ledger.
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

export const REGISTRY = 'FfpSDDcrJeE4ahfBVH9wMewjohBQBzLjuPocGpCyG2w3';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const RPC = process.env.SOLANA_RPC || 'https://solana-rpc.publicnode.com';
const SITE = 'https://alexyz.xyz/called-it/';
const ICON = SITE + 'blink.png';
const KEY = (process.env.COINGECKO_API_KEY || '').trim();
// Prices come from the Coingecko Pro API when the host has the key, otherwise the public GeckoTerminal API.
const CG = KEY ? 'https://pro-api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2';

export const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids',
  'Access-Control-Expose-Headers': 'X-Action-Version, X-Blockchain-Ids',
  'X-Action-Version': '2.4',
  'X-Blockchain-Ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'Content-Type': 'application/json',
};

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

async function cg(path) {
  const r = await fetch(CG + path, { headers: { Accept: 'application/json', ...(KEY ? { 'x-cg-pro-api-key': KEY } : {}) } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`price data unavailable (${r.status}), try again in a minute`);
  return r.json();
}

// Address or $TICKER -> { mint, symbol, name, price, image }
export async function lookup(token) {
  const t = String(token || '').trim();
  if (!t) return null;
  if (B58.test(t)) {
    const d = await cg(`/networks/solana/tokens/${t}`);
    const a = d && d.data && d.data.attributes;
    if (!a || !a.price_usd) return null;
    return { mint: t, symbol: a.symbol, name: a.name, price: Number(a.price_usd), image: a.image_url };
  }
  const sym = t.replace(/^\$/, '');
  const s = await cg(`/search/pools?query=${encodeURIComponent(sym)}&network=solana&include=base_token`);
  if (!s || !s.data) return null;
  const toks = Object.fromEntries((s.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]));
  const best = s.data
    .map((p) => ({ p, tok: toks[p.relationships.base_token.data.id] }))
    .filter((x) => x.tok && x.tok.symbol.toUpperCase() === sym.toUpperCase())
    .sort((a, b) => Number(b.p.attributes.reserve_in_usd || 0) - Number(a.p.attributes.reserve_in_usd || 0))[0];
  if (!best) return null;
  return lookup(best.tok.address);
}

export function buildMemo(tok, at, note) {
  const clean = (note || '').replace(/[|\n\r]/g, ' ').slice(0, 80);
  return ['calledit:v1', tok.mint, String(Number(tok.price.toPrecision(8))), String(at), clean].join('|');
}

const fmt = (p) => (p >= 1 ? '$' + p.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '$' + p.toPrecision(4));

export async function handle(method, url, body) {
  const u = new URL(url, 'https://blink.local');
  const token = u.searchParams.get('token') || '';
  const note = u.searchParams.get('note') || '';
  const json = (status, obj) => ({ status, headers: HEADERS, body: JSON.stringify(obj) });
  const err = (status, message) => json(status, { message });

  if (method === 'OPTIONS') return { status: 204, headers: HEADERS, body: '' };

  if (u.pathname.endsWith('/actions.json')) {
    return json(200, { rules: [{ pathPattern: '/seal', apiPath: '/api/seal' }, { pathPattern: '/api/seal**', apiPath: '/api/seal**' }] });
  }

  if (method === 'GET') {
    const base = {
      type: 'action', icon: ICON,
      title: 'Called It · seal a call on Solana',
      description: 'Record a call forever: the token, its price right now from Coingecko data, and the time, in a transaction from your own wallet. No edits, no deletes. Moves no tokens, costs a network fee. Every sealed call is scored at alexyz.xyz/called-it',
    };
    if (token) {
      let tok = null;
      try { tok = await lookup(token); } catch (e) { return err(502, e.message); }
      if (!tok) return err(404, 'No Solana pool found for that token.');
      return json(200, {
        ...base,
        title: `Seal a call on $${tok.symbol} at ${fmt(tok.price)}`,
        label: `Seal $${tok.symbol}`,
        links: { actions: [
          { type: 'transaction', label: `Seal $${tok.symbol} now`, href: `/api/seal?token=${tok.mint}&note=${encodeURIComponent(note)}` },
          { type: 'transaction', label: 'Seal with a note', href: `/api/seal?token=${tok.mint}&note={note}`, parameters: [{ name: 'note', label: 'Note, e.g. long term (optional)', required: false }] },
        ] },
      });
    }
    return json(200, {
      ...base, label: 'Seal',
      links: { actions: [{
        type: 'transaction', label: 'Seal my call', href: '/api/seal?token={token}&note={note}',
        parameters: [{ name: 'token', label: 'Token address or $TICKER', required: true }, { name: 'note', label: 'Note (optional)', required: false }],
      }] },
    });
  }

  if (method === 'POST') {
    let account;
    try { account = new PublicKey(JSON.parse(body || '{}').account); } catch { return err(400, 'Invalid wallet account.'); }
    if (!token) return err(400, 'Pick a token to seal.');
    let tok;
    try { tok = await lookup(token); } catch (e) { return err(502, e.message); }
    if (!tok) return err(404, 'No Solana pool found for that token.');
    const at = Math.floor(Date.now() / 1000);
    const memo = buildMemo(tok, at, note);
    const tx = new Transaction();
    const ref = SystemProgram.transfer({ fromPubkey: account, toPubkey: account, lamports: 0 });
    ref.keys.push({ pubkey: new PublicKey(REGISTRY), isSigner: false, isWritable: false });
    tx.add(ref);
    tx.add(new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM), keys: [{ pubkey: account, isSigner: true, isWritable: false }], data: Buffer.from(memo, 'utf8') }));
    tx.feePayer = account;
    tx.recentBlockhash = (await new Connection(RPC, 'confirmed').getLatestBlockhash('confirmed')).blockhash;
    return json(200, {
      type: 'transaction',
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
      message: `Sealed $${tok.symbol} at ${fmt(tok.price)}. It shows up on alexyz.xyz/called-it/ledger.html within the hour.`,
    });
  }
  return err(405, 'Method not allowed');
}
