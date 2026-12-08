// Time windows: when a category should (or should not) happen, e.g. Sleep 22:00-07:00.
// Postgres does the per-night analysis (analytics.windows); this file only shows it:
//   WindowsPanel   define windows (Categories)
//   DayWindows     how the windows touching one day went (Track)
//   WindowsSection night-by-night chart, summary and patterns (Insights)

import { useEffect, useState, type ReactNode } from "react";
import { Button, Chip, ListBox, Select, TimeField } from "@heroui/react";
import { Time } from "@internationalized/date";
import { Moon, Plus, Trash2 } from "lucide-react";
import { api, type Category, type TimeWindow, type WindowInstance, type WindowKind, type WindowReport, type WindowStatus } from "../api";
import { Dot, EmptyNote, Panel, slotColor, useApp, useLoad } from "../shared";
import { fmtDuration, fmtHour, fmtPct, fmtTime } from "../time";
import { useWidth } from "../charts/common";

// --- formatting ----------------------------------------------------------------------

const toTime = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Time(h, m); };
const fromTime = (t: Time) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
/** "22:00" -> "10:00 PM" or "22:00", following the app's clock setting */
export const fmtClockText = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return fmtTime(new Date(2000, 0, 1, h, m)); };
export const windowLabel = (w: { start_time: string; end_time: string }) =>
  `${fmtClockText(w.start_time)}–${fmtClockText(w.end_time)}${w.end_time <= w.start_time ? " (next day)" : ""}`;

/** 22140 -> "6h 9m late"; within 5 minutes counts as on time */
export function fmtDrift(sec: number | null, late = "late", early = "early") {
  if (sec == null) return "–";
  if (Math.abs(sec) < 300) return "on time";
  return `${fmtDuration(Math.abs(sec))} ${sec > 0 ? late : early}`;
}

const STATUS: Record<WindowStatus, { label: string; color: "success" | "warning" | "danger" | "default" }> = {
  kept: { label: "Kept", color: "success" },
  disrupted: { label: "Disrupted", color: "warning" },
  missed: { label: "Missed", color: "danger" },
  broken: { label: "Broken", color: "danger" },
  in_progress: { label: "In progress", color: "default" },
  no_data: { label: "Not tracked", color: "default" },
};
export function StatusChip({ status }: { status: WindowStatus }) {
  const s = STATUS[status];
  return <Chip size="sm" variant="soft" color={s.color}><Chip.Label>{s.label}</Chip.Label></Chip>;
}

const KIND_LABEL: Record<WindowKind, string> = { within: "should happen", avoid: "should not happen" };
const nightOf = (day: string) => new Date(day + "T00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

// --- definitions (Categories) ------------------------------------------------------------

export function WindowsPanel() {
  const { categories, version } = useApp();
  const list = useLoad(() => api.listWindows(), [version]);
  const active = categories.filter((c) => !c.archived);
  return (
    <Panel title="Time windows" aside="When an activity should, or shouldn't, happen. Windows can cross midnight, e.g. Sleep 10 PM–7 AM.">
      <div className="flex flex-col divide-y divide-separator">
        {(list.data ?? []).map((w) => <WindowRow key={w.id} w={w} categories={categories} />)}
        {active.length > 0 ? <WindowRow categories={active} /> : <EmptyNote>Add a category first.</EmptyNote>}
      </div>
    </Panel>
  );
}

function WindowRow({ w, categories }: { w?: TimeWindow; categories: Category[] }) {
  const { act, hour12 } = useApp();
  const isNew = !w;
  const [categoryId, setCategoryId] = useState<number>(w?.category_id ?? categories[0]?.id);
  const [kind, setKind] = useState<WindowKind>(w?.kind ?? "within");
  const [start, setStart] = useState<Time>(toTime(w?.start_time ?? "22:00"));
  const [end, setEnd] = useState<Time>(toTime(w?.end_time ?? "07:00"));
  useEffect(() => {
    if (!w) return;
    setCategoryId(w.category_id); setKind(w.kind); setStart(toTime(w.start_time)); setEnd(toTime(w.end_time));
  }, [w?.category_id, w?.kind, w?.start_time, w?.end_time]);

  const body = (patch: Partial<{ categoryId: number; kind: WindowKind; startTime: string; endTime: string }> = {}) =>
    ({ categoryId, kind, startTime: fromTime(start), endTime: fromTime(end), ...patch });
  const save = (patch: Parameters<typeof body>[0] = {}) => { if (w) act(() => api.updateWindow({ id: w.id, ...body(patch) })); };
  const timeChanged = () => w && (fromTime(start) !== w.start_time || fromTime(end) !== w.end_time) && save();
  const crosses = fromTime(end) <= fromTime(start);

  return (
    <div className="grid grid-cols-[minmax(150px,1fr)_170px_120px_auto_120px_70px_80px] items-center gap-3 py-2.5">
      <Select aria-label="Category" value={String(categoryId)}
        onChange={(k) => { if (k == null) return; setCategoryId(Number(k)); save({ categoryId: Number(k) }); }}>
        <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
        <Select.Popover>
          <ListBox>
            {categories.map((c) => (
              <ListBox.Item key={c.id} id={String(c.id)} textValue={c.name}><Dot slot={c.color_slot} /> {c.name}<ListBox.ItemIndicator /></ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
      <Select aria-label="Should it happen in this window?" value={kind}
        onChange={(k) => { if (k == null) return; setKind(k as WindowKind); save({ kind: k as WindowKind }); }}>
        <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
        <Select.Popover>
          <ListBox>
            <ListBox.Item id="within" textValue="should happen">should happen<ListBox.ItemIndicator /></ListBox.Item>
            <ListBox.Item id="avoid" textValue="should not happen">should not happen<ListBox.ItemIndicator /></ListBox.Item>
          </ListBox>
        </Select.Popover>
      </Select>
      <TimeField aria-label="Window starts" value={start} onChange={(v) => v && setStart(v as Time)} onBlur={timeChanged} hourCycle={hour12 ? 12 : 24}>
        <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
      </TimeField>
      <span className="text-muted">to</span>
      <TimeField aria-label="Window ends" value={end} onChange={(v) => v && setEnd(v as Time)} onBlur={timeChanged} hourCycle={hour12 ? 12 : 24}>
        <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
      </TimeField>
      <span className="text-xs text-muted">{crosses ? "next day" : ""}</span>
      {isNew ? (
        <Button size="sm" variant="secondary" isDisabled={categoryId == null} className="justify-self-end"
          onPress={() => act(() => api.createWindow(body()))}>
          <Plus size={14} /> Add
        </Button>
      ) : (
        <Button isIconOnly size="sm" variant="ghost" aria-label="Delete window" className="justify-self-end text-danger"
          onPress={() => act(() => api.deleteWindow(w!.id))}><Trash2 size={15} /></Button>
      )}
    </div>
  );
}

// --- one occurrence, in words ---------------------------------------------------------------

/** What happened in one occurrence: the sentence Track and Insights both show. */
function describe(w: WindowReport, i: WindowInstance): ReactNode[] {
  const parts: ReactNode[] = [];
  if (w.kind === "avoid") {
    parts.push(i.in_seconds > 0
      ? <>{fmtDuration(i.in_seconds)} of {w.name} inside the window</>
      : <>no {w.name} inside the window</>);
    return parts;
  }
  if (i.status === "missed") return [<>no {w.name} logged for this window</>];
  if (i.actual_start) {
    parts.push(<>{w.name} {fmtTime(i.actual_start)}–{i.actual_end && i.status !== "in_progress" ? fmtTime(i.actual_end) : "now"}</>);
    parts.push(<>started {fmtDrift(i.start_drift)}</>);
    if (i.end_drift != null) parts.push(<>ended {fmtDrift(i.end_drift)}</>);
    parts.push(<>{fmtDuration(i.assigned_seconds - i.off_seconds)} of {fmtDuration(i.assigned_seconds)} inside the window</>);
  }
  return parts;
}

function Disruptions({ i }: { i: WindowInstance }) {
  if (!i.intrusions.length && i.untracked_seconds < 600) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {i.intrusions.length > 0 && <span className="font-medium text-foreground">Disrupted by</span>}
      {i.intrusions.map((x) => (
        <span key={x.category_id ?? "none"} className="inline-flex items-center gap-1.5">
          <Dot slot={x.category_id == null ? null : x.color_slot} size={8} />{x.name ?? "Uncategorized"} {fmtDuration(x.seconds)}
        </span>
      ))}
      {i.untracked_seconds >= 600 && <span>{fmtDuration(i.untracked_seconds)} of the window untracked</span>}
    </span>
  );
}

// --- Track: windows touching the day --------------------------------------------------------

export function DayWindows({ reports }: { reports: WindowReport[] }) {
  const rows = reports.flatMap((w) => w.instances.filter((i) => i.status !== "no_data").map((i) => ({ w, i })));
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {rows.map(({ w, i }) => (
        <div key={`${w.id}-${i.day}`} className="flex flex-col gap-1 rounded-xl border border-border px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Moon size={14} className="text-muted" />
            <span className="font-medium"><Dot slot={w.color_slot} size={8} /> {w.name} {KIND_LABEL[w.kind]} {windowLabel(w)}</span>
            <span className="text-xs text-muted">· window of {nightOf(i.day)}</span>
            <StatusChip status={i.status} />
          </div>
          <div className="flex flex-col gap-0.5 text-xs text-muted">
            <span>{describe(w, i).map((p, k) => <span key={k}>{k > 0 && " · "}{p}</span>)}</span>
            {w.kind === "within" && <Disruptions i={i} />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Window stretches overlapping [from, to), for the day strip. */
export function windowBands(reports: WindowReport[]) {
  return reports.flatMap((w) => w.instances.map((i) => ({ start: Date.parse(i.start), end: Date.parse(i.end), slot: w.color_slot, kind: w.kind, label: `${w.name} ${KIND_LABEL[w.kind]} ${windowLabel(w)}` })));
}

// --- Insights: night by night ----------------------------------------------------------------

const MIN_NIGHTS = 3;     // before stating a disruptor pattern
const MIN_DRIFT_DIFF = 30 * 60;

/** Plain-language patterns, only when the data backs them. */
function patterns(w: WindowReport): ReactNode[] {
  const out: ReactNode[] = [];
  const done = w.instances.filter((i) => i.status !== "no_data" && i.status !== "in_progress");
  if (w.kind !== "within" || done.length < MIN_NIGHTS) return out;
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

  // for each activity that shows up in the window: does it go with a later start?
  const cats = new Map<string, { name: string; nights: WindowInstance[] }>();
  done.forEach((i) => i.intrusions.forEach((x) => {
    const k = String(x.category_id);
    if (!cats.has(k)) cats.set(k, { name: x.name ?? "Uncategorized", nights: [] });
    cats.get(k)!.nights.push(i);
  }));
  for (const [k, c] of cats) {
    const without = done.filter((i) => !i.intrusions.some((x) => String(x.category_id) === k));
    if (c.nights.length < MIN_NIGHTS || without.length < MIN_NIGHTS) continue;
    const a = median(c.nights.map((i) => i.start_drift).filter((x): x is number => x != null));
    const b = median(without.map((i) => i.start_drift).filter((x): x is number => x != null));
    if (a == null || b == null || Math.abs(a - b) < MIN_DRIFT_DIFF) continue;
    out.push(<>On nights with <strong>{c.name}</strong> in the window, {w.name} started {fmtDuration(Math.abs(a - b))} {a > b ? "later" : "earlier"} ({c.nights.length} nights vs {without.length}).</>);
  }

  // weekend vs weekday start
  const isWeekend = (i: WindowInstance) => { const d = new Date(i.day + "T00:00").getDay(); return d === 5 || d === 6; };
  const we = median(done.filter(isWeekend).map((i) => i.start_drift).filter((x): x is number => x != null));
  const wd = median(done.filter((i) => !isWeekend(i)).map((i) => i.start_drift).filter((x): x is number => x != null));
  if (we != null && wd != null && done.filter(isWeekend).length >= 2 && done.filter((i) => !isWeekend(i)).length >= MIN_NIGHTS && Math.abs(we - wd) >= MIN_DRIFT_DIFF) {
    out.push(<>Friday and Saturday nights start {fmtDuration(Math.abs(we - wd))} {we > wd ? "later" : "earlier"} than the rest of the week.</>);
  }
  return out;
}

export function WindowsSection({ reports }: { reports: WindowReport[] }) {
  if (!reports.length) {
    return (
      <Panel title="Time windows">
        <EmptyNote>No windows yet. In Categories, give an activity a window, e.g. Sleep 10 PM–7 AM, to see how well you keep to it.</EmptyNote>
      </Panel>
    );
  }
  return <>{reports.map((w) => <WindowCard key={w.id} w={w} />)}</>;
}

function WindowCard({ w }: { w: WindowReport }) {
  const s = w.summary;
  const shown = w.instances.filter((i) => i.status !== "no_data");
  const title = <span className="inline-flex items-center gap-2"><Dot slot={w.color_slot} />{w.name} {KIND_LABEL[w.kind]} {windowLabel(w)}</span>;
  if (!shown.length) return <Panel title={title}><EmptyNote>Nothing tracked around this window in the last 28 days.</EmptyNote></Panel>;

  // who takes over the window, across all nights
  const by = new Map<string, { name: string; slot: number | null; seconds: number; nights: number }>();
  shown.forEach((i) => i.intrusions.forEach((x) => {
    const k = String(x.category_id);
    const cur = by.get(k) ?? { name: x.name ?? "Uncategorized", slot: x.category_id == null ? null : x.color_slot, seconds: 0, nights: 0 };
    cur.seconds += x.seconds; cur.nights += 1; by.set(k, cur);
  }));
  const disruptors = [...by.values()].sort((a, b) => b.seconds - a.seconds);
  const pats = patterns(w);

  return (
    <Panel title={title} aside={`${s.nights} tracked ${s.nights === 1 ? "night" : "nights"} in the last 28 days`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {w.kind === "within" ? <>
          <Stat label="Kept" value={<>{s.kept}<span className="text-base text-muted"> / {s.nights}</span></>}
            sub={[s.disrupted && `${s.disrupted} disrupted`, s.missed && `${s.missed} missed`].filter(Boolean).join(" · ") || "every tracked night"} />
          <Stat label="Starts (median)" value={fmtDrift(s.median_start_drift)} sub={`window opens ${fmtClockText(w.start_time)}`} />
          <Stat label="Ends (median)" value={fmtDrift(s.median_end_drift)} sub={`window closes ${fmtClockText(w.end_time)}`} />
          <Stat label="Inside the window" value={fmtPct(s.in_window_share)} sub={`of ${w.name} time · ${fmtDuration(s.avg_intrusion_seconds ?? 0)} of other things per night`} />
        </> : <>
          <Stat label="Kept" value={<>{s.kept}<span className="text-base text-muted"> / {s.nights}</span></>} sub={s.broken ? `${s.broken} broken` : "every tracked night"} />
          <Stat label="Inside the window" value={fmtDuration(s.avg_in_seconds ?? 0)} sub="on average per night" />
        </>}
      </div>

      {pats.length > 0 && (
        <ul className="flex flex-col gap-2 rounded-2xl border border-border p-4">
          {pats.map((p, k) => <li key={k} className="flex gap-3 text-sm leading-relaxed"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" /><span>{p}</span></li>)}
        </ul>
      )}

      {w.kind === "within" && disruptors.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted">What takes over the window</h3>
          {disruptors.map((d) => (
            <div key={d.name} className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2"><Dot slot={d.slot as never} />{d.name}</span>
              <span className="tnum text-muted"><strong className="text-foreground">{fmtDuration(d.seconds)}</strong> over {d.nights} {d.nights === 1 ? "night" : "nights"}</span>
            </div>
          ))}
        </div>
      )}

      <Nights w={w} nights={shown.slice(0, 14)} />
    </Panel>
  );
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl bg-surface-secondary p-3.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="text-xl font-semibold tracking-tight">{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </div>
  );
}

/** One row per night: the window (shaded), the activity's own sessions, and whatever else
 *  happened around it, on a shared clock axis so late starts line up visibly. */
function Nights({ w, nights }: { w: WindowReport; nights: WindowInstance[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [open, setOpen] = useState<string | null>(null);
  const margin = (nights[0]?.margin_seconds ?? 6 * 3600) * 1000;
  const L = 96, R = 8, ROW = 22, T = 18;
  const winLen = Date.parse(nights[0].end) - Date.parse(nights[0].start);
  const span = winLen + 2 * margin;
  const x = (offset: number) => L + ((offset + margin) / span) * (width - L - R);
  // wall-clock ticks every 3 hours, as offsets from the window start
  const ws0 = Date.parse(nights[0].start);
  const t = new Date(ws0 - margin); t.setMinutes(0, 0, 0);
  const ticks: { off: number; label: string }[] = [];
  for (; t.getTime() <= ws0 + winLen + margin; t.setHours(t.getHours() + 1)) {
    if (t.getTime() >= ws0 - margin && t.getHours() % 3 === 0) ticks.push({ off: t.getTime() - ws0, label: fmtHour(t.getHours()) });
  }

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted">Night by night (shaded = the window; click a row for details)</h3>
      <div ref={ref} className="chart">
        {width > 0 && (
          <svg width={width} height={T + nights.length * ROW} role="img" aria-label={`${w.name} window, night by night`}>
            <defs>
              <pattern id="win-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="5" stroke="var(--axis)" strokeWidth="2" />
              </pattern>
            </defs>
            {ticks.map((t) => (
              <g key={t.off}>
                <line x1={x(t.off)} x2={x(t.off)} y1={T - 4} y2={T + nights.length * ROW} stroke="var(--grid)" />
                <text x={x(t.off)} y={10} textAnchor="middle">{t.label}</text>
              </g>
            ))}
            {nights.map((i, r) => {
              const ws = Date.parse(i.start), y = T + r * ROW;
              return (
                <g key={i.day} className="cursor-pointer" onClick={() => setOpen(open === i.day ? null : i.day)}>
                  <rect x={0} y={y} width={width} height={ROW} fill={open === i.day ? "var(--q0)" : "transparent"} />
                  <text x={0} y={y + ROW / 2 + 4}>{new Date(i.day + "T00:00").toLocaleDateString([], { weekday: "short", day: "numeric" })}</text>
                  <rect x={x(0)} y={y + 2} width={x(Date.parse(i.end) - ws) - x(0)} height={ROW - 4} rx={4}
                    fill={w.kind === "within" ? `color-mix(in oklab, ${slotColor(w.color_slot)} 14%, transparent)` : "url(#win-hatch)"}
                    stroke={slotColor(w.color_slot)} strokeOpacity={0.5} strokeDasharray="3 3" />
                  {i.spans.map((sp, k) => {
                    const a = Date.parse(sp.start) - ws, b = Date.parse(sp.end) - ws;
                    return <rect key={k} x={x(a)} y={y + (sp.own ? 5 : 8)} width={Math.max(1.5, x(b) - x(a) - 1)} height={sp.own ? ROW - 10 : ROW - 16} rx={3}
                      fill={slotColor(sp.category_id == null ? null : sp.color_slot)} opacity={sp.own ? 1 : 0.75}>
                      <title>{`${sp.name ?? "Uncategorized"} ${fmtTime(sp.start)}–${fmtTime(sp.end)}`}</title>
                    </rect>;
                  })}
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {open && (() => {
        const i = nights.find((n) => n.day === open)!;
        return (
          <div className="flex flex-col gap-1 rounded-xl border border-border px-3 py-2 text-sm">
            <span className="flex items-center gap-2 font-medium">Window of {nightOf(i.day)} <StatusChip status={i.status} /></span>
            <span className="text-xs text-muted">{describe(w, i).map((p, k) => <span key={k}>{k > 0 && " · "}{p}</span>)}</span>
            {w.kind === "within" && <span className="text-xs text-muted"><Disruptions i={i} /></span>}
          </div>
        );
      })()}
    </div>
  );
}
