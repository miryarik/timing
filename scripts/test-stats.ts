// Checks src/stats.ts on synthetic series with known answers. Usage: npm run test:stats
import assert from "node:assert/strict";
import { changePoints, forecast, recentDays, rng } from "../src/stats.ts";

const r = rng(42);
const noise = (sd: number) => (r() + r() + r() - 1.5) * sd * 2;
const days = (n: number, level: number, sd: number) => [...Array(n)].map(() => Math.max(0, level + noise(sd)));

// a clear step from 1h to 3h a day is found, at the right day, once
const step = [...days(14, 60, 30), ...days(14, 180, 30)];
const c = changePoints(step);
assert.equal(c.length, 1, `one change: ${JSON.stringify(c)}`);
assert.equal(c[0].index, 14);
assert.ok(Math.abs(c[0].before - 60) < 20 && Math.abs(c[0].after - 180) < 20 && c[0].p < 0.05);

// two changes, each reported against its neighbouring segments
const two = [...days(10, 30, 10), ...days(9, 150, 20), ...days(9, 60, 15)];
const t = changePoints(two);
assert.deepEqual(t.map((x) => x.index), [10, 19]);
assert.ok(Math.abs(t[0].after - t[1].before) < 1e-9, "shared middle segment");

// noise with a weekday rhythm rarely produces a change (permutation test at 5%)
let falsePositives = 0;
for (let k = 0; k < 200; k++) {
  const xs = [...Array(28)].map((_, d) => Math.max(0, 120 + (d % 7 >= 5 ? -40 : 10) + noise(45)));
  if (changePoints(xs, { seed: k + 1 }).length) falsePositives++;
}
assert.ok(falsePositives <= 14, `false positives: ${falsePositives}/200`);

// the forecast resamples days since the change: 600 done + 3 days of ~120 -> ~960
const f = forecast(600, recentDays(step, c).map((x) => x / 1.5), 3, 1000)!;
assert.ok(Math.abs(f.mid - 960) < 40 && f.low < f.mid && f.mid < f.high && f.chance < 0.5, JSON.stringify(f));
assert.equal(f.basis, 14);
assert.equal(forecast(0, [1, 2, 3], 2, 10), null, "too little history");

// same data, same answer
assert.deepEqual(changePoints(step), c);
console.log("stats tests passed");
