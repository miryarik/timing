// Insights → Patterns, picture first:
//   DayClock      a 24-hour clock face; each hour is filled with what usually happens in
//                 it, and set times ride around the outside, so "sleep sits at 4 AM-noon
//                 while the set time is 10 PM-7 AM" is visible without reading.
//   FindingTiles  each finding as one big number with a short label and, where it helps,
//                 a sparkline or meter; the full sentence opens on click.

import { useState } from "react";
import type { Category, CategoryProfile, Slot, WindowReport } from "../api";
import { Dot, slotColor, useNow } from "../shared";
import { fmtClockMinutes, fmtDuration, fmtHour, fmtHourShort } from "../time";
import { fmtClockText } from "./Windows";

// --- day clock -------------------------------------------------------------------------------

const R0 = 46, R1 = 116, RW = 126, RL = 142;
const ang = (hour: number) => (hour / 24) * 2 * Math.PI - Math.PI / 2;
const pt = (r: number, a: number) => [r * Math.cos(a), r * Math.sin(a)] as const;
function sector(r0: number, r1: number, a0: number, a1: number) {
  const [x0, y0] = pt(r1, a0), [x1, y1] = pt(r1, a1), [x2, y2] = pt(r0, a1), [x3, y3] = pt(r0, a0);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${x0},${y0} A${r1},${r1} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r0},${r0} 0 ${large} 0 ${x3},${y3} Z`;
}
function arc(r: number, a0: number, a1: number) {
  const [x0, y0] = pt(r, a0), [x1, y1] = pt(r, a1);
  return `M${x0},${y0} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}`;
}

export function DayClock({ profiles, categories, windows, days }: {
  profiles: CategoryProfile[]; categories: Category[]; windows: WindowReport[]; days: number;
}) {
  const now = useNow(60000);
  const byId = new Map(categories.map((c) => [c.id, c]));
  // minutes per day in each hour, per activity, stacked in palette order
  const cats = profiles
    .map((p) => ({ p, c: byId.get(p.category_id), total: p.hours.reduce((t, h) => t + h.seconds, 0) }))
    .filter((x) => x.c && x.total > 0)
    .sort((a, b) => a.c!.color_slot - b.c!.color_slot);
  const perHour = (x: (typeof cats)[number], h: number) => (x.p.hours.find((y) => y.hour === h)?.seconds ?? 0) / days / 60;
  const tracked = cats.reduce((t, x) => t + x.total, 0) / days;
  const hand = ang(now.getHours() + now.getMinutes() / 60);

  return (
    <div className="grid items-center gap-6 md:grid-cols-[300px_1fr]">
      <svg viewBox="-160 -160 320 320" className="mx-auto w-full max-w-[300px]" role="img" aria-label="Your typical day, hour by hour">
        <path d={sector(R0, R1, -Math.PI / 2, 1.5 * Math.PI - 0.0001)} fill="var(--surface-secondary)" />
        {Array.from({ length: 24 }, (_, h) => {
          let r = R0;
          return cats.map((x) => {
            const m = perHour(x, h);
            if (m <= 0) return null;
            const r1 = r + (m / 60) * (R1 - R0);
            const d = sector(r, r1, ang(h) + 0.012, ang(h + 1) - 0.012);
            r = r1;
            return <path key={`${h}-${x.c!.id}`} d={d} fill={slotColor(x.c!.color_slot)}><title>{`${x.c!.name}, ${fmtHour(h)}: ${Math.round(m)} min on an average day`}</title></path>;
          });
        })}
        {Array.from({ length: 24 }, (_, h) => {
          const [a, b] = [pt(R1 + 2, ang(h)), pt(R1 + (h % 6 ? 4 : 7), ang(h))];
          return <line key={h} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="var(--muted)" strokeWidth={h % 6 ? 0.6 : 1.2} />;
        })}
        {windows.map((w, k) => {
          const s = parseInt(w.start_time) + parseInt(w.start_time.slice(3)) / 60, e0 = parseInt(w.end_time) + parseInt(w.end_time.slice(3)) / 60;
          const e = e0 > s ? e0 : e0 + 24;
          return (
            <path key={w.id} d={arc(RW + k * 7, ang(s), ang(e))} fill="none" stroke={slotColor(w.color_slot)} strokeWidth="4.5" strokeLinecap="round"
              strokeDasharray={w.kind === "avoid" ? "2 5" : undefined}>
              <title>{`${w.name} ${w.kind === "avoid" ? "kept out of" : "set for"} ${fmtClockText(w.start_time)}–${fmtClockText(w.end_time)}`}</title>
            </path>
          );
        })}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = pt(RL + 4, ang(h));
          return <text key={h} x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize="11" fill="var(--muted)">{fmtHourShort(h)}</text>;
        })}
        <line x1={pt(R0 - 6, hand)[0]} y1={pt(R0 - 6, hand)[1]} x2={pt(R1 + 9, hand)[0]} y2={pt(R1 + 9, hand)[1]} stroke="var(--foreground)" strokeWidth="1.5" strokeLinecap="round" />
        <text x="0" y="-4" textAnchor="middle" fontSize="19" fontWeight="600" fill="var(--foreground)">{fmtDuration(tracked)}</text>
        <text x="0" y="14" textAnchor="middle" fontSize="10" fill="var(--muted)">tracked a day</text>
      </svg>

      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          Your average day, from the {days} days you tracked recently. Each hour fills with what you usually do then; a full wedge means
          you do it every day at that hour. The outer arcs are your set times.
        </p>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
          {[...cats].sort((a, b) => b.total - a.total).map((x) => (
            <span key={x.c!.id} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2"><Dot slot={x.c!.color_slot} /><span className="truncate">{x.c!.name}</span></span>
              <span className="tnum text-muted">{fmtDuration(x.total / days)}</span>
            </span>
          ))}
        </div>
        {windows.filter((w) => w.kind === "within" && w.summary.median_start_drift != null).map((w) => {
          const s = parseInt(w.start_time) * 60 + parseInt(w.start_time.slice(3)), e = parseInt(w.end_time) * 60 + parseInt(w.end_time.slice(3));
          return (
            <div key={w.id} className="flex items-center gap-3 rounded-xl bg-surface-secondary px-3 py-2 text-sm">
              <span className="h-1.5 w-6 rounded-full" style={{ background: slotColor(w.color_slot) }} />
              <span>
                <strong className="font-medium">{w.name}</strong> set for {fmtClockMinutes(s)}–{fmtClockMinutes(e)}; usually{" "}
                <strong className="font-medium">{fmtClockMinutes(s + (w.summary.median_start_drift ?? 0) / 60)}–{fmtClockMinutes(e + (w.summary.median_end_drift ?? 0) / 60)}</strong>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- finding tiles ---------------------------------------------------------------------------

export interface Finding {
  key: string;
  tone?: "good" | "bad" | "warn";
  slot?: Slot | null;
  /** the one number to read */
  value: string;
  label: string;
  /** the full sentence, on click */
  detail?: string;
  /** small chart: a series of values, or a meter (value of max) */
  spark?: number[];
  /** spark index where a change took effect: bars before it are drawn lighter */
  split?: number;
  meter?: { value: number; max: number };
}

const TONE = { good: "text-success", bad: "text-danger", warn: "text-warning" } as const;

export function FindingTiles({ items }: { items: Finding[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((f) => (
        <button key={f.key} type="button" aria-expanded={open === f.key} disabled={!f.detail}
          onClick={() => setOpen(open === f.key ? null : f.key)}
          className="flex flex-col gap-2 rounded-2xl border border-border p-4 text-left enabled:hover:bg-default/40">
          <span className={`tnum text-2xl font-semibold tracking-tight ${f.tone ? TONE[f.tone] : ""}`}>{f.value}</span>
          <span className="flex items-start gap-2 text-sm leading-snug">
            {f.slot !== undefined && <span className="mt-1"><Dot slot={f.slot} size={8} /></span>}
            {f.label}
          </span>
          {f.spark && <Spark values={f.spark} slot={f.slot ?? null} split={f.split} />}
          {f.meter && <Bar {...f.meter} slot={f.slot ?? null} />}
          {open === f.key && f.detail && <span className="text-xs leading-relaxed text-muted">{f.detail}</span>}
        </button>
      ))}
    </div>
  );
}

function Spark({ values, slot, split }: { values: number[]; slot: Slot | null; split?: number }) {
  const max = Math.max(1, ...values);
  return (
    <span className="flex h-7 items-end gap-px" aria-hidden>
      {values.map((v, k) => (
        <span key={k} className="flex-1 rounded-t-[2px]" style={{ height: `${Math.max(4, (v / max) * 100)}%`, background: slot != null ? slotColor(slot) : "var(--accent)", opacity: !v ? 0.2 : split != null && k < split ? 0.35 : 0.9 }} />
      ))}
    </span>
  );
}

function Bar({ value, max, slot }: { value: number; max: number; slot: Slot | null }) {
  return (
    <span className="relative block h-2 overflow-hidden rounded-full bg-default" aria-hidden>
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%`, background: slotColor(slot) }} />
    </span>
  );
}
