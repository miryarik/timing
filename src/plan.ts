// Suggests a weekly plan from the user's goals:
//   1. every "should happen" time window becomes a block on each day (e.g. Sleep 22:00-07:00);
//   2. each weekly target is split into sessions of the user's usual length and placed
//      in free time, preferring the hours they already tend to do that activity
//      (falling back to ordinary daytime hours), weekdays first.
// The week is a ring of 15-minute slots, so blocks may cross midnight and Sunday night
// runs into Monday morning. Blocks the user made themselves are kept and worked around.

import type { Category, CategoryProfile, NewBlock, PlanBlock, TimeWindow } from "./api";
import { toHHMM, toMinutes } from "./time";

const SLOT = 15;
const WEEK = (7 * 1440) / SLOT;
const GAP = 1;                      // one free slot (15 min) between blocks
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 7];
const EARLIEST = 6 * 60, LATEST_END = 23 * 60 + 30;

export interface PlanSuggestion {
  blocks: NewBlock[];
  /** target time that did not fit anywhere */
  unplaced: { category_id: number; name: string; minutes: number }[];
}

const len = (start: number, end: number) => (end > start ? end - start : end + 1440 - start);
const slotOf = (dow: number, min: number) => (((dow - 1) * 1440 + min) / SLOT) % WEEK;

class Week {
  busy = new Array<boolean>(WEEK).fill(false);
  private range(dow: number, start: number, minutes: number) {
    const a = Math.floor(slotOf(dow, start)), n = Math.ceil(minutes / SLOT);
    return Array.from({ length: n }, (_, k) => (a + k) % WEEK);
  }
  free(dow: number, start: number, minutes: number, gap = 0) {
    const a = Math.floor(slotOf(dow, start));
    for (let k = -gap; k < Math.ceil(minutes / SLOT) + gap; k++) if (this.busy[(a + k + WEEK) % WEEK]) return false;
    return true;
  }
  take(dow: number, start: number, minutes: number) { this.range(dow, start, minutes).forEach((s) => (this.busy[s] = true)); }
}

/** How much the user likes each hour for this activity, 0..1. Without history, plain daytime. */
function hourPreference(profile: CategoryProfile | undefined): number[] {
  const base = Array.from({ length: 24 }, (_, h) => (h >= 9 && h < 12) || (h >= 14 && h < 18) ? 1 : h >= 7 && h < 21 ? 0.5 : 0.1);
  const secs = new Array(24).fill(0);
  profile?.hours.forEach((x) => (secs[x.hour] = x.seconds));
  const max = Math.max(...secs);
  if (max <= 0) return base;
  return base.map((b, h) => 0.35 * b + 0.65 * (secs[h] / max));
}

export function suggestPlan({ categories, windows, profiles, existing }: {
  categories: Category[]; windows: TimeWindow[]; profiles: CategoryProfile[]; existing: PlanBlock[];
}): PlanSuggestion {
  const week = new Week();
  const manual = existing.filter((b) => b.source === "manual");
  manual.forEach((b) => week.take(b.dow, toMinutes(b.start_time), len(toMinutes(b.start_time), toMinutes(b.end_time))));
  const active = new Map(categories.filter((c) => !c.archived).map((c) => [c.id, c]));
  const blocks: NewBlock[] = [];
  const unplaced: PlanSuggestion["unplaced"] = [];

  // 1. windows that say when something should happen
  const windowed = new Set<number>();
  for (const w of windows) {
    if (w.kind !== "within" || !active.has(w.category_id)) continue;
    windowed.add(w.category_id);
    const s = toMinutes(w.start_time), m = len(s, toMinutes(w.end_time));
    for (const dow of DAY_ORDER) {
      if (!week.free(dow, s, m)) continue; // the user planned something else there
      week.take(dow, s, m);
      blocks.push({ categoryId: w.category_id, dow, startTime: w.start_time, endTime: w.end_time });
    }
  }

  // 2. weekly targets, biggest first so they get the best hours
  const targets = [...active.values()]
    .filter((c) => (c.weekly_target_minutes ?? 0) > 0 && !windowed.has(c.id))
    .sort((a, b) => b.weekly_target_minutes! - a.weekly_target_minutes!);
  for (const c of targets) {
    const own = manual.filter((b) => b.category_id === c.id)
      .reduce((t, b) => t + len(toMinutes(b.start_time), toMinutes(b.end_time)), 0);
    let remaining = c.weekly_target_minutes! - own;
    if (remaining <= 0) continue;
    const profile = profiles.find((p) => p.category_id === c.id);
    const usual = profile?.median_session_seconds ? profile.median_session_seconds / 60 : 60;
    const session = Math.min(120, Math.max(30, Math.round(usual / SLOT) * SLOT));
    const pref = hourPreference(profile);

    let day = 0, misses = 0;
    while (remaining > 0 && misses < 7) {
      const minutes = Math.min(session, Math.ceil(remaining / SLOT) * SLOT);
      const dow = DAY_ORDER[day % 7];
      day++;
      let best: { start: number; score: number } | null = null;
      for (let start = EARLIEST; start + minutes <= LATEST_END; start += SLOT) {
        if (!week.free(dow, start, minutes, GAP)) continue;
        let score = 0;
        for (let t = start; t < start + minutes; t += 60) score += pref[Math.floor(t / 60) % 24];
        score /= Math.ceil(minutes / 60);
        if (!best || score > best.score + 1e-9) best = { start, score };
      }
      if (!best) { misses++; continue; }
      misses = 0;
      week.take(dow, best.start, minutes);
      blocks.push({ categoryId: c.id, dow, startTime: toHHMM(best.start), endTime: toHHMM(best.start + minutes) });
      remaining -= minutes;
    }
    if (remaining > 0) unplaced.push({ category_id: c.id, name: c.name, minutes: remaining });
  }
  return { blocks, unplaced };
}
