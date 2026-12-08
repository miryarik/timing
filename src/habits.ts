// Habit statistics on top of analytics.trends: per activity, the daily series since the
// user started tracking, any real change in its level (stats.changePoints), and the
// likely end of the week for weekly goals (stats.forecast).

import type { Goal, Trend } from "./api";
import { changePoints, forecast, recentDays, type Change, type Forecast } from "./stats";

export interface Habit {
  category_id: number | null;
  days: string[];
  /** minutes per completed day since tracking began */
  minutes: number[];
  changes: Change[];
  /** the most recent change, with the day it took effect */
  last: (Change & { day: string }) | null;
  /** average minutes a day since the last change (or over the whole series) */
  level: number;
}

const MIN_DAYS = 14;

/** First day anything was tracked; days before it are "not using the app yet", not zeros. */
export function trackedFrom(trends: Trend[]) {
  const days = trends.flatMap((t) => t.series.filter((s) => s.minutes > 0).map((s) => s.day)).sort();
  return days[0] ?? null;
}

export function habits(trends: Trend[]): Map<number | null, Habit> {
  const from = trackedFrom(trends);
  const out = new Map<number | null, Habit>();
  for (const t of trends) {
    const kept = from ? t.series.filter((s) => s.day >= from) : [];
    const minutes = kept.map((s) => s.minutes);
    const changes = minutes.length >= MIN_DAYS ? changePoints(minutes, { seed: (t.category_id ?? 0) + 1 }) : [];
    const lastC = changes[changes.length - 1];
    const recent = lastC ? minutes.slice(lastC.index) : minutes;
    out.set(t.category_id, {
      category_id: t.category_id, days: kept.map((s) => s.day), minutes, changes,
      last: lastC ? { ...lastC, day: kept[lastC.index].day } : null,
      level: recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length),
    });
  }
  return out;
}

export const enoughDays = (h: Habit | undefined) => !!h && h.minutes.length >= MIN_DAYS;

/** Likely total for a weekly goal by Sunday, in seconds. */
export function weekForecast(g: Goal, h: Habit | undefined): Forecast | null {
  if (!h || h.minutes.length < 5) return null;
  const f = forecast(g.done_seconds / 60, recentDays(h.minutes, h.changes), (1 - g.week_elapsed) * 7, g.target_seconds / 60, { seed: g.category_id });
  return f && { ...f, low: f.low * 60, mid: f.mid * 60, high: f.high * 60 };
}

export const dayLabel = (day: string) => new Date(day + "T00:00").toLocaleDateString([], { month: "short", day: "numeric" });
