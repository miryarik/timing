// Plan: the week the user means to have, how the real week compares, and what to change.
//   Suggestions    concrete adjustments from their own data (advice.ts)
//   Plan vs reality planned time against what was logged, per activity and per day
//   Your plan      the editable week; "Build my plan from goals" fills it from targets and windows

import { useMemo, useState } from "react";
import { Button, Chip, ListBox, Modal, Select, TimeField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { Time } from "@internationalized/date";
import { CalendarRange, Lightbulb, Plus, Trash2, Wand2 } from "lucide-react";
import { api, type BlockStatus, type Category, type Entry, type PlanBlock, type PlanOccurrence, type PlanVsActual } from "../api";
import { buildAdvice, type Advice, type Confidence } from "../advice";
import { suggestPlan, type PlanSuggestion } from "../plan";
import { Dot, EmptyNote, PageHeader, Panel, slotColor, useApp, useLoad } from "../shared";
import { addDays, fmtClockMinutes, fmtDuration, fmtHourShort, fmtPct, fmtTime, makeRange, startOfDay, toHHMM, toMinutes } from "../time";
import { Segmented } from "./Breakdown";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DOW_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

type RangeKey = "week" | "last7" | "last28";
const RANGES: { key: RangeKey; label: string }[] = [
  { key: "week", label: "This week" }, { key: "last7", label: "Last 7 days" }, { key: "last28", label: "Last 4 weeks" },
];
function rangeOf(key: RangeKey) {
  if (key !== "last28") return makeRange(key);
  const to = addDays(startOfDay(new Date()), 1);
  return { from: addDays(to, -28), to };
}

export default function Plan() {
  const { version, categories } = useApp();
  const plan = useLoad(() => api.listPlan(), [version]);
  const blocks = plan.data ?? [];

  return (
    <>
      <PageHeader title="Plan" subtitle="The week you're aiming for, how the real one compares, and what to change" />
      {plan.error && <p className="text-sm text-danger">{plan.error}</p>}
      {plan.data && blocks.length === 0 && <GetStarted categories={categories} />}
      <Suggestions />
      {blocks.length > 0 && <Reality />}
      {plan.data && <WeekPlan blocks={blocks} />}
    </>
  );
}

// --- first run -------------------------------------------------------------------------------

function GetStarted({ categories }: { categories: Category[] }) {
  const targets = categories.filter((c) => !c.archived && c.weekly_target_minutes);
  const windows = useLoad(() => api.listWindows(), []);
  const ready = targets.length > 0 || (windows.data ?? []).some((w) => w.kind === "within");
  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Wand2 size={16} className="text-accent" />Start with a plan</span>}>
      <p className="text-sm leading-relaxed">
        A plan is your ideal week: when you'd like to sleep, study, work out, and so on. Once you have one, this page shows how
        your real days compare and suggests small changes that would get you closer.
      </p>
      {ready
        ? <p className="text-sm leading-relaxed text-muted">
            Use <strong className="text-foreground">Build my plan from goals</strong> below. It uses your weekly targets
            {targets.length > 0 && <> ({targets.map((c) => `${c.name} ${fmtDuration(c.weekly_target_minutes! * 60)}`).join(", ")})</>} and
            time windows, and puts sessions at the hours you already tend to do them. You can move or delete any block afterwards.
          </p>
        : <p className="text-sm leading-relaxed text-muted">
            First tell the app what you're aiming for: in <strong className="text-foreground">Categories</strong>, give an activity a
            weekly target (e.g. Study 20h) or a time window (e.g. Sleep 10 PM–7 AM). Or add blocks to the week below by hand.
          </p>}
    </Panel>
  );
}

// --- suggestions -----------------------------------------------------------------------------

const CONF: Record<Confidence, { label: string; color: "default" | "accent" | "success" }> = {
  early: { label: "Early guess", color: "default" },
  some: { label: "Some evidence", color: "accent" },
  solid: { label: "Clear pattern", color: "success" },
};

function Suggestions() {
  const { version } = useApp();
  const now = useMemo(() => new Date(), [version]);
  const to = addDays(startOfDay(now), 1);
  const data = useLoad(async () => {
    const [windows, insights, report, plan] = await Promise.all([
      api.windows(addDays(to, -14), to), api.insights(28), api.report(addDays(to, -7), to), api.planVsActual(addDays(to, -7), to),
    ]);
    return buildAdvice({ windows, goals: insights.goals, negative: report.negative, plan, now });
  }, [version]);
  const [all, setAll] = useState(false);
  const list = data.data ?? [];
  const shown = all ? list : list.slice(0, 3);

  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Lightbulb size={16} className="text-accent" />Suggestions</span>}
      aside="From your last two weeks, biggest gain first">
      {data.error && <p className="text-sm text-danger">{data.error}</p>}
      {data.data && !list.length && <EmptyNote>Nothing to change right now. Suggestions appear as patterns show up in what you log.</EmptyNote>}
      <div className="flex flex-col gap-3">
        {shown.map((a) => <AdviceCard key={a.id} a={a} />)}
      </div>
      {list.length > 3 && (
        <Button size="sm" variant="ghost" className="self-start" onPress={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${list.length} suggestions`}
        </Button>
      )}
    </Panel>
  );
}

function AdviceCard({ a }: { a: Advice }) {
  const c = CONF[a.confidence];
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold">{a.title}</h3>
        <Chip size="sm" variant="soft" color={c.color}><Chip.Label>{c.label}</Chip.Label></Chip>
      </div>
      <p className="text-sm leading-relaxed text-muted">{a.why}</p>
      {a.impact && <p className="text-sm leading-relaxed"><strong>What you'd gain:</strong> {a.impact}</p>}
      {a.steps && (
        <ol className="flex flex-col gap-1 rounded-xl bg-surface-secondary p-3 text-sm">
          {(a.steps.length > 5 ? [...a.steps.slice(0, 3), { when: "…", what: "" }, a.steps[a.steps.length - 1]] : a.steps).map((s, i) => (
            <li key={i} className="flex justify-between gap-4"><span className="text-muted">{s.when}</span><span className="tnum">{s.what}</span></li>
          ))}
        </ol>
      )}
      <span className="text-xs text-muted">{a.basis}</span>
    </div>
  );
}

// --- plan vs reality -------------------------------------------------------------------------

const BLOCK_STATUS: Record<BlockStatus, { label: string; color: "success" | "warning" | "danger" | "default" }> = {
  kept: { label: "Kept", color: "success" },
  partial: { label: "Partly", color: "warning" },
  missed: { label: "Missed", color: "danger" },
  untracked: { label: "Not logged", color: "default" },
  in_progress: { label: "Now", color: "default" },
  upcoming: { label: "Upcoming", color: "default" },
};

function Reality() {
  const { version } = useApp();
  const [key, setKey] = useState<RangeKey>("week");
  const range = useMemo(() => rangeOf(key), [key]);
  const pva = useLoad(() => api.planVsActual(range.from, range.to), [key, version]);
  const entries = useLoad(() => api.listEntries(range.from, range.to), [key, version]);
  const p = pva.data;

  return (
    <Panel title={<span className="inline-flex items-center gap-2"><CalendarRange size={16} className="text-accent" />Plan vs reality</span>}
      aside={<Segmented label="Range" value={key} onChange={setKey} options={RANGES} />}>
      {pva.error && <p className="text-sm text-danger">{pva.error}</p>}
      {p && <RealityBody p={p} entries={entries.data ?? []} from={range.from} to={range.to} lanes={key !== "last28"} />}
    </Panel>
  );
}

function RealityBody({ p, entries, from, to, lanes }: { p: PlanVsActual; entries: Entry[]; from: Date; to: Date; lanes: boolean }) {
  const past = p.blocks.filter((b) => b.status !== "upcoming" && b.status !== "in_progress");
  const count = (s: BlockStatus) => past.filter((b) => b.status === s).length;
  const planned = p.by_category.filter((c) => c.planned_total_seconds > 0);
  const upcoming = p.blocks.filter((b) => b.status === "upcoming");

  // what following the plan would have changed: per activity, the planned time it didn't
  // get, minus the time it spent inside other activities' blocks
  const net = new Map<string, { name: string; s: number }>();
  const bump = (id: number | null, name: string | null, d: number) => {
    const k = String(id), cur = net.get(k) ?? { name: name ?? "Uncategorized", s: 0 };
    cur.s += d; net.set(k, cur);
  };
  planned.forEach((c) => bump(c.category_id, c.name, c.planned_seconds - c.kept_seconds));
  past.forEach((b) => b.replaced_by.forEach((r) => bump(r.category_id, r.name, -r.seconds)));
  const gains = [...net.values()].filter((x) => x.s >= 15 * 60).sort((a, b) => b.s - a.s);
  const losses = [...net.values()].filter((x) => x.s <= -15 * 60).sort((a, b) => a.s - b.s);

  if (!p.blocks.length) return <EmptyNote>No planned blocks fall in this range.</EmptyNote>;
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-2xl font-semibold tracking-tight">
          {p.kept_share == null ? "Nothing to compare yet" : <>You followed <span className="text-accent">{fmtPct(p.kept_share)}</span> of your plan</>}
        </p>
        <p className="text-sm text-muted">
          {past.length > 0 ? `${count("kept")} of ${past.length} blocks kept · ${count("partial")} partly · ${count("missed")} replaced by something else · ${count("untracked")} not logged` : "No blocks have finished yet."}
          {upcoming.length > 0 && ` · ${upcoming.length} still to come (${fmtDuration(upcoming.reduce((t, b) => t + b.length_seconds, 0))})`}
        </p>
      </div>

      {(gains.length > 0 || losses.length > 0) && (
        <div className="rounded-2xl bg-surface-secondary p-4 text-sm leading-relaxed">
          <h3 className="mb-1 font-medium">If you'd stuck to the plan</h3>
          {gains.length > 0 && <p>You'd have {gains.map((g, i) => <span key={g.name}>{i > 0 && ", "}<strong>{fmtDuration(g.s)} more {g.name}</strong></span>)}</p>}
          {losses.length > 0 && <p className="text-muted">{gains.length ? "and " : "You'd have "}{losses.map((l, i) => <span key={l.name}>{i > 0 && ", "}{fmtDuration(-l.s)} less {l.name}</span>)}.</p>}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {planned.map((c) => {
          const max = Math.max(c.planned_seconds, c.actual_seconds, 1);
          return (
            <div key={c.category_id} className="grid grid-cols-[140px_1fr] items-center gap-x-4 gap-y-1 sm:grid-cols-[160px_1fr_auto]">
              <span className="flex items-center gap-2 truncate text-sm font-medium"><Dot slot={c.color_slot} />{c.name}</span>
              <div className="flex flex-col gap-1">
                <Bar share={c.planned_seconds / max} slot={c.color_slot} outline />
                <Bar share={c.actual_seconds / max} slot={c.color_slot} inner={c.kept_seconds / max} />
              </div>
              <span className="tnum col-start-2 text-xs text-muted sm:col-start-auto sm:text-right">
                planned {fmtDuration(c.planned_seconds)} · did <strong className="text-foreground">{fmtDuration(c.actual_seconds)}</strong>
                <br />{fmtDuration(c.kept_seconds)} of it in planned time
              </span>
            </div>
          );
        })}
        <p className="text-xs text-muted">Outline: planned so far. Filled: what you did; the darker part happened inside its planned blocks.</p>
      </div>

      {lanes && <DayLanes p={p} entries={entries} from={from} to={to} />}
      <Misses blocks={past} />
    </>
  );
}

function Bar({ share, slot, outline, inner }: { share: number; slot: number; outline?: boolean; inner?: number }) {
  const c = slotColor(slot as never);
  return (
    <div className="h-2.5 w-full">
      <div className="relative h-full overflow-hidden rounded-full" style={{ width: `${Math.max(share * 100, share > 0 ? 1 : 0)}%`,
        border: outline ? `1.5px dashed ${c}` : undefined, background: outline ? undefined : `color-mix(in oklab, ${c} 45%, transparent)` }}>
        {inner != null && share > 0 && <div className="absolute inset-y-0 left-0" style={{ width: `${(inner / share) * 100}%`, background: c }} />}
      </div>
    </div>
  );
}

/** One row per day: planned blocks as outlines, what was logged as filled bars. */
function DayLanes({ p, entries, from, to }: { p: PlanVsActual; entries: Entry[]; from: Date; to: Date }) {
  const days: Date[] = [];
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) days.push(d);
  const clip = (s: Date, e: Date, day: Date) => {
    const a = Math.max(s.getTime(), day.getTime()), b = Math.min(e.getTime(), addDays(day, 1).getTime());
    return b > a ? { left: (a - day.getTime()) / 864e5, width: (b - a) / 864e5 } : null;
  };
  const now = new Date();
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted">Day by day</h3>
      <HourAxis />
      {days.map((day) => (
        <div key={day.getTime()} className="grid grid-cols-[48px_1fr] items-center gap-2">
          <span className="text-xs text-muted">{DOW[(day.getDay() + 6) % 7]} {day.getDate()}</span>
          <div className="relative h-7 rounded-md bg-surface-secondary">
            {p.blocks.map((b) => {
              const g = clip(new Date(b.start), new Date(b.end), day);
              return g && <div key={`${b.block_id}-${b.day}`} className="absolute inset-y-0 rounded-md" title={`${b.name} planned ${fmtTime(b.start)}–${fmtTime(b.end)}`}
                style={{ left: `${g.left * 100}%`, width: `${g.width * 100}%`, border: `1.5px dashed ${slotColor(b.color_slot)}` }} />;
            })}
            {entries.map((e) => {
              const g = clip(new Date(e.started_at), e.ended_at ? new Date(e.ended_at) : now, day);
              return g && <div key={e.id} className="absolute inset-y-1.5 rounded-sm" title={`${e.category_name ?? "Uncategorized"} ${fmtTime(e.started_at)}–${e.ended_at ? fmtTime(e.ended_at) : "now"}`}
                style={{ left: `${g.left * 100}%`, width: `${g.width * 100}%`, background: slotColor(e.color_slot) }} />;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function HourAxis() {
  return (
    <div className="grid grid-cols-[48px_1fr] gap-2">
      <span />
      <div className="relative h-4 text-[11px] text-muted">
        {HOURS.map((h) => <span key={h} className="tnum absolute -translate-x-1/2 first:translate-x-0" style={{ left: `${(h / 24) * 100}%` }}>{fmtHourShort(h)}</span>)}
      </div>
    </div>
  );
}

function Misses({ blocks }: { blocks: PlanOccurrence[] }) {
  const missed = blocks.filter((b) => b.status !== "kept").sort((a, b) => (b.length_seconds - b.kept_seconds) - (a.length_seconds - a.kept_seconds)).slice(0, 6);
  if (!missed.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted">Blocks that slipped most</h3>
      {missed.map((b) => {
        const s = BLOCK_STATUS[b.status], top = b.replaced_by[0];
        return (
          <div key={`${b.block_id}-${b.day}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
            <span className="flex items-center gap-2">
              <Dot slot={b.color_slot} />
              <span>{b.name}, {new Date(b.day + "T00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} {fmtTime(b.start)}–{fmtTime(b.end)}</span>
            </span>
            <span className="flex items-center gap-2 text-muted">
              {top ? <>{top.name ?? "Uncategorized"} took {fmtDuration(top.seconds)}</> : b.untracked_seconds > 0 ? <>{fmtDuration(b.untracked_seconds)} not logged</> : null}
              <Chip size="sm" variant="soft" color={s.color}><Chip.Label>{s.label}</Chip.Label></Chip>
            </span>
          </div>
        );
      })}
    </div>
  );
}

// --- the plan itself -------------------------------------------------------------------------

type Draft = { id?: number; categoryId: number; days: number[]; start: string; end: string };
const len = (s: string, e: string) => { const a = toMinutes(s), b = toMinutes(e); return b > a ? b - a : b + 1440 - a; };

function WeekPlan({ blocks }: { blocks: PlanBlock[] }) {
  const { categories, act } = useApp();
  const active = categories.filter((c) => !c.archived);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [built, setBuilt] = useState<PlanSuggestion | null>(null);

  const build = async () => {
    const [windows, profiles, existing] = await Promise.all([api.listWindows(), api.categoryProfile(28), api.listPlan()]);
    const s = suggestPlan({ categories, windows, profiles, existing });
    await act(() => api.replaceSuggestedPlan(s.blocks));
    setBuilt(s);
  };
  const add = (dow: number, minute: number) => {
    if (!active.length) return;
    const start = Math.floor(minute / 30) * 30;
    setDraft({ categoryId: active[0].id, days: [dow], start: toHHMM(start), end: toHHMM(start + 60) });
  };

  // per-day segments; a block that crosses midnight continues on the next row
  const rows: { b: PlanBlock; from: number; to: number }[][] = DOW.map(() => []);
  for (const b of blocks) {
    const s = toMinutes(b.start_time), e = toMinutes(b.end_time);
    if (e > s) rows[b.dow - 1].push({ b, from: s, to: e });
    else { rows[b.dow - 1].push({ b, from: s, to: 1440 }); if (e > 0) rows[b.dow % 7].push({ b, from: 0, to: e }); }
  }
  const totals = new Map<number, number>();
  blocks.forEach((b) => totals.set(b.category_id, (totals.get(b.category_id) ?? 0) + len(b.start_time, b.end_time) * 60));
  const hasSuggested = blocks.some((b) => b.source === "suggested");

  return (
    <Panel title="Your plan" aside={
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" isDisabled={!active.length} onPress={() => add(((new Date().getDay() + 6) % 7) + 1, 18 * 60)}><Plus size={14} />Add block</Button>
        <Button size="sm" onPress={build}><Wand2 size={14} />{hasSuggested ? "Rebuild from goals" : "Build my plan from goals"}</Button>
      </div>}>
      {built && (
        <div className="rounded-2xl bg-surface-secondary p-3 text-sm leading-relaxed">
          {built.blocks.length ? `Placed ${built.blocks.length} blocks from your targets and windows. Blocks you added or edited yourself were kept.` : "Nothing to place: add a weekly target or a time window in Categories."}
          {built.unplaced.map((u) => <span key={u.category_id}> {fmtDuration(u.minutes * 60)} of {u.name} didn't fit; try a smaller target or fewer fixed blocks.</span>)}
        </div>
      )}
      <p className="text-xs text-muted">Click a block to change it, or an empty spot to add one there.</p>
      <div className="flex flex-col gap-1.5">
        <HourAxis />
        {rows.map((segs, i) => (
          <div key={i} className="grid grid-cols-[48px_1fr] items-center gap-2">
            <span className="text-xs text-muted">{DOW[i]}</span>
            <div className="relative h-9 cursor-copy rounded-md bg-surface-secondary"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); add(i + 1, ((e.clientX - r.left) / r.width) * 1440); }}>
              {[6, 12, 18].map((h) => <span key={h} aria-hidden className="absolute inset-y-0 w-px bg-separator" style={{ left: `${(h / 24) * 100}%` }} />)}
              {segs.map(({ b, from, to }) => {
                const c = byId.get(b.category_id);
                return (
                  <button key={`${b.id}-${from}`} type="button"
                    className="absolute inset-y-1 flex cursor-pointer items-center overflow-hidden rounded-md px-1.5 text-left text-[11px] font-medium text-white"
                    style={{ left: `${(from / 1440) * 100}%`, width: `${((to - from) / 1440) * 100}%`, background: slotColor(c?.color_slot) }}
                    title={`${c?.name ?? "?"} ${fmtClockMinutes(toMinutes(b.start_time))}–${fmtClockMinutes(toMinutes(b.end_time))}`}
                    onClick={(e) => { e.stopPropagation(); setDraft({ id: b.id, categoryId: b.category_id, days: [b.dow], start: b.start_time.slice(0, 5), end: b.end_time.slice(0, 5) }); }}>
                    <span className="truncate">{c?.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {totals.size > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {[...totals.entries()].sort((a, b) => b[1] - a[1]).map(([id, s]) => {
            const c = byId.get(id);
            const target = c?.weekly_target_minutes ? c.weekly_target_minutes * 60 : null;
            return (
              <span key={id} className="flex items-center gap-2">
                <Dot slot={c?.color_slot} />{c?.name}
                <span className="tnum text-muted">{fmtDuration(s)} a week{target != null && ` (target ${fmtDuration(target)})`}</span>
              </span>
            );
          })}
        </div>
      )}
      {draft && <BlockEditor draft={draft} categories={active} onClose={() => setDraft(null)} />}
    </Panel>
  );
}

const toTime = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Time(h, m); };
const fromTime = (t: Time) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;

function BlockEditor({ draft, categories, onClose }: { draft: Draft; categories: Category[]; onClose: () => void }) {
  const { act, hour12 } = useApp();
  const [d, setD] = useState(draft);
  const isNew = d.id == null;
  const valid = d.days.length > 0 && d.start !== d.end;
  const save = async () => {
    const ok = await act(async () => {
      if (isNew) await api.createPlanBlocks({ categoryId: d.categoryId, days: d.days, startTime: d.start, endTime: d.end });
      else await api.updatePlanBlock({ id: d.id!, categoryId: d.categoryId, dow: d.days[0], startTime: d.start, endTime: d.end });
      return true;
    });
    if (ok) onClose();
  };
  const remove = async () => { await act(() => api.deletePlanBlock(d.id!)); onClose(); };

  return (
    <Modal.Backdrop isOpen onOpenChange={(o) => !o && onClose()}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.Header><Modal.Heading>{isNew ? "Add to your plan" : "Change block"}</Modal.Heading></Modal.Header>
          <Modal.Body className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Activity</span>
              <Select aria-label="Activity" value={String(d.categoryId)} onChange={(k) => k != null && setD({ ...d, categoryId: Number(k) })}>
                <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {categories.map((c) => <ListBox.Item key={c.id} id={String(c.id)} textValue={c.name}><Dot slot={c.color_slot} /> {c.name}<ListBox.ItemIndicator /></ListBox.Item>)}
                  </ListBox>
                </Select.Popover>
              </Select>
            </label>
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">{isNew ? "Days" : "Day"}</span>
              <ToggleButtonGroup aria-label="Days" size="sm" selectionMode={isNew ? "multiple" : "single"} disallowEmptySelection={!isNew}
                selectedKeys={d.days.map(String)} onSelectionChange={(keys) => setD({ ...d, days: [...keys].map(Number).sort() })}>
                {DOW.map((n, i) => <ToggleButton key={i} id={String(i + 1)} aria-label={DOW_LONG[i]}>{n}</ToggleButton>)}
              </ToggleButtonGroup>
              {isNew && (
                <div className="flex gap-3 text-xs">
                  <button type="button" className="text-accent" onClick={() => setD({ ...d, days: [1, 2, 3, 4, 5] })}>Weekdays</button>
                  <button type="button" className="text-accent" onClick={() => setD({ ...d, days: [6, 7] })}>Weekend</button>
                  <button type="button" className="text-accent" onClick={() => setD({ ...d, days: [1, 2, 3, 4, 5, 6, 7] })}>Every day</button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3 text-sm">
              <label className="flex flex-col gap-1.5"><span className="font-medium">From</span>
                <TimeField aria-label="From" value={toTime(d.start)} onChange={(v) => v && setD({ ...d, start: fromTime(v as Time) })} hourCycle={hour12 ? 12 : 24}>
                  <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
                </TimeField>
              </label>
              <label className="flex flex-col gap-1.5"><span className="font-medium">To</span>
                <TimeField aria-label="To" value={toTime(d.end)} onChange={(v) => v && setD({ ...d, end: fromTime(v as Time) })} hourCycle={hour12 ? 12 : 24}>
                  <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
                </TimeField>
              </label>
              <span className="pb-2 text-muted">{d.start === d.end ? "pick an end time" : `${fmtDuration(len(d.start, d.end) * 60)}${d.end < d.start ? ", ends the next day" : ""}`}</span>
            </div>
          </Modal.Body>
          <Modal.Footer className="flex justify-between">
            {!isNew ? <Button variant="ghost" className="text-danger" onPress={remove}><Trash2 size={14} />Delete</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="secondary" onPress={onClose}>Cancel</Button>
              <Button isDisabled={!valid} onPress={save}>{isNew ? "Add" : "Save"}</Button>
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

