# Call Receipts

**Everyone on X called it. Get the receipt.**

Paste a post from X that calls a Solana token. Call Receipts reads the post, finds the token and prints what really happened: the price when the post went out, the best and worst it did after, and where it is now. Calling something yourself? Seal it on Solana from your own wallet, and the call can never be edited or deleted.

Live: https://alexyz.xyz/call-receipts/

Built for the **Long Tail Solana Hackathon** by Coingecko API × Superteam, track: **Consumer Apps**. Started from scratch during the hackathon: first commit on 2026-12-08, every change since is in the git history.

Data by [Coingecko API](https://www.coingecko.com/en/api?utm_source=callreceipts&utm_medium=referral) and [GeckoTerminal](https://www.geckoterminal.com/?utm_source=callreceipts&utm_medium=referral).

## The problem

Crypto X runs on calls: a ticker or a contract address and a few rocket emojis. A week later everyone remembers the winners and nobody remembers the rest. Checking a call by hand means finding the token, the right pool, the exact minute of the post and the candles after it. Nobody does that, so bad calls cost nothing and good callers can't prove anything.

## What it does

1. **Receipt for any post.** Paste a link. The post's text and time come from the public vxtwitter API; the time is also decoded from the post ID itself (it is a Snowflake), so even an unreadable post has an exact timestamp.
2. **Finds the token.** Solana addresses in the post win over tickers, because tickers are shared by many tokens. A ticker goes to the deepest Solana pool with that symbol, and the receipt says it matched by ticker and how many tokens share it. Other tokens in the same post are one click away, and you can always paste the address yourself.
3. **Prices the call honestly.**
   - Price at the call: the 1-minute candle that contains the post.
   - Launchpad tokens: if the token was still on a bonding curve when the post went out, the curve prices the call and the AMM pool takes over from the minute it was created, so pump.fun calls are not priced from a pool that did not exist yet.
   - Peak, low and now: candles after the post (5-minute, hourly or daily depending on age). The first candle never counts its pre-post high or low.
4. **A shareable receipt.** Drawn on a canvas like a thermal till receipt: caller, time, token, pool, price at call, peak, low, now, a price line since the call and a verdict ("Pumped, then dumped", "It ran", "Straight down from the call"…). Download the PNG, copy a link (`?p=<post id>&h=<handle>&m=<mint>`) or post it on X.
5. **Seal your own call on Solana.** Pick a token, the page fetches its price now, and your wallet signs one transaction with a Memo: `callreceipts:v1|<mint>|<price>|<unix time>|<note>`. No tokens move; the only cost is the network fee.
6. **Sealed calls ledger.** Every hour a GitHub Action reads all sealed calls from Solana, checks the price written in each memo against the Coingecko candle at the block time (a call with a made-up price is marked as a mismatch and does not count), and scores each call and each wallet against the price now: https://alexyz.xyz/call-receipts/ledger.html

A receipt is a record of what a price did, not a judgement of a person and not advice. Peaks are candle highs and may not have been reachable for size.

## How Coingecko API is used

Coingecko onchain data is the whole product: without it there is no price at the call, no peak and no "now".

In the browser (GeckoTerminal public API by Coingecko, no key, so the key never reaches a client):

- `GET /networks/solana/tokens/{address}`: token name, symbol, logo, price now (seal flow)
- `GET /networks/solana/tokens/{address}/pools`: every pool of the token with its creation time, to pick the pool that existed at the time of the post
- `GET /networks/solana/pools/{address}`: when the post links a pool instead of a mint
- `GET /search/pools?query={ticker}&network=solana`: cashtag to token
- `GET /networks/solana/pools/{pool}/ohlcv/minute?aggregate=1&before_timestamp={post time}`: the price at the call
- `GET /networks/solana/pools/{pool}/ohlcv/{minute|hour|day}`: peak, low and price now after the call

In the hourly ledger job (Coingecko **Pro API**, Analyst plan, key in the GitHub secret `COINGECKO_API_KEY`), the same onchain endpoints under `https://pro-api.coingecko.com/api/v3/onchain`: token info and pools for every sealed mint, the 1-minute candle at each seal's block time to verify the memo price, and candles since the seal to score it.

Every receipt and page shows "Data by Coingecko API".

## How Solana is used

- **Sealing a call** is a real mainnet transaction signed by the caller's wallet (Phantom, Solflare or Backpack): a Memo program instruction with the call, plus a zero-lamport self-transfer that carries the registry key `FfpSDDcrJeE4ahfBVH9wMewjohBQBzLjuPocGpCyG2w3` as a read-only reference (the Solana Pay reference pattern). Built with `@solana/web3.js`, sent through the wallet.
- **Finding sealed calls** needs no database: `getSignaturesForAddress(registry)` lists them, `getTransaction` reads each memo and its signer. The chain is the source of truth; `docs/data/ledger.json` is only a cache the page reads.
- The signer's address is the caller's identity: a wallet's track record is every call it ever sealed.

```mermaid
flowchart LR
  P[Post on X] -->|vxtwitter + post ID time| E[engine.js in the browser]
  E -->|token, pools, candles| G[Coingecko onchain data]
  E --> R[Receipt PNG + share link]
  W[Your wallet] -->|Memo tx + registry reference| S[Solana mainnet]
  S -->|getSignaturesForAddress / getTransaction| L[ledger.py, hourly GitHub Action]
  L -->|Pro API: price at block time + now| G
  L --> J[docs/data/ledger.json] --> LP[Sealed calls page]
```

## Run it

The site is static. No build step.

```bash
git clone https://github.com/alexvxonchain/call-receipts
cd call-receipts
python -m http.server 8098 --directory docs   # open http://localhost:8098
```

The ledger job:

```bash
cp .env.example .env            # put your Coingecko API key in it (optional)
export $(grep -v '^#' .env | xargs)
python ledger.py                # writes docs/data/ledger.json
```

Without a key it uses the GeckoTerminal public API, so anyone can reproduce the ledger.

Tests (offline, no network): `node tests/unit.mjs` and `python -m unittest discover -s tests -p "test_*.py"`.

## Files

| File | What it does |
|---|---|
| `docs/index.html`, `docs/app.js` | the page: paste a post, print the receipt, seal a call |
| `docs/engine.js` | post → token → pools → candles → receipt numbers and verdict |
| `docs/receipt.js` | draws the receipt on a canvas |
| `docs/seal.js` | builds and sends the sealing transaction |
| `docs/ledger.html` | sealed calls and callers |
| `ledger.py` | hourly job: reads seals from Solana, verifies and scores them with the Coingecko Pro API |

## Limits

- The public post API can miss long posts or posts from protected accounts. Then the time still comes from the post ID and you paste the token address.
- Tickers are ambiguous by nature. Addresses are exact.
- Peaks are candle highs on one pool, not a price anyone could fill size at.

MIT license.
