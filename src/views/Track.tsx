import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, type Category, type Entry, type Recent, type Slot } from "../api";
import { CategoryChip, Dot, slotColor, useApp, useLoad, useNow } from "../shared";
import {
  addDays, fmtClock, fmtDay, fmtDuration, fmtTime, parseQuick, startOfDay, toTimeInput, type Parsed,
} from "../time";
import { Tooltip, useWidth, type Tip } from "../charts/common";

const MIN_GAP_SECONDS = 5 * 60;

/** Lowest palette slot no active category uses; never invents a 9th hue. */
function nextSlot(categories: Category[]): Slot {
  const used = new Map<number, number>();
  categories.filter((c) => !c.archived).forEach((c) => used.set(c.color_slot, (used.get(c.color_slot) ?? 0) + 1));
  for (let s = 1; s <= 8; s++) if (!used.has(s)) return s as Slot;
  return ([1, 2, 3, 4, 5, 6, 7, 8] as Slot[]).sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0];
}

export default function Track() {
  const { current, version } = useApp();
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<{ start: Date; end: Date } | null>(null);

  const entries = useLoad(() => api.listEntries(day, addDays(day, 1)), [day.getTime(), version]);
  const recents = useLoad(() => api.recentActivities(8), [version]);

  const isToday = day.getTime() === startOfDay(new Date()).getTime();

  return (
    <>
      <QuickEntry />
      {current && <RunningTimer entry={current} />}
      {recents.data && recents.data.length > 0 && <Recents items={recents.data} />}

      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button className="btn ghost" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
            <h2 style={{ minWidth: 150, textAlign: "center" }}>{isToday ? "Today" : fmtDay(day)}</h2>
            <button className="btn ghost" onClick={() => setDay(addDays(day, 1))} disabled={isToday} aria-label="Next day">›</button>
            {!isToday && <button className="btn ghost small" onClick={() => setDay(startOfDay(new Date()))}>Back to today</button>}
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <DayTotal entries={entries.data ?? []} day={day} />
            <button className="btn" onClick={() => { const end = new Date(Math.min(Date.now(), addDays(day, 1).getTime() - 60000)); setDraft({ start: new Date(end.getTime() - 30 * 60000), end }); setEditing("new"); }}>
              + Add entry
            </button>
          </div>
        </div>
        <DayStrip entries={entries.data ?? []} day={day} />
        {editing === "new" && draft && (
          <EntryEditor
            initial={{ description: "", category_id: null, tags: [], started_at: draft.start.toISOString(), ended_at: draft.end.toISOString() }}
            onDone={() => { setEditing(null); setDraft(null); }}
          />
        )}
        <EntryList
          entries={entries.data ?? []}
          day={day}
          editing={editing}
          setEditing={setEditing}
          onFillGap={(start, end) => { setDraft({ start, end }); setEditing("new"); }}
        />
        {entries.error && <div className="error">{entries.error}</div>}
      </section>
    </>
  );
}

// --- quick entry ----------------------------------------------------------------

function QuickEntry() {
  const { categories, current, act } = useApp();
  const [text, setText] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseQuick(text, categories), [text, categories]);

  // "/" anywhere focuses the input
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) {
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

  const submit = async () => {
    if (!text.trim()) return;
    const p = parsed;
    const ok = await act(async () => {
      let categoryId = p.category?.id ?? null;
      if (p.newCategory) {
        const c = await api.createCategory({ name: p.newCategory, colorSlot: nextSlot(categories), weeklyTargetMinutes: null });
        categoryId = c.id;
      }
      const base = { description: p.description, categoryId, tags: p.tags };
      if (p.range) return api.createEntry({ ...base, startedAt: p.range.start, endedAt: p.range.end });
      if (p.durationMin) {
        // a block "ending now" goes just before a running timer rather than over it
        const end = current ? new Date(Math.min(Date.now(), new Date(current.started_at).getTime())) : new Date();
        return api.createEntry({ ...base, startedAt: new Date(end.getTime() - p.durationMin * 60000), endedAt: end });
      }
      return api.startTimer(base);
    });
    if (ok) setText("");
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
    <section className="card quick">
      <div className="quick-row" style={{ position: "relative" }}>
        <input
          ref={inputRef}
          autoFocus
          value={text}
          onChange={(e) => { setText(e.target.value); setSel(0); }}
          onKeyDown={onKey}
          placeholder="What are you working on?"
          aria-label="Quick entry"
        />
        <button className="btn primary" onClick={submit} disabled={!text.trim()}>
          {parsed.range || parsed.durationMin ? "Log" : "Start"}
        </button>
        {suggestions.length > 0 && (
          <div className="suggest" style={{ top: "100%", left: 0, marginTop: 4 }}>
            {suggestions.slice(0, 8).map((c, i) => (
              <button key={c.id} className={i === sel ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
                <Dot slot={c.color_slot} /> {c.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {text.trim() ? <Preview p={parsed} /> : (
        <div className="quick-help">
          <code>@category</code> <code>#tag</code> · end with <code>25m</code> / <code>1h30m</code> to log time just spent,
          or <code>9:00-10:30</code> for a past block · Enter starts a timer · <code>/</code> focuses here
        </div>
      )}
    </section>
  );
}

function Preview({ p }: { p: Parsed }) {
  const action = p.range
    ? `Log ${fmtTime(p.range.start)}–${fmtTime(p.range.end)}${p.range.start.getDate() !== new Date().getDate() ? " (yesterday)" : ""}`
    : p.durationMin ? `Log ${fmtDuration(p.durationMin * 60)} ending now` : "Start timer";
  return (
    <div className="quick-preview">
      <strong>{action}</strong>
      <span className="muted">·</span>
      <span>{p.description || <span className="muted">no description</span>}</span>
      {p.category && <CategoryChip name={p.category.name} slot={p.category.color_slot} />}
      {p.newCategory && <span className="chip">+ new category “{p.newCategory}”</span>}
      {p.tags.map((t) => <span key={t} className="tag">#{t}</span>)}
    </div>
  );
}

// --- timer --------------------------------------------------------------------

function RunningTimer({ entry }: { entry: Entry }) {
  const { act } = useApp();
  const now = useNow();
  const secs = (now.getTime() - new Date(entry.started_at).getTime()) / 1000;
  return (
    <section className="card timer" aria-live="polite">
      <div className="timer-clock">{fmtClock(secs)}</div>
      <div className="timer-desc">
        <span className="title">{entry.description || <span className="muted">Untitled</span>}</span>
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <CategoryChip name={entry.category_name} slot={entry.color_slot} />
          {entry.tags.map((t) => <span key={t} className="tag">#{t}</span>)}
          <span className="muted small">since {fmtTime(entry.started_at)}</span>
        </span>
      </div>
      <button className="btn primary" onClick={() => act(api.stopTimer)}>Stop</button>
    </section>
  );
}

function Recents({ items }: { items: Recent[] }) {
  const { act, current } = useApp();
  return (
    <div className="recents" aria-label="Resume a recent activity">
      {items.map((r, i) => {
        const same = current && current.description === r.description && current.category_id === r.category_id;
        return (
          <button key={i} disabled={!!same} title="Start this again"
            onClick={() => act(() => api.startTimer({ description: r.description, categoryId: r.category_id, tags: r.tags }))}>
            <Dot slot={r.color_slot} /> ▶ {r.description || r.category_name}
          </button>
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
  return <span className="muted tnum">Total <strong style={{ color: "var(--ink)" }}>{fmtDuration(total)}</strong></span>;
}

/** 24-hour strip: each entry is a block at its position in the day. */
function DayStrip({ entries, day }: { entries: Entry[]; day: Date }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const now = useNow(30000);
  const H = 28;
  const dayMs = 86400000;
  const x = (t: number) => ((t - day.getTime()) / dayMs) * width;
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24];
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={H + 18} role="img" aria-label="Timeline of the day">
          <rect x={0} y={0} width={width} height={H} rx={4} fill="var(--surface-2)" />
          {hours.map((h) => (
            <g key={h}>
              <line x1={(h / 24) * width} x2={(h / 24) * width} y1={0} y2={H} stroke="var(--grid)" strokeWidth={h % 24 ? 1 : 0} />
              <text x={(h / 24) * width} y={H + 13} textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"}>
                {String(h).padStart(2, "0")}:00
              </text>
            </g>
          ))}
          {entries.map((e) => {
            const c = clip(e, day, now);
            if (c.end <= c.start) return null;
            const x0 = x(c.start), w = Math.max(2, x(c.end) - x0 - 1);
            return (
              <rect key={e.id} x={x0} y={3} width={w} height={H - 6} rx={3} fill={slotColor(e.color_slot)}
                onMouseMove={(ev) => {
                  const r = ref.current!.getBoundingClientRect();
                  setTip({ x: ev.clientX - r.left, y: 0, content: (
                    <>
                      <div className="t-head">{e.description || "Untitled"}</div>
                      <div className="t-row"><span><Dot slot={e.color_slot} />{e.category_name ?? "Uncategorized"}</span><span>{fmtDuration((c.end - c.start) / 1000)}</span></div>
                      <div className="muted">{fmtTime(new Date(c.start))}–{e.ended_at ? fmtTime(new Date(c.end)) : "now"}</div>
                    </>
                  ) });
                }} />
            );
          })}
          {day.getTime() === startOfDay(now).getTime() && (
            <line x1={x(now.getTime())} x2={x(now.getTime())} y1={-2} y2={H + 2} stroke="var(--ink)" strokeWidth={1.5} />
          )}
        </svg>
      )}
      <Tooltip tip={tip} />
    </div>
  );
}

function EntryList({ entries, day, editing, setEditing, onFillGap }: {
  entries: Entry[]; day: Date; editing: number | "new" | null;
  setEditing: (v: number | "new" | null) => void; onFillGap: (start: Date, end: Date) => void;
}) {
  const { act } = useApp();
  const now = useNow();
  if (entries.length === 0) return <div className="empty">Nothing logged{day.getTime() === startOfDay(now).getTime() ? " yet today" : ""}. Type above to start.</div>;

  // entries arrive newest first; show gaps between consecutive ones
  const rows: React.ReactNode[] = [];
  entries.forEach((e, i) => {
    const older = entries[i + 1];
    const secs = e.ended_at ? e.seconds : (now.getTime() - new Date(e.started_at).getTime()) / 1000;
    rows.push(editing === e.id ? (
      <EntryEditor key={e.id} initial={e} onDone={() => setEditing(null)} />
    ) : (
      <div key={e.id} className={`entry ${e.ended_at ? "" : "running"}`}>
        <span className="when">{fmtTime(e.started_at)} – {e.ended_at ? fmtTime(e.ended_at) : "now"}</span>
        <span className="what">
          <span className="d">{e.description || <span className="muted">Untitled</span>}</span>
          {e.tags.map((t) => <span key={t} className="tag">#{t}</span>)}
        </span>
        <CategoryChip name={e.category_name} slot={e.color_slot} />
        <span className="dur">{e.ended_at ? fmtDuration(secs) : fmtClock(secs)}</span>
        <span className="actions">
          <button className="btn ghost small" title="Continue this" onClick={() => act(() => api.startTimer({ description: e.description, categoryId: e.category_id, tags: e.tags }))}>▶</button>
          <button className="btn ghost small" onClick={() => setEditing(e.id)}>Edit</button>
          <button className="btn ghost small danger" onClick={() => { if (confirm("Delete this entry?")) act(() => api.deleteEntry(e.id)); }}>Delete</button>
        </span>
      </div>
    ));
    if (older?.ended_at) {
      const gapStart = new Date(Math.max(new Date(older.ended_at).getTime(), day.getTime()));
      const gapEnd = new Date(e.started_at);
      const gap = (gapEnd.getTime() - gapStart.getTime()) / 1000;
      if (gap >= MIN_GAP_SECONDS) {
        rows.push(
          <div key={`gap-${e.id}`} className="gap">
            <span>{fmtDuration(gap)} untracked · {fmtTime(gapStart)}–{fmtTime(gapEnd)}</span>
            <button className="btn ghost small" onClick={() => onFillGap(gapStart, gapEnd)}>+ Fill</button>
          </div>,
        );
      }
    }
  });
  return <div className="entries">{rows}</div>;
}

// --- editor ---------------------------------------------------------------------

type EditInit = Pick<Entry, "description" | "category_id" | "tags" | "started_at" | "ended_at"> & { id?: number };

/** Combine the date of `base` with "HH:MM". */
function atTime(base: Date, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m);
}

function EntryEditor({ initial, onDone }: { initial: EditInit; onDone: () => void }) {
  const { categories, act } = useApp();
  const start0 = new Date(initial.started_at);
  const [description, setDescription] = useState(initial.description);
  const [categoryId, setCategoryId] = useState<number | null>(initial.category_id);
  const [tags, setTags] = useState(initial.tags.map((t) => `#${t}`).join(" "));
  const [start, setStart] = useState(toTimeInput(start0));
  const [end, setEnd] = useState(initial.ended_at ? toTimeInput(new Date(initial.ended_at)) : "");
  const running = initial.id !== undefined && !initial.ended_at;

  const save = async () => {
    const s = atTime(start0, start);
    let e: Date | null = end ? atTime(start0, end) : null;
    if (e && e <= s) e = addDays(e, 1); // ends after midnight
    const body = { description, categoryId, tags: tags.split(/[\s,]+/).filter(Boolean), startedAt: s };
    const r = initial.id !== undefined
      ? await act(() => api.updateEntry({ id: initial.id!, ...body, endedAt: running ? null : e }))
      : e ? await act(() => api.createEntry({ ...body, endedAt: e! })) : undefined;
    if (r) onDone();
  };

  return (
    <div className="edit" onKeyDown={(ev) => { if (ev.key === "Enter") save(); if (ev.key === "Escape") onDone(); }}>
      <input className="input" autoFocus value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" />
      <select className="input" value={categoryId ?? ""} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Uncategorized</option>
        {categories.filter((c) => !c.archived || c.id === categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#tags" />
      <input className="input" type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Start" />
      <input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="End" disabled={running} placeholder={running ? "running" : ""} />
      <div className="row-actions">
        <button className="btn" onClick={onDone}>Cancel</button>
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </div>
  );
}
