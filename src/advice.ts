// Adjustment advice. Postgres measures (set times, goals, limits, plan vs reality); this
// turns the measurements into concrete suggestions. Each one has
//   - the action, in plain words ("Start sleep 30 minutes earlier each night"),
//   - a headline gain ("4h 40m of your morning back") and a picture of the change (visual),
//   - the evidence from the user's own data (why, impact), shown on request,
//   - how much data it rests on, so early guesses read as early guesses.
// Times of day are measured as offsets from the set time they belong to (a bedtime of
// 03:12 is "+5h 12m after a 22:00 start"), so averages never break across midnight.

import type { Goal, Negative, PlanVsActual, Regularity, Slot, Trend, WindowReport } from "./api";
import { habits, weekForecast } from "./habits";
import { addDays, fmtClockMinutes, fmtDuration, fmtPct, startOfDay, toMinutes } from "./time";

export type Confidence = "early" | "some" | "solid";

/** Minutes of the day; the end may be past 1440 for spans that cross midnight. */
export type Span = [number, number];
export type Visual =
  /** where it happens now vs where it should; optional night-by-night steps (bedtimes) */
  | { kind: "shift"; slot: Slot; now: Span; goal: Span; steps?: { label: string; at: number }[] }
  /** something running into a set time, and the suggested cut-off */
  | { kind: "cutoff"; slot: Slot; window: Span; other: { slot: Slot | null; name: string }; otherSpan: Span; cutoff: number }
  /** time spent inside a set time where it shouldn't be */
  | { kind: "avoid"; slot: Slot; window: Span; inside: number }
  /** a daily max and how far past it the average over-day goes */
  | { kind: "limit"; slot: Slot | null; used: number; max: number }
  /** a weekly goal: done so far, and what's left split over the remaining days */
  | { kind: "target"; slot: Slot; done: number; target: number; daysLeft: number }
  /** planned time: kept, taken by other activities, not logged */
  | { kind: "split"; slot: Slot; planned: number; kept: number; takers: { name: string; slot: Slot | null; seconds: number }[] };

export interface Advice {
  id: string;
  title: string;
  /** headline number: time gained, or (need) time still required */
  gain: { value: string; label: string; need?: boolean };
  visual: Visual;
  why: string;
  impact?: string;
  /** rough time gained per week, used for ordering */
  weeklySeconds: number;
  basis: string;
  confidence: Confidence;
}

const STEP_MIN = 30;          // shift sleep by at most 30 minutes a night
const MIN_SHIFT = 15 * 60;    // smaller drifts are not worth advice
const CUTOFF_BEFORE = 30;     // wrap up disruptions this many minutes before a set time

const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
};
const confidence = (n: number): Confidence => (n >= 7 ? "solid" : n >= 3 ? "some" : "early");
const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const span = (start: string, end: string): Span => { const s = toMinutes(start), e = toMinutes(end); return [s, e > s ? e : e + 1440]; };

/** Goal furthest behind its target, used to say where freed time could go. */
function neediestGoal(goals: Goal[]) {
  return goals
    .map((g) => ({ g, gap: g.target_seconds - g.done_seconds }))
    .filter((x) => x.gap > 0 && x.g.projected_seconds < x.g.target_seconds)
    .sort((a, b) => b.gap - a.gap)[0];
}
const toward = (goals: Goal[], perDay: number) => {
  const n = neediestGoal(goals);
  if (!n || perDay <= 0) return "";
  const d = Math.ceil(n.gap / perDay);
  return d <= 7
    ? `That alone would cover the ${fmtDuration(n.gap)} still missing for ${n.g.name} in ${days(d)}.`
    : `Put toward ${n.g.name}, that's ${fmtDuration(perDay * 7)} of the ${fmtDuration(n.gap)} it still needs this week.`;
};

function nightLabel(k: number, now: Date) {
  if (k === 0) return "Tonight";
  if (k === 1) return "Tomorrow";
  return addDays(startOfDay(now), k).toLocaleDateString([], { weekday: "short" });
}

export function buildAdvice({ windows, goals, negative, plan, trends = [], regularity = [], now = new Date() }: {
  windows: WindowReport[]; goals: Goal[]; negative: Negative | null; plan: PlanVsActual | null;
  trends?: Trend[]; regularity?: Regularity[]; now?: Date;
}): Advice[] {
  const out: Advice[] = [];
  const hs = habits(trends);

  for (const w of windows) {
    const done = w.instances.filter((i) => i.status !== "no_data" && i.status !== "in_progress");
    if (!done.length) continue;
    const n = done.length;
    const basis = `Based on ${nights(n)} tracked`;
    const win = span(w.start_time, w.end_time);

    if (w.kind === "avoid") {
      const broken = done.filter((i) => i.status === "broken");
      if (!broken.length) continue;
      const inside = broken.reduce((t, i) => t + i.in_seconds, 0);
      out.push({
        id: `avoid-${w.id}`,
        title: `Keep ${w.name} out of ${fmtClockMinutes(win[0])}–${fmtClockMinutes(win[1])}`,
        gain: { value: fmtDuration((inside / n) * 7), label: "a week back" },
        visual: { kind: "avoid", slot: w.color_slot, window: win, inside: inside / broken.length },
        why: `It happened inside that time on ${broken.length} of ${nights(n)}, ${fmtDuration(inside / broken.length)} each time.`,
        weeklySeconds: (inside / n) * 7,
        basis, confidence: confidence(n),
      });
      continue;
    }

    // --- when it starts and ends, relative to the set time
    const startDrift = median(done.map((i) => i.start_drift ?? NaN));
    const endDrift = median(done.map((i) => i.end_drift ?? NaN));
    const morning = endDrift != null && endDrift > MIN_SHIFT ? endDrift : 0;
    const nowSpan: Span = [win[0] + (startDrift ?? 0) / 60, win[1] + (endDrift ?? 0) / 60];
    const gainText = morning
      ? `You'd be done by ${fmtClockMinutes(win[1])} instead of around ${fmtClockMinutes(nowSpan[1])}: ${fmtDuration(morning)} of your day back in daylight hours, when most of your plan happens.`
      : undefined;

    if (startDrift != null && startDrift > MIN_SHIFT) {
      const k = Math.ceil(startDrift / 60 / STEP_MIN);
      const first = now.getHours() * 60 + now.getMinutes() < win[0] ? 0 : 1;   // tonight if it hasn't started yet
      const steps = Array.from({ length: k }, (_, j) => ({ label: nightLabel(first + j, now), at: Math.max(win[0], nowSpan[0] - STEP_MIN * (j + 1)) }));
      out.push({
        id: `shift-${w.id}`,
        title: k === 1 ? `Start ${w.name} by ${fmtClockMinutes(win[0])}` : `Start ${w.name} ${STEP_MIN} minutes earlier each night`,
        gain: morning ? { value: fmtDuration(morning), label: "of your morning back" } : { value: fmtDuration(startDrift), label: "earlier to bed" },
        visual: { kind: "shift", slot: w.color_slot, now: nowSpan, goal: win, steps: k > 1 ? steps : undefined },
        why: `${w.name} usually starts around ${fmtClockMinutes(nowSpan[0])}, ${fmtDuration(startDrift)} after your set time of ${fmtClockMinutes(win[0])}.`
          + (k > 1 ? ` Moving ${STEP_MIN} minutes a night gets you there in ${nights(k)}, which is easier to keep than jumping straight to ${fmtClockMinutes(win[0])}.` : ""),
        impact: gainText,
        weeklySeconds: Math.max(morning * 7, 1),
        basis, confidence: confidence(n),
      });
    } else if (morning) {
      out.push({
        id: `end-${w.id}`,
        title: `End ${w.name} by ${fmtClockMinutes(win[1])}`,
        gain: { value: fmtDuration(morning), label: "of your morning back" },
        visual: { kind: "shift", slot: w.color_slot, now: nowSpan, goal: win },
        why: `${w.name} starts on time but usually runs until around ${fmtClockMinutes(nowSpan[1])}.`,
        impact: gainText,
        weeklySeconds: morning * 7,
        basis, confidence: confidence(n),
      });
    }

    // --- what takes over the set time
    const by = new Map<string, { name: string; slot: Slot | null; id: number | null; seconds: number; nights: number; days: Set<string> }>();
    done.forEach((i) => i.intrusions.forEach((x) => {
      const key = String(x.category_id);
      const cur = by.get(key) ?? { name: x.name ?? "No activity", slot: x.category_id == null ? null : x.color_slot, id: x.category_id, seconds: 0, nights: 0, days: new Set<string>() };
      cur.seconds += x.seconds; cur.nights += 1; cur.days.add(i.day); by.set(key, cur);
    }));
    const top = [...by.values()].sort((a, b) => b.seconds - a.seconds)[0];
    if (top && top.seconds >= 30 * 60) {
      const cutoff = win[0] - CUTOFF_BEFORE;
      // when it usually runs, as offsets from the start of the set time
      const runs = done.flatMap((i) => i.spans.filter((sp) => !sp.own && sp.category_id === top.id).map((sp) => {
        const base = Date.parse(i.start);
        return [(Date.parse(sp.start) - base) / 60e3, (Date.parse(sp.end) - base) / 60e3] as Span;
      }));
      const otherSpan: Span = [win[0] + (median(runs.map((x) => x[0])) ?? -60), win[0] + (median(runs.map((x) => x[1])) ?? 60)];
      let effect = "";
      const withIt = done.filter((i) => top.days.has(i.day)), without = done.filter((i) => !top.days.has(i.day));
      if (withIt.length >= 3 && without.length >= 3) {
        const a = median(withIt.map((i) => i.start_drift ?? NaN)), b = median(without.map((i) => i.start_drift ?? NaN));
        if (a != null && b != null && a - b >= MIN_SHIFT) effect = ` On those nights ${w.name} started ${fmtDuration(a - b)} later than on the others.`;
      }
      out.push({
        id: `cutoff-${w.id}`,
        title: `Wrap up ${top.name} by ${fmtClockMinutes(cutoff)}`,
        gain: { value: fmtDuration(top.seconds / top.nights), label: `of ${w.name} back on those nights` },
        visual: { kind: "cutoff", slot: w.color_slot, window: win, other: { slot: top.slot, name: top.name }, otherSpan, cutoff },
        why: `${top.name} ran into your ${w.name} time on ${top.nights} of ${nights(n)}, ${fmtDuration(top.seconds)} in all.` + effect,
        weeklySeconds: (top.seconds / n) * 7,
        basis, confidence: confidence(n),
      });
    }
  }

  // --- daily max (last 7 days)
  for (const c of negative?.by_category ?? []) {
    if (!c.over_limit_seconds || !c.daily_limit_minutes) continue;
    const max = c.daily_limit_minutes * 60;
    const each = c.over_limit_seconds / Math.max(1, c.days);
    out.push({
      id: `limit-${c.category_id}`,
      title: `Keep ${c.name} to ${fmtDuration(max)} a day`,
      gain: { value: fmtDuration(c.over_limit_seconds), label: "a week back" },
      visual: { kind: "limit", slot: c.category_id == null ? null : c.color_slot, used: max + each, max },
      why: `It went ${fmtDuration(c.over_limit_seconds)} past its daily max in the last 7 days (on ${days(c.days)}), about ${fmtDuration(each)} over each time.`,
      impact: toward(goals, c.over_limit_seconds / 7) || undefined,
      weeklySeconds: c.over_limit_seconds,
      basis: `Based on the last 7 days`, confidence: confidence(c.days),
    });
  }

  // --- weekly goals: only when the forecast says the goal is more likely missed than not
  for (const g of goals) {
    const gap = g.target_seconds - g.done_seconds;
    if (gap <= 0 || g.week_elapsed < 1 / 7) continue;
    const f = weekForecast(g, hs.get(g.category_id));
    if (f ? f.chance >= 0.6 : g.projected_seconds >= g.target_seconds) continue;
    const daysLeft = Math.max(1, Math.ceil((1 - g.week_elapsed) * 7));
    const perDay = gap / daysLeft;
    out.push({
      id: `target-${g.category_id}`,
      title: `${fmtDuration(perDay)} of ${g.name} a day to reach ${fmtDuration(g.target_seconds)} this week`,
      gain: { value: fmtDuration(perDay), label: `a day for ${days(daysLeft)}`, need: true },
      visual: { kind: "target", slot: g.color_slot, done: g.done_seconds, target: g.target_seconds, daysLeft },
      why: (f
        ? `You've done ${fmtDuration(g.done_seconds)} so far. Days like your recent ones would end the week at ${fmtDuration(f.low)}–${fmtDuration(f.high)}, a ${fmtPct(f.chance)} chance of the goal.`
        : `You've done ${fmtDuration(g.done_seconds)} so far; at this pace the week ends at about ${fmtDuration(g.projected_seconds)}.`)
        + (perDay > 8 * 3600 ? ` More than 8 hours a day is hard to keep up. A goal of about ${fmtDuration(Math.ceil((g.done_seconds + daysLeft * 4 * 3600) / 3600) * 3600)} would be reachable at 4 hours a day.` : ""),
      weeklySeconds: gap,
      basis: f ? `Based on your last ${days(f.basis)}` : `Based on this week so far`,
      confidence: f ? confidence(f.basis) : g.week_elapsed >= 3 / 7 ? "solid" : "some",
    });
  }

  // --- social jetlag: weekend nights far from weekday nights
  for (const x of regularity) {
    const jl = x.social_jetlag_minutes;
    if (jl == null || x.mid_work == null || x.mid_free == null || x.n_free < 2 || x.n_work < 3 || Math.abs(jl) < 60) continue;
    const half = (x.median_seconds ?? 8 * 3600) / 120;
    const at = (mid: number): Span => [720 + mid - half, 720 + mid + half];
    out.push({
      id: `jetlag-${x.category_id}`,
      title: `Keep weekend ${x.name} within an hour of weekdays`,
      gain: { value: fmtDuration(Math.abs(jl) * 60 - 3600), label: "less weekend jetlag" },
      visual: { kind: "shift", slot: x.color_slot, now: at(x.mid_free), goal: at(x.mid_work) },
      why: `On Friday and Saturday nights your ${x.name} is centred ${fmtDuration(Math.abs(jl) * 60)} ${jl > 0 ? "later" : "earlier"} than before work days. `
        + `Shifting back and forth every week works like jetlag; sleep researchers link it to tiredness early in the week.`,
      weeklySeconds: Math.abs(jl) * 60 * 2,
      basis: `Based on ${x.n_work + x.n_free} nights`, confidence: confidence(Math.min(x.n_free * 3, x.n_work)),
    });
  }

  // --- planned blocks that get taken over
  if (plan) {
    const windowed = new Set(windows.filter((w) => w.kind === "within").map((w) => w.category_id));
    for (const c of plan.by_category) {
      if (windowed.has(c.category_id)) continue;   // the timing advice above covers these
      if (c.planned_seconds < 3600 || c.kept_seconds / c.planned_seconds >= 0.5) continue;
      const takers = new Map<string, { name: string; slot: Slot | null; seconds: number }>();
      plan.blocks.filter((b) => b.category_id === c.category_id).forEach((b) => b.replaced_by.forEach((r) => {
        const k = String(r.category_id);
        const cur = takers.get(k) ?? { name: r.name ?? "No activity", slot: r.category_id == null ? null : r.color_slot, seconds: 0 };
        cur.seconds += r.seconds; takers.set(k, cur);
      }));
      const list = [...takers.values()].sort((a, b) => b.seconds - a.seconds);
      if (!list.length || list[0].seconds < 1800) continue;   // unlogged time is a logging gap, not a broken plan
      const n = new Set(plan.blocks.filter((b) => b.category_id === c.category_id && b.elapsed_seconds > 0).map((b) => b.day)).size;
      out.push({
        id: `plan-${c.category_id}`,
        title: `Protect your ${c.name} blocks`,
        gain: { value: fmtDuration(c.planned_seconds - c.kept_seconds), label: `more ${c.name}` },
        visual: { kind: "split", slot: c.color_slot, planned: c.planned_seconds, kept: c.kept_seconds, takers: list.slice(0, 3) },
        why: `You spent ${fmtPct(c.kept_seconds / c.planned_seconds)} of the time planned for ${c.name} on it; ${list[0].name} took ${fmtDuration(list[0].seconds)} of it.`,
        weeklySeconds: c.planned_seconds - c.kept_seconds,
        basis: `Based on ${days(n)} of your plan`, confidence: confidence(n),
      });
    }
  }

  return out.sort((a, b) => b.weeklySeconds - a.weeklySeconds);
}
