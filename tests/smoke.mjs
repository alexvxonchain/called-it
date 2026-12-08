import * as E from '../docs/engine.js';
const r = await E.buildReceipt('5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9', 1796488495);
console.log({...r, chart: r.chart.length}, E.verdict(r));
const r2 = await E.buildReceipt('5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9', 1796488495 - 86400*60);
console.log({...r2, chart: r2.chart.length}, E.verdict(r2));
console.log(await E.resolveTicker('JUP'));
console.log(E.findCandidates('aping $WIF and 7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr here https://pump.fun/coin/xyz'));
