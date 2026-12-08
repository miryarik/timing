import { useMemo } from "react";
import { Card, Chip } from "@heroui/react";
import { CircleAlert, CircleCheck, CircleX, Clock, Flame, MoveRight, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { api, type Goal, type Insights as InsightsData, type Report, type Trend, type WindowReport } from "../api";
import { Columns, Heatmap, TrendSpark } from "../charts/charts";
import { Dot, EmptyNote, PageHeader, Panel, slotColor, useApp, useLoad } from "../shared";
import { addDays, fmtDuration, fmtHour, fmtPct, startOfDay } from "../time";
import NegativeSection, { negativePatterns } from "./NegativeSection";
import { WindowsSection } from "./Windows";

const WINDOW_DAYS = 28;
const DOW = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// A slope is only reported as a trend when the line explains a meaningful part
// of the day-to-day variation and the change is big enough to notice.
const MIN_R2 = 0.15;
const MIN_SLOPE = 1; // minutes/day gained or lost per week

export function trendLabel(t: Trend): { text: string; dir: "up" | "down" | "flat" | "none" } {
  if (t.slope_min_per_day_per_week == null || t.r2 == null || t.active_days < 4) return { text: "Not enough data", dir: "none" };
  if (t.r2 >= MIN_R2 && Math.abs(t.slope_min_per_day_per_week) >= MIN_SLOPE) {
    const s = t.slope_min_per_day_per_week;
    return { text: `${s > 0 ? "Rising" : "Falling"}: ${s > 0 ? "+" : "−"}${Math.abs(s).toFixed(1)} min/day each week`, dir: s > 0 ? "up" : "down" };
  }
  return { text: "Steady, no clear trend", dir: "flat" };
}

function consistency(cv: number | null): string {
  if (cv == null) return "–";
  if (cv < 0.5) return "consistent";
  if (cv < 1) return "variable";
  return "sporadic";
}

// Too early in the week, pace and projections are noise (25 minutes on Monday
// morning would "project" to 70 hours), so goals only judge pace after a day.
const MIN_ELAPSED = 1 / 7;

type GoalState = { cls: "good" | "warn" | "bad" | "neutral"; label: string };
export function goalState(g: Goal): GoalState {
  if (g.done_seconds >= g.target_seconds) return { cls: "good", label: "Done" };
  if (g.week_elapsed < MIN_ELAPSED) return { cls: "neutral", label: "Week just started" };
  const shortfall = g.expected_by_now_seconds - g.done_seconds;
  // a small absolute gap is not "behind": 30 min or 10% of the target
  if (shortfall <= Math.max(1800, 0.1 * g.target_seconds)) return { cls: "good", label: "On track" };
  const ratio = g.done_seconds / Math.max(1, g.expected_by_now_seconds);
  if (ratio >= 0.6) return { cls: "warn", label: "Behind" };
  return { cls: "bad", label: "Far behind" };
}

export default function Insights() {
  const { version } = useApp();
  const to = useMemo(() => addDays(startOfDay(new Date()), 1), []);
  const from = useMemo(() => addDays(to, -WINDOW_DAYS), [to]);
  const report = useLoad(() => api.report(from, to), [version]);
  const insights = useLoad(() => api.insights(WINDOW_DAYS), [version]);
  const windows = useLoad(() => api.windows(from, to), [version]);
  const r = report.data, ins = insights.data;

  return (
    <>
      <PageHeader title="Insights" subtitle={`Last ${WINDOW_DAYS} days, compared with the ${WINDOW_DAYS} before`} />
      {(report.error || insights.error) && <p className="text-sm text-danger">{report.error ?? insights.error}</p>}
      {r && ins && (r.summary.total_seconds === 0 && ins.goals.length === 0
        ? <Card><Card.Content><EmptyNote>Track a few days of time and insights will appear here.</EmptyNote></Card.Content></Card>
        : <Body r={r} ins={ins} from={from} to={to} windows={windows.data ?? []} />)}
    </>
  );
}

function Body({ r, ins, from, to, windows }: { r: Report; ins: InsightsData; from: Date; to: Date; windows: WindowReport[] }) {
  const obs = observations(r, ins);
  const f = r.focus;
  return (
    <>
      {obs.length > 0 && (
        <Panel title={<span className="inline-flex items-center gap-2"><Sparkles size={16} className="text-accent" />What stands out</span>}>
          <ul className="flex flex-col gap-2.5">
            {obs.map((o, i) => (
              <li key={i} className="flex gap-3 text-sm leading-relaxed">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                <span>{o}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <NegativeSection n={r.negative} from={from} to={to} windowDays={WINDOW_DAYS} />

      <WindowsSection reports={windows} />

      <Panel title="Weekly goals" aside="Tick = where an even pace would put you now · set targets in Categories">
        {ins.goals.length === 0 ? <EmptyNote>No goals yet. Give a category a weekly target to see pace and streaks.</EmptyNote> :
          <div className="flex flex-col divide-y divide-separator">{ins.goals.map((g) => <GoalRow key={g.category_id} g={g} />)}</div>}
      </Panel>

      <Panel title="Focus" aside="How your time splits into sessions">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Median session" value={f.median_session_seconds != null ? fmtDuration(f.median_session_seconds) : "–"} sub={f.p90_session_seconds != null ? `90% under ${fmtDuration(f.p90_session_seconds)}` : ""} />
          <Stat label="Deep work" value={fmtPct(f.deep_share)} sub={`in sessions of ${f.deep_minutes}m+`} />
          <Stat label="Fragmented" value={fmtPct(f.fragmented_share)} sub={`in sessions under ${f.short_minutes}m`} />
          <Stat label="Switches / day" value={f.avg_switches_per_day != null ? f.avg_switches_per_day.toFixed(1) : "–"} sub="category changes" />
          <Stat label="Day coverage" value={fmtPct(f.coverage)} sub={f.avg_day_span_seconds != null ? `of a ${fmtDuration(f.avg_day_span_seconds)} average span` : ""} />
        </div>
        <div>
          <h3 className="mb-1 text-xs font-medium text-muted">Time by session length</h3>
          <Columns aria="Tracked time by session length"
            data={f.histogram.map((b) => ({ label: b.bucket, value: b.seconds, detail: `${b.sessions} sessions` }))}
            format={(v) => fmtDuration(v)} />
        </div>
      </Panel>

      <Panel title="When you work" aside="Average minutes tracked in each hour">
        <Heatmap cells={r.heatmap.cells} weekdays={r.heatmap.weekdays} />
      </Panel>

      <Panel title="Trends" aside="Daily minutes over completed days · line = 7-day average">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ins.trends.map((t) => {
            const lbl = trendLabel(t);
            const Icon = lbl.dir === "up" ? TrendingUp : lbl.dir === "down" ? TrendingDown : MoveRight;
            return (
              <div key={t.category_id ?? "none"} className="flex flex-col gap-2 rounded-2xl border border-border p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium"><Dot slot={t.color_slot} />{t.name ?? "Uncategorized"}</span>
                  <span className="tnum text-sm text-muted">{Math.round(t.mean_min_per_day)} min/day</span>
                </div>
                <span className={`inline-flex items-center gap-1.5 text-xs ${lbl.dir === "up" || lbl.dir === "down" ? "font-medium text-foreground" : "text-muted"}`}>
                  <Icon size={14} />{lbl.text}
                </span>
                <TrendSpark series={t.series} slot={t.color_slot} />
                <span className="text-xs text-muted">{t.active_days}/{t.days} days active · {consistency(t.cv)}</span>
              </div>
            );
          })}
        </div>
      </Panel>
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl bg-surface-secondary p-3.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="text-2xl font-semibold tracking-tight">{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </div>
  );
}

function GoalRow({ g }: { g: Goal }) {
  const st = goalState(g);
  const scale = Math.max(g.target_seconds, g.done_seconds) * 1.04;
  const Icon = st.cls === "good" ? CircleCheck : st.cls === "warn" ? CircleAlert : st.cls === "bad" ? CircleX : Clock;
  return (
    <div className="grid grid-cols-[150px_1fr_200px] items-center gap-5 py-3.5">
      <span className="flex items-center gap-2 font-medium"><Dot slot={g.color_slot} />{g.name}</span>
      <div>
        <div className="relative h-3 rounded-full bg-default" role="img" aria-label={`${fmtDuration(g.done_seconds)} of ${fmtDuration(g.target_seconds)}`}>
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(g.done_seconds / scale) * 100}%`, background: slotColor(g.color_slot) }} />
          <div className="absolute -inset-y-1 w-0.5 rounded bg-foreground" style={{ left: `${(Math.min(g.expected_by_now_seconds, g.target_seconds) / scale) * 100}%` }} title="Even pace" />
          <div className="absolute -inset-y-1 w-0.5 rounded bg-[var(--axis)]" style={{ left: `${(g.target_seconds / scale) * 100}%` }} title="Target" />
        </div>
        <div className="mt-1.5 text-xs text-muted">
          <span className="tnum font-medium text-foreground">{fmtDuration(g.done_seconds)}</span> of {fmtDuration(g.target_seconds)} · {g.week_elapsed >= MIN_ELAPSED ? <>on pace for ≈ {fmtDuration(g.projected_seconds)} by Sunday</> : <>{fmtDuration(g.target_seconds - g.done_seconds)} to go this week</>}
          {g.streak_weeks > 0 && <> · <Flame size={12} className="inline -translate-y-px" /> {g.streak_weeks}-week streak</>}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1">
        <Chip size="sm" variant="soft" color={st.cls === "good" ? "success" : st.cls === "warn" ? "warning" : st.cls === "bad" ? "danger" : "default"} className="gap-1">
          <Icon size={13} /><Chip.Label>{st.label}</Chip.Label>
        </Chip>
        {(st.cls === "warn" || st.cls === "bad") && <span className="text-xs text-muted">{fmtDuration(Math.max(0, g.expected_by_now_seconds - g.done_seconds))} to catch up</span>}
      </div>
    </div>
  );
}

/** Plain-language findings, most useful first. Each is only emitted when the numbers clearly support it. */
export function observations(r: Report, ins: InsightsData): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const cats = r.by_category;
  const name = (n: string | null) => <strong>{n ?? "Uncategorized"}</strong>;

  const top = cats[0];
  if (top && top.share >= 0.2) {
    out.push(<>{name(top.name)} took {fmtPct(top.share)} of your tracked time ({fmtDuration(top.seconds / WINDOW_DAYS)} a day on average).</>);
  }

  // biggest absolute shift vs the previous window (at least an hour, and 20%)
  const shifts = cats.map((c) => ({ c, d: c.seconds - c.prev_seconds }))
    .filter(({ c, d }) => Math.abs(d) >= 3600 && Math.abs(d) >= 0.2 * Math.max(c.prev_seconds, 1))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  for (const { c, d } of shifts.slice(0, 2)) {
    out.push(<>{name(c.name)}: {fmtDuration(Math.abs(d))} {d > 0 ? "more" : "less"} than the {WINDOW_DAYS} days before ({fmtDuration(c.prev_seconds)} → {fmtDuration(c.seconds)}).</>);
  }

  const behind = ins.goals.filter((g) => goalState(g).cls === "bad");
  for (const g of behind) {
    out.push(<>{name(g.name)} is behind this week: {fmtDuration(g.done_seconds)} done, an even pace would be {fmtDuration(g.expected_by_now_seconds)} by now.</>);
  }

  for (const t of ins.trends) {
    const l = trendLabel(t);
    if (l.dir === "up" || l.dir === "down") out.push(<>{name(t.name)} is {l.dir === "up" ? "rising" : "falling"} steadily ({Math.abs(t.slope_min_per_day_per_week ?? 0).toFixed(1)} min/day per week).</>);
  }

  // peak two-hour window across the week
  const byHour = new Array(24).fill(0);
  r.heatmap.cells.forEach((c) => (byHour[c.hour] += c.seconds));
  const total = byHour.reduce((a, b) => a + b, 0);
  if (total > 0) {
    let best = 0;
    for (let h = 1; h < 23; h++) if (byHour[h] + byHour[h + 1] > byHour[best] + byHour[best + 1]) best = h;
    const byDow = new Array(8).fill(0);
    r.heatmap.cells.forEach((c) => (byDow[c.dow] += c.seconds / Math.max(1, r.heatmap.weekdays[c.dow] ?? 1)));
    const bestDow = byDow.indexOf(Math.max(...byDow.slice(1)));
    const share = (byHour[best] + byHour[best + 1]) / total;
    out.push(<>Your busiest stretch is {fmtHour(best)}–{fmtHour(best + 2)} ({fmtPct(share)} of tracked time); {DOW[bestDow - 1]} is your fullest day.</>);
  }

  const f = r.focus;
  if (f.fragmented_share != null && f.fragmented_share >= 0.2) {
    out.push(<>{fmtPct(f.fragmented_share)} of your time is in sessions under {f.short_minutes} minutes. Batching small tasks could free up longer blocks.</>);
  } else if (f.deep_share != null && f.deep_share >= 0.5) {
    out.push(<>{fmtPct(f.deep_share)} of your time is in sessions of {f.deep_minutes}+ minutes. Most of your work happens in long blocks.</>);
  }
  if (f.coverage != null && f.coverage < 0.7 && f.avg_day_span_seconds) {
    out.push(<>Only {fmtPct(f.coverage)} of your average day (first to last entry) is tracked. The <strong>Fill</strong> buttons on the Track tab help close the gaps.</>);
  }
  // negative time: the headline and its strongest pattern
  const n = r.negative;
  if (n.total_seconds > 0) {
    const ch = n.change_pct;
    out.push(<>
      Negative time came to <strong>{fmtDuration(n.total_seconds)}</strong> ({fmtPct(n.total_seconds / Math.max(1, n.tracked_seconds))} of tracked time)
      {ch != null && Math.abs(ch) >= 10 ? <>, {ch > 0 ? "up" : "down"} {Math.abs(ch)}% on the {WINDOW_DAYS} days before</> : null}.
    </>);
    const top = negativePatterns(n)[0];
    if (top) out.push(top);
  }
  return out;
}
