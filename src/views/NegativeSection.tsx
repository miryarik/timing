import type { ReactNode } from "react";
import { Flag } from "lucide-react";
import type { Negative } from "../api";
import { Heatmap, Legend, StackedDays, type Series } from "../charts/charts";
import { Dot, EmptyNote, Panel } from "../shared";
import { daysIn, fmtDuration, fmtHour, fmtPct, fmtTime } from "../time";
import { Delta } from "./Breakdown";
import { FindingTiles, type Finding } from "./Patterns";
import { changePoints } from "../stats";
import { dayLabel } from "../habits";

const DOW = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// Pattern thresholds: a pattern is only stated when it is big enough to matter
// and backed by enough data; otherwise it stays quiet rather than guess.
const MIN_SESSIONS = 8;     // start-time effect needs this many sessions
const MIN_CORR = 0.4;       // |r| for "starts later -> runs over more"
const MIN_TRIGGER_N = 3;    // occurrences before calling something a trigger
const MIN_TRIGGER_SHARE = 0.25;
const MIN_DAYS_EACH = 3;    // negative and clean days needed for the goal comparison
const MIN_GOAL_DIFF = 15 * 60;

/** Seconds after noon (how the SQL measures start time) -> clock time in the user's format. */
function clockFromNoonOffset(offset: number) {
  const s = Math.round((offset + 43200) / 60) * 60 % 86400;
  return fmtTime(new Date(2000, 0, 1, Math.floor(s / 3600), Math.floor((s % 3600) / 60)));
}

export function negativePatterns(n: Negative, days: string[] = [], trackedFrom: string | null = null): Finding[] {
  const out: Finding[] = [];
  const nm = (s: string | null) => s ?? "No activity";

  for (const e of n.start_effect) {
    if (e.r == null || e.n < MIN_SESSIONS || Math.abs(e.r) < MIN_CORR) continue;
    const late = e.late_excess ?? 0, early = e.early_excess ?? 0;
    if (Math.abs(late - early) < 10 * 60) continue;
    const when = clockFromNoonOffset(e.median_offset);
    out.push(e.r > 0
      ? { key: `start-${e.category_id}`, tone: "bad", value: `${fmtDuration(late)} over`, label: `when ${nm(e.name)} starts after ${when}`,
          detail: `Started earlier, it went ${fmtDuration(early)} over its daily max on average (from ${e.n} sessions).` }
      : { key: `start-${e.category_id}`, tone: "bad", value: `${fmtDuration(early)} over`, label: `when ${nm(e.name)} starts before ${when}`,
          detail: `Started later, it went ${fmtDuration(late)} over on average (from ${e.n} sessions).` });
  }

  const t = n.triggers[0];
  if (t && t.n >= MIN_TRIGGER_N && t.share >= MIN_TRIGGER_SHARE) {
    out.push({ key: "trigger", tone: "warn", value: fmtPct(t.share), label: `of it starts right after ${nm(t.name)}`,
      detail: `${t.n} of ${n.negative_entries} stretches started within 30 minutes after ${nm(t.name)}.`, meter: { value: t.share, max: 1 } });
  }

  const g = n.goal_impact;
  if (g.neg_days >= MIN_DAYS_EACH && g.clean_days >= MIN_DAYS_EACH && g.goal_on_neg != null && g.goal_on_clean != null
      && (g.goal_on_neg > 0 || g.goal_on_clean > 0)) {
    const diff = g.goal_on_clean - g.goal_on_neg;
    if (Math.abs(diff) >= MIN_GOAL_DIFF) {
      out.push(diff > 0
        ? { key: "goals", tone: "bad", value: `−${fmtDuration(diff)}`, label: "of goal time on days with time you want back",
            detail: `${fmtDuration(g.goal_on_neg)} on those days vs ${fmtDuration(g.goal_on_clean)} on days without it.` }
        : { key: "goals", tone: "good", value: `+${fmtDuration(-diff)}`, label: "goal time on those days anyway", detail: "It doesn't seem to cost your goals." });
    }
  }

  // worst weekday by average
  const perDow = new Array(8).fill(0);
  n.heatmap.cells.forEach((c) => (perDow[c.dow] += c.seconds / Math.max(1, n.heatmap.weekdays[c.dow] ?? 1)));
  const avgs = perDow.slice(1);
  const worst = avgs.indexOf(Math.max(...avgs));
  const others = avgs.filter((_, i) => i !== worst);
  const otherMean = others.reduce((a, b) => a + b, 0) / Math.max(1, others.length);
  if (avgs[worst] >= 10 * 60 && avgs[worst] >= 1.5 * otherMean) {
    out.push({ key: "dow", tone: "bad", value: `${DOW[worst]}s`, label: `are the worst: ${fmtDuration(avgs[worst])} on average`,
      detail: `${fmtDuration(otherMean)} on other days.`, spark: avgs });
  }

  // when in the day it concentrates
  const byHour = new Array(24).fill(0);
  n.heatmap.cells.forEach((c) => (byHour[c.hour] += c.seconds));
  const total = byHour.reduce((a, b) => a + b, 0);
  if (total > 0) {
    let best = 0;
    for (let h = 1; h < 23; h++) if (byHour[h] + byHour[h + 1] > byHour[best] + byHour[best + 1]) best = h;
    const share = (byHour[best] + byHour[best + 1]) / total;
    if (share >= 0.3) out.push({ key: "hours", tone: "warn", value: `${fmtHour(best)}–${fmtHour(best + 2)}`, label: `${fmtPct(share)} of it happens then`, spark: byHour });
  }

  // a real change in the daily total (stats.changePoints), counting from the first tracked day
  const kept = trackedFrom ? days.filter((d) => d >= trackedFrom) : [];
  if (kept.length >= 14) {
    const total = new Map<string, number>();
    n.daily.forEach((r) => total.set(r.day, (total.get(r.day) ?? 0) + r.seconds / 60));
    const xs = kept.map((d) => total.get(d) ?? 0);
    const c = changePoints(xs, { seed: 99 }).pop();
    if (c) {
      const up = c.after > c.before;
      out.push({ key: "trend", tone: up ? "bad" : "good", value: `${fmtDuration(c.before * 60)} → ${fmtDuration(c.after * 60)}`,
        label: `a day, ${up ? "up" : "down"} since ${dayLabel(kept[c.index])}`, spark: xs, split: c.index,
        detail: `A change this size would show up by chance about ${Math.max(1, Math.round(c.p * 100))} times in 100.` });
    }
  }
  return out;
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl bg-surface-secondary p-3.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="text-2xl font-semibold tracking-tight">{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </div>
  );
}

function reasonText(c: Negative["by_category"][number]) {
  const parts: string[] = [];
  if (c.over_limit_seconds) parts.push(`${fmtDuration(c.over_limit_seconds)} over the ${fmtDuration((c.daily_limit_minutes ?? 0) * 60)}/day max`);
  if (c.flagged_seconds) parts.push(`${fmtDuration(c.flagged_seconds)} flagged`);
  if (c.always_seconds) parts.push("all of it");
  return `${parts.join(" · ")} · ${c.days} ${c.days === 1 ? "day" : "days"}`;
}

export default function NegativeSection({ n, from, to, windowDays, trackedFrom = null }: { n: Negative; from: Date; to: Date; windowDays: number; trackedFrom?: string | null }) {
  const title = <span className="inline-flex items-center gap-2"><Flag size={16} className="text-danger" />Time you want back</span>;
  if (n.total_seconds === 0 && n.prev_total_seconds === 0) {
    return (
      <Panel title={title}>
        <EmptyNote>
          None in the last {windowDays} days. To track it, give an activity a daily max (e.g. Gaming, 1h) or mark it as
          time you want back in Settings, or end a typed entry with <strong>!</strong> to flag it.
        </EmptyNote>
      </Panel>
    );
  }

  const trackedDays = n.negative_days + n.clean_days;
  const days = daysIn(from, to);
  const patterns = negativePatterns(n, days, trackedFrom);
  const series: Series[] = n.by_category
    .map((c) => ({ key: String(c.category_id ?? "none"), name: c.name ?? "No activity", slot: c.category_id == null ? null : c.color_slot }))
    .sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  const byDay = new Map<string, number>();
  n.daily.forEach((r) => byDay.set(`${r.day}|${r.category_id ?? "none"}`, r.seconds));

  return (
    <Panel title={title} aside="Entries you flagged, activities you want to cut out, and time past a daily max">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Total" value={fmtDuration(n.total_seconds)}
          sub={<>≈ {fmtDuration(n.total_seconds / Math.max(1, n.days))} a day · {fmtPct(n.total_seconds / Math.max(1, n.tracked_seconds))} of tracked</>} />
        <Stat label={`vs the ${windowDays} days before`} value={<Delta pct={n.change_pct} />} sub={`${fmtDuration(n.prev_total_seconds)} before`} />
        <Stat label="Days without it" value={<>{n.clean_days}<span className="text-base text-muted"> / {trackedDays}</span></>} sub="tracked days with none of it" />
        <Stat label="Days in a row without it" value={`${n.clean_streak} ${n.clean_streak === 1 ? "day" : "days"}`}
          sub={n.today_seconds ? `today so far: ${fmtDuration(n.today_seconds)}` : "today so far: clean"} />
      </div>

      <FindingTiles items={patterns} />

      <div className="flex flex-col divide-y divide-separator">
        {n.by_category.map((c) => (
          <div key={c.category_id ?? "none"} className="grid grid-cols-[160px_1fr_auto] items-center gap-4 py-2.5">
            <span className="flex items-center gap-2 text-sm font-medium"><Dot slot={c.color_slot} />{c.name ?? "No activity"}</span>
            <span className="text-xs text-muted">{reasonText(c)}</span>
            <span className="tnum flex items-baseline gap-3 text-sm whitespace-nowrap">
              <strong>{fmtDuration(c.seconds)}</strong>
              <span className="w-20 text-right text-xs"><Delta seconds={c.seconds - c.prev_seconds} /></span>
            </span>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-xs font-medium text-muted">Day by day</h3>
          <Legend series={series} />
          <StackedDays days={days} series={series} value={(d, k) => byDay.get(`${d}|${k}`) ?? 0}
            labelFor={(d) => new Date(d + "T00:00").toLocaleDateString([], { month: "short", day: "numeric" })} />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-xs font-medium text-muted">When it happens (average minutes per hour)</h3>
          <Heatmap cells={n.heatmap.cells} weekdays={n.heatmap.weekdays} ramp="n" />
        </div>
      </div>
    </Panel>
  );
}
