import { useState } from "react";
import type { Slot } from "../api";
import { Dot, slotColor } from "../shared";
import { fmtDuration, fmtHours } from "../time";
import { VizTooltip, hourTicks, topRoundedRect, useWidth, type Tip } from "./common";

export interface Series { key: string; name: string; slot: Slot | null }

const GAP = 2; // surface gap between stacked segments

/** Stacked columns: one per day, segments per series, bottom = largest series. */
export function StackedDays({ days, series, value, labelFor }: {
  days: string[];
  series: Series[];
  value: (day: string, key: string) => number;
  labelFor: (day: string) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const H = 220, L = 40, B = 22, T = 8;
  const totals = days.map((d) => series.reduce((s, x) => s + value(d, x.key), 0));
  const { max, ticks } = hourTicks(Math.max(...totals, 0));
  const plotW = Math.max(0, width - L);
  const band = days.length ? plotW / days.length : 0;
  const barW = Math.max(2, Math.min(36, band * 0.7));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const labelEvery = Math.ceil(days.length / Math.max(1, Math.floor(plotW / 56)));

  return (
    <div className="chart" ref={ref} onMouseLeave={() => { setTip(null); setHover(null); }}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Time per day by category">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} />
              <text x={L - 6} y={y(t) + 4} textAnchor="end" className="tnum">{fmtHours(t)}</text>
            </g>
          ))}
          {days.map((d, i) => {
            const cx = L + band * i + band / 2;
            let acc = 0;
            const segs = series.map((s) => ({ s, v: value(d, s.key) })).filter((x) => x.v > 0);
            const topKey = segs[segs.length - 1]?.s.key;
            return (
              <g key={d} opacity={hover && hover !== d ? 0.55 : 1}>
                {segs.map(({ s, v }) => {
                  const y0 = y(acc), y1 = y(acc + v);
                  acc += v;
                  const h = Math.max(0, y0 - y1 - (acc < totals[i] ? GAP : 0));
                  const top = y0 - h;
                  return s.key === topKey
                    ? <path key={s.key} d={topRoundedRect(cx - barW / 2, top, barW, h, 4)} fill={slotColor(s.slot)} />
                    : <rect key={s.key} x={cx - barW / 2} y={top} width={barW} height={h} fill={slotColor(s.slot)} />;
                })}
                {i % labelEvery === 0 && <text x={cx} y={H - 6} textAnchor="middle">{labelFor(d)}</text>}
                {/* hit target: the whole column */}
                <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent"
                  onMouseMove={(ev) => {
                    const r = ref.current!.getBoundingClientRect();
                    setHover(d);
                    setTip({ x: Math.min(Math.max(ev.clientX - r.left, 80), width - 80), y: y(totals[i]) , content: (
                      <>
                        <div className="t-head">{labelFor(d)} · {fmtDuration(totals[i])}</div>
                        {segs.slice().reverse().map(({ s, v }) => (
                          <div key={s.key} className="t-row"><span><Dot slot={s.slot} />{s.name}</span><span className="tnum">{fmtDuration(v)}</span></div>
                        ))}
                        {segs.length === 0 && <div className="text-muted">Nothing tracked</div>}
                      </>
                    ) });
                  }} />
              </g>
            );
          })}
        </svg>
      )}
      <VizTooltip tip={tip} />
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><Dot slot={s.slot} />{s.name}</span>)}
    </div>
  );
}

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Weekday x hour grid, sequential blue, value = average minutes in that hour on that weekday. */
export function Heatmap({ cells, weekdays, ramp = "q" }: { cells: { dow: number; hour: number; seconds: number }[]; weekdays: Record<string, number>; ramp?: "q" | "n" }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const L = 34, T = 4, B = 18;
  const cw = Math.max(0, (width - L) / 24);
  const ch = Math.min(22, Math.max(14, cw * 0.9));
  const avg = new Map<string, number>();
  cells.forEach((c) => avg.set(`${c.dow}-${c.hour}`, c.seconds / 60 / Math.max(1, weekdays[c.dow] ?? 1)));
  const maxAvg = Math.max(1, ...avg.values());
  const steps = 6;
  const bucket = (m: number) => (m <= 0 ? 0 : Math.min(steps, 1 + Math.floor((m / maxAvg) * (steps - 1) + 0.0001)));
  const H = T + ch * 7 + B;
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Average minutes tracked by weekday and hour">
          {DOW.map((d, i) => <text key={d} x={0} y={T + ch * i + ch / 2 + 4}>{d}</text>)}
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => <text key={h} x={L + cw * h} y={H - 4}>{String(h).padStart(2, "0")}</text>)}
          {DOW.map((_, di) => Array.from({ length: 24 }, (_, h) => {
            const m = avg.get(`${di + 1}-${h}`) ?? 0;
            return (
              <rect key={`${di}-${h}`} x={L + cw * h + 1} y={T + ch * di + 1} width={Math.max(0, cw - 2)} height={ch - 2} rx={3}
                fill={`var(--${ramp}${bucket(m)})`}
                onMouseMove={(ev) => {
                  const r = ref.current!.getBoundingClientRect();
                  setTip({ x: ev.clientX - r.left, y: T + ch * di, content: (
                    <><div className="t-head">{DOW[di]} {String(h).padStart(2, "0")}:00–{String(h + 1).padStart(2, "0")}:00</div>
                      <div>{m < 0.5 ? "Nothing on average" : `${Math.round(m)} min on average`}</div></>
                  ) });
                }} />
            );
          }))}
        </svg>
      )}
      <div className="mt-2 flex items-center gap-1.5 text-xs text-muted">
        <span className="mr-1">Less</span>
        {Array.from({ length: steps + 1 }, (_, i) => <span key={i} className="inline-block size-3 rounded-[3px]" style={{ background: `var(--${ramp}${i})` }} />)}
        <span className="ml-1">More · darkest = {Math.round(maxAvg)} min in the hour</span>
      </div>
      <VizTooltip tip={tip} />
    </div>
  );
}

/** Simple single-series column chart with category labels under each bar. */
export function Columns({ data, format, aria }: { data: { label: string; value: number; detail?: string }[]; format: (v: number) => string; aria: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const H = 160, B = 20, T = 16;
  const max = Math.max(1, ...data.map((d) => d.value));
  const band = data.length ? width / data.length : 0;
  const bw = Math.min(48, band * 0.6);
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={aria}>
          <line x1={0} x2={width} y1={H - B} y2={H - B} stroke="var(--axis)" />
          {data.map((d, i) => {
            const h = ((H - B - T) * d.value) / max;
            const cx = band * i + band / 2;
            return (
              <g key={d.label}>
                <path d={topRoundedRect(cx - bw / 2, H - B - h, bw, h, 4)} fill="var(--s1)" />
                <text x={cx} y={H - B - h - 4} textAnchor="middle" style={{ fill: "var(--foreground)" }} className="tnum">{format(d.value)}</text>
                <text x={cx} y={H - 5} textAnchor="middle">{d.label}</text>
                <rect x={band * i} y={0} width={band} height={H - B} fill="transparent"
                  onMouseMove={(ev) => {
                    const r = ref.current!.getBoundingClientRect();
                    setTip({ x: ev.clientX - r.left, y: H - B - h, content: <><div className="t-head">{d.label}</div><div>{format(d.value)}</div>{d.detail && <div className="text-muted">{d.detail}</div>}</> });
                  }} />
              </g>
            );
          })}
        </svg>
      )}
      <VizTooltip tip={tip} />
    </div>
  );
}

/** Rolling-average line over faint daily columns, with a crosshair tooltip. */
export function TrendSpark({ series, slot }: { series: { day: string; minutes: number; rolling7: number }[]; slot: Slot | null }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [i, setI] = useState<number | null>(null);
  const H = 64;
  const max = Math.max(1, ...series.map((s) => Math.max(s.minutes, s.rolling7)));
  const n = series.length;
  const x = (k: number) => (n <= 1 ? 0 : (k / (n - 1)) * (width - 4) + 2);
  const y = (v: number) => H - 2 - (v / max) * (H - 6);
  const path = series.map((s, k) => `${k ? "L" : "M"}${x(k)},${y(s.rolling7)}`).join("");
  const bw = Math.max(1, (width / n) * 0.6);
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setI(null)}
      onMouseMove={(ev) => {
        const r = ref.current!.getBoundingClientRect();
        setI(Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - r.left - 2) / (width - 4)) * (n - 1)))));
      }}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Daily minutes with 7-day average">
          <line x1={0} x2={width} y1={H - 2} y2={H - 2} stroke="var(--axis)" />
          {series.map((s, k) => s.minutes > 0 && (
            <rect key={s.day} x={x(k) - bw / 2} y={y(s.minutes)} width={bw} height={H - 2 - y(s.minutes)} fill={slotColor(slot)} opacity={0.25} />
          ))}
          <path d={path} fill="none" stroke={slotColor(slot)} strokeWidth={2} strokeLinejoin="round" />
          {i !== null && (
            <>
              <line x1={x(i)} x2={x(i)} y1={0} y2={H - 2} stroke="var(--axis)" />
              <circle cx={x(i)} cy={y(series[i].rolling7)} r={4} fill={slotColor(slot)} stroke="var(--surface)" strokeWidth={2} />
            </>
          )}
        </svg>
      )}
      {i !== null && (
        <VizTooltip tip={{ x: Math.min(Math.max(x(i), 70), width - 70), y: 0, content: (
          <><div className="t-head">{new Date(series[i].day + "T00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</div>
            <div className="t-row"><span>That day</span><span className="tnum">{Math.round(series[i].minutes)} min</span></div>
            <div className="t-row"><span>7-day avg</span><span className="tnum">{Math.round(series[i].rolling7)} min</span></div></>
        ) }} />
      )}
    </div>
  );
}
