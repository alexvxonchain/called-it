// Seal a call on Solana: one transaction from the caller's wallet with a Memo that records the token, the price and the time.
// The same transaction carries a read-only reference key (the Solana Pay pattern), so every sealed call can be found
// with getSignaturesForAddress(REGISTRY). Nothing is transferred: the only cost is the network fee.
export const REGISTRY = 'FfpSDDcrJeE4ahfBVH9wMewjohBQBzLjuPocGpCyG2w3';
export const MEMO_PREFIX = 'callreceipts:v1';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const RPC = 'https://solana-rpc.publicnode.com';

function provider() {
  const p = (window.phantom && window.phantom.solana) || window.solflare || window.backpack || window.solana;
  if (!p) throw new Error('No Solana wallet found in this browser. Install Phantom, Solflare or Backpack and reload.');
  return p;
}

// callreceipts:v1|<mint>|<price usd>|<unix time>|<note>
export function buildMemo(tok, note) {
  const clean = (note || '').replace(/[|\n\r]/g, ' ').slice(0, 80);
  return [MEMO_PREFIX, tok.mint, String(Number(tok.price.toPrecision(8))), String(tok.at), clean].join('|');
}

export async function sealCall(tok, note) {
  const web3 = await import('https://esm.sh/@solana/web3.js@1.98.0?bundle');
  const { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } = web3;
  const wallet = provider();
  const { publicKey } = await wallet.connect();
  const user = new PublicKey(publicKey.toString());
  const memo = buildMemo(tok, note);
  const conn = new Connection(RPC, 'confirmed');
  const tx = new Transaction();
  const ref = SystemProgram.transfer({ fromPubkey: user, toPubkey: user, lamports: 0 });
  ref.keys.push({ pubkey: new PublicKey(REGISTRY), isSigner: false, isWritable: false });
  tx.add(ref);
  tx.add(new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM), keys: [{ pubkey: user, isSigner: true, isWritable: false }], data: new TextEncoder().encode(memo) }));
  tx.feePayer = user;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  const res = await wallet.signAndSendTransaction(tx);
  const signature = res.signature || res;
  return { signature, memo };
}
