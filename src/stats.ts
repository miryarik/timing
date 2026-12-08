// Small, dependency-free statistics for daily habit series. Postgres supplies the
// series (minutes per completed day); these turn them into claims a person can trust:
//
//   changePoints  when a habit actually changed level ("study went from 1h to 3h a day
//                 around Dec 2"), found by binary segmentation and kept only if a
//                 permutation test says a split that good is unlikely by chance (p < 0.05)
//                 and the change is big enough to matter.
//   forecast      the likely range for the rest of the week, by resampling your own
//                 recent days (a bootstrap) instead of drawing one straight line.
//
// Randomness is seeded, so the same data always gives the same numbers on screen.

/** Deterministic PRNG (mulberry32), returns floats in [0, 1). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** The split of xs into [0, k) and [k, n) that explains the most variance: the
 *  between-segment sum of squares n1*n2/n * (mean1 - mean2)^2. */
function bestSplit(xs: number[], minSeg: number) {
  const n = xs.length;
  const pre = [0];
  for (const x of xs) pre.push(pre[pre.length - 1] + x);
  let best = { k: -1, gain: 0 };
  for (let k = minSeg; k <= n - minSeg; k++) {
    const m1 = pre[k] / k, m2 = (pre[n] - pre[k]) / (n - k);
    const gain = ((k * (n - k)) / n) * (m1 - m2) ** 2;
    if (gain > best.gain) best = { k, gain };
  }
  return best;
}

export interface Change {
  /** index of the first value after the change */
  index: number;
  before: number;
  after: number;
  /** permutation p-value */
  p: number;
}

/** Level shifts in a daily series. A change must last at least minSeg days on both
 *  sides (a week, so weekday rhythms can't fake one), be significant, and move the
 *  daily level by at least minDiff and by 25% of the larger level. */
export function changePoints(xs: number[], { minSeg = 7, minDiff = 15, perms = 499, alpha = 0.05, seed = 1, maxChanges = 2 } = {}): Change[] {
  const out: Change[] = [];
  const rand = rng(seed);
  const search = (lo: number, hi: number) => {
    if (out.length >= maxChanges || hi - lo < 2 * minSeg) return;
    const seg = xs.slice(lo, hi);
    const { k, gain } = bestSplit(seg, minSeg);
    if (k < 0) return;
    const before = mean(seg.slice(0, k)), after = mean(seg.slice(k));
    if (Math.abs(after - before) < Math.max(minDiff, 0.25 * Math.max(before, after))) return;
    // permutation test: how often does shuffled data split this well?
    const sh = [...seg];
    let hits = 0;
    for (let p = 0; p < perms; p++) {
      for (let i = sh.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [sh[i], sh[j]] = [sh[j], sh[i]]; }
      if (bestSplit(sh, minSeg).gain >= gain) hits++;
    }
    const pv = (hits + 1) / (perms + 1);
    if (pv >= alpha / (out.length + 1)) return;   // each further split must clear a stricter bar (Bonferroni)
    out.push({ index: lo + k, before, after, p: pv });
    search(lo + k, hi);    // the most recent part first: it matters most now
    search(lo, lo + k);
  };
  search(0, xs.length);
  // report each change against its neighbouring segments in the final split
  const cuts = out.sort((a, b) => a.index - b.index).map((c) => c.index);
  return out.map((c, i) => ({
    ...c,
    before: mean(xs.slice(i ? cuts[i - 1] : 0, c.index)),
    after: mean(xs.slice(c.index, cuts[i + 1] ?? xs.length)),
  }));
}

export interface Forecast {
  low: number; mid: number; high: number;
  /** chance of reaching the target */
  chance: number;
  /** how many past days the forecast resamples */
  basis: number;
}

/** Likely week total: done so far plus daysLeft days resampled from history (with
 *  replacement). low/high are the 10th and 90th percentiles. */
export function forecast(done: number, history: number[], daysLeft: number, target: number, { sims = 2000, seed = 7 } = {}): Forecast | null {
  if (history.length < 5) return null;
  const rand = rng(seed);
  const whole = Math.floor(daysLeft), frac = daysLeft - whole;
  const pick = () => history[Math.floor(rand() * history.length)];
  const totals: number[] = [];
  for (let s = 0; s < sims; s++) {
    let t = done;
    for (let d = 0; d < whole; d++) t += pick();
    if (frac > 0) t += frac * pick();
    totals.push(t);
  }
  totals.sort((a, b) => a - b);
  const q = (p: number) => totals[Math.min(totals.length - 1, Math.floor(p * totals.length))];
  return { low: q(0.1), mid: q(0.5), high: q(0.9), chance: totals.filter((t) => t >= target).length / sims, basis: history.length };
}

/** Days worth resampling for a forecast: since the last change in habit (if at least
 *  a week ago), otherwise the last 14 days. */
export function recentDays(xs: number[], changes: Change[]) {
  const last = changes[changes.length - 1];
  if (last && xs.length - last.index >= 7) return xs.slice(last.index);
  return xs.slice(-14);
}
