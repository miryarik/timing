// Adjustment advice. Postgres measures (windows, goals, limits, plan vs reality); this
// turns the measurements into concrete suggestions, each with
//   - the action, in plain words ("Start sleep 30 minutes earlier each night"),
//   - the evidence from the user's own data,
//   - the trade-off in time ("1h 30m more each morning, enough for study's ..."),
//   - how much data it rests on, so early guesses read as early guesses.
// Times of day are measured as offsets from the window they belong to (a bedtime of
// 03:12 is "+5h 12m after a 22:00 window"), so averages never break across midnight.

import type { Goal, Negative, PlanVsActual, WindowReport } from "./api";
import { addDays, fmtClockMinutes, fmtDuration, fmtPct, startOfDay, toMinutes } from "./time";

export type Confidence = "early" | "some" | "solid";
export interface Advice {
  id: string;
  title: string;
  why: string;
  impact?: string;
  /** rough time gained per week, used for ordering */
  weeklySeconds: number;
  /** a gradual schedule, e.g. tonight 03:00, tomorrow 02:30, ... */
  steps?: { when: string; what: string }[];
  basis: string;
  confidence: Confidence;
}

const STEP_MIN = 30;          // shift sleep by at most 30 minutes a night
const MIN_SHIFT = 15 * 60;    // smaller drifts are not worth advice
const CUTOFF_BEFORE = 30;     // wrap up disruptions this many minutes before a window

const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
};
const confidence = (n: number): Confidence => (n >= 7 ? "solid" : n >= 3 ? "some" : "early");
const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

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
    ? ` That alone would cover the ${fmtDuration(n.gap)} still missing for ${n.g.name} in ${days(d)}.`
    : ` Put toward ${n.g.name}, that's ${fmtDuration(perDay * 7)} of the ${fmtDuration(n.gap)} it still needs this week.`;
};

function nightLabel(k: number, now: Date) {
  if (k === 0) return "Tonight";
  if (k === 1) return "Tomorrow night";
  return addDays(startOfDay(now), k).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

export function buildAdvice({ windows, goals, negative, plan, now = new Date() }: {
  windows: WindowReport[]; goals: Goal[]; negative: Negative | null; plan: PlanVsActual | null; now?: Date;
}): Advice[] {
  const out: Advice[] = [];

  for (const w of windows) {
    const done = w.instances.filter((i) => i.status !== "no_data" && i.status !== "in_progress");
    if (!done.length) continue;
    const n = done.length;
    const basis = `Based on ${nights(n)} tracked`;

    if (w.kind === "avoid") {
      const broken = done.filter((i) => i.status === "broken");
      if (!broken.length) continue;
      const inside = broken.reduce((t, i) => t + i.in_seconds, 0);
      out.push({
        id: `avoid-${w.id}`,
        title: `Keep ${w.name} out of ${fmtClockMinutes(toMinutes(w.start_time))}–${fmtClockMinutes(toMinutes(w.end_time))}`,
        why: `It happened inside that window on ${broken.length} of ${nights(n)}, ${fmtDuration(inside / broken.length)} each time.`,
        impact: `Frees about ${fmtDuration((inside / n) * 7)} a week of that window.`,
        weeklySeconds: (inside / n) * 7,
        basis, confidence: confidence(n),
      });
      continue;
    }

    // --- when it starts and ends, relative to the window
    const ws = toMinutes(w.start_time), we = toMinutes(w.end_time);
    const startDrift = median(done.map((i) => i.start_drift ?? NaN));
    const endDrift = median(done.map((i) => i.end_drift ?? NaN));
    const morning = endDrift != null && endDrift > MIN_SHIFT ? endDrift : 0;
    const gain = morning
      ? `You'd be done by ${fmtClockMinutes(we)} instead of around ${fmtClockMinutes(we + morning / 60)}: ${fmtDuration(morning)} of your day back in daylight hours, when most of your plan happens.`
      : undefined;

    if (startDrift != null && startDrift > MIN_SHIFT) {
      const late = startDrift / 60, current = ws + late;
      const k = Math.ceil(late / STEP_MIN);
      // tonight if the window hasn't opened yet, else tomorrow
      const first = now.getHours() * 60 + now.getMinutes() < ws ? 0 : 1;
      const steps = Array.from({ length: k }, (_, j) => ({
        when: nightLabel(first + j, now),
        what: `${w.name} by ${fmtClockMinutes(Math.max(ws, current - STEP_MIN * (j + 1)))}`,
      }));
      out.push({
        id: `shift-${w.id}`,
        title: k === 1 ? `Start ${w.name} by ${fmtClockMinutes(ws)}` : `Start ${w.name} ${STEP_MIN} minutes earlier each night`,
        why: `${w.name} usually starts around ${fmtClockMinutes(current)}, ${fmtDuration(startDrift)} after your ${fmtClockMinutes(ws)} window opens.`
          + (k > 1 ? ` Moving ${STEP_MIN} minutes a night gets you there in ${nights(k)}, which is easier to keep than jumping straight to ${fmtClockMinutes(ws)}.` : ""),
        impact: gain,
        weeklySeconds: Math.max(morning * 7, 1),
        steps: k > 1 ? steps : undefined,
        basis, confidence: confidence(n),
      });
    } else if (morning) {
      out.push({
        id: `end-${w.id}`,
        title: `End ${w.name} by ${fmtClockMinutes(we)}`,
        why: `${w.name} starts on time but usually runs until around ${fmtClockMinutes(we + morning / 60)}.`,
        impact: gain,
        weeklySeconds: morning * 7,
        basis, confidence: confidence(n),
      });
    }

    // --- what takes over the window
    const by = new Map<string, { name: string; seconds: number; nights: number; ids: Set<string> }>();
    done.forEach((i) => i.intrusions.forEach((x) => {
      const key = String(x.category_id);
      const cur = by.get(key) ?? { name: x.name ?? "Uncategorized", seconds: 0, nights: 0, ids: new Set() };
      cur.seconds += x.seconds; cur.nights += 1; cur.ids.add(i.day); by.set(key, cur);
    }));
    const top = [...by.values()].sort((a, b) => b.seconds - a.seconds)[0];
    if (top && top.seconds >= 30 * 60) {
      const cutoff = ws - CUTOFF_BEFORE;
      let effect = "";
      const withIt = done.filter((i) => top.ids.has(i.day)), without = done.filter((i) => !top.ids.has(i.day));
      if (withIt.length >= 3 && without.length >= 3) {
        const a = median(withIt.map((i) => i.start_drift ?? NaN)), b = median(without.map((i) => i.start_drift ?? NaN));
        if (a != null && b != null && a - b >= MIN_SHIFT) effect = ` On those nights ${w.name} started ${fmtDuration(a - b)} later than on the others.`;
      }
      out.push({
        id: `cutoff-${w.id}`,
        title: `Wrap up ${top.name} by ${fmtClockMinutes(cutoff)}`,
        why: `${top.name} ran into your ${w.name} window on ${top.nights} of ${nights(n)}, ${fmtDuration(top.seconds)} in all.` + effect,
        impact: `Gives back about ${fmtDuration(top.seconds / top.nights)} of ${w.name} time on those nights.`,
        weeklySeconds: (top.seconds / n) * 7,
        basis, confidence: confidence(n),
      });
    }
  }

  // --- daily limits (last 7 days)
  for (const c of negative?.by_category ?? []) {
    if (!c.over_limit_seconds || !c.daily_limit_minutes) continue;
    out.push({
      id: `limit-${c.category_id}`,
      title: `Keep ${c.name} to ${fmtDuration(c.daily_limit_minutes * 60)} a day`,
      why: `It went ${fmtDuration(c.over_limit_seconds)} past its limit in the last 7 days (on ${days(c.days)}).`,
      impact: `That's ${fmtDuration(c.over_limit_seconds)} a week back.` + toward(goals, c.over_limit_seconds / 7),
      weeklySeconds: c.over_limit_seconds,
      basis: `Based on the last 7 days`, confidence: confidence(c.days),
    });
  }

  // --- weekly targets
  for (const g of goals) {
    const gap = g.target_seconds - g.done_seconds;
    if (gap <= 0 || g.projected_seconds >= g.target_seconds || g.week_elapsed < 1 / 7) continue;
    const daysLeft = Math.max(1, Math.ceil((1 - g.week_elapsed) * 7));
    const perDay = gap / daysLeft;
    const realistic = 8 * 3600;
    out.push({
      id: `target-${g.category_id}`,
      title: `${g.name}: ${fmtDuration(perDay)} a day to reach this week's ${fmtDuration(g.target_seconds)}`,
      why: `You've done ${fmtDuration(g.done_seconds)} so far; at this pace the week ends at about ${fmtDuration(g.projected_seconds)}.`
        + (perDay > realistic ? ` More than 8 hours a day is hard to keep up. A target of about ${fmtDuration(Math.ceil((g.done_seconds + daysLeft * 4 * 3600) / 3600) * 3600)} would be reachable at 4 hours a day.` : ""),
      weeklySeconds: gap,
      basis: `Based on this week so far`, confidence: g.week_elapsed >= 3 / 7 ? "solid" : "some",
    });
  }

  // --- planned blocks that get taken over
  if (plan) {
    const windowed = new Set(windows.filter((w) => w.kind === "within").map((w) => w.category_id));
    for (const c of plan.by_category) {
      if (windowed.has(c.category_id)) continue;   // timing advice above covers these
      if (c.planned_seconds < 3600 || c.kept_seconds / c.planned_seconds >= 0.5) continue;
      const takers = new Map<string, number>();
      plan.blocks.filter((b) => b.category_id === c.category_id).forEach((b) =>
        b.replaced_by.forEach((r) => takers.set(r.name ?? "Uncategorized", (takers.get(r.name ?? "Uncategorized") ?? 0) + r.seconds)));
      const [taker, secs] = [...takers.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
      const n = new Set(plan.blocks.filter((b) => b.category_id === c.category_id && b.elapsed_seconds > 0).map((b) => b.day)).size;
      out.push({
        id: `plan-${c.category_id}`,
        title: `Protect your ${c.name} blocks`,
        why: `You spent ${fmtPct(c.kept_seconds / c.planned_seconds)} of the time planned for ${c.name} on it`
          + (taker ? `; ${taker} took ${fmtDuration(secs!)} of it.` : "; most of it went untracked."),
        impact: `Keeping them would add ${fmtDuration(c.planned_seconds - c.kept_seconds)} of ${c.name}.`,
        weeklySeconds: c.planned_seconds - c.kept_seconds,
        basis: `Based on ${days(n)} of your plan`, confidence: confidence(n),
      });
    }
  }

  return out.sort((a, b) => b.weeklySeconds - a.weeklySeconds);
}
