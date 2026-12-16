// Offline unit tests: parsing, token detection, pool choice, formatting. No network.
import assert from 'node:assert/strict';
import { findCandidates, parseTweetUrl, pickPools, ownPools, tweetTime, verdict, fmtPrice, fmtX } from '../docs/engine.js';
import { buildMemo } from '../docs/seal.js';

assert.deepEqual(parseTweetUrl('https://x.com/AlexyzOne/status/2129253194245058755?s=20'), { handle: 'AlexyzOne', id: '2129253194245058755' });
assert.deepEqual(parseTweetUrl('https://twitter.com/a_b/statuses/123456789012'), { handle: 'a_b', id: '123456789012' });
assert.equal(parseTweetUrl('https://example.com'), null);
assert.equal(Math.round(tweetTime('2129253194245058755')), 1796488496);

const c = findCandidates('aping $WIF and $usdc, CA: 4M1tpKSat8qWnJk6pskUBciw4PBvXt4gNMc36NV8pump https://pump.fun/coin/x');
assert.deepEqual(c.addrs, ['4M1tpKSat8qWnJk6pskUBciw4PBvXt4gNMc36NV8pump']);
assert.deepEqual(c.tags, ['WIF']);

const curve = { address: 'curve', liquidity: 0, created: 100 };
const amm = { address: 'amm', liquidity: 5e5, created: 500 };
assert.deepEqual(pickPools({ pools: [amm, curve] }, 200), { first: curve, then: amm });
assert.deepEqual(pickPools({ pools: [amm, curve] }, 900), { first: amm, then: null });
// Graduated pump.fun token: the curve's stale liquidity is higher, but trades after graduation are on the AMM.
const pf = { address: 'pf', dex: 'pump-fun', liquidity: 8508, created: 100 };
const ps = { address: 'ps', dex: 'pumpswap', liquidity: 2657, created: 500 };
assert.deepEqual(pickPools({ pools: [pf, ps] }, 900), { first: ps, then: null });
assert.deepEqual(pickPools({ pools: [pf, ps] }, 300), { first: pf, then: ps });

// A token that is the quote side of a deeper pool (SOL in MONERO / SOL) must be priced from its own pools.
const sol = 'So11111111111111111111111111111111111111112';
const quoteSide = { address: 'monero-sol', base: 'AXyG', liquidity: 1.5e9 };
const ownSide = { address: 'sol-usdc', base: sol, liquidity: 1.3e7 };
assert.deepEqual(ownPools([quoteSide, ownSide], sol), [ownSide]);

assert.equal(verdict({ peakX: 1.9, nowX: 0.15, lowX: 0.1 }), 'Pumped, then dumped');
assert.equal(verdict({ peakX: 1.0, nowX: 0.04, lowX: 0.04 }), 'Straight down from the call');
assert.equal(verdict({ peakX: 3, nowX: 2.5, lowX: 1 }), 'It ran');
assert.equal(fmtPrice(0.000001643), '$0.000001643');
assert.equal(fmtX(1.234), '1.23x');

const memo = buildMemo({ mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', price: 0.18938346368, at: 1796700000 }, 'long | term');
assert.equal(memo, 'calledit:v1|JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN|0.18938346|1796700000|long   term');
console.log('engine + seal: all tests pass');
