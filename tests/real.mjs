import * as E from '../docs/engine.js';
for (const u of process.argv.slice(2)) {
  try { const r = await E.check(u); console.log(u.split('/').slice(-3).join('/'), '|', r.tweet.readable, r.candidates, r.token && r.token.symbol, r.error || '', r.entry && [E.fmtPrice(r.entry), E.fmtX(r.peakX), E.fmtX(r.nowX), r.verdict, r.gapMin]); }
  catch (e) { console.log(u, 'ERR', e.message); }
}
