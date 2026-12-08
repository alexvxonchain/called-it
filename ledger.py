#!/usr/bin/env python3
"""Sealed calls ledger.

Finds every call sealed on Solana (transactions that reference the Called It registry key and carry a
`calledit:v1|...` memo), checks the price written in each memo against Coingecko onchain data at the
block time, and scores every call against the price now. Writes docs/data/ledger.json for the static page.

Uses the Coingecko Pro API when COINGECKO_API_KEY is set (GitHub secret), otherwise the GeckoTerminal public
API (by Coingecko) so anyone can run it locally without a key.
"""
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REGISTRY = "FfpSDDcrJeE4ahfBVH9wMewjohBQBzLjuPocGpCyG2w3"
PREFIX = "calledit:v1"
RPC = os.environ.get("SOLANA_RPC", "https://solana-rpc.publicnode.com")
KEY = os.environ.get("COINGECKO_API_KEY", "").strip()
CG = "https://pro-api.coingecko.com/api/v3/onchain" if KEY else "https://api.geckoterminal.com/api/v2"
OUT = Path(__file__).parent / "docs" / "data" / "ledger.json"
PRICE_TOLERANCE = 0.15  # memo price within 15% of the Coingecko candle counts as honest
CALLS_USED = 0


def http(url, body=None, headers=None, tries=6):
    for i in range(tries):
        req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None,
                                     headers={"Accept": "application/json", "Content-Type": "application/json",
                                              "User-Agent": "called-it/1.0", **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429 or e.code >= 500:
                time.sleep(3 * (i + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"gave up on {url.split('?')[0]}")


def cg(path):
    global CALLS_USED
    CALLS_USED += 1
    if not KEY:
        time.sleep(2.1)  # public API: 30 calls a minute
    return http(CG + path, headers={"x-cg-pro-api-key": KEY} if KEY else None)


def rpc(method, params):
    r = http(RPC, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    return r.get("result") if r else None


def parse_memo(text):
    """calledit:v1|<mint>|<price usd>|<unix time>|<note>  ->  dict, or None if it is not a valid seal."""
    if not text:
        return None
    # The RPC prefixes memo logs with their length, e.g. "[66] calledit:v1|..."
    text = text[text.find(PREFIX):] if PREFIX in text else ""
    parts = text.split("|")
    if len(parts) < 4 or parts[0] != PREFIX:
        return None
    try:
        return {"mint": parts[1], "claimed_price": float(parts[2]), "claimed_at": int(parts[3]),
                "note": "|".join(parts[4:])[:80]}
    except ValueError:
        return None


def find_seals(known):
    """New sealed calls since the last run, oldest first."""
    sigs, before = [], None
    while True:
        opts = {"limit": 1000, **({"before": before} if before else {})}
        page = rpc("getSignaturesForAddress", [REGISTRY, opts]) or []
        page = [s for s in page if not s.get("err")]
        fresh = [s for s in page if s["signature"] not in known]
        sigs += fresh
        if len(page) < 1000 or len(fresh) < len(page):
            break
        before = page[-1]["signature"]
    seals = []
    for s in reversed(sigs):
        tx = rpc("getTransaction", [s["signature"], {"encoding": "jsonParsed", "maxSupportedTransactionVersion": 0}])
        if not tx:
            continue
        memo = None
        for ix in tx["transaction"]["message"]["instructions"]:
            if ix.get("program") == "spl-memo":
                memo = parse_memo(ix.get("parsed"))
        if not memo:
            continue
        signer = next(k["pubkey"] for k in tx["transaction"]["message"]["accountKeys"] if k.get("signer"))
        seals.append({"sig": s["signature"], "wallet": signer, "block_time": tx.get("blockTime") or s.get("blockTime"), **memo})
    return seals


def token_pools(mint):
    d = cg(f"/networks/solana/tokens/{mint}/pools?page=1&include=dex")
    pools = []
    for p in (d or {}).get("data", []):
        a = p["attributes"]
        created = a.get("pool_created_at")
        dex = (((p.get("relationships") or {}).get("dex") or {}).get("data") or {}).get("id", "")
        pools.append({"address": a["address"], "name": a["name"], "liquidity": float(a.get("reserve_in_usd") or 0), "dex": dex,
                      "created": int(time.mktime(time.strptime(created[:19], "%Y-%m-%dT%H:%M:%S"))) - time.timezone if created else 0})
    # Launchpad curves keep a stale liquidity figure after graduation: rank them below real AMM pools.
    return sorted(pools, key=lambda x: (is_curve(x), -x["liquidity"]))


def is_curve(p):
    return any(k in (p.get("dex") or "") for k in ("pump-fun", "launchlab", "dbc", "moonshot", "boop", "bonk-fun", "letsbonk"))


def candles(pool, tf, agg, before, limit=1000):
    d = cg(f"/networks/solana/pools/{pool}/ohlcv/{tf}?aggregate={agg}&limit={limit}&currency=usd&token=base&before_timestamp={int(before)}")
    return (d or {}).get("data", {}).get("attributes", {}).get("ohlcv_list", []) if d else []


def score(call, meta):
    t0 = call["block_time"]
    pools = meta.get("pools") or []
    existed = [p for p in pools if p["created"] <= t0 + 60] or pools
    if not existed:
        return {"status": "no pool"}
    pool = existed[0]
    entry_c = sorted([c for c in candles(pool["address"], "minute", 1, t0 + 60, 30) if c[0] <= t0 + 1], key=lambda c: -c[0])
    if not entry_c:
        return {"status": "no trades at seal time"}
    cg_price = entry_c[0][1] if entry_c[0][0] >= t0 - 60 else entry_c[0][4]
    now = time.time()
    tf, agg = (("minute", 15) if now - t0 < 7 * 86400 else ("hour", 1) if now - t0 < 40 * 86400 else ("day", 1))
    after = [c for c in candles(pools[0]["address"], tf, agg, now + 3600) if c[0] >= t0]
    peak = max([c[2] for c in after] + [cg_price])
    last = sorted(after, key=lambda c: c[0])[-1][4] if after else cg_price
    off = abs(call["claimed_price"] - cg_price) / cg_price if cg_price else 1
    return {"status": "ok", "pool": pool["address"], "cg_price_at_seal": cg_price,
            "price_check": "ok" if off <= PRICE_TOLERANCE and abs(call["claimed_at"] - t0) <= 600 else "mismatch",
            "now_price": last, "peak_x": peak / cg_price, "now_x": last / cg_price}


def main():
    old = json.loads(OUT.read_text()) if OUT.exists() else {"calls": []}
    calls = {c["sig"]: c for c in old.get("calls", [])}
    for s in find_seals(set(calls)):
        calls[s["sig"]] = s
    meta = {}
    for c in calls.values():
        m = c["mint"]
        if m not in meta:
            info = cg(f"/networks/solana/tokens/{m}")
            a = (info or {}).get("data", {}).get("attributes", {})
            meta[m] = {"symbol": a.get("symbol", "?"), "name": a.get("name", ""), "pools": token_pools(m)}
        c["symbol"], c["name"] = meta[m]["symbol"], meta[m]["name"]
        c.update(score(c, meta[m]))
    rows = sorted(calls.values(), key=lambda c: -c["block_time"])
    wallets = {}
    for c in rows:
        if c.get("status") == "ok" and c.get("price_check") == "ok":
            wallets.setdefault(c["wallet"], []).append(c["now_x"])
    board = sorted(({"wallet": w, "calls": len(x), "median_now_x": statistics.median(x)} for w, x in wallets.items()),
                   key=lambda r: -r["median_now_x"])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "registry": REGISTRY,
                               "source": "Coingecko Pro API" if KEY else "GeckoTerminal public API",
                               "calls": rows, "wallets": board}, indent=1))
    print(f"{len(rows)} sealed calls, {len(board)} wallets, {CALLS_USED} Coingecko calls", file=sys.stderr)


if __name__ == "__main__":
    main()
