// One suggestion, picture first: the change as a small chart, the gain as one big
// number, how sure the app is as a three-dot meter, and the reasoning folded away
// under "Why?". The charts are plain positioned boxes, no library.

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Slot } from "../api";
import type { Advice, Confidence, Span, Visual } from "../advice";
import { slotColor } from "../shared";
import { fmtClockMinutes, fmtDuration } from "../time";

const HATCH = "repeating-linear-gradient(135deg, color-mix(in oklab, var(--muted) 22%, transparent) 0 2px, transparent 2px 7px)";
const DANGER_HATCH = "repeating-linear-gradient(135deg, color-mix(in oklab, var(--danger) 70%, transparent) 0 3px, color-mix(in oklab, var(--danger) 25%, transparent) 3px 7px)";
const soft = (slot: Slot | null, pct = 35) => `color-mix(in oklab, ${slotColor(slot)} ${pct}%, transparent)`;

const CONF: Record<Confidence, { n: number; label: string }> = {
  early: { n: 1, label: "Early guess" },
  some: { n: 2, label: "Some evidence" },
  solid: { n: 3, label: "Clear pattern" },
};

export default function AdviceCard({ a }: { a: Advice }) {
  const [open, setOpen] = useState(false);
  const c = CONF[a.confidence];
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border p-4">
      <div className="grid grid-cols-[1fr_auto] items-start gap-x-6 gap-y-3">
        <h3 className="font-semibold leading-snug">{a.title}</h3>
        <div className="row-span-2 flex min-w-28 flex-col items-end text-right">
          <span className={`tnum text-2xl font-semibold tracking-tight ${a.gain.need ? "" : "text-success"}`}>{a.gain.need ? "" : "+"}{a.gain.value}</span>
          <span className="max-w-40 text-xs leading-tight text-muted">{a.gain.label}</span>
        </div>
        <div className="min-w-0"><Picture v={a.visual} /></div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span className="flex items-center gap-2" title={a.basis}>
          <span className="flex gap-0.5" aria-hidden>
            {[1, 2, 3].map((k) => <span key={k} className={`size-1.5 rounded-full ${k <= c.n ? "bg-foreground" : "bg-default"}`} />)}
          </span>
          {c.label} · {a.basis.replace(/^Based on /, "")}
        </span>
        <button type="button" className="flex items-center gap-1 font-medium text-accent" aria-expanded={open} onClick={() => setOpen(!open)}>
          Why? <ChevronDown size={14} className={open ? "rotate-180" : ""} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-1.5 rounded-xl bg-surface-secondary p-3 text-sm leading-relaxed">
          <p>{a.why}</p>
          {a.impact && <p className="text-muted">{a.impact}</p>}
        </div>
      )}
    </div>
  );
}

function Picture({ v }: { v: Visual }) {
  switch (v.kind) {
    case "shift": return <Shift v={v} />;
    case "cutoff": return <Cutoff v={v} />;
    case "avoid": return <Avoid v={v} />;
    case "limit": return <Limit v={v} />;
    case "target": return <Target v={v} />;
    case "split": return <Split v={v} />;
  }
}

// --- time-of-day tracks ----------------------------------------------------------------------

/** Rows of bars on one time-of-day scale [lo, hi] (minutes, may run past midnight). */
function Track({ lo, hi, rows, marks = [] }: {
  lo: number; hi: number;
  rows: { label: string; bars: { span: Span; fill: string; outline?: string; text?: string }[] }[];
  marks?: { at: number; label: string }[];
}) {
  const x = (m: number) => ((Math.min(Math.max(m, lo), hi) - lo) / (hi - lo)) * 100;
  return (
    <div className="flex flex-col gap-1">
      {rows.map((r, k) => (
        <div key={k} className="grid grid-cols-[44px_1fr] items-center gap-2">
          <span className="text-xs text-muted">{r.label}</span>
          <div className="relative h-6">
            {r.bars.map((b, j) => (
              <div key={j} className="absolute inset-y-0 flex items-center overflow-hidden rounded-md px-1.5 text-[11px] font-medium text-white"
                style={{ left: `${x(b.span[0])}%`, width: `${x(b.span[1]) - x(b.span[0])}%`, background: b.fill, boxShadow: b.outline ? `inset 0 0 0 1.5px ${b.outline}` : undefined }}>
                {b.text && <span className="truncate">{b.text}</span>}
              </div>
            ))}
            {marks.map((m, j) => <span key={j} className="absolute -inset-y-1 w-0.5 rounded bg-foreground" style={{ left: `${x(m.at)}%` }} />)}
          </div>
        </div>
      ))}
      <div className="grid grid-cols-[44px_1fr] gap-2">
        <span />
        <div className="relative h-4 text-[11px] text-muted">
          {[...new Set(rows.flatMap((r) => r.bars.flatMap((b) => b.text != null ? [b.span[0], b.span[1]] : [])).concat(marks.map((m) => m.at)))]
            .sort((a, b) => a - b)
            .filter((m, i, all) => i === 0 || x(m) - x(all[i - 1]) > 9)
            .map((m) => <span key={m} className="tnum absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${x(m)}%` }}>{fmtClockMinutes(m)}</span>)}
        </div>
      </div>
    </div>
  );
}

const pad = (a: number, b: number) => [Math.floor((a - 60) / 60) * 60, Math.ceil((b + 60) / 60) * 60] as const;

function Shift({ v }: { v: Extract<Visual, { kind: "shift" }> }) {
  const [lo, hi] = pad(Math.min(v.now[0], v.goal[0]), Math.max(v.now[1], v.goal[1]));
  return (
    <div className="flex flex-col gap-3">
      <Track lo={lo} hi={hi} rows={[
        { label: "Now", bars: [{ span: v.now, fill: soft(v.slot, 40), outline: slotColor(v.slot), text: "" }] },
        { label: "Goal", bars: [{ span: v.goal, fill: slotColor(v.slot), text: "" }] },
      ]} />
      {v.steps && <Steps steps={v.steps} slot={v.slot} />}
    </div>
  );
}

/** Bedtime night by night: a staircase from where it is now down to the goal. */
function Steps({ steps, slot }: { steps: { label: string; at: number }[]; slot: Slot }) {
  const top = steps[0].at, bottom = steps[steps.length - 1].at;
  const y = (m: number) => (top === bottom ? 50 : ((top - m) / (top - bottom)) * 100);
  return (
    <div className="grid grid-cols-[44px_1fr] items-start gap-2">
      <span className="pt-1 text-xs leading-tight text-muted">Nights</span>
      <div className="flex flex-col gap-1">
        <div className="relative flex h-10 items-stretch gap-0.5">
          {steps.map((s, k) => (
            <div key={k} className="relative flex-1" title={`${s.label}: by ${fmtClockMinutes(s.at)}`}>
              <div className="absolute inset-x-0 rounded-sm" style={{ top: `calc(${y(s.at)}% * 0.8)`, height: "20%", background: slotColor(slot), opacity: 0.35 + 0.65 * (k / Math.max(1, steps.length - 1)) }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between text-[11px] text-muted">
          <span><strong className="font-medium text-foreground">{steps[0].label}</strong> by {fmtClockMinutes(steps[0].at)}</span>
          <span>30 min earlier each night · {steps.length} nights</span>
          <span><strong className="font-medium text-foreground">{steps[steps.length - 1].label}</strong> by {fmtClockMinutes(steps[steps.length - 1].at)}</span>
        </div>
      </div>
    </div>
  );
}

function Cutoff({ v }: { v: Extract<Visual, { kind: "cutoff" }> }) {
  const len = Math.max(15, v.otherSpan[1] - v.otherSpan[0]);
  const moved: Span = [v.cutoff - len, v.cutoff];
  const [lo, hi] = pad(Math.min(moved[0], v.otherSpan[0]), Math.min(v.window[1], Math.max(v.otherSpan[1], v.window[0] + 180)));
  return (
    <Track lo={lo} hi={hi} marks={[{ at: v.cutoff, label: "wrap up" }]} rows={[
      { label: "Usually", bars: [{ span: v.window, fill: HATCH, outline: slotColor(v.slot) }, { span: v.otherSpan, fill: slotColor(v.other.slot), text: v.other.name }] },
      { label: "Try", bars: [{ span: moved, fill: slotColor(v.other.slot), text: v.other.name }, { span: v.window, fill: slotColor(v.slot), text: "" }] },
    ]} />
  );
}

function Avoid({ v }: { v: Extract<Visual, { kind: "avoid" }> }) {
  const [lo, hi] = pad(v.window[0], v.window[1]);
  return (
    <Track lo={lo} hi={hi} rows={[
      { label: "Usually", bars: [{ span: v.window, fill: HATCH, outline: "var(--danger)", text: "" }, { span: [v.window[0], v.window[0] + v.inside / 60], fill: DANGER_HATCH, text: fmtDuration(v.inside) }] },
    ]} />
  );
}

// --- amounts ---------------------------------------------------------------------------------

function Meter({ children, legend }: { children: ReactNode; legend: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative h-6 overflow-hidden rounded-md bg-surface-secondary">{children}</div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">{legend}</div>
    </div>
  );
}
const Key = ({ fill, children }: { fill: string; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: fill }} />{children}</span>
);

function Limit({ v }: { v: Extract<Visual, { kind: "limit" }> }) {
  const scale = Math.max(v.used, v.max) * 1.1;
  const p = (s: number) => `${(s / scale) * 100}%`;
  return (
    <Meter legend={<>
      <Key fill={slotColor(v.slot)}>daily max {fmtDuration(v.max)}</Key>
      <Key fill={DANGER_HATCH}>{fmtDuration(v.used - v.max)} over, on a typical over-day</Key>
    </>}>
      <div className="absolute inset-y-0 left-0" style={{ width: p(v.max), background: slotColor(v.slot) }} />
      <div className="absolute inset-y-0" style={{ left: p(v.max), width: p(v.used - v.max), background: DANGER_HATCH }} />
      <div className="absolute -inset-y-0 w-0.5 bg-foreground" style={{ left: p(v.max) }} />
    </Meter>
  );
}

function Target({ v }: { v: Extract<Visual, { kind: "target" }> }) {
  const left = Math.max(0, v.target - v.done), per = left / v.daysLeft;
  return (
    <Meter legend={<>
      <Key fill={slotColor(v.slot)}>done {fmtDuration(v.done)}</Key>
      <Key fill={soft(v.slot, 25)}>{v.daysLeft} × {fmtDuration(per)} to go</Key>
      <span className="tnum">goal {fmtDuration(v.target)}</span>
    </>}>
      <div className="absolute inset-y-0 left-0" style={{ width: `${(v.done / v.target) * 100}%`, background: slotColor(v.slot) }} />
      {Array.from({ length: v.daysLeft }, (_, k) => (
        <div key={k} className="absolute inset-y-1 rounded-sm" style={{
          left: `calc(${((v.done + k * per) / v.target) * 100}% + 2px)`, width: `calc(${(per / v.target) * 100}% - 4px)`,
          background: soft(v.slot, 25), boxShadow: `inset 0 0 0 1px ${soft(v.slot, 60)}`,
        }} />
      ))}
    </Meter>
  );
}

function Split({ v }: { v: Extract<Visual, { kind: "split" }> }) {
  const taken = v.takers.reduce((t, x) => t + x.seconds, 0);
  const rest = Math.max(0, v.planned - v.kept - taken);
  const parts = [
    { fill: slotColor(v.slot), s: v.kept, label: <>kept {fmtDuration(v.kept)}</> },
    ...v.takers.map((t) => ({ fill: slotColor(t.slot), s: t.seconds, label: <>{t.name} {fmtDuration(t.seconds)}</> })),
    { fill: HATCH, s: rest, label: <>not logged {fmtDuration(rest)}</> },
  ].filter((p) => p.s > 0);
  let at = 0;
  return (
    <Meter legend={parts.map((p, k) => <Key key={k} fill={p.fill}>{p.label}</Key>)}>
      {parts.map((p, k) => {
        const left = at; at += p.s;
        return <div key={k} className="absolute inset-y-0" style={{ left: `${(left / v.planned) * 100}%`, width: `${(p.s / v.planned) * 100}%`, background: p.fill }} />;
      })}
    </Meter>
  );
}

