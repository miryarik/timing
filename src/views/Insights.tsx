import { useMemo } from "react";
import { api, type Goal, type Insights as InsightsData, type Report, type Trend } from "../api";
import { Columns, Heatmap, TrendSpark } from "../charts/charts";
import { Dot, slotColor, useApp, useLoad } from "../shared";
import { addDays, fmtDuration, fmtPct, startOfDay } from "../time";
import { Kpi } from "./Breakdown";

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

type GoalState = { cls: "good" | "warn" | "bad"; label: string; icon: string };
function goalState(g: Goal): GoalState {
  if (g.done_seconds >= g.target_seconds) return { cls: "good", label: "Done", icon: "✓" };
  const ratio = g.done_seconds / Math.max(1, g.expected_by_now_seconds);
  if (ratio >= 0.9) return { cls: "good", label: "On track", icon: "✓" };
  if (ratio >= 0.6) return { cls: "warn", label: "Behind", icon: "!" };
  return { cls: "bad", label: "Far behind", icon: "✕" };
}

export default function Insights() {
  const { version } = useApp();
  const to = useMemo(() => addDays(startOfDay(new Date()), 1), []);
  const from = useMemo(() => addDays(to, -WINDOW_DAYS), [to]);
  const report = useLoad(() => api.report(from, to), [version]);
  const insights = useLoad(() => api.insights(WINDOW_DAYS), [version]);
  const r = report.data, ins = insights.data;

  return (
    <>
      <div className="page-head">
        <h1>Insights</h1>
        <span className="muted">Last {WINDOW_DAYS} days, compared with the {WINDOW_DAYS} before</span>
      </div>
      {(report.error || insights.error) && <div className="error">{report.error ?? insights.error}</div>}
      {r && ins && (r.summary.total_seconds === 0 && ins.goals.length === 0
        ? <div className="card empty">Track a few days of time and insights will appear here.</div>
        : <Body r={r} ins={ins} />)}
    </>
  );
}

function Body({ r, ins }: { r: Report; ins: InsightsData }) {
  const obs = observations(r, ins);
  const f = r.focus;
  return (
    <>
      {obs.length > 0 && (
        <section className="card">
          <h2>What stands out</h2>
          <ul className="observations">{obs.map((o, i) => <li key={i}>{o}</li>)}</ul>
        </section>
      )}

      <section className="card">
        <div className="card-head"><h2>Weekly goals</h2><span className="muted small">Set targets in Categories · marker = where an even pace would put you now</span></div>
        {ins.goals.length === 0 ? <div className="empty">No goals yet. Give a category a weekly target to see pace and streaks.</div> :
          ins.goals.map((g) => <GoalRow key={g.category_id} g={g} />)}
      </section>

      <section className="card">
        <div className="card-head"><h2>Focus</h2><span className="muted small">How your time is split into sessions</span></div>
        <div className="kpis">
          <Kpi label="Median session" value={f.median_session_seconds != null ? fmtDuration(f.median_session_seconds) : "–"} sub={f.p90_session_seconds != null ? `90% are under ${fmtDuration(f.p90_session_seconds)}` : ""} />
          <Kpi label={`Deep work share`} value={fmtPct(f.deep_share)} sub={`time in sessions of ${f.deep_minutes}m+`} />
          <Kpi label="Fragmented" value={fmtPct(f.fragmented_share)} sub={`time in sessions under ${f.short_minutes}m`} />
          <Kpi label="Switches per day" value={f.avg_switches_per_day != null ? f.avg_switches_per_day.toFixed(1) : "–"} sub="changes of category" />
          <Kpi label="Day coverage" value={fmtPct(f.coverage)} sub={f.avg_day_span_seconds != null ? `tracked of an average ${fmtDuration(f.avg_day_span_seconds)} first-to-last span` : ""} />
        </div>
        <h3 style={{ marginTop: 4 }}>Time by session length</h3>
        <Columns
          aria="Tracked time by session length"
          data={f.histogram.map((b) => ({ label: b.bucket, value: b.seconds, detail: `${b.sessions} sessions` }))}
          format={(v) => fmtDuration(v)}
        />
      </section>

      <section className="card">
        <div className="card-head"><h2>When you work</h2><span className="muted small">Average minutes tracked in each hour</span></div>
        <Heatmap cells={r.heatmap.cells} weekdays={r.heatmap.weekdays} />
      </section>

      <section className="card">
        <div className="card-head"><h2>Trends</h2><span className="muted small">Daily minutes over completed days · line = 7-day average</span></div>
        <div className="trends">
          {ins.trends.map((t) => {
            const lbl = trendLabel(t);
            return (
              <div key={t.category_id ?? "none"} className="trend">
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}><Dot slot={t.color_slot} /><strong>{t.name ?? "Uncategorized"}</strong></div>
                <div className="small">
                  <span className={lbl.dir === "up" ? "" : ""}>{lbl.dir === "up" ? "↗ " : lbl.dir === "down" ? "↘ " : ""}{lbl.text}</span>
                </div>
                <TrendSpark series={t.series} slot={t.color_slot} />
                <div className="muted small">
                  avg {Math.round(t.mean_min_per_day)} min/day · {t.active_days}/{t.days} days · {consistency(t.cv)}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

function GoalRow({ g }: { g: Goal }) {
  const st = goalState(g);
  const scale = Math.max(g.target_seconds, g.done_seconds) * 1.05;
  return (
    <div className="goal">
      <span style={{ display: "flex", gap: 8, alignItems: "center" }}><Dot slot={g.color_slot} />{g.name}</span>
      <div>
        <div className="goal-track" role="img" aria-label={`${fmtDuration(g.done_seconds)} of ${fmtDuration(g.target_seconds)}`}>
          <div className="goal-fill" style={{ width: `${(g.done_seconds / scale) * 100}%`, background: slotColor(g.color_slot) }} />
          <div className="goal-marker" style={{ left: `${(Math.min(g.expected_by_now_seconds, g.target_seconds) / scale) * 100}%` }} title="Even pace" />
          <div className="goal-marker" style={{ left: `${(g.target_seconds / scale) * 100}%`, background: "var(--axis)" }} title="Target" />
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>
          {fmtDuration(g.done_seconds)} of {fmtDuration(g.target_seconds)} · at this pace ≈ {fmtDuration(g.projected_seconds)} by Sunday
          {g.streak_weeks > 0 && ` · ${g.streak_weeks}-week streak`}
        </div>
      </div>
      <span className={`status ${st.cls}`}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><circle cx="7" cy="7" r="7" fill={st.cls === "good" ? "var(--good)" : st.cls === "warn" ? "var(--warning)" : "var(--critical)"} /><text x="7" y="10.5" textAnchor="middle" fontSize="10" fontWeight="700" fill={st.cls === "warn" ? "#0b0b0b" : "#fff"}>{st.icon}</text></svg>
        {st.label}
        {st.cls !== "good" && <span className="muted" style={{ fontWeight: 400 }}>· {fmtDuration(Math.max(0, g.expected_by_now_seconds - g.done_seconds))} to catch up</span>}
      </span>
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

  const behind = ins.goals.filter((g) => g.done_seconds < g.target_seconds && g.done_seconds < 0.6 * g.expected_by_now_seconds && g.week_elapsed > 0.2);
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
    out.push(<>Your busiest stretch is {String(best).padStart(2, "0")}:00–{String(best + 2).padStart(2, "0")}:00 ({fmtPct(share)} of tracked time); {DOW[bestDow - 1]} is your fullest day.</>);
  }

  const f = r.focus;
  if (f.fragmented_share != null && f.fragmented_share >= 0.2) {
    out.push(<>{fmtPct(f.fragmented_share)} of your time is in sessions under {f.short_minutes} minutes. Batching small tasks could free up longer blocks.</>);
  } else if (f.deep_share != null && f.deep_share >= 0.5) {
    out.push(<>{fmtPct(f.deep_share)} of your time is in sessions of {f.deep_minutes}+ minutes. Most of your work happens in long blocks.</>);
  }
  if (f.coverage != null && f.coverage < 0.7 && f.avg_day_span_seconds) {
    out.push(<>Only {fmtPct(f.coverage)} of your average day (first to last entry) is tracked. The <em>Fill</em> buttons on the Track page help close the gaps.</>);
  }
  return out;
}
