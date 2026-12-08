import { useMemo, useState } from "react";
import Breakdown, { Segmented } from "./Breakdown";
import { Card, Chip } from "@heroui/react";
import { CircleAlert, CircleCheck, CircleX, Clock, Flame, MoveRight, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { api, type CategoryProfile, type Goal, type Insights as InsightsData, type Regularity, type Report, type Slot, type WindowReport } from "../api";
import { Columns, Heatmap, TrendSpark } from "../charts/charts";
import { Dot, EmptyNote, PageHeader, Panel, slotColor, useApp, useLoad } from "../shared";
import { addDays, fmtClockMinutes, fmtDuration, fmtHour, fmtPct, startOfDay } from "../time";
import NegativeSection from "./NegativeSection";
import { DayClock, FindingTiles, type Finding } from "./Patterns";
import { dayLabel, enoughDays, habits, trackedFrom, weekForecast, type Habit } from "../habits";
import type { Forecast } from "../stats";
import { WindowsSection } from "./Windows";

const WINDOW_DAYS = 28;
const DOW = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** What happened to an activity's daily level: a real change (stats.changePoints) or none. */
export function trendLabel(h: Habit | undefined): { text: string; dir: "up" | "down" | "flat" | "none" } {
  if (!h || !enoughDays(h)) return { text: "Not enough days yet", dir: "none" };
  if (h.last) {
    const up = h.last.after > h.last.before;
    return { text: `${up ? "Up" : "Down"} from ${fmtDuration(h.last.before * 60)} to ${fmtDuration(h.last.after * 60)} a day since ${dayLabel(h.last.day)}`, dir: up ? "up" : "down" };
  }
  return { text: `Steady at about ${fmtDuration(h.level * 60)} a day`, dir: "flat" };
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

type Tab = "time" | "patterns";
export default function InsightsPage() {
  const [tab, setTab] = useState<Tab>("time");
  return (
    <>
      <PageHeader title="Insights" subtitle={tab === "time" ? "Totals for any period" : `Patterns from the last ${WINDOW_DAYS} days`}>
        <Segmented label="Show" size="md" value={tab} onChange={setTab}
          options={[{ key: "time", label: "Where time went" }, { key: "patterns", label: "Patterns" }]} />
      </PageHeader>
      {tab === "time" ? <Breakdown /> : <Insights />}
    </>
  );
}

function Insights() {
  const { version } = useApp();
  const to = useMemo(() => addDays(startOfDay(new Date()), 1), []);
  const from = useMemo(() => addDays(to, -WINDOW_DAYS), [to]);
  const report = useLoad(() => api.report(from, to), [version]);
  const insights = useLoad(() => api.insights(WINDOW_DAYS), [version]);
  const windows = useLoad(() => api.windows(from, to), [version]);
  const profiles = useLoad(() => api.categoryProfile(WINDOW_DAYS), [version]);
  const regularity = useLoad(() => api.sleepRegularity(WINDOW_DAYS), [version]);
  const r = report.data, ins = insights.data;

  return (
    <>
      {(report.error || insights.error) && <p className="text-sm text-danger">{report.error ?? insights.error}</p>}
      {r && ins && (r.summary.total_seconds === 0 && ins.goals.length === 0
        ? <Card><Card.Content><EmptyNote>Track a few days of time and insights will appear here.</EmptyNote></Card.Content></Card>
        : <Body r={r} ins={ins} from={from} to={to} windows={windows.data ?? []} profiles={profiles.data ?? []} regularity={regularity.data ?? []} />)}
    </>
  );
}

function Body({ r, ins, from, to, windows, profiles, regularity }: { r: Report; ins: InsightsData; from: Date; to: Date; windows: WindowReport[]; profiles: CategoryProfile[]; regularity: Regularity[] }) {
  const { categories } = useApp();
  const hs = useMemo(() => habits(ins.trends), [ins.trends]);
  const obs = observations(r, ins, hs, regularity);
  const f = r.focus;
  return (
    <>
      <Panel title={<span className="inline-flex items-center gap-2"><Sparkles size={16} className="text-accent" />Your typical day</span>}>
        <DayClock profiles={profiles} categories={categories} windows={windows} days={Math.max(1, r.summary.active_days)} />
      </Panel>
      {obs.length > 0 && <FindingTiles items={obs} />}

      <NegativeSection n={r.negative} from={from} to={to} windowDays={WINDOW_DAYS} trackedFrom={trackedFrom(ins.trends)} />

      <WindowsSection reports={windows} />

      <Panel title="Weekly goals" aside="Shaded = where the week is likely to end, from your own recent days · set goals in Settings">
        {ins.goals.length === 0 ? <EmptyNote>No goals yet. Give an activity a weekly goal in Settings to see pace and streaks.</EmptyNote> :
          <div className="flex flex-col divide-y divide-separator">{ins.goals.map((g) => <GoalRow key={g.category_id} g={g} f={weekForecast(g, hs.get(g.category_id))} />)}</div>}
      </Panel>

      <Panel title="Focus" aside="How your time splits into sessions">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Median session" value={f.median_session_seconds != null ? fmtDuration(f.median_session_seconds) : "–"} sub={f.p90_session_seconds != null ? `90% under ${fmtDuration(f.p90_session_seconds)}` : ""} />
          <Stat label="Deep work" value={fmtPct(f.deep_share)} sub={`in sessions of ${f.deep_minutes}m+`} />
          <Stat label="Fragmented" value={fmtPct(f.fragmented_share)} sub={`in sessions under ${f.short_minutes}m`} />
          <Stat label="Switches / day" value={f.avg_switches_per_day != null ? f.avg_switches_per_day.toFixed(1) : "–"} sub="activity changes" />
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

      <Panel title="Trends" aside="Daily minutes over completed days · a change is only shown when it is unlikely to be chance">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ins.trends.map((t) => {
            const lbl = trendLabel(hs.get(t.category_id));
            const Icon = lbl.dir === "up" ? TrendingUp : lbl.dir === "down" ? TrendingDown : MoveRight;
            return (
              <div key={t.category_id ?? "none"} className="flex flex-col gap-2 rounded-2xl border border-border p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium"><Dot slot={t.color_slot} />{t.name ?? "No activity"}</span>
                  <span className="tnum text-sm text-muted">{fmtDuration(t.mean_min_per_day * 60)} a day</span>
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

/** Where the week is likely to end, as a goal status. Falls back to pace without enough history. */
function forecastState(g: Goal, f: Forecast | null): GoalState {
  if (g.done_seconds >= g.target_seconds) return { cls: "good", label: "Done" };
  if (!f || g.week_elapsed < MIN_ELAPSED) return goalState(g);
  if (f.chance >= 0.8) return { cls: "good", label: "On track" };
  if (f.chance >= 0.35) return { cls: "warn", label: "Could go either way" };
  return { cls: "bad", label: "Unlikely this week" };
}

function GoalRow({ g, f }: { g: Goal; f: Forecast | null }) {
  const st = forecastState(g, f);
  const scale = Math.max(g.target_seconds, g.done_seconds, f?.high ?? 0) * 1.04;
  const pc = (v: number) => `${(v / scale) * 100}%`;
  const Icon = st.cls === "good" ? CircleCheck : st.cls === "warn" ? CircleAlert : st.cls === "bad" ? CircleX : Clock;
  const showF = f && g.done_seconds < g.target_seconds && g.week_elapsed >= MIN_ELAPSED;
  return (
    <div className="grid grid-cols-[150px_1fr_200px] items-center gap-5 py-3.5">
      <span className="flex items-center gap-2 font-medium"><Dot slot={g.color_slot} />{g.name}</span>
      <div>
        <div className="relative h-3 rounded-full bg-default" role="img" aria-label={`${fmtDuration(g.done_seconds)} of ${fmtDuration(g.target_seconds)}`}>
          {showF && <div className="absolute -inset-y-0.5 rounded-full" title="Likely range by Sunday"
            style={{ left: pc(f!.low), width: `calc(${pc(f!.high - f!.low)} + 2px)`, background: `color-mix(in oklab, ${slotColor(g.color_slot)} 28%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${slotColor(g.color_slot)} 60%, transparent)` }} />}
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: pc(g.done_seconds), background: slotColor(g.color_slot) }} />
          <div className="absolute -inset-y-1 w-0.5 rounded bg-[var(--axis)]" style={{ left: pc(g.target_seconds) }} title="Goal" />
        </div>
        <div className="mt-1.5 text-xs text-muted">
          <span className="tnum font-medium text-foreground">{fmtDuration(g.done_seconds)}</span> of {fmtDuration(g.target_seconds)} · {showF
            ? <>likely <span className="tnum font-medium text-foreground">{fmtDuration(f!.low)}–{fmtDuration(f!.high)}</span> by Sunday</>
            : <>{fmtDuration(Math.max(0, g.target_seconds - g.done_seconds))} to go this week</>}
          {g.streak_weeks > 0 && <> · <Flame size={12} className="inline -translate-y-px" /> {g.streak_weeks}-week streak</>}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1">
        <Chip size="sm" variant="soft" color={st.cls === "good" ? "success" : st.cls === "warn" ? "warning" : st.cls === "bad" ? "danger" : "default"} className="gap-1">
          <Icon size={13} /><Chip.Label>{st.label}</Chip.Label>
        </Chip>
        {showF && <span className="tnum text-xs text-muted">{fmtPct(f!.chance)} chance of the goal</span>}
      </div>
    </div>
  );
}

/** Findings, most useful first. Each is only emitted when the numbers clearly support it. */
export function observations(r: Report, ins: InsightsData, hs: Map<number | null, Habit>, regularity: Regularity[]): Finding[] {
  const out: Finding[] = [];
  const cats = r.by_category;
  const nm = (n: string | null) => n ?? "No activity";
  const slotOf = (id: number | null, slot: Slot | null) => (id == null ? null : slot);

  const top = cats[0];
  if (top && top.share >= 0.2) {
    out.push({ key: "top", slot: slotOf(top.category_id, top.color_slot), value: fmtPct(top.share), label: `of your tracked time went to ${nm(top.name)}`,
      detail: `${fmtDuration(top.seconds / WINDOW_DAYS)} a day on average.`, meter: { value: top.share, max: 1 } });
  }

  // biggest absolute shift vs the previous window (at least an hour, and 20%)
  const shifts = cats.map((c) => ({ c, d: c.seconds - c.prev_seconds }))
    .filter(({ c, d }) => Math.abs(d) >= 3600 && Math.abs(d) >= 0.2 * Math.max(c.prev_seconds, 1))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  for (const { c, d } of shifts.slice(0, 2)) {
    out.push({ key: `shift-${c.category_id}`, slot: slotOf(c.category_id, c.color_slot), value: `${d > 0 ? "+" : "−"}${fmtDuration(Math.abs(d))}`,
      label: `${nm(c.name)} compared with the ${WINDOW_DAYS} days before`, detail: `${fmtDuration(c.prev_seconds)} then, ${fmtDuration(c.seconds)} now.` });
  }

  for (const g of ins.goals) {
    const f = weekForecast(g, hs.get(g.category_id));
    if (!f || g.done_seconds >= g.target_seconds || g.week_elapsed < MIN_ELAPSED || f.chance >= 0.5) continue;
    out.push({ key: `goal-${g.category_id}`, tone: f.chance < 0.2 ? "bad" : "warn", slot: g.color_slot, value: fmtPct(f.chance),
      label: `chance of reaching ${fmtDuration(g.target_seconds)} of ${g.name} this week`,
      detail: `Likely ${fmtDuration(f.low)}–${fmtDuration(f.high)} by Sunday (${fmtDuration(g.done_seconds)} so far), from your last ${f.basis} days.`,
      meter: { value: g.done_seconds, max: g.target_seconds } });
  }

  // sleep regularity and social jetlag
  for (const x of regularity) {
    if (x.sri != null && x.day_pairs >= 5) {
      out.push({ key: `sri-${x.category_id}`, slot: x.color_slot, tone: x.sri >= 80 ? "good" : x.sri < 60 ? "warn" : undefined,
        value: `${Math.round(x.sri)} / 100`, label: `${x.name} regularity`, meter: { value: Math.max(0, x.sri), max: 100 },
        detail: `How often you're doing it (or not) at the same time as 24 hours earlier, from ${x.day_pairs} pairs of days. 100 means the same hours every day; around 80 or above is regular, under 60 is irregular.` });
    }
    const jl = x.social_jetlag_minutes;
    if (jl != null && x.n_free >= 2 && x.n_work >= 3 && Math.abs(jl) >= 30) {
      const at = (m: number) => fmtClockMinutes(720 + m);
      const zones = Math.round(Math.abs(jl) / 60);
      out.push({ key: `jetlag-${x.category_id}`, slot: x.color_slot, tone: Math.abs(jl) >= 60 ? "warn" : undefined,
        value: `${fmtDuration(Math.abs(jl) * 60)} ${jl > 0 ? "later" : "earlier"}`, label: `${x.name} on Friday and Saturday nights`,
        detail: `The middle of your ${x.name} is around ${at(x.mid_work!)} before work days and ${at(x.mid_free!)} on weekend nights` + (zones >= 1 ? `: like crossing ${zones} time zone${zones === 1 ? "" : "s"} every weekend ("social jetlag").` : ".") });
    }
  }

  // real changes in level (stats.changePoints), most recent per activity
  for (const t of ins.trends) {
    const h = hs.get(t.category_id);
    if (!h?.last) continue;
    const up = h.last.after > h.last.before;
    out.push({ key: `trend-${t.category_id}`, slot: t.color_slot, tone: undefined,
      value: `${fmtDuration(h.last.before * 60)} → ${fmtDuration(h.last.after * 60)}`,
      label: `${nm(t.name)} a day, ${up ? "up" : "down"} since ${dayLabel(h.last.day)}`,
      detail: `A change this size would show up by chance about ${Math.max(1, Math.round(h.last.p * 100))} times in 100 (from ${h.minutes.length} days tracked).`,
      spark: h.minutes, split: h.last.index });
  }

  // peak two-hour stretch across the week
  const byHour = new Array(24).fill(0);
  r.heatmap.cells.forEach((c) => (byHour[c.hour] += c.seconds));
  const total = byHour.reduce((a, b) => a + b, 0);
  if (total > 0) {
    let best = 0;
    for (let h = 1; h < 23; h++) if (byHour[h] + byHour[h + 1] > byHour[best] + byHour[best + 1]) best = h;
    const byDow = new Array(8).fill(0);
    r.heatmap.cells.forEach((c) => (byDow[c.dow] += c.seconds / Math.max(1, r.heatmap.weekdays[c.dow] ?? 1)));
    const bestDow = byDow.indexOf(Math.max(...byDow.slice(1)));
    out.push({ key: "busiest", value: `${fmtHour(best)}–${fmtHour(best + 2)}`, label: "your busiest hours",
      detail: `${fmtPct((byHour[best] + byHour[best + 1]) / total)} of tracked time falls here. ${DOW[bestDow - 1]} is your fullest day.`, spark: byHour });
  }

  const f = r.focus;
  if (f.fragmented_share != null && f.fragmented_share >= 0.2) {
    out.push({ key: "frag", tone: "warn", value: fmtPct(f.fragmented_share), label: `of your time is in short bursts (under ${f.short_minutes} min)`,
      detail: "Batching small tasks could free up longer blocks.", meter: { value: f.fragmented_share, max: 1 } });
  } else if (f.deep_share != null && f.deep_share >= 0.5) {
    out.push({ key: "deep", tone: "good", value: fmtPct(f.deep_share), label: `of your time is in long stretches (${f.deep_minutes} min or more)`, meter: { value: f.deep_share, max: 1 } });
  }
  if (f.coverage != null && f.coverage < 0.7 && f.avg_day_span_seconds) {
    out.push({ key: "coverage", tone: "warn", value: fmtPct(f.coverage), label: "of your day is logged",
      detail: "Counting from your first to your last entry. The Fill buttons on Today help close the gaps.", meter: { value: f.coverage, max: 1 } });
  }

  const n = r.negative;
  if (n.total_seconds > 0) {
    const ch = n.change_pct;
    out.push({ key: "neg", tone: "bad", value: fmtDuration(n.total_seconds), label: "of time you want back",
      detail: `${fmtPct(n.total_seconds / Math.max(1, n.tracked_seconds))} of tracked time${ch != null && Math.abs(ch) >= 10 ? `, ${ch > 0 ? "up" : "down"} ${Math.abs(ch)}% on the ${WINDOW_DAYS} days before` : ""}.` });
  }
  return out;
}
