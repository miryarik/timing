import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Card, Chip, InputGroup, Kbd, Label, ListBox, Select, Switch, TextField, TimeField, Tooltip, toast, Input } from "@heroui/react";
import { Time } from "@internationalized/date";
import { ChevronLeft, ChevronRight, Flag, Pencil, Play, Plus, Square, Trash2, TriangleAlert } from "lucide-react";
import { planOverlap, type OverlapPlan } from "../overlap";
import { DayWindows, windowBands } from "./Windows";
import { api, type Category, type Entry, type NegReason, type NegSpan, type Recent, type Slot } from "../api";
import { CategoryChip, Dot, EmptyNote, TagList, slotColor, useApp, useLoad, useNow } from "../shared";
import {
  addDays, fmtClock, fmtDay, fmtDuration, fmtHour, fmtTime, getHour12, parseQuick, startOfDay, type Parsed,
} from "../time";
import { VizTooltip, useWidth, type Tip } from "../charts/common";

const MIN_GAP_SECONDS = 5 * 60;

/** Lowest palette slot no active category uses; never invents a 9th hue. */
export function nextSlot(categories: Category[]): Slot {
  const used = new Map<number, number>();
  categories.filter((c) => !c.archived).forEach((c) => used.set(c.color_slot, (used.get(c.color_slot) ?? 0) + 1));
  for (let s = 1; s <= 8; s++) if (!used.has(s)) return s as Slot;
  return ([1, 2, 3, 4, 5, 6, 7, 8] as Slot[]).sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0];
}

export default function Today() {
  const { current, version } = useApp();
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<{ start: Date; end: Date } | null>(null);

  const entries = useLoad(() => api.listEntries(day, addDays(day, 1)), [day.getTime(), version]);
  const recents = useLoad(() => api.recentActivities(8), [version]);
  const neg = useLoad(() => api.negativeSpans(day, addDays(day, 1)), [day.getTime(), version]);
  const spans = neg.data ?? [];
  const wins = useLoad(() => api.windows(day, addDays(day, 1)), [day.getTime(), version]);
  const isToday = day.getTime() === startOfDay(new Date()).getTime();

  const openNew = (start: Date, end: Date) => { setDraft({ start, end }); setEditing("new"); };

  return (
    <>
      {current ? <RunningTimer entry={current} /> : <UpNext />}
      <ActivityTiles />
      <QuickEntry />
      {recents.data && recents.data.length > 0 && <Recents items={recents.data} />}

      <Card>
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <Button isIconOnly size="sm" variant="ghost" aria-label="Previous day" onPress={() => setDay(addDays(day, -1))}><ChevronLeft size={16} /></Button>
            <Card.Title className="min-w-40 text-center text-base font-semibold">{isToday ? "Today" : fmtDay(day)}</Card.Title>
            <Button isIconOnly size="sm" variant="ghost" aria-label="Next day" isDisabled={isToday} onPress={() => setDay(addDays(day, 1))}><ChevronRight size={16} /></Button>
            {!isToday && <Button size="sm" variant="ghost" onPress={() => setDay(startOfDay(new Date()))}>Today</Button>}
          </div>
          <div className="flex items-center gap-3">
            <DayNegative spans={spans} />
            <DayTotal entries={entries.data ?? []} day={day} />
            <Button size="sm" variant="secondary" onPress={() => {
              const end = new Date(Math.min(Date.now(), addDays(day, 1).getTime() - 60000));
              openNew(new Date(end.getTime() - 30 * 60000), end);
            }}>
              <Plus size={14} /> Log time I forgot
            </Button>
          </div>
        </Card.Header>
        <Card.Content className="flex flex-col gap-3">
          <DayStrip entries={entries.data ?? []} day={day} spans={spans} bands={windowBands(wins.data ?? [])} />
          <DayWindows reports={wins.data ?? []} />
          {editing === "new" && draft && (
            <EntryEditor
              initial={{ description: "", category_id: null, tags: [], flagged: false, started_at: draft.start.toISOString(), ended_at: draft.end.toISOString() }}
              onDone={() => { setEditing(null); setDraft(null); }}
            />
          )}
          <EntryList entries={entries.data ?? []} spans={spans} day={day} editing={editing} setEditing={setEditing} onFillGap={openNew} />
          {entries.error && <p className="text-sm text-danger">{entries.error}</p>}
        </Card.Content>
      </Card>
    </>
  );
}

// --- now / next ------------------------------------------------------------------

/** When nothing is running: what the plan says to do now, or next. */
function UpNext() {
  const { version, act, categories, go } = useApp();
  const now = useNow(60000);
  const today = startOfDay(now);
  const pva = useLoad(() => api.planVsActual(today, addDays(today, 2)), [today.getTime(), version]);
  const blocks = (pva.data?.blocks ?? []).filter((b) => new Date(b.end) > now);
  const cur = blocks.find((b) => new Date(b.start) <= now);
  const next = blocks.find((b) => new Date(b.start) > now);
  const b = cur ?? next;
  const start = (categoryId: number) => act(() => api.startTimer({ description: "", categoryId, tags: [], flagged: false }));

  let text: ReactNode, action: ReactNode = null;
  if (!pva.data) return null;
  if (b) {
    const startsIn = (new Date(b.start).getTime() - now.getTime()) / 1000;
    text = cur
      ? <>Your plan says <strong>{b.name}</strong> now, until {fmtTime(b.end)}.</>
      : <>Up next: <strong>{b.name}</strong> at {fmtTime(b.start)}{startsIn < 12 * 3600 && <span className="text-muted"> (in {fmtDuration(startsIn)})</span>}.</>;
    action = <Button onPress={() => start(b.category_id)}><Play size={14} />Start {b.name}</Button>;
  } else if (categories.length) {
    text = <>Nothing running. Tap an activity below to start, or <button className="text-accent" onClick={() => go("plan")}>plan your week</button>.</>;
  } else return null;

  return (
    <Card>
      <Card.Content className="flex flex-row flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-lg">
          {b && <Dot slot={b.color_slot} size={12} />}
          <span>{text}</span>
        </div>
        {action}
      </Card.Content>
    </Card>
  );
}

/** One button per activity: tap to start it, tap the running one to stop. */
function ActivityTiles() {
  const { categories, current, act, version } = useApp();
  const now = useNow(60000);
  const today = startOfDay(now);
  const entries = useLoad(() => api.listEntries(today, addDays(today, 1)), [today.getTime(), version]);
  const active = categories.filter((c) => !c.archived);
  if (!active.length) return null;
  const totals = new Map<number, number>();
  (entries.data ?? []).forEach((e) => {
    if (e.category_id == null) return;
    const c = clip(e, today, now);
    totals.set(e.category_id, (totals.get(e.category_id) ?? 0) + Math.max(0, c.end - c.start) / 1000);
  });

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Start an activity">
      {active.map((c) => {
        const running = current?.category_id === c.id;
        return (
          <button key={c.id} type="button" aria-pressed={running}
            onClick={() => act(() => running ? api.stopTimer() : api.startTimer({ description: "", categoryId: c.id, tags: [], flagged: false }))}
            className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors ${running ? "border-2" : "border-border bg-surface hover:bg-default/50"}`}
            style={running ? { borderColor: slotColor(c.color_slot), background: `color-mix(in oklab, ${slotColor(c.color_slot)} 16%, var(--surface))` } : undefined}>
            {running ? <Square size={14} fill={slotColor(c.color_slot)} stroke={slotColor(c.color_slot)} /> : <Dot slot={c.color_slot} size={12} />}
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{c.name}</span>
              <span className="tnum text-xs text-muted">{running ? "running · tap to stop" : totals.get(c.id) ? `${fmtDuration(totals.get(c.id)!)} today` : "tap to start"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// --- quick entry ----------------------------------------------------------------

function QuickEntry() {
  const { categories, current, act, hour12, version } = useApp();
  const [text, setText] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseQuick(text, categories), [text, categories, hour12]);

  // "/" anywhere focuses the input
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // category autocomplete while typing "@..."
  const atQuery = text.match(/(?:^|\s)@([^@#]*)$/)?.[1];
  const suggestions = atQuery === undefined ? [] :
    categories.filter((c) => !c.archived && c.name.toLowerCase().startsWith(atQuery.toLowerCase()) && c.name.toLowerCase() !== atQuery.toLowerCase().trim());
  const pick = (c: Category) => { setText(text.replace(/@([^@#]*)$/, `@${c.name} `)); setSel(0); inputRef.current?.focus(); };

  const isLog = !!(parsed.range || parsed.durationMin);

  // the block a log would occupy; a block "ending now" goes just before a running timer
  const target = useMemo(() => {
    if (parsed.range) return parsed.range;
    if (!parsed.durationMin) return null;
    const end = current ? new Date(Math.min(Date.now(), new Date(current.started_at).getTime())) : new Date();
    return { start: new Date(end.getTime() - parsed.durationMin * 60000), end };
  }, [parsed, current]);

  // entries the block would overlap, checked while typing
  const [nearby, setNearby] = useState<Entry[]>([]);
  const tKey = target ? `${Math.floor(target.start.getTime() / 60000)}-${Math.floor(target.end.getTime() / 60000)}` : "";
  useEffect(() => {
    if (!target) { setNearby([]); return; }
    let live = true;
    const t = setTimeout(() => api.listEntries(target.start, target.end).then((e) => live && setNearby(e), () => {}), 120);
    return () => { live = false; clearTimeout(t); };
  }, [tKey, version]);
  const plan = useMemo(() => target ? planOverlap({ start: target.start.getTime(), end: target.end.getTime() }, nearby) : null, [target, nearby]);
  const hasConflict = !!plan && plan.conflicts.length > 0;

  const submit = async (how?: "fit" | "trim") => {
    if (!text.trim()) return;
    const p = parsed;
    if (hasConflict && !how) {
      toast.warning(`That overlaps ${plan!.conflicts.map(entryName).join(", ")}. Choose how to fit it, below.`);
      return;
    }
    const block = how === "fit" ? plan!.fit! : target;
    const r = await act(async () => {
      if (how === "trim") {
        for (const t of plan!.trims!) {
          const e = t.entry;
          await api.updateEntry({ id: e.id, description: e.description, categoryId: e.category_id, tags: e.tags, flagged: e.flagged, startedAt: t.start, endedAt: t.end });
        }
      }
      let categoryId = p.category?.id ?? null;
      if (p.newCategory) {
        const c = await api.createCategory({ name: p.newCategory, colorSlot: nextSlot(categories), weeklyTargetMinutes: null, dailyLimitMinutes: null });
        categoryId = c.id;
      }
      const base = { description: p.description, categoryId, tags: p.tags, flagged: p.flagged };
      if (block) return api.createEntry({ ...base, startedAt: block.start, endedAt: block.end });
      return api.startTimer(base);
    });
    if (r) {
      if (isLog) toast.success(`Logged ${fmtDuration(r.seconds)}${r.description ? ` · ${r.description}` : ""}`);
      setText("");
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSel((sel + 1) % suggestions.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSel((sel - 1 + suggestions.length) % suggestions.length); return; }
      if (e.key === "Tab" || (e.key === "Enter" && atQuery)) { e.preventDefault(); pick(suggestions[Math.min(sel, suggestions.length - 1)]); return; }
    }
    if (e.key === "Enter") submit();
    if (e.key === "Escape") setText("");
  };

  return (
    <Card className="overflow-visible">
      <Card.Content className="flex flex-col gap-3">
        <div className="relative">
          <TextField aria-label="What are you working on?" value={text} onChange={(v) => { setText(v); setSel(0); }} fullWidth>
            <InputGroup fullWidth className="h-14 rounded-2xl text-base">
              <InputGroup.Prefix className="pl-2 text-muted">{isLog ? <Plus size={18} /> : <Play size={18} />}</InputGroup.Prefix>
              <InputGroup.Input ref={inputRef} autoFocus onKeyDown={onKey} placeholder="Or type it: what are you doing?" className="text-base" />
              <InputGroup.Suffix className="pr-1.5">
                <Button size="md" variant="primary" isDisabled={!text.trim()} onPress={() => submit()} className="rounded-xl">
                  {isLog ? "Log" : "Start"}
                </Button>
              </InputGroup.Suffix>
            </InputGroup>
          </TextField>
          {suggestions.length > 0 && (
            <div role="listbox" className="absolute top-full left-10 z-40 mt-1 min-w-60 rounded-xl border border-border bg-overlay p-1 shadow-lg">
              {suggestions.slice(0, 8).map((c, i) => (
                <button key={c.id} role="option" aria-selected={i === sel}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm ${i === sel ? "bg-default" : "hover:bg-default/60"}`}
                  onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
                  <Dot slot={c.color_slot} /> {c.name}
                </button>
              ))}
            </div>
          )}
        </div>
        {text.trim() ? <Preview p={parsed} plan={plan} onResolve={submit} /> : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
            <Hint k="@">activity</Hint>
            <Hint k="#">tag</Hint>
            <Hint k="25m">log time just spent</Hint>
            <Hint k={getHour12() ? "9-10:30am" : "9:00-10:30"}>log a past block</Hint>
            <Hint k="!">time you want back</Hint>
            <Hint k="↵">start timer</Hint>
            <Hint k="/">focus here</Hint>
          </div>
        )}
      </Card.Content>
    </Card>
  );
}

function Hint({ k, children }: { k: string; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><Kbd>{k}</Kbd>{children}</span>;
}

const entryName = (e: Entry) => `“${e.description || e.category_name || "Untitled"}” (${fmtTime(e.started_at)}–${e.ended_at ? fmtTime(e.ended_at) : "now"})`;

function Preview({ p, plan, onResolve }: { p: Parsed; plan: OverlapPlan<Entry> | null; onResolve: (how: "fit" | "trim") => void }) {
  const action = p.range
    ? `Log ${fmtTime(p.range.start)}–${fmtTime(p.range.end)}${p.range.start.getDate() !== new Date().getDate() ? " (yesterday)" : ""}`
    : p.durationMin ? `Log ${fmtDuration(p.durationMin * 60)} ending now` : "Start timer";
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-2 text-sm">
      <Chip size="sm" color="accent" variant="soft"><Chip.Label>{action}</Chip.Label></Chip>
      <span className={p.description ? "" : "text-muted"}>{p.description || "no description"}</span>
      {p.category && <CategoryChip name={p.category.name} slot={p.category.color_slot} />}
      {p.newCategory && <Chip size="sm" variant="tertiary"><Chip.Label>+ new activity “{p.newCategory}”</Chip.Label></Chip>}
      <TagList tags={p.tags} />
      {p.flagged && <NegChip label="Want back" />}
      {plan && plan.conflicts.length > 0 && <OverlapFix plan={plan} onResolve={onResolve} />}
    </div>
  );
}

function OverlapFix({ plan, onResolve }: { plan: OverlapPlan<Entry>; onResolve: (how: "fit" | "trim") => void }) {
  const t = plan.trims;
  const trimLabel = t && (t.length > 1 ? `Shorten ${t.length} entries to make room`
    : t[0].start.getTime() === Date.parse(t[0].entry.started_at)
      ? `End “${t[0].entry.description || t[0].entry.category_name || "Untitled"}” at ${fmtTime(t[0].end)}`
      : `Start “${t[0].entry.description || t[0].entry.category_name || "Untitled"}” at ${fmtTime(t[0].start)}`);
  return (
    <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-surface-secondary px-3 py-2">
      <span className="inline-flex items-center gap-1.5"><TriangleAlert size={14} className="text-warning" />Overlaps {plan.conflicts.map(entryName).join(", ")}</span>
      {plan.fit && <Button size="sm" variant="secondary" onPress={() => onResolve("fit")}>Log {fmtTime(plan.fit.start)}–{fmtTime(plan.fit.end)} instead</Button>}
      {trimLabel && <Button size="sm" variant="secondary" onPress={() => onResolve("trim")}>{trimLabel}</Button>}
      {!plan.fit && !trimLabel && <span className="text-muted">Change the times, or edit the existing entry below.</span>}
    </div>
  );
}

/** Negative-time marker: status color, always with an icon and a text label. */
export function NegChip({ label }: { label: string }) {
  return (
    <Chip size="sm" variant="soft" color="danger" className="gap-1">
      <Flag size={11} /><Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}

function negLabel(reason: NegReason, seconds: number, total: number) {
  if (reason === "over_limit") return `${fmtDuration(seconds)} over daily max`;
  return seconds < total - 60 ? `${fmtDuration(seconds)} want back` : "Want back";
}

// --- timer --------------------------------------------------------------------

function RunningTimer({ entry }: { entry: Entry }) {
  const { act } = useApp();
  const now = useNow();
  const secs = (now.getTime() - new Date(entry.started_at).getTime()) / 1000;
  return (
    <Card className="relative overflow-hidden">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5" style={{ background: slotColor(entry.color_slot) }} />
      <Card.Content className="flex flex-row items-center gap-6 pl-3" aria-live="polite">
        <div className="tnum text-5xl font-semibold tracking-tight">{fmtClock(secs)}</div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="truncate text-lg font-medium">{entry.description || entry.category_name || <span className="text-muted">Untitled</span>}</span>
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <CategoryChip name={entry.category_name} slot={entry.color_slot} />
            <TagList tags={entry.tags} />
            {entry.flagged && <NegChip label="Negative" />}
            <span>since {fmtTime(entry.started_at)}</span>
          </span>
        </div>
        <Button variant="danger-soft" size="lg" onPress={() => act(api.stopTimer)}>
          <Square size={14} fill="currentColor" /> Stop
        </Button>
      </Card.Content>
    </Card>
  );
}

function Recents({ items }: { items: Recent[] }) {
  const { act, current } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Resume a recent activity">
      <span className="mr-1 text-xs font-medium text-muted">Resume</span>
      {items.map((r, i) => {
        const same = !!current && current.description === r.description && current.category_id === r.category_id;
        return (
          <Button key={i} size="sm" variant="tertiary" isDisabled={same} className="rounded-full"
            onPress={() => act(() => api.startTimer({ description: r.description, categoryId: r.category_id, tags: r.tags, flagged: r.flagged }))}>
            <Dot slot={r.color_slot} size={8} />
            {r.description || r.category_name}
          </Button>
        );
      })}
    </div>
  );
}

// --- day ------------------------------------------------------------------------

function clip(e: Entry, day: Date, now: Date) {
  const start = Math.max(new Date(e.started_at).getTime(), day.getTime());
  const end = Math.min(e.ended_at ? new Date(e.ended_at).getTime() : now.getTime(), addDays(day, 1).getTime());
  return { start, end };
}

function DayTotal({ entries, day }: { entries: Entry[]; day: Date }) {
  const now = useNow(30000);
  const total = entries.reduce((s, e) => { const c = clip(e, day, now); return s + Math.max(0, c.end - c.start) / 1000; }, 0);
  return <span className="tnum text-sm text-muted">Total <strong className="text-foreground">{fmtDuration(total)}</strong></span>;
}

function DayNegative({ spans }: { spans: NegSpan[] }) {
  const now = useNow(30000);
  const total = spans.reduce((s, x) => s + (Math.min(new Date(x.end).getTime(), now.getTime()) - new Date(x.start).getTime()) / 1000, 0);
  if (total < 60) return null;
  return <span className="tnum inline-flex items-center gap-1 text-sm text-danger"><Flag size={13} />Want back <strong>{fmtDuration(total)}</strong></span>;
}

/** 24-hour strip: each entry is a block at its position in the day. */
function DayStrip({ entries, day, spans, bands = [] }: { entries: Entry[]; day: Date; spans: NegSpan[]; bands?: ReturnType<typeof windowBands> }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const now = useNow(30000);
  const H = 32;
  const x = (t: number) => ((t - day.getTime()) / 86400000) * width;
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24];
  const bandRows = [...new Set(bands.map((b) => b.label))]; // one row per window
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={H + 18 + bandRows.length * 8 + (bandRows.length ? 4 : 0)} role="img" aria-label="Timeline of the day">
          <defs>
            {/* texture, not just color, marks negative time (CVD / print safe) */}
            <pattern id="neg-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--status-critical)" opacity="0.35" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--status-critical)" strokeWidth="3" />
            </pattern>
          </defs>
          <rect x={0} y={0} width={width} height={H} rx={8} fill="var(--q0)" />
          {hours.map((h) => (
            <g key={h}>
              {h % 24 !== 0 && <line x1={(h / 24) * width} x2={(h / 24) * width} y1={0} y2={H} stroke="var(--grid)" />}
              <text x={(h / 24) * width} y={H + 14} textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"}>{fmtHour(h)}</text>
            </g>
          ))}
          {entries.map((e) => {
            const c = clip(e, day, now);
            if (c.end <= c.start) return null;
            const x0 = x(c.start), w = Math.max(2, x(c.end) - x0 - 1);
            return (
              <rect key={e.id} x={x0} y={4} width={w} height={H - 8} rx={4} fill={slotColor(e.color_slot)}
                onMouseMove={(ev) => {
                  const r = ref.current!.getBoundingClientRect();
                  setTip({ x: ev.clientX - r.left, y: 0, content: (
                    <>
                      <div className="t-head">{e.description || "Untitled"}</div>
                      <div className="t-row"><span><Dot slot={e.color_slot} />{e.category_name ?? "No activity"}</span><span>{fmtDuration((c.end - c.start) / 1000)}</span></div>
                      <div className="text-muted">{fmtTime(new Date(c.start))}–{e.ended_at ? fmtTime(new Date(c.end)) : "now"}</div>
                    </>
                  ) });
                }} />
            );
          })}
          {spans.map((sp, i) => {
            const a = Math.max(new Date(sp.start).getTime(), day.getTime());
            const b = Math.min(new Date(sp.end).getTime(), now.getTime(), addDays(day, 1).getTime());
            if (b <= a) return null;
            return <rect key={i} x={x(a)} y={4} width={Math.max(2, x(b) - x(a) - 1)} height={H - 8} rx={4} fill="url(#neg-hatch)" pointerEvents="none" />;
          })}
          {day.getTime() === startOfDay(now).getTime() && (
            <line x1={x(now.getTime())} x2={x(now.getTime())} y1={-3} y2={H + 3} stroke="var(--foreground)" strokeWidth={1.5} />
          )}
          {/* time windows, under the hour labels: solid = should happen, dashed = should not */}
          {bands.map((b, i) => {
            const a = Math.max(b.start, day.getTime()), z = Math.min(b.end, addDays(day, 1).getTime());
            if (z <= a) return null;
            return (
              <rect key={i} x={x(a)} y={H + 22 + bandRows.indexOf(b.label) * 8} width={Math.max(2, x(z) - x(a))} height={5} rx={2.5}
                fill={b.kind === "within" ? slotColor(b.slot) : "none"} fillOpacity={0.55}
                stroke={slotColor(b.slot)} strokeDasharray={b.kind === "avoid" ? "3 2" : undefined} strokeWidth={b.kind === "avoid" ? 1.5 : 0}>
                <title>{b.label}</title>
              </rect>
            );
          })}
        </svg>
      )}
      <VizTooltip tip={tip} />
    </div>
  );
}

function IconAction({ label, onPress, children, danger }: { label: string; onPress: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <Tooltip delay={500}>
      <Tooltip.Trigger>
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={onPress} className={danger ? "text-danger" : ""}>{children}</Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

function EntryList({ entries, spans, day, editing, setEditing, onFillGap }: {
  entries: Entry[]; spans: NegSpan[]; day: Date; editing: number | "new" | null;
  setEditing: (v: number | "new" | null) => void; onFillGap: (start: Date, end: Date) => void;
}) {
  const { act } = useApp();
  const now = useNow();
  if (entries.length === 0) {
    return <EmptyNote>Nothing logged{day.getTime() === startOfDay(now).getTime() ? " yet today" : ""}. Type above to start a timer.</EmptyNote>;
  }

  const remove = async (e: Entry) => {
    const ok = await act(async () => { await api.deleteEntry(e.id); return true; });
    if (!ok) return;
    if (e.ended_at) {
      const id = toast("Entry deleted", {
        description: e.description || e.category_name || undefined,
        actionProps: {
          children: "Undo",
          onPress: () => {
            toast.close(id);
            act(() => api.createEntry({ description: e.description, categoryId: e.category_id, tags: e.tags, flagged: e.flagged, startedAt: new Date(e.started_at), endedAt: new Date(e.ended_at!) }));
          },
        },
      });
    } else {
      toast("Running timer discarded");
    }
  };

  const negByEntry = new Map<number, { reason: NegReason; seconds: number }>();
  spans.forEach((sp) => {
    const secs = (Math.min(new Date(sp.end).getTime(), now.getTime()) - new Date(sp.start).getTime()) / 1000;
    const cur = negByEntry.get(sp.entry_id);
    negByEntry.set(sp.entry_id, { reason: sp.reason, seconds: (cur?.seconds ?? 0) + secs });
  });

  // entries arrive newest first; show gaps between consecutive ones
  const rows: ReactNode[] = [];
  entries.forEach((e, i) => {
    const older = entries[i + 1];
    const secs = e.ended_at ? e.seconds : (now.getTime() - new Date(e.started_at).getTime()) / 1000;
    rows.push(editing === e.id ? (
      <EntryEditor key={e.id} initial={e} onDone={() => setEditing(null)} />
    ) : (
      <div key={e.id} className="group grid grid-cols-[150px_1fr_auto_72px_104px] items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-default/50">
        <span className="tnum text-xs whitespace-nowrap text-muted">{fmtTime(e.started_at)} – {e.ended_at ? fmtTime(e.ended_at) : "now"}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{e.description || <span className="text-muted">{e.category_name ?? "Untitled"}</span>}</span>
          <TagList tags={e.tags} />
          {negByEntry.has(e.id) && <NegChip label={negLabel(negByEntry.get(e.id)!.reason, negByEntry.get(e.id)!.seconds, secs)} />}
        </span>
        <CategoryChip name={e.category_name} slot={e.color_slot} />
        <span className={`tnum text-right ${e.ended_at ? "" : "font-semibold text-accent"}`}>{e.ended_at ? fmtDuration(secs) : fmtClock(secs)}</span>
        <span className="flex justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <IconAction label="Continue this" onPress={() => act(() => api.startTimer({ description: e.description, categoryId: e.category_id, tags: e.tags, flagged: e.flagged }))}><Play size={14} /></IconAction>
          <IconAction label="Edit" onPress={() => setEditing(e.id)}><Pencil size={14} /></IconAction>
          <IconAction label="Delete" danger onPress={() => remove(e)}><Trash2 size={14} /></IconAction>
        </span>
      </div>
    ));
    if (older?.ended_at) {
      const gapStart = new Date(Math.max(new Date(older.ended_at).getTime(), day.getTime()));
      const gapEnd = new Date(e.started_at);
      const gap = (gapEnd.getTime() - gapStart.getTime()) / 1000;
      if (gap >= MIN_GAP_SECONDS) {
        rows.push(
          <div key={`gap-${e.id}`} className="mx-3 flex items-center justify-between rounded-lg border border-dashed border-border py-1 pr-1 pl-[162px] text-xs text-muted">
            <span>{fmtDuration(gap)} untracked · {fmtTime(gapStart)}–{fmtTime(gapEnd)}</span>
            <Button size="sm" variant="ghost" onPress={() => onFillGap(gapStart, gapEnd)}><Plus size={12} /> Fill</Button>
          </div>,
        );
      }
    }
  });
  return <div className="flex flex-col gap-0.5">{rows}</div>;
}

// --- editor ---------------------------------------------------------------------

type EditInit = Pick<Entry, "description" | "category_id" | "tags" | "flagged" | "started_at" | "ended_at"> & { id?: number };

const toTime = (d: Date) => new Time(d.getHours(), d.getMinutes());
const atTime = (base: Date, t: Time) => new Date(base.getFullYear(), base.getMonth(), base.getDate(), t.hour, t.minute);

function EntryEditor({ initial, onDone }: { initial: EditInit; onDone: () => void }) {
  const { categories, act, hour12 } = useApp();
  const start0 = new Date(initial.started_at);
  const [description, setDescription] = useState(initial.description);
  const [categoryId, setCategoryId] = useState<number | null>(initial.category_id);
  const [tags, setTags] = useState(initial.tags.map((t) => `#${t}`).join(" "));
  const [start, setStart] = useState<Time>(toTime(start0));
  const [end, setEnd] = useState<Time | null>(initial.ended_at ? toTime(new Date(initial.ended_at)) : null);
  const [flagged, setFlagged] = useState(initial.flagged);
  const running = initial.id !== undefined && !initial.ended_at;
  const options = categories.filter((c) => !c.archived || c.id === categoryId);

  const save = async () => {
    const s = atTime(start0, start);
    let e: Date | null = end ? atTime(start0, end) : null;
    if (e && e <= s) e = addDays(e, 1); // ends after midnight
    const body = { description, categoryId, tags: tags.split(/[\s,]+/).filter(Boolean), startedAt: s, flagged };
    if (initial.id === undefined && !e) { toast.warning("Set an end time"); return; }
    const r = initial.id !== undefined
      ? await act(() => api.updateEntry({ id: initial.id!, ...body, endedAt: running ? null : e }))
      : await act(() => api.createEntry({ ...body, endedAt: e! }));
    if (r) onDone();
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-secondary p-4"
      onKeyDown={(ev) => { if (ev.key === "Enter" && (ev.target as HTMLElement).tagName === "INPUT") save(); if (ev.key === "Escape") onDone(); }}>
      <div className="grid grid-cols-[1fr_200px_160px_112px_112px] items-end gap-3">
        <TextField value={description} onChange={setDescription} aria-label="Description">
          <Input autoFocus placeholder="Description" />
        </TextField>
        <Select aria-label="Activity" placeholder="No activity"
          value={categoryId == null ? "none" : String(categoryId)}
          onChange={(k) => setCategoryId(k == null || k === "none" ? null : Number(k))}>
          <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="none" textValue="No activity"><Dot slot={null} /> No activity<ListBox.ItemIndicator /></ListBox.Item>
              {options.map((c) => (
                <ListBox.Item key={c.id} id={String(c.id)} textValue={c.name}>
                  <Dot slot={c.color_slot} /> {c.name}<ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        <TextField value={tags} onChange={setTags} aria-label="Tags">
          <Input placeholder="#tags" />
        </TextField>
        <TimeField aria-label="Start" value={start} onChange={(v) => v && setStart(v as Time)} hourCycle={hour12 ? 12 : 24}>
          <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
        </TimeField>
        <TimeField aria-label="End" value={end} onChange={(v) => setEnd(v as Time | null)} hourCycle={hour12 ? 12 : 24} isDisabled={running}>
          <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
        </TimeField>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Switch isSelected={flagged} onChange={setFlagged} size="sm">
            <Switch.Content>
              <Switch.Control><Switch.Thumb /></Switch.Control>
              <Label className="inline-flex items-center gap-1 text-sm"><Flag size={12} />Time I want back</Label>
            </Switch.Content>
          </Switch>
          <span className="text-xs text-muted">{running ? "Running — stop it to set an end time" : "Enter saves · Esc cancels"}</span>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onPress={onDone}>Cancel</Button>
          <Button size="sm" variant="primary" onPress={save}>Save</Button>
        </div>
      </div>
    </div>
  );
}
